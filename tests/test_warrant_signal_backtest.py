from copy import deepcopy
import pytest
from automation.derivatives.warrant_signal_backtest import (
    RULES, SIGNAL_RULES, capture_event, representatives, evaluate, aggregate, stats, update_prices,
    point_key, update, read, save, qualifies, prepare_version, VERSION, LEGACY_VERSION, LEGACY_SIGNAL_RULES,
)
from automation.derivatives.trading_calendar import default_calendar

CAL = default_calendar()


def event(day='2026-11-02',kind='call-up',net=200,branch='8888'):
    hint={'kind':kind,'branchCode':branch,'branchName':'測試分點','a':'123456','aNet':net,'streak':3}
    rows={(day,'123456'):{'date':day,'code':'123456','name':'測試購01','market':'TWSE','cp':'C','underlying':'2330',
                         'termsDate':day,'strike':100,'ratio':.1,'expiry':'2027-01-31','lastTrade':'2027-01-29','style':'歐式'}}
    return capture_event(day,{'code':'2330','name':'台積電'},hint,rows,{},'2026-11-30T01:00:00+00:00',
                         {'activationAsOf':'2026-11-30'},CAL,{})


def ledger(e):
    t={'strike':100,'ratio':.1,'expiry':'2027-01-31'}
    return {'spots':{'2330':{'2026-11-03':{'price':100},'2026-11-04':{'price':110}}},
            'warrants':{point_key('2330',e['legs'][0]):{'2026-11-03':{'price':1,'volume':200,'terms':t},
                                                      '2026-11-04':{'price':1.2,'volume':200,'terms':t}}},'revisions':[]}


def test_historical_or_late_signals_never_become_forward_samples():
    e=event()
    assert e['mode']=='research'
    kwargs=[{'code':'2330','name':'台積電'},e['hint'],{},{}]
    forward=capture_event('2026-11-09',*kwargs,'2026-11-09T13:00:00+00:00',{'activationAsOf':'2026-11-06'},CAL,{})
    late=capture_event('2026-11-09',*kwargs,'2026-11-10T02:00:00+00:00',{'activationAsOf':'2026-11-06'},CAL,{})
    assert forward['mode']=='forward' and late['mode']=='research'
    assert not qualifies({'aNet':200,'b':'12345T','bNet':99})
    assert qualifies({'aNet':-100,'b':'12345T','bNet':100})


def test_representatives_remove_same_day_branches_and_cross_direction_repeats_before_outcomes():
    first=event(net=200);small=event(net=100,branch='9999')
    repeat=event('2026-11-03',kind='call-down',net=10000)
    boundary=event('2026-11-17');after=event('2026-11-18')
    selected=representatives([repeat,small,after,boundary,first],CAL)
    assert selected[first['id']] is None and selected[after['id']] is None
    assert all(selected[e['id']]==first['id'] for e in [small,repeat,boundary])


def test_stock_is_evaluated_independently_when_warrant_does_not_trade():
    e=event();prices=ledger(e)
    prices['warrants'][point_key('2330',e['legs'][0])]['2026-11-04'].update(price=0,volume=0)
    out=evaluate(e,prices,'2026-11-06',CAL)
    first=out['results'][0]
    assert out['baselineDate']=='2026-11-03' and first['date']=='2026-11-04'
    assert first['stock']['pct']==pytest.approx(10)
    assert first['legs']['a']['pct'] is None and first['legs']['a']['status']=='no-trade-target'


def test_future_prices_never_leak_into_waiting_outcomes():
    e=event();out=evaluate(e,ledger(e),'2026-11-03',CAL)
    first=out['results'][0]
    assert first['stock']['pct'] is first['stock']['targetPrice'] is None
    assert first['legs']['a']['pct'] is first['legs']['a']['targetPrice'] is None
    assert first['legs']['a']['basePrice']==1


def test_missing_base_does_not_shift_and_expiry_is_not_zero():
    e=event();prices=ledger(e);p=prices['warrants'][point_key('2330',e['legs'][0])]
    p.pop('2026-11-03')
    first=evaluate(e,prices,'2026-11-06',CAL)['results'][0]
    assert first['legs']['a']['status']=='missing-base' and first['stock']['pct']==pytest.approx(10)
    e['legs'][0]['lastTrade']='2026-11-03'
    first=evaluate(e,prices,'2026-11-06',CAL)['results'][0]
    assert first['legs']['a']['status']=='expired' and first['legs']['a']['pct'] is None


def test_known_terms_changes_are_excluded_and_unknown_terms_remain_disclosed():
    e=event();prices=ledger(e);p=prices['warrants'][point_key('2330',e['legs'][0])]
    p['2026-11-04']['terms']=dict(p['2026-11-04']['terms'],ratio=.2)
    assert evaluate(e,prices,'2026-11-06',CAL)['results'][0]['legs']['a']['status']=='adjusted'
    p['2026-11-04']['terms']=None
    out=evaluate(e,prices,'2026-11-06',CAL);out['representative']=True
    r=out['results'][0]['legs']['a']
    assert r['pct']==pytest.approx(20) and r['termsStatus']=='unknown'
    s=next(s for s in aggregate([out],'2026-11-06') if s['group']=='call-up' and s['mode']=='research' and s['horizon']==1)
    assert s['metrics']['a']['unknownTerms']==1 and not s['enough']


def test_required_price_archive_survives_rolling_history_expiry_and_code_reuse():
    e=event();prices=ledger(e)
    histories={'2330':{'quotes':{'123456':{'name':'別的權證','market':'TWSE','cp':'C','rows':[['2026-11-04',999,100]]}},'underlyingPrices':[]}}
    update_prices([e],histories,{},prices,'2026-11-06',CAL)
    assert evaluate(e,prices,'2026-11-06',CAL)['results'][0]['legs']['a']['pct']==pytest.approx(20)


def test_official_dated_cache_repairs_missing_history_and_is_retained_without_cache():
    e=event();prices=ledger(e);l=e['legs'][0]
    history={'2330':{'quotes':{l['code']:{'name':l['name'],'market':l['market'],'cp':l['cp'],'rows':[['2026-11-04',None,None]]}},'underlyingPrices':[]}}
    row={'date':'2026-11-04','underlying':'2330','name':l['name'],'market':l['market'],'cp':l['cp'],'price':2,'volume':100,'termsDate':None,'priceSource':'dated-official'}
    update_prices([e],history,{('2026-11-04',l['code']):row},prices,'2026-11-06',CAL)
    update_prices([e],history,{},prices,'2026-11-06',CAL)
    assert evaluate(e,prices,'2026-11-06',CAL)['results'][0]['legs']['a']['pct']==100


def test_zero_changes_count_as_valid_not_positive_and_sample_gate_requires_dates():
    assert stats([None,0,-10,10])=={'n':3,'positive':1,'median':0,'mean':0,'p25':-5,'p75':5}
    e=event();out=evaluate(e,ledger(e),'2026-11-06',CAL);out['representative']=True
    many=[deepcopy(out) for n in range(40)]
    s=next(s for s in aggregate(many,'2026-11-06') if s['group']=='call-up' and s['mode']=='research' and s['horizon']==1)
    assert s['usable']==40 and s['dates']==1 and not s['enough']


def test_rotation_gap_uses_paired_legs_and_both_sides_never_become_portfolio_profit():
    e=event();e['hint']['kind']='roll';e['group']='roll-C'
    a=e['legs'][0];a['net']=-4000
    b={**a,'key':'b','code':'123457','name':'測試新購','net':2000};e['legs'].append(b)
    prices=ledger(e);prices['warrants'][point_key('2330',b)]={
        '2026-11-03':{'price':2,'volume':100},'2026-11-04':{'price':1,'volume':100}}
    r=evaluate(e,prices,'2026-11-06',CAL)['results'][0]
    assert r['rollGap']==pytest.approx(-70)
    prices['warrants'][point_key('2330',a)]['2026-11-03']['volume']=0
    assert evaluate(e,prices,'2026-11-06',CAL)['results'][0]['rollGap'] is None
    e['hint']['kind']='both';e['group']='both'
    assert evaluate(e,prices,'2026-11-06',CAL)['results'][0]['rollGap'] is None


def test_unverified_calendar_does_not_invent_future_dates_or_returns():
    e=event();e['signalDate']='2099-12-30'
    result=evaluate(e,ledger(e),'2099-12-31',CAL)
    assert result['baselineDate'] is None
    assert all(r['date'] is None and r['stock']['status']=='calendar' for r in result['results'])


def test_repeat_run_preserves_first_signal_and_marks_source_revisions(tmp_path):
    e=event();folder=tmp_path/'warrant-relationship'
    save(folder/'index.json',{'status':'ok','end':'2026-11-06','rules':SIGNAL_RULES})
    save(folder/'sources.json',{'days':{e['signalDate']:{'sources':[]}}})
    stock={'code':'2330','name':'台積電','days':[{'date':e['signalDate'],'spot':99,'hints':[e['hint']],'signalRules':SIGNAL_RULES}]}
    save(folder/'stocks/2330.json',stock)
    save(tmp_path/'warrant-history/2330.json',{'quotes':{'123456':{'name':'測試購01','cp':'C','market':'TWSE','rows':[['2026-11-02',1,100],['2026-11-03',1,100],['2026-11-04',1.2,100]]}},'underlyingPrices':[['2026-11-03',100],['2026-11-04',110]]})
    first=update(tmp_path,now='2026-11-07T01:00:00+00:00')
    before=(tmp_path/'warrant-signal-backtest/cohort.json').read_bytes()
    assert update(tmp_path,now='2026-11-07T02:00:00+00:00')==first
    stock['days'][0]['hints'][0]['aNet']=300;save(folder/'stocks/2330.json',stock)
    revised=update(tmp_path,now='2026-11-07T03:00:00+00:00')
    assert revised['items'][0]['evidenceState']=='changed'
    assert (tmp_path/'warrant-signal-backtest/cohort.json').read_bytes()==before
    assert revised['items'][0]['hint']['aNet']==200


def test_known_version_migration_freezes_every_old_byte_and_restarts_sample_clock(tmp_path):
    import hashlib
    old={'rules':{**RULES,'version':LEGACY_VERSION},'signalRules':LEGACY_SIGNAL_RULES,
         'activatedAt':'2026-11-01T01:00:00+00:00','activationAsOf':'2026-10-30','items':[event()]}
    save(tmp_path/'cohort.json',old)
    save(tmp_path/'prices.json',ledger(event()))
    save(tmp_path/'outcomes.json',{'asOf':'2026-11-06','status':'retained','items':[{'legacy':True}]})
    before={n:(tmp_path/n).read_bytes() for n in ('cohort.json','prices.json','outcomes.json')}
    new,prices,versions=prepare_version(tmp_path,'2026-11-07T12:00:00+00:00','2026-11-06')
    assert new['items']==[] and new['rules']['version']==VERSION
    assert new['activationAsOf']=='2026-11-06' and new['activatedAt']=='2026-11-07T12:00:00+00:00'
    assert prices==ledger(event()) and new['seedPriceVersion']==LEGACY_VERSION
    archive=tmp_path/'versions'/LEGACY_VERSION
    assert all((archive/n).read_bytes()==raw for n,raw in before.items())
    assert versions['archived'][0]['sha256']=={n:hashlib.sha256(b).hexdigest() for n,b in before.items()}
    # An interrupted run may leave a new error notice on the flat old outcome.
    save(tmp_path/'outcomes.json',{'asOf':'2026-11-06','status':'retained','items':[{'legacy':True}],'error':'retry'})
    retry,_,_=prepare_version(tmp_path,'2026-11-07T12:01:00+00:00','2026-11-06')
    assert retry['items']==[] and (archive/'outcomes.json').read_bytes()==before['outcomes.json']
    save(tmp_path/'cohort.json',new);save(tmp_path/'versions.json',versions)
    again,_,registry=prepare_version(tmp_path,'2026-11-08T12:00:00+00:00','2026-11-09')
    assert again==new and len(registry['archived'])==1
    assert all((archive/n).read_bytes()==raw for n,raw in before.items())
    (tmp_path/'versions.json').unlink()
    _,_,recovered=prepare_version(tmp_path,'2026-11-08T12:00:00+00:00','2026-11-09')
    assert len(recovered['archived'])==1


def test_unknown_rule_change_or_existing_archive_conflict_never_overwrites_evidence(tmp_path):
    old={'rules':{**RULES,'version':LEGACY_VERSION},'signalRules':LEGACY_SIGNAL_RULES,
         'activatedAt':'2026-11-01T01:00:00+00:00','activationAsOf':'2026-10-30','items':[]}
    save(tmp_path/'cohort.json',{**old,'rules':{**old['rules'],'minNetLots':1}})
    with pytest.raises(ValueError,match='遷移內容不符'):
        prepare_version(tmp_path,'2026-11-07T12:00:00+00:00','2026-11-06')
    assert not (tmp_path/'versions').exists()
    save(tmp_path/'cohort.json',old);save(tmp_path/'prices.json',{});save(tmp_path/'outcomes.json',{})
    save(tmp_path/'versions'/LEGACY_VERSION/'outcomes.json',{'immutable':True})
    with pytest.raises(ValueError,match='拒絕覆寫'):
        prepare_version(tmp_path,'2026-11-07T12:00:00+00:00','2026-11-06')
    assert read(tmp_path/'cohort.json')==old


def test_each_day_must_match_the_current_source_rule_not_just_the_index(tmp_path):
    e=event();folder=tmp_path/'warrant-relationship'
    save(folder/'index.json',{'status':'ok','end':'2026-11-06','rules':SIGNAL_RULES})
    save(folder/'sources.json',{'days':{}})
    save(folder/'stocks/2330.json',{'code':'2330','name':'台積電','days':[
        {'date':e['signalDate'],'spot':99,'hints':[e['hint']]},
        {'date':'2026-11-03','spot':99,'hints':[e['hint']],'signalRules':LEGACY_SIGNAL_RULES}]})
    result=update(tmp_path,now='2026-11-07T12:00:00+00:00')
    assert result['items']==[] and result['sourceCoverage']=={'eligibleRecords':0,'excludedRecords':2,'excludedHints':2}
    save(folder/'index.json',{'status':'ok','end':'2026-11-06','rules':{**SIGNAL_RULES,'issuerPolicy':'unknown-policy'}})
    with pytest.raises(ValueError,match='來源線索規則已改變'):
        update(tmp_path)
