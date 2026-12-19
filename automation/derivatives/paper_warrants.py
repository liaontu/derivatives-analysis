"""Publish complete, date-checked TWSE/TPEx warrant books for the paper simulator."""
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from decimal import Decimal
import gzip
import json
import os
from pathlib import Path
import re
import ssl
from tempfile import NamedTemporaryFile
import time
from urllib.parse import urlencode
from urllib.request import Request, urlopen

if __package__:
    from . import collect, supplement_sources
    from .warrant_directory import CODE, MASTER, issue_index
else:
    import collect, supplement_sources
    from warrant_directory import CODE, MASTER, issue_index

FIRST_DAY = '2026-11-30'
ROOT = 'paper-warrants'
MOPS_FINAL = 'https://mopsov.twse.com.tw/mops/web/ajax_t150sb02'
MOPS_OTC_CSV = 'https://mopsfin.twse.com.tw/opendata/t187ap37_O.csv'
TWSE = 'https://www.twse.com.tw/rwd/zh'
TPEX = 'https://www.tpex.org.tw/www/zh-tw'


def bucket_name(code, scheme):
    if scheme == 'hex16':
        return f'{int(code[-2:],36) % 16:02X}'
    if scheme is None:
        return code[-2:]
    raise ValueError('Unsupported warrant bucket format')


def pack(path, obj):
    raw = json.dumps(obj, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
    result = gzip.compress(raw, compresslevel=6, mtime=0)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.read_bytes() == result:
        return
    with NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(result)
    os.replace(tmp.name, path)


def unpack(path):
    with gzip.open(path, 'rt', encoding='utf-8') as stream:
        return json.load(stream)


def sources(day):
    compact, slash = day.replace('-', ''), day.replace('-', '/')
    start = (date.fromisoformat(day) - timedelta(days=365)).strftime('%Y%m%d')
    return {
        'listed-bars': TWSE + '/afterTrading/MI_INDEX?' + urlencode({'date':compact,'type':'ALL','response':'json'}),
        'listed-terms': TWSE + '/stock/warrantStock?' + urlencode({'date':compact,'response':'json'}),
        'otc-bars': TPEX + '/warrant/wntQuts?' + urlencode({'date':slash,'type':'Daily','response':'json'}),
        'otc-stock-bars': TPEX + '/afterTrading/dailyQuotes?' + urlencode({'date':slash,'response':'json'}),
        'otc-terms': collect.FEEDS['tpex-terms'][1],
        'otc-mops': MASTER['otcIssues'],
        'listed-halts': 'https://wwwc.twse.com.tw/rwd/zh/afterTrading/TWTAWU?' + urlencode({
            'startDate':start,'endDate':compact,'response':'json'}),
        'otc-halts': 'https://www.tpex.org.tw/openapi/v1/tpex_warrant_suspend_history',
    }


def fetch_doc(url):
    return collect.request_bytes(url, collect.decode, max_bytes=80_000_000, total_seconds=360, attempts=2)


def table(doc, day, required):
    if str(doc.get('stat', '')).lower() != 'ok' or collect.iso_date(doc.get('date')) != day:
        raise ValueError(f'Official quote date or status mismatch: {day}')
    found = [t for t in doc['tables'] if t.get('data') and required <= set(t.get('fields', []))]
    if len(found) != 1 or any(len(row) != len(found[0]['fields']) for row in found[0]['data']):
        raise ValueError('Official quotation table missing, ambiguous or truncated')
    return [dict(zip(found[0]['fields'], r)) for r in found[0]['data']]


def unique(rows, key):
    by_code = {r[key]:r for r in rows}
    if not by_code or len(rows) != len(by_code):
        raise ValueError('Empty or duplicate official security codes')
    return by_code


def pos(value):
    n = collect.number(value)
    return n if n is not None and n > 0 else None


def checked_terms(rows, day):
    for r in rows:
        last_trade = r.get('lastTrade')
        if (r['date'] != day or not CODE.fullmatch(r['code']) or not r.get('name') or
                r.get('cp') not in ('C','P') or not r.get('underlying') or
                not r.get('listedDate') or not r.get('expiry') or r['expiry'] < r['listedDate'] or
                (not last_trade and not r.get('termsPending')) or
                (last_trade and not r['listedDate'] <= last_trade <= r['expiry']) or
                not pos(r.get('strike')) or not pos(r.get('ratio'))):
            raise ValueError(f"Missing dated warrant terms: {day} {r.get('code')}")
    return unique(rows, 'code')


def suspensions(day, listed_doc, otc_rows):
    events = defaultdict(list)
    def add(code, name, d, t, halted):
        time_text = re.sub(r':', '', str(t or '').strip())
        if not code or not d or not time_text:
            return
        if len(time_text) in (3,4):
            time_text = time_text.zfill(4) + '00'
        if not re.fullmatch(r'\d{6}',time_text):
            raise ValueError('Invalid suspension event time')
        events[(code,name)].append((d + 'T' + time_text,halted))
    if str(listed_doc.get('stat','')).lower() == 'ok':
        for raw in listed_doc['data']:
            r = dict(zip(listed_doc['fields'],raw,strict=True))
            add(r['證券代號'],r['證券名稱'],collect.iso_date(r['暫停交易日期']),r['暫停交易時間'],True)
            add(r['證券代號'],r['證券名稱'],collect.iso_date(r['恢復交易日期']),r['恢復交易時間'],False)
    elif '沒有符合條件' not in listed_doc.get('stat',''):
        raise ValueError('No confirmed TWSE trading suspension report')
    dates = re.findall(r'\d{3,4}/\d{1,2}/\d{1,2}',listed_doc.get('title',''))
    if not dates or collect.iso_date(dates[-1]) != day:
        raise ValueError('Wrong TWSE suspension report end date')
    if not isinstance(otc_rows,list):
        raise ValueError('No confirmed TPEx suspension report')
    for r in otc_rows:
        d = collect.iso_date(r['Date'])
        if d and d <= day:
            add(r['WarrantCode'],r['WarrantName'],d,r['SuspendedTime'],True)
            add(r['WarrantCode'],r['WarrantName'],d,r['ResumedTime'],False)
    return {k:sorted(v) for k,v in events.items()}


def halted_at(events, timepoint):
    prior = [state for stamp,state in events if stamp <= timepoint]
    return prior[-1] if prior else False


def listed_terms(doc, day):
    if len(doc.get('data',[])) != sum(len(r) == len(doc['fields']) for r in doc['data']):
        raise ValueError('Incomplete TWSE terms rows')
    rows = collect.normalize('twse-warrants', doc)
    for term, raw in zip(rows, doc['data'], strict=True):
        term['special'] = bool(raw[16] or raw[17]) or term['code'][-1] in 'BCXY'
    return checked_terms(rows, day)


def dated_register(day, get):
    for source in (MASTER['otcIssues'], MOPS_OTC_CSV):
        try:
            rows = get(source)
            if rows and {collect.iso_date(r['出表日期']) for r in rows} == {day}:
                return rows
        except (ValueError, OSError, KeyError) as exc:
            print(f'{day} TPEx schedule source pending: {exc}', flush=True)
    return []


def original_expiry(issue):
    note = issue.get('備註') or ''
    if '提前到期' not in note:
        return None
    found = re.findall(r'原到期日[：:\s]*(\d{3,4}/\d{1,2}/\d{1,2})', note)
    return collect.iso_date(found[0]) if len(set(found)) == 1 else None


def otc_terms(terms, mops, day, previous=None, prior_day=None):
    if mops and {collect.iso_date(r.get('出表日期')) for r in mops} != {day}:
        raise ValueError('Wrong TPEx register date')
    issues = issue_index(mops, {'權證代號','權證簡稱','履約截止日','最後交易日','權證類型','類別'})
    amendments = defaultdict(list)
    for (code,name,expiry), records in issues.items():
        for issue in records:
            original = original_expiry(issue)
            if original and expiry and original > expiry:
                amendments[code,name,original].append(issue)
    result = []
    for term in terms:
        r = {**term,'lastTrade':None}
        result.append(r)
        identity = (r['code'],r['name'].strip(),r['expiry'])
        matches = issues.get(identity) or [s for s in amendments.get(identity,[])
                                           if s.get('標的證券/指數','').strip() == r['underlyingName']]
        if len(matches) == 1 and collect.cp(matches[0]['權證類型']) == r['cp']:
            issue = matches[0]
            expiry, last = (collect.iso_date(issue[k]) for k in ('履約截止日','最後交易日'))
            if last and expiry and r['listedDate'] <= last <= expiry:
                r.update(expiry=expiry,lastTrade=last)
                original = original_expiry(issue)
                if original and original > expiry:
                    r['originalExpiry'] = original
                r['special'] = issue['類別'].strip() != '一般型' or bool(pos(r.get('cap')) or pos(r.get('floor')))
                continue
        old = (previous or {}).get(r['code'])
        if (not mops and old and old.get('lastTrade') and not old.get('termsPending') and
                all(old.get(k) == r.get(k) for k in ('name','market','underlying','cp','expiry'))):
            r.update(lastTrade=old['lastTrade'],scheduleAsOf=old.get('scheduleAsOf') or prior_day,
                     special=old.get('special',False))
            if old.get('originalExpiry'):
                r['originalExpiry'] = old['originalExpiry']
        else:
            r['termsPending'] = True
    return checked_terms(result, day)


def quote(row, fields):
    volume = collect.number(row[fields[0]])
    if volume is None or volume < 0 or not volume.is_integer():
        raise ValueError('Missing or invalid reported trading volume')
    bar = {k:pos(row[f]) if volume else None for k,f in zip(('open','high','low','close'),fields[1:5])}
    if volume and (not all(bar.values()) or bar['low'] > min(bar['open'],bar['close']) or
                   bar['high'] < max(bar['open'],bar['close'])):
        raise ValueError('Invalid traded warrant OHLC')
    return {**bar,'volume':int(volume),'bid':pos(row[fields[5]]),'ask':pos(row[fields[6]])}


def inactive(row, day):
    prior = {k:v for k,v in row.items() if k not in ('previousIssues','referencePrice')}
    prior.update(open=None,high=None,low=None,close=None,bid=None,ask=None,volume=0,noTrade=True,settlementOnly=True)
    prior.setdefault('missingSince',day)
    return prior


def security(term, bar, previous, day):
    row = {k:term[k] for k in ('code','name','market','underlying','underlyingName','cp','lastTrade','expiry','ratio','strike')}
    row.update(key=term['code'], **{'class':'warrants'}, units=1000, currency='TWD', **bar)
    if term.get('special'):
        row['special'] = True
    for field in ('originalExpiry','termsPending','scheduleAsOf'):
        if term.get(field):
            row[field] = term[field]
    if (previous and (previous['market'] != row['market'] or previous['name'] != row['name'] or
                      previous['expiry'] not in (row['expiry'],row.get('originalExpiry')))):
        previous = None
    mark = next((row.get(k) for k in ('close','bid','referencePrice') if pos(row.get(k))),None)
    if mark is not None:
        row['markPrice'], row['markDate'] = mark, day
    elif previous and pos(previous.get('markPrice')):
        row['markPrice'], row['markDate'] = previous['markPrice'], previous['markDate']
    if not bar['volume']:
        row['noTrade'] = True
    return row


def book_rows(day, following, previous, listed, otc, listed_quotes, otc_quotes, otc_board, halts, recovered=False):
    lfields = ('成交股數','開盤價','最高價','最低價','收盤價','最後揭示買價','最後揭示賣價')
    ofields = ('成交股數','開盤','最高','最低','收盤','最後買價','最後賣價')
    li = unique(table(listed_quotes,day,set(lfields)|{'證券代號','證券名稱'}),'證券代號')
    daily = unique(table(otc_quotes,day,{'代號','名稱','成交量(股)','收市價','標的代號'}),'代號')
    # Only the main quotation table is used, even on dates with management stocks.
    board_doc = {**otc_board,'tables':[t for t in otc_board['tables'] if t.get('title') == '上櫃股票行情']}
    board = unique(table(board_doc,day,set(ofields)|{'代號','名稱','次日 參考價'}),'代號')
    if (set(daily) - set(otc) and not recovered) or set(listed) & set(otc):
        raise ValueError('Warrant register and dated quote universe do not reconcile')
    result = {}
    # Distinguish an absent quotation from a zero-volume trade or official halt.
    # Both dated tables must be present. Reject broad outages and contradictions.
    missing = {code for code, term in otc.items() if term['listedDate'] <= day
               and code not in daily and code not in board
               and not (term['lastTrade'] and term['lastTrade'] < day)}
    if len(missing) > max(1, len(otc) // 100):
        raise ValueError('Broad OTC quotation gap, refusing partial book')
    for code, term in [*listed.items(), *otc.items()]:
        if term['listedDate'] > day:
            # An issuer can register a warrant before its first trading session.
            continue
        events = halts.get((code,term['name']),[])
        all_day_halt = halted_at(events,day+'T090000') and halted_at(events,day+'T133000')
        quote_missing = code not in (li if term['market'] == 'TWSE' else daily)
        if quote_missing and ((term['lastTrade'] and term['lastTrade'] < day) or all_day_halt):
            bar = dict(open=None,high=None,low=None,close=None,bid=None,ask=None,volume=0)
        elif code in missing:
            bar = dict(open=None, high=None, low=None, close=None, bid=None, ask=None,
                       volume=None, quoteUnavailable=True)
        elif term['market'] == 'TWSE':
            q = li.get(code)
            if not q or q['證券名稱'] != term['name']:
                raise ValueError('Missing listed warrant quotation: ' + code)
            bar = quote(q,lfields)
            if bar['volume'] and bar['close'] != pos(term.get('price')):
                raise ValueError('TWSE close differs from dated terms/quote report: ' + code)
        else:
            q, traded = board.get(code), daily.get(code)
            if not q or not traded or q['名稱'] != term['name'] or traded['名稱'] != term['name']:
                raise ValueError('Missing OTC warrant quotation: ' + code)
            bar = quote(q,ofields)
            if (bar['volume'] != collect.number(traded['成交量(股)']) or
                    bar['close'] != (pos(traded['收市價']) if bar['volume'] else None)):
                raise ValueError('TPEx quote reports disagree: ' + code)
            ref = pos(q.get('次日 參考價'))
            if ref:
                bar['referencePrice'] = ref
        old = previous.get(code)
        row = security(term,bar,old,day)
        if old:
            unresolved = [inactive(x,day) for x in old.get('previousIssues',[]) if 'settlementPrice' not in x]
            if old['expiry'] != row['expiry'] and 'settlementPrice' not in old:
                unresolved.append(inactive(old,day))
            if unresolved:
                row['previousIssues'] = unresolved
            if old['expiry'] == row['expiry'] and 'settlementPrice' in old:
                for field in ('settlementOnly','settlementModel','settlementPrice','settledFor','underlyingClose'):
                    if field in old:
                        row[field] = old[field]
        if term['lastTrade'] and term['lastTrade'] < day:
            row['settlementOnly'] = True
        if events:
            if halted_at(events,day+'T090000') and not row['volume']:
                row['tradingHalt'] = True
            if halted_at(events,following+'T090000'):
                row['nextHalt'] = True
        elif old and old['expiry'] == row['expiry'] and old.get('nextHalt') and not row['volume']:
            if not old.get('termsPending'):
                row['tradingHalt'] = row['nextHalt'] = True
        if term.get('termsPending'):
            row['tradingHalt'] = row['nextHalt'] = True
        for i, prior in enumerate(row.get('previousIssues',[])):
            if (prior['expiry'] == row.get('originalExpiry') and
                    all(prior[k] == row[k] for k in ('name','underlying','market','cp'))):
                # The simulator keys old lots by their originally published expiry.
                row['previousIssues'][i] = {**{k:v for k,v in row.items() if k != 'previousIssues'},
                                          'expiry':prior['expiry'],'effectiveExpiry':row['expiry']}
        result[code] = row
    for code, old in previous.items():
        if code in result or ('settlementPrice' in old and not old.get('previousIssues')):
            continue
        # Missing from both current registers. Carry the prior verifiable mark;
        # neither disappearance nor a stale closing price proves a cash payout.
        result[code] = inactive(old,day)
        if old.get('previousIssues'):
            result[code]['previousIssues'] = [inactive(x,day) for x in old['previousIssues'] if 'settlementPrice' not in x]
        if day < old['expiry'] and old.get('lastTrade') and day <= old['lastTrade']:
            result[code]['tradingHalt'] = True
    return result


def settlement_report(day, market):
    as_date = date.fromisoformat(day)
    params = {'step':'1','firstin':'1','off':'1','year':as_date.year-1911,'month':f'{as_date.month:02}',
              'day':f'{as_date.day:02}','TYPEK':'sii' if market == 'TWSE' else 'otc'}
    req = Request(MOPS_FINAL,data=urlencode(params).encode(),headers={'User-Agent':'DerivativeInsight/2.1',
                                                                      'Accept-Encoding':'gzip'})
    tls = ssl.create_default_context()
    tls.set_ciphers('DEFAULT')
    with urlopen(req,timeout=30,context=tls) as response:
        raw = collect.read_response(response,10_000_000,time.monotonic()+60)
    doc = supplement_sources.decode(raw)
    if not re.search(rf'權證到期日\s*[:：]\s*{as_date.year-1911}/0?{as_date.month}/0?{as_date.day}(?!\d)',doc):
        raise ValueError('Unconfirmed MOPS expiry date')
    parser = supplement_sources.Tables()
    parser.feed(doc)
    price_label = '結算價格(元)/結算點數' + ('(註)' if market == 'TPEX' else '')
    fields = ['權證代號','權證名稱','標的代號','標的名稱',price_label,'最新履約價格(元)/履約點數','最新行使比例']
    result = {}
    for t in parser.tables:
        if fields not in t:
            continue
        for raw in t:
            if raw == fields or not raw or not CODE.fullmatch(raw[0]):
                continue
            if len(raw) != len(fields) or raw[0] in result:
                raise ValueError('Invalid or duplicate MOPS settlement row')
            result[raw[0]] = raw
    return result


def settle(rows, day, get_report=settlement_report):
    today = date.fromisoformat(day)
    checks = {(day,'TWSE'),(day,'TPEX')}
    candidates = defaultdict(list)
    for main in rows.values():
        for r in [main,*main.get('previousIssues',[])]:
            if 'settlementPrice' in r:
                continue
            effective = r.get('effectiveExpiry',r['expiry'])
            if day >= effective:
                r['settlementOnly'] = r['settlementPending'] = True
            if r.get('special') or r.get('termsPending'):
                continue
            candidates[(r['market'],r['code'],r['name'],r['underlying'])].append(r)
            # An issuer may call an instrument before its scheduled expiry.
            # An exchange-priced maturity report may also arrive late.
            if r.get('missingSince') and r['missingSince'] <= day < r['expiry']:
                start = max(date.fromisoformat(r['missingSince']),today-timedelta(days=7))
                for i in range((today-start).days):
                    check_day = start+timedelta(days=i)
                    if check_day.weekday() < 5:
                        checks.add((check_day.isoformat(),r['market']))
            age = (today - date.fromisoformat(effective)).days
            if age >= 0 and (age <= 10 or age % 28 < 3):
                checks.add((effective,r['market']))
    for expiry, market in sorted(checks):
        try:
            report = get_report(expiry,market)
        except (OSError, ValueError) as e:
            print(f'{expiry} {market} expiry report pending: {str(e)[:140]}',flush=True)
            continue
        for record in report.values():
            matched = candidates.get((market,*record[:3]),[])
            if not matched or len({r.get('effectiveExpiry',r['expiry']) for r in matched}) != 1:
                continue
            row = matched[0]
            if expiry > row.get('effectiveExpiry',row['expiry']) or 'settlementPrice' in row:
                continue
            spot = collect.number(record[4])
            strike,ratio = map(pos,record[5:7])
            if spot is None or spot < 0 or not (strike and ratio):
                continue
            s,k,r = (Decimal(str(x)) for x in (spot,strike,ratio))
            value = max(Decimal(0),s-k if row['cp']=='C' else k-s)*r
            for lot in matched:
                lot.update(settlementOnly=True,settledFor=expiry,settlementPrice=float(value),settlementModel='official',
                           underlyingClose=spot,strike=strike,ratio=ratio)
                lot.pop('settlementPending',None)


def read_previous(output, session):
    if not session or 'warrantBook' not in session:
        return {}
    prior = {}
    for suffix in session['warrantBook']['buckets']:
        part = unpack(output/ROOT/session['date']/(suffix+'.json.gz'))
        if part['date'] != session['date']:
            raise ValueError('Wrong date on archived warrant shard')
        prior.update({r['code']:r for r in part['rows']})
    return prior


def archive(output, day, following, previous, listed, otc, listed_quotes, otc_quotes, otc_board,
            halts, get_report=settlement_report, recovered=False, schedule_pending=False, published=None):
    rows = book_rows(day,following,previous,listed,otc,listed_quotes,otc_quotes,otc_board,halts,recovered)
    # Never retrospectively fill an order that could not execute on this close.
    # The corrected terms can still make the warrant eligible for tomorrow.
    for code,old in (published or {}).items():
        row = rows.get(code)
        if old.get('tradingHalt') and row and all(old[k] == row[k] for k in ('name','underlying','market','cp')):
            for lot in [row,*row.get('previousIssues',[])]:
                if old['expiry'] in (lot['expiry'],lot.get('originalExpiry')):
                    lot['tradingHalt'] = True
    settle(rows,day,get_report)
    buckets = defaultdict(list)
    items, markets = [], Counter()
    for code, r in sorted(rows.items()):
        buckets[bucket_name(code,'hex16')].append(r)
        if not r.get('quoteUnavailable') and not r.get('settlementOnly') and not r.get('nextHalt') and r.get('lastTrade') and r['lastTrade'] >= following:
            items.append([code,r['name'],r['market'],r['underlying'],r['underlyingName']])
            markets[r['market']] += 1
    pending = sum(bool(t.get('termsPending')) for t in otc.values())
    if not markets['TWSE'] or (not markets['TPEX'] and not pending):
        raise ValueError('No eligible warrants for one or both markets')
    folder = output/ROOT/day
    for suffix, group in buckets.items():
        pack(folder/(suffix+'.json.gz'),{'date':day,'rows':group})
    flags = {}
    unavailable = sorted(k for k,v in rows.items() if v.get('quoteUnavailable'))
    if unavailable:
        flags['unavailableQuotes'] = unavailable
    if recovered:
        flags['historicalRecovery'] = True
    if pending:
        flags['termsPendingCount'] = pending
    if schedule_pending:
        flags['schedulePending'] = True
    pack(folder/'catalog.json.gz',{'date':day,'bucketScheme':'hex16','items':items,**flags})
    return {'count':len(items),'markets':dict(markets),'bucketScheme':'hex16','buckets':sorted(buckets),**flags}


def prepare_otc(output):
    # Preserve TPEx's rolling issue file immediately, independently of MOPS publication.
    path = output/'tpex-terms.json'
    if not path.is_file():
        return
    doc = json.loads(path.read_bytes())
    day = doc['date']
    ref = output/'paper-warrant-reference'/(day+'.json.gz')
    if day < FIRST_DAY or ref.exists() or (output/ROOT/day/'catalog.json.gz').exists():
        return
    if not doc.get('rows') or {r['date'] for r in doc['rows']} != {day}:
        print(f'{day} TPEx issue snapshot not ready',flush=True)
        return
    keep = ('code','name','underlying','underlyingName','cp','expiry','ratio','strike','market','listedDate','date','cap','floor')
    pack(ref,{'date':day,'needsSchedule':True,'rows':[{k:r.get(k) for k in keep} for r in doc['rows']]})


def publish(output, session, prior_session=None, get=fetch_doc, get_report=settlement_report):
    day = session['date']
    folder = output/ROOT/day
    manifest = folder/'catalog.json.gz'
    register = None
    published = None
    ref = output/'paper-warrant-reference'/(day+'.json.gz')
    if manifest.exists():
        # The catalogue is written only after every shard. Adopt a completed
        # publication if a previous process stopped before updating paper-market.
        catalog = unpack(manifest)
        if catalog['date'] != day:
            raise ValueError('Warrant catalogue date mismatch')
        markets = Counter(item[2] for item in catalog['items'])
        buckets = sorted(p.name[:2] for p in folder.glob('??.json.gz'))
        scheme = catalog.get('bucketScheme')
        if (not markets['TWSE'] or not (markets['TPEX'] or catalog.get('termsPendingCount')) or
                {bucket_name(item[0],scheme) for item in catalog['items']} - set(buckets)):
            raise ValueError('Archived warrant book is incomplete')
        flags = {k:catalog[k] for k in ('historicalRecovery','termsPendingCount','schedulePending','unavailableQuotes') if k in catalog}
        if ref.exists() and (flags.get('termsPendingCount') or flags.get('schedulePending')):
            register = dated_register(day,get)
        if not register:
            return {'count':len(catalog['items']),'markets':dict(markets),'buckets':buckets,
                    **({'bucketScheme':scheme} if scheme else {}),**flags}
        published = read_previous(output,{'date':day,'warrantBook':{'buckets':buckets}})
    urls = sources(day)
    previous = read_previous(output,prior_session)
    # If collection was offline for an entire session and no same-day reference
    # survived, use strictly dated trades for already-known OTC instruments.
    # This path is only for past sessions. Never open a new trading window from it.
    spot_path = output/'tpex-terms.json'
    spot_day = json.loads(spot_path.read_bytes())['date'] if spot_path.exists() else None
    recovered = not ref.exists() and bool(spot_day and spot_day > day and previous)
    names = ['listed-bars','listed-terms','otc-bars','otc-stock-bars','listed-halts','otc-halts']
    if not ref.exists() and not recovered:
        names.append('otc-terms')
    with ThreadPoolExecutor(max_workers=3) as pool:
        docs = dict(zip(names,pool.map(get,[urls[k] for k in names])))
    schedule_pending = False
    if ref.exists():
        doc = unpack(ref)
        if doc['date'] != day:
            raise ValueError('Wrong archived TPEx reference date')
        if doc.get('needsSchedule'):
            register = register if register is not None else dated_register(day,get)
            schedule_pending = not register
            otc = otc_terms(doc['rows'],register,day,previous,(prior_session or {}).get('date'))
        else:
            otc = checked_terms(doc['rows'],day)
    elif recovered:
        quotes = unique(table(docs['otc-bars'],day,{'代號','名稱','標的代號','收市價'}),'代號')
        otc = {}
        for code, prior in previous.items():
            q = quotes.get(code)
            if (prior['market'] == 'TPEX' and q and prior['name'] == q['名稱'] and
                    prior['underlying'] == q['標的代號'] and day <= prior['expiry']):
                otc[code] = {**prior,'listedDate':prior_session['date']}
    else:
        terms = collect.normalize('tpex-terms',docs['otc-terms'])
        register = dated_register(day,get)
        schedule_pending = not register
        otc = otc_terms(terms,register,day,previous,(prior_session or {}).get('date'))
        pack(ref,{'date':day,'needsSchedule':True,'rows':terms})
    halts = suspensions(day,docs['listed-halts'],docs['otc-halts'])
    book = archive(output,day,session['nextSession'],previous,listed_terms(docs['listed-terms'],day),
                   otc,docs['listed-bars'],docs['otc-bars'],docs['otc-stock-bars'],halts,
                   get_report=get_report,recovered=recovered,schedule_pending=schedule_pending,published=published)
    # The complete, checked book now contains these same dated terms.
    if ref.exists() and not (book.get('termsPendingCount') or book.get('schedulePending')):
        ref.unlink()
    return book
