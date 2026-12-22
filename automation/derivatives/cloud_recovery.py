"""A separate hosted timer fills missed collection windows without a desktop or PAT."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import json
import os
import subprocess
try:
    from .schedule_health import TAIPEI, REPO, read_api, parse, WORKFLOWS
except ImportError:
    from schedule_health import TAIPEI, REPO, read_api, parse, WORKFLOWS


def window(now, branch):
    local = now.astimezone(TAIPEI)
    # Separate afternoon windows: a morning check cannot suppress a close check.
    if not branch and 16 * 60 + 30 <= local.hour * 60 + local.minute < 23 * 60:
        slot = max(h for h in (16, 18, 20) if local.hour * 60 + local.minute >= h * 60 + 30)
        return local.replace(hour=slot, minute=0, second=0, microsecond=0)
    if local.hour >= 23 or local.hour < 8:
        day = local.date() - timedelta(days=local.hour < 8)
        if branch and day.weekday() >= 5:
            return None
        return datetime.combine(day, datetime.min.time(), TAIPEI) + timedelta(hours=21 if branch else 22)
    if not branch and 12 <= local.hour < 16:
        return local.replace(hour=8, minute=0, second=0, microsecond=0)
    return None


def decision(history, since):
    if not since:
        return 'outside_window'
    if any(r.get('status') != 'completed' for r in history):
        return 'already_running'
    # Any attempted run in this window suppresses a second dispatch, including
    # a failed broker response: never amplify errors or bypass source cooldowns.
    if any(r.get('created_at') and parse(r['created_at']) >= since for r in history):
        return 'already_attempted'
    return 'dispatch'


QUOTE='warrant-liquidity.yml'


def quote_window(now):
    local=now.astimezone(TAIPEI)
    if 3<=local.hour<8 and 1<=local.weekday()<=5:
        return local.replace(hour=0, minute=0, second=0, microsecond=0)
    return None


def quote_decision(now, history, dates, receipt):
    """One overnight attempt for the last local close. Respect server refusals."""
    since=quote_window(now)
    action=decision(history,since)
    if action!='dispatch':
        return action
    target=(since.date()-timedelta(days=1)).isoformat()
    if dates!={target}:
        return 'no_aligned_catalogue'
    if receipt.get('date','')>target or (receipt.get('date')==target and receipt.get('status')=='ok'):
        return 'already_published'
    if any(r.get('updated_at') and parse(r['updated_at'])>now-timedelta(hours=2) for r in history):
        return 'recent_attempt'
    errors=(receipt.get('attempt') or {}).get('errors',[])+receipt.get('errors',[])
    details=[receipt.get('error') or '']+[r.get('error') or '' for r in errors]
    if any('HTTP Error '+str(status) in text for status in (401,403,429) for text in details):
        return 'source_refused'
    return 'dispatch'


def dispatch(name,action):
    if action=='dispatch':
        if os.environ.get('RECOVERY_DRY_RUN')=='true':
            print('dry-run: collector dispatch omitted',flush=True)
        else:
            subprocess.run(['gh','workflow','run',name,'--repo',REPO,'--ref','main'],check=True,timeout=30)


def overnight(now,root):
    if not quote_window(now):
        print(QUOTE,'outside_window',flush=True)
        return
    if __package__:
        from . import collect
    else:
        import collect
    dates={r['date'] for r in collect.read(root/'warrants.json')['rows']}
    receipt=json.loads((root/'warrant-liquidity.json').read_bytes())
    history=read_api(f'actions/workflows/{QUOTE}/runs?branch=main&per_page=30')['workflow_runs']
    action=quote_decision(now,history,dates,receipt)
    print(QUOTE,sorted(dates),action,flush=True)
    dispatch(QUOTE,action)


def main():
    if os.environ.get('GITHUB_REPOSITORY') != REPO or os.environ.get('GITHUB_REF') != 'refs/heads/main':
        raise RuntimeError('Recovery is restricted to the public production default branch')
    now = datetime.now(timezone.utc)
    if os.environ.get('QUOTE_ONLY')=='true':
        return overnight(now,Path('data/derivatives'))
    if os.environ.get('RECOVERY_DRY_RUN')=='true':
        overnight(now,Path('data/derivatives'))
    for name, branch in WORKFLOWS.items():
        since = window(now, branch)
        history = read_api(f'actions/workflows/{name}/runs?branch=main&per_page=30')['workflow_runs'] if since else []
        action = decision(history, since)
        print(name, since, action, flush=True)
        dispatch(name,action)


if __name__ == '__main__':
    main()
