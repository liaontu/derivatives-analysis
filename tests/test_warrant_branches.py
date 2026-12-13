from datetime import date
from urllib.error import HTTPError, URLError
import pytest
from automation.derivatives import warrant_branches as w


def fixture(code='081105', day='2026/10/22', buy='10', sell='3', net='7', branch='0039003800310042'):
    return f'''<title>主力買賣超-{code}</title><h1>測試權證({code}) 券商分點</h1>
    單位：張 最後更新日：{day}<table><tr><td>買超券商</td><td>賣超券商</td></tr>
    <tr><td><a href="/z/zc/zco/zco0/zco0.djhtm?a={code}&amp;b={branch}">測試-竹北</a></td>
    <td>{buy}</td><td>{sell}</td><td>{net}</td><td>70%</td>
    <td><a href="/z/zc/zco/zco0/zco0.djhtm?a={code}&amp;b=9824">測試-向上</a></td>
    <td>0</td><td>7</td><td>7</td><td>70%</td></tr></table>'''


def quote(code='081105', **kwargs):
    return dict(code=code, name='測試權證', market='TWSE', cp='C', date='2026-10-22', volume=12,
                expiry='2027-01-01', **kwargs)


def empty_fixture(code='081105', day='2026/10/22'):
    return (f'<h1>測試權證({code}) 券商分點</h1>單位：張 最後更新日：{day}'
            f'買超券商 賣超券商 查無(測試權證{code})券商分點-進出明細')


def test_explicit_empty_rankings_require_same_day_official_zero_and_keep_history():
    now, today = '2026-10-24T10:00:00+00:00', date(2026, 10, 24)
    old = w.update_warrant(quote(), None, fixture(), now, today)
    q = {**quote(), 'date': '2026-10-23', 'volume': 0}
    result = w.update_warrant(q, old, empty_fixture(day='2026/10/23'), now, today)
    day = result['history'][0]
    assert result['status'] == 'ok' and result['rankingState'] == 'no_trade'
    assert day['rows'] == [] and day['quoteVolume'] == 0
    assert all(day[k] is None for k in ['buyTotal', 'sellTotal', 'buyGap', 'sellGap'])
    assert day['noTradeEvidence']['date'] == '2026-10-23'
    assert result['history'][1] == old['history'][0]
    assert result['completeBranchCoverage'] is result['missingBranchMeansZero'] is False
    traded = w.update_warrant({**q, 'volume': 12}, result, fixture(day='2026/10/23'), now, today)
    assert 'rankingState' not in traded and len(traded['history'][0]['rows']) == 2


@pytest.mark.parametrize('change', [dict(volume=None), dict(volume=1), dict(volume=False),
                                   dict(volume='0'), dict(date='2026-10-21'), dict(market='UNKNOWN')])
def test_empty_source_is_not_proof_of_zero_without_matching_official_quote(change):
    with pytest.raises(ValueError, match='same-day official zero'):
        w.update_warrant({**quote(), 'volume': 0, **change}, None, empty_fixture(),
                         '2026-10-24T10:00:00+00:00', date(2026, 10, 24))


@pytest.mark.parametrize('html', [empty_fixture().replace('查無', '尚無'),
                                 empty_fixture().replace('測試權證081105', '測試權證030001')])
def test_blank_or_other_security_empty_page_never_becomes_zero(html):
    with pytest.raises(ValueError):
        w.parse_page(html, '081105')


def test_verified_no_trade_clears_pending_failure_and_is_labeled_in_index(tmp_path):
    w.save(tmp_path/'warrants.json', {'rows': [{**quote(), 'volume': 0}, quote('030001')]})
    w.save(tmp_path/'warrant-branches.json', {'items': [], 'progress': {
        'remaining': ['081105'], 'failures': {'081105': {'count': 3, 'retryAfter': '2026-10-23T10:00:00+00:00'}}}})
    fetch = lambda url: 'User-agent: *\nAllow: /' if url.endswith('/robots.txt') else empty_fixture()
    assert w.collect(tmp_path, {'topCount': 0, 'watchlist': ['081105']}, fetch,
                     '2026-10-24T10:00:00+00:00', 0, lambda _: None) == []
    ix = w.read(tmp_path/'warrant-branches.json')
    assert ix['status'] == 'ok' and 'progress' not in ix
    assert ix['items'][0]['rankingState'] == 'no_trade' and ix['items'][0]['count'] == 0


def test_valid_empty_page_waits_one_hour_and_resumes_without_day_long_lock(tmp_path):
    w.save(tmp_path/'warrants.json', {'rows': [quote()]})
    calls = []
    def fetch(url):
        if url.endswith('/robots.txt'):
            return 'User-agent: *\nAllow: /'
        calls.append(url)
        return empty_fixture() if len(calls) <= 3 else fixture()
    config = {'topCount': 1, 'watchlist': []}
    for clock in ('10:00', '10:30', '11:00', '12:00'):
        assert w.collect(tmp_path, config, fetch, f'2026-10-24T{clock}:00+00:00', 0, lambda _: None) == ['081105']
    failure = w.read(tmp_path/'warrant-branches.json')['progress']['failures']['081105']
    assert len(calls) == 3 and failure['failureType'] == 'AwaitingRankings'
    assert failure['retryAfter'] == '2026-10-24T13:00:00+00:00'
    assert w.collect(tmp_path, config, fetch, '2026-10-24T13:00:00+00:00', 0, lambda _: None) == []
    assert len(calls) == 4


def test_parse_warrant_rankings_and_hex_branch_ids_without_executing_scripts():
    result = w.parse_page(fixture() + '<script>throw new Error("do not run")</script>', '081105')
    assert result['date'] == '2026-10-22'
    assert result['completeBranchCoverage'] is False
    assert result['missingBranchMeansZero'] is False
    assert result['rows'][0]['branchCode'] == '981B'
    assert [r['net'] for r in result['rows']] == [7, -7]


@pytest.mark.parametrize('html', [fixture(net='9'), fixture(buy='--'), fixture(day='2026/99/99'),
                                 fixture().replace('單位：張', '單位：股'), fixture(branch='9824'),
                                 fixture().replace('<td>70%</td>', ''), '<html>login required</html>'])
def test_invalid_changed_pages_fail_closed(html):
    with pytest.raises(ValueError):
        w.parse_page(html, '081105')


def test_reject_stock_and_wrong_warrant_response():
    with pytest.raises(ValueError):
        w.source_url('2330')
    with pytest.raises(ValueError):
        w.parse_page(fixture('077336'), '081105')


def test_source_rounded_zero_and_one_lot_difference_are_preserved():
    row = w.parse_page(fixture(buy='1', sell='1', net='0'), '081105')['rows'][0]
    assert row['side'] == 'buy' and row['net'] == 0
    row = w.parse_page(fixture(net='8'), '081105')['rows'][0]
    assert row['net'] == 8 and row['displayRoundingDifference'] == -1


def test_selection_requires_official_warrant_catalog_and_keeps_fixed_union():
    a = quote()
    b = {**quote('077336'), 'volume': 20}
    stale = {**quote('030002'), 'date': '2026-10-01', 'volume': 999}
    expired = {**quote('030003'), 'expiry': '2026-10-01', 'volume': 999}
    stopped = {**quote('030004'), 'lastTrade': '2026-10-20', 'volume': 999}
    stock = {**quote('2330'), 'volume': 9999}
    config = {'topCount': 1, 'watchlist': ['081105', '077336', '030003']}
    selected, issues = w.select_warrants([a, b, stale, expired, stopped, stock], config, date(2026, 10, 24))
    assert [r['code'] for r in selected] == ['077336', '081105']
    assert issues[0]['code'] == '030003'
    with pytest.raises(ValueError):
        w.select_warrants([a], {'topCount': 1000, 'watchlist': []}, date(2026, 10, 24))


def test_date_regression_and_comparison_only_on_same_date():
    now, today = '2026-10-24T10:00:00+00:00', date(2026, 10, 24)
    payload = w.update_warrant(quote(), None, fixture(), now, today)
    d = payload['history'][0]
    assert (d['buyTotal'], d['sellTotal'], d['buyGap'], d['sellGap']) == (10, 10, 2, 2)
    revised = w.update_warrant(quote(), payload, fixture(buy='11', sell='4'), now, today)
    assert len(revised['history']) == 1
    assert revised['history'][0]['buyTotal'] == 11
    with pytest.raises(ValueError, match='date'):
        w.update_warrant(quote(), revised, fixture(day='2026/10/21'), now, today)
    mismatch = w.update_warrant({**quote(), 'date': '2026-10-21'}, None, fixture(), now, today)
    assert mismatch['history'][0]['quoteVolume'] is None
    assert mismatch['history'][0]['buyGap'] is None


def test_partial_outage_retains_last_good_rows_and_dates(tmp_path):
    now = '2026-10-24T10:00:00+00:00'
    w.save(tmp_path / 'warrants.json', {'rows': [quote(), quote('077336')]})
    old = w.update_warrant(quote(), None, fixture(), 'old', date(2026, 10, 24))
    w.save(tmp_path / 'warrant-branches/081105.json', old)
    def fetch(url):
        if url.endswith('/robots.txt'):
            raise HTTPError(url, 404, 'not found', {}, None)
        if '081105' in url:
            raise ValueError('outage')
        return fixture('077336')
    assert w.collect(tmp_path, {'topCount': 2, 'watchlist': []}, fetch, now, 0, lambda _: None) == ['081105']
    actual = w.read(tmp_path / 'warrant-branches/081105.json')
    assert actual['history'] == old['history']
    assert actual['fetchedAt'] == 'old' and actual['date'] == '2026-10-22'
    assert actual['status'] == 'retained' and 'checkedAt' not in actual
    index = w.read(tmp_path / 'warrant-branches.json')
    assert index['status'] == 'partial' and index['updatedAt'] == now and 'checkedAt' not in index


def test_policy_disallow_makes_no_warrant_request(tmp_path):
    w.save(tmp_path / 'warrants.json', {'rows': [quote()]})
    urls = []
    def fetch(url):
        urls.append(url)
        return 'User-agent: *\nDisallow: /'
    assert w.collect(tmp_path, {'topCount': 1, 'watchlist': []}, fetch, '2026-10-24T10:00:00+00:00', 0, lambda _: None) == ['081105']
    assert urls == [w.ORIGIN + '/robots.txt']
    assert w.read(tmp_path / 'warrant-branches/081105.json')['status'] == 'unavailable'


def test_unchanged_rankings_leave_published_files_byte_identical(tmp_path):
    w.save(tmp_path / 'warrants.json', {'rows': [quote()]})
    def fetch(url):
        if url.endswith('/robots.txt'):
            raise HTTPError(url, 404, 'not found', {}, None)
        return fixture()
    def snapshot():
        return {p.relative_to(tmp_path).as_posix(): p.read_bytes() for p in tmp_path.rglob('*') if p.is_file()}
    config = {'topCount': 1, 'watchlist': []}
    assert w.collect(tmp_path, config, fetch, '2026-10-24T10:00:00+00:00', 0, lambda _: None) == []
    first = snapshot()
    assert w.collect(tmp_path, config, fetch, '2026-10-24T12:00:00+00:00', 0, lambda _: None) == []
    assert snapshot() == first
    index = w.read(tmp_path / 'warrant-branches.json')
    assert index['updatedAt'] == '2026-10-24T10:00:00+00:00' and 'checkedAt' not in index
    assert w.read(tmp_path / 'warrant-branches/081105.json')['fetchedAt'] == '2026-10-24T10:00:00+00:00'


def test_budget_continuation_skips_completed_and_stops_on_source_rejection(tmp_path):
    w.save(tmp_path / 'warrants.json', {'rows': [quote('030001'), quote('030002')]})
    calls, ticks = [], iter([0, 0, 90])
    def fetch(url):
        if url.endswith('/robots.txt'):
            return 'User-agent: *\nAllow: /'
        code = url.split('zco_')[1].split('_')[0]; calls.append(code)
        return fixture(code)
    config = {'topCount': 2, 'watchlist': []}
    assert w.collect(tmp_path, config, fetch, '2026-10-24T10:00:00+00:00', 0, lambda _: None,
                     budget_seconds=100, clock=lambda: next(ticks)) == ['030002']
    assert calls == ['030001']
    calls.clear()
    assert not w.collect(tmp_path, config, fetch, '2026-10-24T11:00:00+00:00', 0, lambda _: None)
    assert calls == ['030002']
    assert 'progress' not in w.read(tmp_path / 'warrant-branches.json')
    calls.clear()
    def denied(url):
        if url.endswith('/robots.txt'): return 'User-agent: *\nAllow: /'
        calls.append(url); raise HTTPError(url, 429, 'rate limited', {}, None)
    assert len(w.collect(tmp_path, config, denied, '2026-10-24T12:00:00+00:00', 0, lambda _: None)) == 2
    assert len(calls) == 1


def test_transient_connection_retry_is_bounded_and_can_recover():
    calls, waits = [], []
    def fetch(url):
        calls.append(url)
        if len(calls) == 1:
            raise URLError('temporary connection failure')
        return fixture()
    assert w.fetch_with_retry('test', fetch, waits.append, 2) == fixture()
    assert len(calls) == 2 and waits == [3]
    calls.clear()
    def outage(url):
        calls.append(url)
        raise TimeoutError()
    with pytest.raises(TimeoutError):
        w.fetch_with_retry('test', outage, waits.append, 2)
    assert len(calls) == 2


def test_no_retry_on_access_rejection_or_changed_data():
    calls = []
    def denied(url):
        calls.append(url)
        raise HTTPError(url, 403, 'forbidden', {}, None)
    with pytest.raises(HTTPError):
        w.fetch_with_retry('test', denied, lambda _: None, 2)
    assert len(calls) == 1
    def changed(url):
        raise ValueError('schema changed')
    with pytest.raises(ValueError):
        w.fetch_with_retry('test', changed, lambda _: None, 2)


def test_cross_day_backlog_survives_volume_reranking_with_bounded_hot_quota(tmp_path):
    config={'topCount':2,'watchlist':[]}
    w.save(tmp_path/'warrants.json',{'rows':[quote('030001'),quote('030002')]})
    ticks=iter([0,0,90]);calls=[]
    def fetch(url):
        if url.endswith('/robots.txt'):return 'User-agent: *\nAllow: /'
        code=url.split('zco_')[1].split('_')[0];calls.append(code)
        return fixture(code,day='2026/10/22')
    assert w.collect(tmp_path,config,fetch,'2026-10-22T12:00:00+00:00',0,lambda _:None,budget_seconds=100,clock=lambda:next(ticks))==['030002']
    # Yesterday's unfinished 030002 is below today's top two but still receives a turn.
    quotes=[{**quote(c),'date':'2026-10-23','volume':v} for c,v in [('030003',100),('030004',90),('030002',1)]]
    w.save(tmp_path/'warrants.json',{'rows':quotes});calls.clear()
    assert not w.collect(tmp_path,config,fetch,'2026-10-23T12:00:00+00:00',0,lambda _:None)
    assert calls==['030002','030003'] and len(calls)==config['topCount']


def test_expired_backlog_is_removed():
    today=date(2026,10,24);config={'topCount':2,'watchlist':[]}
    catalog=[quote('030001'),quote('030002'),{**quote('030003'),'lastTrade':'2026-10-23'}]
    selected,_,pending=w.continuation_plan(catalog,config,today,{'remaining':['030003','030002']},'2026-10-24T12:00:00+00:00')
    assert pending==['030002'] and selected[0]['code']=='030002'


def test_previous_date_success_is_refetched_when_continuing_next_day(tmp_path):
    config={'topCount':2,'watchlist':[]}; calls=[]; source_day=['2026/10/22']
    w.save(tmp_path/'warrants.json',{'rows':[quote('030001'),quote('030002')]})
    def fetch(url):
        if url.endswith('/robots.txt'):return 'User-agent: *\nAllow: /'
        code=url.split('zco_')[1].split('_')[0];calls.append(code)
        return fixture(code,day=source_day[0])
    ticks=iter([0,0,90])
    assert w.collect(tmp_path,config,fetch,'2026-10-22T12:00:00+00:00',0,lambda _:None,budget_seconds=100,clock=lambda:next(ticks))==['030002']
    calls.clear();source_day[0]='2026/10/23'
    w.save(tmp_path/'warrants.json',{'rows':[{**quote(c),'date':'2026-10-23'} for c in ['030001','030002']]})
    assert not w.collect(tmp_path,config,fetch,'2026-10-23T12:00:00+00:00',0,lambda _:None)
    assert calls==['030002','030001']
    assert w.read(tmp_path/'warrant-branches/030001.json')['date']=='2026-10-23'


def test_repeated_failure_cools_down_without_more_source_requests(tmp_path):
    w.save(tmp_path/'warrants.json',{'rows':[quote()]});calls=[]
    def fetch(url):
        if url.endswith('/robots.txt'):return 'User-agent: *\nAllow: /'
        calls.append(url);raise ValueError('schema failure')
    for hour in (10,11,12,13):
        assert w.collect(tmp_path,{'topCount':1,'watchlist':[]},fetch,f'2026-10-24T{hour}:00:00+00:00',0,lambda _:None)==['081105']
    assert len(calls)==3
    assert w.read(tmp_path/'warrant-branches.json')['progress']['failures']['081105']['count']==3


def test_stale_catalog_preserves_backlog_without_network_and_resumes_when_refreshed(tmp_path):
    config={'topCount':1,'watchlist':[]};calls=[]
    w.save(tmp_path/'warrants.json',{'rows':[quote()]})
    progress={'remaining':['081105'],'completedFor':{}}
    w.save(tmp_path/'warrant-branches.json',{'items':[{'code':'081105'}],'progress':progress})
    def fetch(url):
        calls.append(url)
        return 'User-agent: *\nAllow: /' if url.endswith('/robots.txt') else fixture(day='2026/11/02')
    assert w.collect(tmp_path,config,fetch,'2026-11-02T12:00:00+00:00',0,lambda _:None)==['catalog_or_policy']
    assert not calls
    saved=w.read(tmp_path/'warrant-branches.json')
    assert saved['progress']==progress and saved['status']=='retained'
    assert saved['collectionGate']=={'reason':'catalog_stale','catalogDate':'2026-10-22','maxAgeTradingDays':4}
    w.save(tmp_path/'warrants.json',{'rows':[{**quote(),'date':'2026-11-02'}]})
    assert not w.collect(tmp_path,config,fetch,'2026-11-02T13:00:00+00:00',0,lambda _:None)
    saved=w.read(tmp_path/'warrant-branches.json')
    assert saved['status']=='ok' and 'collectionGate' not in saved and 'progress' not in saved


def test_holiday_backlog_and_rankings_remain_valid_but_stale_watchlist_does_not_bypass_gate():
    config={'topCount':1,'watchlist':['030002']}
    catalog=[quote('030001'),{**quote('030002'),'date':'2026-10-01'}]
    selected,issues,pending=w.continuation_plan(catalog,config,date(2026,10,27),{'remaining':['030001']},'2026-10-27T12:00:00+00:00')
    assert [q['code'] for q in selected]==['030001'] and pending==['030001']
    assert issues[0]['code']=='030002'
    result=w.update_warrant({**quote(),'date':'2026-02-11'},None,fixture(day='2026/02/11'),'now',date(2026,2,23))
    assert result['date']=='2026-02-11'


def test_unknown_calendar_year_keeps_backlog_and_makes_no_ranking_request(tmp_path):
    w.save(tmp_path/'warrants.json',{'rows':[{**quote(),'date':'2027-01-04'}]})
    progress={'remaining':['081105']}
    w.save(tmp_path/'warrant-branches.json',{'items':[{'code':'081105'}],'progress':progress})
    def unexpected(_):raise AssertionError('must not fetch rankings')
    assert w.collect(tmp_path,{'topCount':1,'watchlist':[]},unexpected,'2027-01-04T12:00:00+00:00')==['catalog_or_policy']
    saved=w.read(tmp_path/'warrant-branches.json')
    assert saved['collectionGate']['reason']=='calendar_unavailable' and saved['progress']==progress


@pytest.mark.parametrize('quote_day',['2026-10-22','2026-10-27'])
def test_actions_outputs_drive_three_batches_without_refetching_completed(tmp_path, monkeypatch, quote_day):
    config={'topCount':3,'watchlist':[]}
    w.save(tmp_path/'config.json',config)
    w.save(tmp_path/'warrants.json',{'rows':[{**quote(c),'date':quote_day} for c in ['030001','030002','030003']]})
    calls=[]; original=w.collect
    clocks=iter([iter([0,0,90,90]),iter([0,0,90]),iter([0,0])])
    def fetch(url):
        if url.endswith('/robots.txt'):return 'User-agent: *\nAllow: /'
        code=url.split('zco_')[1].split('_')[0];calls.append(code);return fixture(code)
    def batch(output, config, **kwargs):
        ticks=next(clocks)
        return original(output,config,fetch,'2026-10-28T12:00:00+00:00',0,lambda _:None,
                        budget_seconds=kwargs['budget_seconds'],clock=lambda:next(ticks),
                        continuation=kwargs['continuation'])
    monkeypatch.setattr(w,'collect',batch)
    monkeypatch.setenv('GITHUB_OUTPUT',str(tmp_path/'actions-output'))
    monkeypatch.setenv('GITHUB_STEP_SUMMARY',str(tmp_path/'summary'))
    args=['--output',str(tmp_path),'--config',str(tmp_path/'config.json'),'--budget-seconds','100','--allow-budget-continuation']
    first_bytes=None
    # As in warrant-branches-daily.yml, every batch after the first is a continuation.
    for number,expected in enumerate(['true','true','false']):
        assert w.main(args+(['--continue-budget-batch'] if number else []))==0
        assert f'resume={expected}' in (tmp_path/'actions-output').read_text().splitlines()[-2:]
        if first_bytes is None:first_bytes=(tmp_path/'warrant-branches/030001.json').read_bytes()
        assert (tmp_path/'warrant-branches/030001.json').read_bytes()==first_bytes
    assert calls==['030001','030002','030003']
    assert w.read(tmp_path/'warrant-branches.json')['status']=='ok'
    assert 'progress' not in w.read(tmp_path/'warrant-branches.json')


def test_budget_with_no_progress_does_not_start_an_automatic_loop(tmp_path):
    w.save(tmp_path/'warrants.json',{'rows':[quote()]})
    def fetch(url):
        assert url.endswith('/robots.txt');return 'User-agent: *\nAllow: /'
    ticks=iter([0,90])
    assert w.collect(tmp_path,{'topCount':1,'watchlist':[]},fetch,'2026-10-28T12:00:00+00:00',0,lambda _:None,
                     budget_seconds=100,clock=lambda:next(ticks))
    assert w.batch_result(w.read(tmp_path/'warrant-branches.json'))=={'resume':False,'remaining':1,'state':'blocked'}


@pytest.mark.parametrize('status',[401,403,429])
def test_access_rejection_never_automatically_continues_even_after_progress(tmp_path,status):
    w.save(tmp_path/'warrants.json',{'rows':[quote(c) for c in ['030001','030002','030003']]})
    calls=[]
    def fetch(url):
        if url.endswith('/robots.txt'):return 'User-agent: *\nAllow: /'
        code=url.split('zco_')[1].split('_')[0];calls.append(code)
        if code=='030001':return fixture(code)
        raise HTTPError(url,status,'source rejection',{},None)
    assert w.collect(tmp_path,{'topCount':3,'watchlist':[]},fetch,'2026-10-28T12:00:00+00:00',0,lambda _:None)
    assert calls==['030001','030002']
    saved=w.read(tmp_path/'warrant-branches.json')
    assert saved['progress']['newlyCompleted']==1 and saved['progress']['pausedBySource']
    assert not w.batch_result(saved)['resume']


def test_mixed_schema_failure_continues_unattempted_items_without_retrying_failure(tmp_path):
    w.save(tmp_path/'warrants.json',{'rows':[quote(c) for c in ['030001','030002','030003']]})
    calls=[]
    def fetch(url):
        if url.endswith('/robots.txt'):return 'User-agent: *\nAllow: /'
        code=url.split('zco_')[1].split('_')[0]
        calls.append(code)
        if code=='030002':raise ValueError('changed source schema')
        return fixture(code)
    ticks=iter([0,0,0,90])
    w.collect(tmp_path,{'topCount':3,'watchlist':[]},fetch,'2026-10-28T12:00:00+00:00',0,lambda _:None,
              budget_seconds=100,clock=lambda:next(ticks))
    saved=w.read(tmp_path/'warrant-branches.json')
    assert saved['progress']['budgetDeferred']==['030003'] and saved['progress']['newlyCompleted']==1
    assert w.batch_result(saved)['resume']
    # A new runner skips both completed and failed items, attempts only the rest,
    # and reports the still-unavailable source instead of claiming full success.
    assert w.collect(tmp_path,{'topCount':3,'watchlist':[]},fetch,'2026-10-28T12:05:00+00:00',0,lambda _:None,
                     continuation=True)==['030002']
    saved=w.read(tmp_path/'warrant-branches.json')
    assert calls==['030001','030002','030003']
    assert saved['progress']['failures']['030002']['count']==1
    assert not w.batch_result(saved)['resume'] and saved['status']=='partial'
    assert w.read(tmp_path/'warrant-branches/030002.json')['error']=='來源暫不可用、日期異常或欄位改變'


def test_stale_gate_cannot_reuse_previous_budget_output():
    previous={'remaining':['030002'],'budgetDeferred':['030002'],'newlyCompleted':1}
    assert not w.batch_result({'status':'retained','progress':previous,'collectionGate':{'reason':'catalog_stale'}})['resume']


def test_cli_requires_explicit_continuation_and_preserves_failure_exit(tmp_path,monkeypatch):
    w.save(tmp_path/'config.json',{'topCount':1,'watchlist':[]})
    partial={'status':'partial','items':[],'progress':{'remaining':['030001'],'budgetDeferred':['030001'],'newlyCompleted':1}}
    w.save(tmp_path/'warrant-branches.json',partial)
    monkeypatch.setattr(w,'collect',lambda *a,**k:['030001'])
    monkeypatch.setenv('GITHUB_OUTPUT',str(tmp_path/'output'))
    monkeypatch.setenv('GITHUB_STEP_SUMMARY',str(tmp_path/'summary'))
    args=['--output',str(tmp_path),'--config',str(tmp_path/'config.json')]
    assert w.main(args)==1
    assert 'resume=false' in (tmp_path/'output').read_text()
    partial['progress']['pausedBySource']=True;w.save(tmp_path/'warrant-branches.json',partial)
    assert w.main(args+['--allow-budget-continuation'])==1


@pytest.mark.parametrize('budget',['0','59','901'])
def test_cli_budget_is_bounded_before_collection(tmp_path,monkeypatch,budget):
    def forbidden(*a,**k):raise AssertionError('invalid input must not fetch')
    monkeypatch.setattr(w,'collect',forbidden)
    with pytest.raises(SystemExit) as error:w.main(['--budget-seconds',budget])
    assert error.value.code==2


@pytest.mark.parametrize('label,encoding',[('big5','cp950'),('CP950','cp950'),('utf-8','utf-8')])
def test_source_declared_big5_supports_cp950_warrant_names(monkeypatch,label,encoding):
    from email.message import Message
    text=fixture().replace('<table>', '<p>啟碁</p><table>')
    assert '啟碁' in text
    class Response:
        url=w.source_url('081105')
        headers=Message()
        headers['Content-Type']=f'text/html; charset={label}'
        def __enter__(self):return self
        def __exit__(self,*args):pass
        def read(self,limit):return text.encode(encoding)
    monkeypatch.setattr(w,'urlopen',lambda *a,**k:Response())
    decoded=w.fetch(Response.url)
    assert decoded==text and w.parse_page(decoded,'081105')['date']=='2026-10-22'


def test_source_bad_bytes_are_not_silently_replaced(monkeypatch):
    from email.message import Message
    class Response:
        url=w.source_url('081105')
        headers=Message()
        headers['Content-Type']='text/html; charset=big5'
        def __enter__(self):return self
        def __exit__(self,*args):pass
        def read(self,limit):return b'<html>\xff</html>'
    monkeypatch.setattr(w,'urlopen',lambda *a,**k:Response())
    with pytest.raises(UnicodeDecodeError):w.fetch(Response.url)


def test_current_day_abbreviation_requires_matching_full_source_date():
    html=fixture(day='10/28')+"<script>var toDay ='2026/10/28'; throw new Error('not executed')</script>"
    assert w.parse_page(html,'081105')['date']=='2026-10-28'


@pytest.mark.parametrize('source_date',[
    '',
    "var toDay = '2026/10/27'",
    "var toDay = '2026/10/28'; var toDay = '2025/10/28'",
    "var toDay = new Date()",
])
def test_abbreviated_date_never_guesses_year_or_ignores_conflicting_evidence(source_date):
    with pytest.raises(ValueError):w.parse_page(fixture(day='10/28')+f'<script>{source_date}</script>','081105')
