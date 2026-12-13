from datetime import datetime, timezone
from automation.derivatives.schedule_health import health, should_run


def run(at, **kw):
    return {'status':'completed','conclusion':'success','collected':True,'head_sha':'current','run_started_at':at,**kw}


def test_gate_keeps_manual_new_revision_and_failed_retry_but_skips_bursts():
    now=datetime(2026,10,27,12,tzinfo=timezone.utc)
    recent=[run('2026-10-27T11:45:00Z')]
    assert not should_run(recent,now,'schedule','current',30)
    assert should_run(recent,now,'workflow_dispatch','current',30)
    assert should_run(recent,now,'schedule','new-code',30)
    assert should_run([run('2026-10-27T11:45:00Z',conclusion='failure')],now,'schedule','current',30)
    assert should_run([run('2026-10-27T11:00:00Z')],now,'schedule','current',30)
    assert should_run([run('2026-10-27T11:45:00Z',collected=False)],now,'schedule','current',30)


def test_health_uses_taipei_windows_and_does_not_claim_unrun_slots_failed():
    # Before evening deadline, the completed morning window is sufficient.
    morning=[run('2026-10-27T04:00:00Z')]
    assert health(morning,datetime(2026,10,27,12,tzinfo=timezone.utc))['state']=='ok'
    assert health(morning,datetime(2026,10,27,13,15,tzinfo=timezone.utc))['state']=='overdue'
    evening=[run('2026-10-27T12:30:00Z')]
    assert health(evening,datetime(2026,10,27,13,15,tzinfo=timezone.utc))['state']=='ok'
    assert health([],datetime(2026,10,27,15,15,tzinfo=timezone.utc),branch=True)['state']=='overdue'
    assert health([run('2026-10-27T12:30:00Z',collected=False)],datetime(2026,10,27,13,15,tzinfo=timezone.utc))['state']=='overdue'


def test_skipped_collection_is_not_a_health_check_or_new_suppression_window(monkeypatch):
    from automation.derivatives import schedule_health as s
    def api(path):
        if '/workflows/' in path:
            return {'workflow_runs':[run('2026-10-27T11:45:00Z',id=2),run('2026-10-27T11:00:00Z',id=1)]}
        return {'jobs':[{'steps':[{'name':'Fetch official derivatives data','conclusion':'skipped' if '/2/' in path else 'success'}]}]}
    monkeypatch.setattr(s,'read_api',api)
    history=s.runs('derivatives-daily.yml')
    assert [r['collected'] for r in history]==[False,True]
    assert s.should_run(history,datetime(2026,10,27,12,tzinfo=timezone.utc),'schedule','current',30)


def test_desktop_health_reuses_gh_login_without_exporting_credentials(monkeypatch):
    from automation.derivatives import schedule_health as s
    from types import SimpleNamespace
    monkeypatch.delenv('GH_TOKEN',raising=False);monkeypatch.delenv('GITHUB_TOKEN',raising=False)
    monkeypatch.setattr(s.shutil,'which',lambda _: 'gh')
    calls=[]
    def cli(args,**kwargs):
        assert kwargs['encoding']=='utf-8'
        calls.append(args);return SimpleNamespace(returncode=0,stdout='{"workflow_runs":[]}',stderr='')
    monkeypatch.setattr(s.subprocess,'run',cli)
    assert s.read_api('actions/workflows/derivatives-daily.yml/runs')=={'workflow_runs':[]}
    assert calls==[['gh','api','--hostname','github.com','repos/liaontu/derivatives-analysis/actions/workflows/derivatives-daily.yml/runs']]


def test_transient_queries_retry_but_auth_and_rate_limits_do_not(monkeypatch):
    from automation.derivatives import schedule_health as s
    from types import SimpleNamespace
    import pytest
    monkeypatch.delenv('GH_TOKEN',raising=False);monkeypatch.delenv('GITHUB_TOKEN',raising=False)
    monkeypatch.setattr(s.shutil,'which',lambda _: 'gh')
    replies=iter([SimpleNamespace(returncode=1,stderr='HTTP 502',stdout=''),SimpleNamespace(returncode=0,stdout='{}',stderr='')])
    sleeps=[];monkeypatch.setattr(s.time,'sleep',sleeps.append)
    monkeypatch.setattr(s.subprocess,'run',lambda *a,**k:next(replies))
    assert s.read_api('actions/runs')=={} and sleeps==[2]
    calls=[]
    def limited(*a,**k):calls.append(1);return SimpleNamespace(returncode=1,stderr='API rate limit exceeded (HTTP 403)',stdout='')
    monkeypatch.setattr(s.subprocess,'run',limited)
    with pytest.raises(s.QueryError,match='rate_limited') as err:s.read_api('actions/runs')
    assert err.value.status==403 and len(calls)==1


def test_health_distinguishes_failed_collection_from_missing_or_running_schedule():
    now=datetime(2026,10,30,14,tzinfo=timezone.utc)
    failed=run('2026-10-30T12:30:00Z',conclusion='failure',html_url='https://github.com/example/run')
    assert health([failed],now)['state']=='failed'
    assert health([failed],now)['latestAttempt']['html_url']==failed['html_url']
    assert health([{**failed,'status':'in_progress','conclusion':None}],now)['state']=='running'
    previous=run('2026-10-30T11:00:00Z')
    assert health([failed,previous],now)['state']=='degraded'


def test_recovery_dispatches_only_once_per_window_even_when_response_is_uncertain(tmp_path,monkeypatch):
    from automation.derivatives import schedule_health as s
    from types import SimpleNamespace
    now=datetime(2026,10,30,14,tzinfo=timezone.utc)
    monkeypatch.delenv('GITHUB_ACTIONS',raising=False)
    monkeypatch.setattr(s.shutil,'which',lambda _: 'gh')
    calls=[]
    def dispatch(args,**kwargs):
        calls.append(args)
        assert kwargs['encoding']=='utf-8' and kwargs['timeout']==25
        return SimpleNamespace(returncode=0)
    monkeypatch.setattr(s.subprocess,'run',dispatch)
    status=health([],now)
    assert s.recover_overdue('derivatives-daily.yml',status,tmp_path,now=now)['state']=='dispatched'
    assert s.recover_overdue('derivatives-daily.yml',status,tmp_path,now=now)['state']=='already_requested'
    assert calls==[['gh','workflow','run','derivatives-daily.yml','--repo',s.REPO,'--ref','main']]
    def timeout(*a,**k):raise s.subprocess.TimeoutExpired('gh',25)
    monkeypatch.setattr(s.subprocess,'run',timeout)
    next_day=datetime(2026,10,31,14,tzinfo=timezone.utc)
    assert s.recover_overdue('derivatives-daily.yml',health([],next_day),tmp_path,now=next_day)['state']=='dispatch_unconfirmed'
    assert s.recover_overdue('derivatives-daily.yml',health([],next_day),tmp_path,now=next_day)['state']=='already_requested'


def test_recovery_never_dispatches_unknown_failed_active_or_actions_runs(tmp_path,monkeypatch):
    from automation.derivatives import schedule_health as s
    now=datetime(2026,10,30,14,tzinfo=timezone.utc)
    monkeypatch.delenv('GITHUB_ACTIONS',raising=False)
    monkeypatch.setattr(s.shutil,'which',lambda _: 'gh')
    def forbidden(*a,**k):raise AssertionError('Unexpected dispatch')
    monkeypatch.setattr(s.subprocess,'run',forbidden)
    for state in ['unknown','failed','running','degraded','ok']:
        assert s.recover_overdue('derivatives-daily.yml',{'state':state},tmp_path,now=now)['state']=='not_overdue'
    assert s.recover_overdue('derivatives-daily.yml',health([],now),tmp_path,now=now,busy=True)['state']=='collector_busy_or_unknown'
    monkeypatch.setenv('GITHUB_ACTIONS','true')
    assert s.recover_overdue('derivatives-daily.yml',health([],now),tmp_path,now=now)['state']=='disabled_in_actions'
    assert list(tmp_path.iterdir())==[]


def test_main_does_not_recover_when_other_collector_query_is_unknown(tmp_path,monkeypatch,capsys):
    from automation.derivatives import schedule_health as s
    monkeypatch.delenv('GITHUB_ACTIONS',raising=False)
    monkeypatch.setattr('sys.argv',['schedule_health.py','--recover-overdue','--recovery-dir',str(tmp_path)])
    def histories(name):
        if name=='warrant-branches-daily.yml':raise s.QueryError('rate_limited',403)
        return []
    monkeypatch.setattr(s,'runs',histories)
    assert s.main()==1
    import json
    result=json.loads(capsys.readouterr().out)
    assert result['derivatives-daily.yml']['recovery']['state']=='collector_busy_or_unknown'
    assert result['warrant-branches-daily.yml']['reason']=='rate_limited'
    assert list(tmp_path.iterdir())==[]
