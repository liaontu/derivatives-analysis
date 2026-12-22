"""The overnight timer is independent from market and branch recovery windows."""
import json
from datetime import datetime,timedelta
import pytest
from automation.derivatives import cloud_recovery as clock

NOW=datetime(2026,12,23,3,47,tzinfo=clock.TAIPEI)
DAY='2026-12-22'
OLD={'date':'2026-12-21','status':'retained','attempt':{'pendingIssuers':['9800']}}
def result(history=(),dates=(DAY,),receipt=OLD,now=NOW):
    return clock.quote_decision(now,history,set(dates),receipt)


def test_overnight_only_for_yesterdays_close():
    assert result()=='dispatch'
    assert result(dates=['2026-12-21'])=='no_aligned_catalogue'
    assert result(dates=['2026-12-21',DAY])=='no_aligned_catalogue'
    assert result(receipt={'date':DAY,'status':'ok'})=='already_published'
    assert result(receipt={'date':'2026-12-23','status':'partial'})=='already_published'


@pytest.mark.parametrize('hour,offset',[(2,0),(8,0),(3,4),(3,5)])
def test_late_clock_or_closed_weekend(hour,offset):
    assert result(now=NOW.replace(hour=hour)+timedelta(days=offset))=='outside_window'


def test_duplicate_and_running_are_suppressed():
    assert result([dict(status='in_progress')])=='already_running'
    assert result([dict(status='completed',created_at='2026-12-22T16:01:00Z')])=='already_attempted'
    assert result([dict(status='completed',created_at='2026-12-22T15:59:00Z',
                        updated_at='2026-12-22T18:01:00Z')])=='recent_attempt'


@pytest.mark.parametrize('status',[401,403,429])
def test_no_retry_on_refusal(status):
    assert result(receipt={**OLD,'attempt':{'errors':[{'error':f'HTTP Error {status}: unavailable'}]}})=='source_refused'


def test_dry_run_and_real_dispatch_are_isolated(monkeypatch,tmp_path):
    (tmp_path/'warrants.json').write_text(json.dumps({'rows':[{'date':DAY}]}))
    (tmp_path/'warrant-liquidity.json').write_text(json.dumps(OLD))
    calls=[]
    monkeypatch.setattr(clock,'read_api',lambda _:dict(workflow_runs=[]))
    monkeypatch.setattr(clock.subprocess,'run',lambda cmd,**kw:calls.append(cmd))
    monkeypatch.setenv('RECOVERY_DRY_RUN','true')
    clock.overnight(NOW,tmp_path)
    assert calls==[]
    monkeypatch.setenv('RECOVERY_DRY_RUN','false')
    clock.overnight(NOW,tmp_path)
    assert calls==[['gh','workflow','run','warrant-liquidity.yml','--repo',clock.REPO,'--ref','main']]
