"""Per-step receipts: a successful process may still have retained old data."""
from datetime import datetime, timezone
from pathlib import Path
import argparse
import json
import os

ARTIFACTS = {
    'stock_history_repair': ['stock-history-repair.json'],
    'warrant_liquidity': ['warrant-liquidity.json'], 'extra_history': ['warrant-extra-history.json'],
    'report_brief': ['warrant-series-reports.json'],
    'supplement_sources': ['market-supplement.json'], 'market_completion': ['market-completion.json'],
    'market_history': ['market-history.json'],
    'derivative_daily': ['derivative-reports.json'], 'derivative_series': ['derivative-reports.json'],
    'collect': ['manifest.json'], 'directory': ['stock-warrant-directory.json'],
    'option_history': ['option-history.json'], 'stock_options': ['stock-option-watch.json'],
    'reports': ['daily-reports/warrant-volume/index.json', 'daily-reports/positioning/index.json'],
    'journal': ['daily-reports/warrant-journal/index.json'],
    'tpex_history': ['tpex-history-backfill.json'],
    'stock_institutional': ['stock-institutional.json'],
    'institutional_history': ['stock-institutional-backfill.json'],
    'institutional_research': ['stock-institutional-research.json'],
    'relationship': ['warrant-relationship/index.json'], 'signal_backtest': ['warrant-signal-backtest/outcomes.json'],
    'branches': ['warrant-branches.json'], 'coverage': ['stock-warrant-coverage.json'],
    'series': ['warrant-series-reports.json'], 'lab': ['warrant-lab.json'],
    'lab_reports': ['warrant-lab-reports.json'], 'focus': ['warrant-focus.json'], 'spreads': ['warrant-spreads.json'],
}
def valid_instant(value):
    try:
        stamp = datetime.fromisoformat(value)
        return stamp if stamp.tzinfo and 'T' in value else None
    except (TypeError, ValueError):
        return None


def source_rows(doc):
    sources = doc.get('sources', [])
    if isinstance(sources,dict):
        return [dict(row,id=name) if isinstance(row,dict) else {'id':name,'status':'unavailable'}
                for name,row in sources.items()]
    return sources if isinstance(sources,list) else [{'status':'unavailable'}]


def artifact_ok(data):
    # Some historic indexes have no status field. Explicit states must be recognised.
    return isinstance(data, dict) and data.get('status', 'ok') in ('ok','complete')


def read(path):
    try:
        value = json.loads(path.read_text(encoding='utf-8-sig'))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def record(output, kind, outcomes, run_id, now=None):
    if kind not in ('market', 'branches', 'series-reports', 'liquidity') or not str(run_id).isdecimal():
        raise ValueError('Invalid collector receipt')
    now = now or datetime.now(timezone.utc).isoformat(timespec='seconds')
    path = output / f'check-{kind}.json'
    old = read(path)
    stamp = valid_instant(now)
    if stamp and stamp.timestamp()>datetime.now(timezone.utc).timestamp()+300:
        raise ValueError('Future receipt timestamp')
    if not stamp:
        raise ValueError('Missing or invalid receipt timestamp')
    prior_check = valid_instant(old.get('checkedAt'))
    if prior_check and stamp < prior_check:
        raise ValueError('Receipt would move backwards')
    if isinstance(outcomes, str):
        outcomes = {'legacy': outcomes}
    outcomes = dict(outcomes)
    if not outcomes or any(v not in ('success', 'failure', 'skipped', 'cancelled') for v in outcomes.values()):
        raise ValueError('Invalid step outcome')
    if 'collect' in outcomes:
        children = read(output / 'collection-steps.json')
        for key in ('lab', 'lab_reports', 'focus', 'spreads'):
            state = children.get('modules', {}).get(key, 'failure') if children.get('runId') == str(run_id) else 'failure'
            outcomes.setdefault(key, state if outcomes['collect'] in ('success', 'failure') else outcomes['collect'])
    notices = list(old.get('notices',[]))
    transitions = []
    modules = {}
    for key, outcome in outcomes.items():
        artifacts = ARTIFACTS.get(key, [])
        records = [read(output / a) for a in artifacts]
        data = next((d for d in records if not artifact_ok(d)), records[0] if records else {})
        status = 'ok' if artifact_ok(data) else data.get('status')
        if not isinstance(status,str) or not status:
            status = 'unavailable'
        reason = data.get('error') or data.get('message')
        failures = [s if isinstance(s,dict) else {'status':'unavailable'} for d in records
                    for s in source_rows(d) if not artifact_ok(s) and not isinstance(s,str)]
        if failures:
            status, reason = 'retained', '; '.join(str(s.get('id','unknown'))+': '+str(s.get('error') or s.get('status')) for s in failures)
        if any(not d for d in records):
            status, reason = 'unavailable', 'Expected output is missing or invalid'
        if outcome != 'success':
            status, reason = outcome, reason or 'Workflow step '+outcome+'; data is not confirmed refreshed'
        previous = old.get('modules', {}).get(key, {})
        waiting = (key == 'lab' and outcome == 'success' and status == 'waiting'
                   and data.get('waitReason') in ('preopen', 'prepublication'))
        good = outcome == 'success' and status == 'ok'
        last = valid_instant(previous.get('lastSuccessAt'))
        if not good and not reason:
            reason = 'Unconfirmed source state: '+status
        dates = data.get('dates', [])
        data_date = data.get('asOf') or data.get('latest') or data.get('end') or data.get('lastMarketDate') or data.get('date') or (dates[-1] if dates else None)
        if data_date is not None and not isinstance(data_date, str):
            data_date = max((r.get('dataThrough') or '' for r in data.get('items', [])), default='') or None
        if key=='branches':
            rank_dates=sorted(r['date'] for r in data.get('items',[]) if r.get('date'))
            data_date=(rank_dates[0] if rank_dates[0]==rank_dates[-1] else rank_dates[0]+'～'+rank_dates[-1]) if rank_dates else None
        if key=='coverage':
            data_date=data.get('directoryDay')
        if key == 'lab_reports' and data.get('latest'):
            item = next((r for r in data.get('items', []) if r.get('id') == data['latest']), {})
            data_date = item.get('date')+'（報告日）' if item.get('date') else None
        modules[key] = {'outcome': outcome, 'status': status, 'checkedAt': now,
                        'lastSuccessAt': now if good else (previous.get('lastSuccessAt') if last and last<=stamp else None),
                        'dataDate': data_date,
                        'artifacts': artifacts, 'reason': str(reason)[:500] if reason else None,
                        'evidence': data.get('failureEvidence') or data.get('evidencePath') or (data.get('roster') or {}).get('failureEvidence')}
        if key=='warrant_liquidity' and data.get('attempt') and not good:
            attempt=data['attempt']
            modules[key]['alignment']=attempt.get('alignment')
            modules[key]['targetDate']=attempt.get('targetDate')
            modules[key]['pendingIssuerCount']=len(attempt.get('pendingIssuers',[]))
            modules[key]['retainedDate']=data.get('date') if data.get('matched') else None
        prior = previous.get('incident') or {}
        if waiting:
            modules[key]['waitReason'] = data['waitReason']
            if prior:
                modules[key]['incident'] = prior
        elif not good:
            same = prior.get('state') == 'open'
            start = prior['firstAt'] if same else now
            count = prior.get('attempts', 1) + int(old.get('runId') != str(run_id)) if same else 1
            modules[key]['incident'] = {'id':kind+'/'+key+'/'+start,'state':'open','firstAt':start,
                                       'attempts':count,'lastAt':now}
        elif prior.get('state') == 'open':
            modules[key]['incident'] = {**prior,'state':'recovered','recoveredAt':now,'dataDate':data_date}
        elif prior:
            modules[key]['incident'] = prior
        event = modules[key].get('incident', {})
        if event and event['state'] != prior.get('state'):
            gap = [x.get('code') for x in data.get('items',[])
                   if isinstance(x,dict) and x.get('quoteDate') and (x.get('date')!=x['quoteDate'] or x.get('status')!='ok')] if key=='branches' else []
            # Only public module IDs and counts. No credentials, raw errors or personal data.
            notice = {'id':event['id']+'/'+event['state'], 'step':key, 'at':now,
                      'state':event['state'], 'attempts':event['attempts'], 'dataDate':data_date,
                      'sourceFailures':len(failures), 'missingRankings':len(gap) if key=='branches' else None,
                      'run':str(run_id)}
            if not any(v.get('id')==notice['id'] for v in notices):
                notices.append(notice)
                transitions.append(notice)
    pending = [k for k, row in modules.items() if row.get('waitReason')]
    failed = any(r['outcome'] != 'success' or (r['status']!='ok' and k not in pending)
                 for k,r in modules.items())
    # Step exit codes and usable output are independent. Optional outputs are visible too.
    review = [k for k, row in modules.items() if row['status'] != 'ok' or row['outcome'] != 'success']
    needed = {'market': 'collect', 'branches': 'branches', 'series-reports': 'series', 'liquidity': 'warrant_liquidity'}[kind]
    payload = {'schemaVersion': 2, 'checkedAt': now, 'outcome': 'failure' if failed else 'waiting' if pending else 'success',
               'execution': 'success' if all(s == 'success' for s in outcomes.values()) else 'failure',
               'coverage': {'required': needed, 'verified': len(modules)-len(review),
                            'total': len(modules), 'unconfirmed': review, 'waiting': pending,
                            'complete': needed in modules and not review},
               'runId': str(run_id), 'modules': modules, 'notices':notices[-120:]}
    if kind == 'series-reports' and old.get('publication'):
        payload['publication'] = old['publication']
    output.mkdir(exist_ok=True, parents=True)
    if prior_check == stamp and old.get('runId') != str(run_id):
        earlier = str(old.get('runId',''))
        if not earlier.isdecimal() or int(run_id)<=int(earlier):
            raise ValueError('Older or unorderable run at identical instant')
        payload['sameClockPriorRun'] = earlier
        payload['sameClockPriorOutcome'] = old.get('outcome')
    pending = path.with_suffix('.'+str(run_id)+'.tmp')
    pending.write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    pending.replace(path)
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary and transitions:
        with open(summary, 'a', encoding='utf8') as stream:
            for event in transitions:
                step = ''.join(c for c in event['step'] if c.isalnum() or c in '_-')
                gap = event['missingRankings']
                counts = ' · rank gaps ' + str(gap) if gap is not None else ''
                print(f"- {kind}/{step} · {event['state']} · {event['attempts']} attempts · failed sources {event['sourceFailures']}{counts}", file=stream)
    if kind in ('market', 'branches'):
        try:
            from .update_health import record as record_freshness
        except ImportError:
            from update_health import record as record_freshness
        record_freshness(output, datetime.fromisoformat(now))
    return payload


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('kind', choices=['market', 'branches', 'series-reports', 'liquidity'])
    parser.add_argument('outcomes', nargs='+')
    args = parser.parse_args()
    outcomes = {}
    for i, value in enumerate(args.outcomes):
        key, outcome = value.split('=', 1) if '=' in value else ('step'+str(i+1), value)
        outcomes[key] = outcome
    record(Path('data/derivatives'), args.kind, outcomes, os.environ['GITHUB_RUN_ID'])
