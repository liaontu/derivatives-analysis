"""Bounded public warrant rankings. Never implies full branch coverage."""
from __future__ import annotations
import argparse
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from html.parser import HTMLParser
import json
import hashlib
import os
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen
from urllib.robotparser import RobotFileParser

try:
    from .collect import read, save, stamp, WRITTEN
    from .trading_calendar import default_calendar, calendar_for_run, fetch_json, CalendarUnavailable
except ImportError:
    from collect import read, save, stamp, WRITTEN
    from trading_calendar import default_calendar, calendar_for_run, fetch_json, CalendarUnavailable

ORIGIN = 'https://fubon-ebrokerdj.fbs.com.tw'
AGENT = 'DerivativesAnalysis-WarrantRankings/1.0'
CODE = re.compile(r'\d{5}[0-9A-Z]')
SCHEDULE = '預定台北 20:13、22:13、23:13 檢查；可能延遲或漏跑'


def source_url(code):
    if not CODE.fullmatch(code):
        raise ValueError('Invalid warrant code')
    return f'{ORIGIN}/z/zc/zco/zco_{code}_1.djhtm'


def fetch(url):
    if not url.startswith(ORIGIN + '/'):
        raise ValueError('Unexpected source host')
    with urlopen(Request(url, headers={'User-Agent': AGENT}), timeout=15) as response:
        if urlparse(response.url).hostname != urlparse(ORIGIN).hostname:
            raise ValueError('Unexpected redirect')
        blob = response.read(2_000_001)
        if len(blob) > 2_000_000:
            raise ValueError('Response too large')
        encoding = response.headers.get_content_charset() or 'cp950'
        # This source labels CP950 text as Big5 (e.g. 啟碁 uses extension F9D6).
        # Keep strict decoding so truly malformed bytes still stop collection.
        if encoding.lower() in ('big5', 'big-5', 'csbig5'):
            encoding = 'cp950'
        return blob.decode(encoding, errors='strict')


def fetch_with_retry(url, fetcher, sleeper, interval):
    for attempt in range(2):
        try:
            return fetcher(url)
        except (URLError, TimeoutError) as exc:
            if isinstance(exc, HTTPError) and exc.code not in (408, 500, 502, 503, 504):
                raise
            if attempt:
                raise
            sleeper(max(3, interval))


class Table(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows, self.text, self.row, self.cell, self.skip = [], [], None, None, 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'):
            self.skip += 1
        if self.skip:
            return
        if tag == 'tr':
            self.row = []
        elif tag in ('td', 'th'):
            self.cell = {'text': '', 'href': None}
        elif tag == 'a' and self.cell is not None:
            self.cell['href'] = dict(attrs).get('href')

    def handle_data(self, data):
        if not self.skip:
            self.text.append(data)
            if self.cell is not None:
                self.cell['text'] += data

    def handle_endtag(self, tag):
        if tag in ('script', 'style'):
            self.skip = max(0, self.skip - 1)
        if self.skip:
            return
        if tag in ('td', 'th') and self.cell is not None:
            if self.row is not None:
                self.row.append(self.cell)
            self.cell = None
        elif tag == 'tr' and self.row is not None:
            self.rows.append(self.row)
            self.row = None


def numeric(text):
    try:
        value = Decimal(text.strip().replace(',', '').removesuffix('%'))
    except InvalidOperation:
        raise ValueError('Missing or invalid quantity') from None
    if not value.is_finite():
        raise ValueError('Non-finite quantity')
    return value


def parse_page(html, code):
    source_url(code)
    parser = Table()
    parser.feed(html)
    plain = ' '.join(parser.text)
    if f'({code})' not in plain or not all(t in plain for t in ('券商分點', '買超券商', '賣超券商')):
        raise ValueError('Wrong warrant or changed source page')
    if not re.search(r'單位[：:]\s*張', plain):
        raise ValueError('Unknown source unit')
    match = re.search(r'最後更新日[：:]\s*(\d{4}/\d{2}/\d{2})', plain)
    if match:
        source_day = match[1]
    else:
        short = re.search(r'最後更新日[：:]\s*(\d{2}/\d{2})(?![\d/])', plain)
        # Current-day pages abbreviate the label but expose the full date in a
        # literal toDay field. Read data only; never execute the source script.
        full_dates = set(re.findall(r'''\bvar\s+toDay\s*=\s*['"](\d{4}/\d{2}/\d{2})['"]''', html))
        if not short or len(full_dates) != 1:
            raise ValueError('Missing or ambiguous source date')
        source_day = full_dates.pop()
        if source_day[5:] != short[1]:
            raise ValueError('Inconsistent source date')
    day = date.fromisoformat(source_day.replace('/', '-')).isoformat()
    rows, counts = [], {'buy': 0, 'sell': 0}
    for cells in parser.rows:
        if not any('zco0.djhtm?' in (c['href'] or '') for c in cells):
            continue
        if len(cells) != 10:
            raise ValueError('Changed ranking columns')
        for offset, side in ((0, 'buy'), (5, 'sell')):
            cell = cells[offset]
            if not cell['href']:
                if any(c['text'].strip() for c in cells[offset:offset + 5]):
                    raise ValueError('Missing branch link')
                continue
            params = parse_qs(urlparse(cell['href']).query)
            if params.get('a') != [code]:
                raise ValueError('Mismatched warrant link')
            branch = params.get('b', [''])[0]
            if re.fullmatch(r'(?:[0-9a-fA-F]{4}){4}', branch):
                branch = bytes.fromhex(branch).decode('utf-16-be')
            name = cell['text'].strip()
            if not re.fullmatch(r'[A-Za-z0-9]{4}', branch) or not name:
                raise ValueError('Invalid branch identity')
            buy, sell, magnitude, share = [numeric(c['text']) for c in cells[offset + 1:offset + 5]]
            net = magnitude if side == 'buy' else -magnitude
            difference = buy - sell - net
            tolerance = Decimal(1) if all(v == v.to_integral_value() for v in (buy, sell, magnitude)) else Decimal('0.001')
            if min(buy, sell, magnitude, share) < 0 or abs(difference) > tolerance:
                raise ValueError('Inconsistent ranking quantities')
            counts[side] += 1
            rows.append({'branchCode': branch, 'branchName': name, 'side': side, 'rank': counts[side],
                         'buy': float(buy), 'sell': float(sell), 'net': float(net), 'share': float(share),
                         'displayRoundingDifference': float(difference)})
    if not rows and re.search(r'查無\([^()]*' + re.escape(code) + r'\)券商分點-進出明細', plain):
        # An explicit empty page is evidence of absence of rankings, not yet
        # evidence of zero trading. update_warrant requires same-day official zero.
        return {'date': day, 'rows': [], 'rankingState': 'source_empty',
                'completeBranchCoverage': False, 'missingBranchMeansZero': False}
    if not rows or max(counts.values()) > 15 or len({r['branchCode'] for r in rows}) != len(rows):
        raise ValueError('Empty, duplicate or unexpected rankings')
    for side in counts:
        magnitudes = [abs(r['net']) for r in rows if r['side'] == side]
        if magnitudes != sorted(magnitudes, reverse=True):
            raise ValueError('Unexpected ranking order')
    return {'date': day, 'rows': rows, 'completeBranchCoverage': False, 'missingBranchMeansZero': False}


class CatalogUnavailable(ValueError):
    def __init__(self, latest, age):
        super().__init__('Warrant catalog unavailable or stale')
        self.latest = latest
        self.age = age
        self.stale = age is not None and age > 4


def select_warrants(catalog, config, today, calendar=None):
    calendar = calendar or default_calendar()
    calendar.is_open(today)  # A missing year must never fall back to weekdays.
    limit, watch = config['topCount'], config['watchlist']
    if type(limit) is not int or not 0 <= limit <= 300 or not isinstance(watch, list) or len(watch) > 20 or len(set(watch)) != len(watch) or any(not isinstance(c, str) or not CODE.fullmatch(c) for c in watch):
        raise ValueError('Invalid bounded warrant configuration')
    by_code = {}
    for r in catalog:
        code = r.get('code', '')
        if CODE.fullmatch(code) and r.get('market') in ('TWSE', 'TPEX') and r.get('cp') in ('C', 'P'):
            if code in by_code:
                raise ValueError('Duplicate warrant catalog code')
            by_code[code] = r
    eligible = []
    for r in by_code.values():
        day = date.fromisoformat(r['date'])
        last = r.get('lastTrade') or r.get('expiry')
        if calendar.fresh(day, today) and (not last or last >= today.isoformat()) and (r.get('volume') or 0) > 0:
            eligible.append(r)
    if not eligible:
        latest = max((r['date'] for r in by_code.values()), default=None)
        raise CatalogUnavailable(latest, calendar.age(latest, today) if latest else None)
    selected = sorted(eligible, key=lambda r: (-r['volume'], r['code']))[:limit]
    codes = {r['code'] for r in selected}
    issues = []
    for code in watch:
        r = by_code.get(code)
        last = (r.get('lastTrade') or r.get('expiry')) if r else None
        if not r or (last and last < today.isoformat()):
            issues.append({'code': code, 'reason': '權證已到期、停止交易或不在官方權證清單'})
        elif not calendar.fresh(r.get('date'), today):
            issues.append({'code': code, 'reason': '固定清單資料超過四個交易日、日期無效或日曆未驗證'})
        elif code not in codes:
            selected.append(r)
            codes.add(code)
    return selected, issues


class AwaitingRankings(ValueError):
    """Validated empty page awaiting same-day official/branch publication."""


def confirmed_empty(quote, old):
    # A later request may already be on another day. Reuse only matching, explicit dual evidence.
    if not old or quote.get('market') not in ('TWSE','TPEX') or type(quote.get('volume')) not in (int,float) or quote['volume']!=0:
        return False
    rows=old.get('history') or []
    if not rows or old.get('date')!=quote.get('date') or old.get('code')!=quote.get('code'):
        return False
    row=rows[0]
    return (row.get('date')==row.get('quoteDate')==quote['date'] and row.get('quoteVolume')==0
            and row.get('rankingState')=='no_trade' and row.get('rows')==[]
            and row.get('noTradeEvidence')=={k:quote[k] for k in ('market','code','date','volume')} |
            {'branchSourceStatement':'查無券商分點-進出明細'})


def update_warrant(quote, old, html, now, today, calendar=None):
    current = parse_page(html, quote['code'])
    day = date.fromisoformat(current['date'])
    if not (calendar or default_calendar()).fresh(day, today) or (old and old.get('date') and current['date'] < old['date']):
        raise ValueError('Invalid or regressed source date')
    buy = sum(Decimal(str(r['buy'])) for r in current['rows'])
    sell = sum(Decimal(str(r['sell'])) for r in current['rows'])
    volume = quote.get('volume') if quote['date'] == current['date'] else None
    empty = current.get('rankingState') == 'source_empty'
    if empty:
        if quote.get('market') not in ('TWSE', 'TPEX') or type(volume) not in (int, float) or volume != 0:
            raise AwaitingRankings('Empty rankings require same-day official zero volume')
        current['rankingState'] = 'no_trade'
        current['noTradeEvidence'] = {'market': quote['market'], 'code': quote['code'],
                                      'date': quote['date'], 'volume': volume,
                                      'branchSourceStatement': '查無券商分點-進出明細'}
    current.update({'buyTotal': float(buy), 'sellTotal': float(sell), 'quoteDate': quote['date'], 'quoteVolume': volume,
                    'buyGap': float(Decimal(str(volume)) - buy) if volume is not None else None,
                    'sellGap': float(Decimal(str(volume)) - sell) if volume is not None else None})
    if empty:
        # No observed branch rows: don't render empty sums as measured rankings.
        current.update(buyTotal=None, sellTotal=None, buyGap=None, sellGap=None)
    history = {d['date']: d for d in (old or {}).get('history', [])}
    history[current['date']] = current
    payload = {'code': quote['code'], 'date': current['date'], 'sourceUrl': source_url(quote['code']),
               'unit': '張', 'completeBranchCoverage': False, 'missingBranchMeansZero': False,
               'status': 'ok', 'fetchedAt': now, 'history': [history[d] for d in sorted(history, reverse=True)[:30]]}
    if empty:
        payload['rankingState'] = 'no_trade'
    # Identical rankings keep their first fetch time so the published file stays byte-stable.
    if old and all(old.get(k) == payload[k] for k in ('code', 'date', 'history')):
        payload['fetchedAt'] = old.get('fetchedAt') or now
    return payload


def continuation_plan(catalog, config, today, prior, now, calendar=None):
    calendar = calendar or default_calendar()
    current, issues = select_warrants(catalog, config, today, calendar)
    by_code = {q['code']: q for q in catalog if CODE.fullmatch(q.get('code', '')) and q.get('market') in ('TWSE', 'TPEX') and q.get('cp') in ('C', 'P')}
    pending = []
    for code in prior.get('remaining', []):
        q = by_code.get(code)
        if q and calendar.fresh(q.get('date'), today) and (q.get('lastTrade') or q.get('expiry') or '9999') >= today.isoformat():
            pending.append(code)
    # Carry-over uses at most half the normal quota; today's hot list still gets a turn.
    selected = [q for q in current if q['code'] in config['watchlist']]
    capacity = len(current)
    carry_limit = min(max(1, config['topCount']//2), max(0, capacity-len(selected))) if config['topCount'] else 0
    carry = [by_code[c] for c in pending if prior.get('failures', {}).get(c, {}).get('retryAfter', '') <= now]
    for q in carry[:carry_limit] + current:
        if len(selected) < capacity and all(x['code'] != q['code'] for x in selected):
            selected.append(q)
    return selected, issues, pending if capacity else []


def collect(output, config, fetcher=fetch, now=None, delay=2, sleeper=time.sleep, budget_seconds=900, clock=time.monotonic, calendar_fetcher=None, continuation=False):
    now = now or datetime.now(timezone.utc).isoformat(timespec='seconds')
    now = datetime.fromisoformat(now).astimezone(timezone.utc).isoformat(timespec='seconds')
    today = datetime.fromisoformat(now).astimezone(timezone(timedelta(hours=8))).date()
    started = clock()
    WRITTEN.clear()
    calendar, calendar_status = calendar_for_run(output, today.year, save, calendar_fetcher)
    index_path = output / 'warrant-branches.json'
    old_index = read(index_path) or {'items': []}
    errors = []
    try:
        catalog = (read(output / 'warrants.json') or {})['rows']
        prior = old_index.get('progress') or {}
        selected, issues, pending = continuation_plan(catalog, config, today, prior, now, calendar)
        robots = RobotFileParser()
        try:
            robots.parse(fetcher(ORIGIN + '/robots.txt').splitlines())
        except HTTPError as exc:
            if exc.code != 404:
                raise
            robots.parse([])
        interval = max(delay, robots.crawl_delay(AGENT) or 0)
        if interval > 30:
            raise ValueError('Source crawl delay exceeds job budget')
    except Exception as exc:
        gate = ({'reason': 'catalog_stale' if exc.stale else 'catalog_unavailable', 'catalogDate': exc.latest, 'maxAgeTradingDays': 4}
                if isinstance(exc, CatalogUnavailable) else {'reason': 'calendar_unavailable' if isinstance(exc, CalendarUnavailable) else 'catalog_or_policy_unavailable'})
        message = (f"官方權證清單資料日 {exc.latest} 已超過 4 個交易日；保留舊資料與續跑進度，等待新行情"
                   if isinstance(exc, CatalogUnavailable) and exc.stale else '來源政策或官方權證清單暫不可用；保留前次資料')
        if isinstance(exc, CalendarUnavailable):
            message = '交易日曆未驗證或年份未涵蓋；保留舊資料與續跑進度，暫停抓取'
        print(json.dumps({'collectionGate': gate}, ensure_ascii=False), flush=True)
        index = {**{k: v for k, v in old_index.items() if k not in ('updatedAt', 'checkedAt')},
                 'status': 'retained' if old_index['items'] else 'unavailable', 'error': message, 'collectionGate': gate, 'calendarStatus': calendar_status}
        save(index_path, stamp(index, old_index, now))
        return ['catalog_or_policy']
    basis = hashlib.sha256(json.dumps(selected, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    prior = old_index.get('progress') or {}
    completed = set(prior.get('completed', [])) if prior.get('basis') == basis else set()
    completed_for = dict(prior.get('completedFor', {}))
    failures = dict(prior.get('failures', {}))
    items, deferred, budget_deferred, cooldown_deferred, failed_deferred = [], [], [], [], []
    newly_completed = 0
    stopped = False
    for quote in selected:
        code = quote['code']
        path = output / 'warrant-branches' / f'{code}.json'
        old = read(path)
        error = None
        try:
            if not robots.can_fetch(AGENT, source_url(code)):
                raise ValueError('Source disallows collection')
            version = {'date': quote['date'], 'volume': quote.get('volume')}
            # A continuation reuses work already attempted in its workflow. A new
            # run must retry lagging rankings even when the quote is unchanged:
            # the broker may have published today's rankings since the first run.
            if confirmed_empty(quote,old) and calendar.fresh(quote['date'],today):
                payload={**old,'status':'ok','error':None,'rankingState':'no_trade'}
                completed.add(code)
                completed_for[code]=version
                failures.pop(code,None)
            elif ((code in completed or completed_for.get(code) == version)
                    and old and old.get('status') == 'ok'
                    and calendar.fresh(old.get('date'), today)
                    and (continuation or old['date'] >= quote['date'])):
                payload = old
            else:
                if continuation and code in failures:
                    deferred.append(code)
                    failed_deferred.append(code)
                    raise TimeoutError('Already attempted in this workflow; defer to a later scheduled run')
                prior_failure = failures.get(code, {})
                # AwaitingRankings describes a specific quote edition. A revised
                # official date or volume can now resolve a formerly empty page.
                # Never clear source throttling, HTTP or parser cooldowns here.
                if (prior_failure.get('failureType') == 'AwaitingRankings'
                        and prior_failure.get('quote') and prior_failure['quote'] != version):
                    failures.pop(code, None)
                if failures.get(code, {}).get('retryAfter', '') > now:
                    deferred.append(code)
                    cooldown_deferred.append(code)
                    raise TimeoutError('Repeated failures are cooling down')
                # Reserve both HTTP timeouts and retry delay before starting another item.
                if stopped or clock() - started + interval + 30 + max(3, interval) >= budget_seconds:
                    deferred.append(code)
                    if not stopped:
                        budget_deferred.append(code)
                    raise TimeoutError('Collection paused for a bounded continuation')
                sleeper(interval)
                payload = update_warrant(quote, old, fetch_with_retry(source_url(code), fetcher, sleeper, interval), now, today, calendar)
                completed.add(code)
                completed_for[code] = version
                newly_completed += 1
                failures.pop(code, None)
        except Exception as exc:
            if isinstance(exc, HTTPError) and exc.code in (401, 403, 429):
                stopped = True
            print(json.dumps({'warrant': code, 'failureType': type(exc).__name__,
                              'httpStatus': exc.code if isinstance(exc, HTTPError) else None,
                              'reason': str(exc)[:160]}), flush=True)
            errors.append(code)
            if code not in deferred:
                count = failures.get(code, {}).get('count', 0) + 1
                failures[code] = {'count': count, 'failureType': type(exc).__name__,
                                  'httpStatus': exc.code if isinstance(exc, HTTPError) else None,
                                  'reason': str(exc)[:160]}
                if isinstance(exc, AwaitingRankings):
                    failures[code]['quote'] = {'date': quote['date'], 'volume': quote.get('volume')}
                    # A valid empty page is not a broken parser. Permit the next
                    # scheduled check after one hour, not a rolling 24-hour lock.
                    # Continuation batches still never retry failed items.
                    failures[code]['retryAfter'] = (datetime.fromisoformat(now)+timedelta(hours=1)).isoformat(timespec='seconds')
                elif count >= 3:
                    failures[code]['retryAfter'] = (datetime.fromisoformat(now)+timedelta(hours=24)).isoformat(timespec='seconds')
            if code in failed_deferred:
                error = (old or {}).get('error') or '來源暫不可用、日期異常或欄位改變'
            else:
                error = ('時間預算或來源限制暫停；保留資料待續跑' if code in deferred else '來源暫不可用、日期異常或欄位改變')
            payload = {**(old or {'code': code, 'date': None, 'history': [], 'fetchedAt': None,
                                 'sourceUrl': source_url(code), 'completeBranchCoverage': False, 'missingBranchMeansZero': False}),
                       'status': 'retained' if old and old.get('history') else 'unavailable'}
        payload.pop('checkedAt', None)
        payload['error'] = error
        save(path, payload)
        items.append({**{k: quote.get(k) for k in ('code', 'name', 'market', 'cp', 'underlying', 'underlyingName', 'volume')},
                      'quoteDate': quote['date'], 'date': payload['date'], 'status': payload['status'], 'error': error,
                      'fetchedAt': payload['fetchedAt'], 'fixed': code in config['watchlist'],
                      'count': len(payload['history'][0]['rows']) if payload['history'] else 0,
                      **({'rankingState': payload['rankingState']} if payload.get('rankingState') else {})})
        print(json.dumps({'warrant': code, 'date': payload['date'], 'status': payload['status']}, ensure_ascii=False), flush=True)
    remaining = list(dict.fromkeys([c for c in pending if c not in {q['code'] for q in selected}] + errors))
    # Keep the oldest backlog bounded and report overflow rather than growing forever.
    cap = max(1, 2*config['topCount']+len(config['watchlist']))
    if len(remaining) > cap:
        issues.append({'reason': '待續跑清單超過容量；保留最早未完成項目', 'overflow': len(remaining)-cap})
        remaining = remaining[:cap]
    index = {'schemaVersion': 3, 'status': 'partial' if remaining else 'ok', 'calendarStatus': calendar_status, 'maxAgeTradingDays': 4,
             'schedule': SCHEDULE, 'topCount': config['topCount'], 'watchlist': config['watchlist'],
             'issues': issues, 'items': sorted(items, key=lambda item: item['code']), 'errorCount': len(remaining), 'error': None,
             'completeBranchCoverage': False, 'missingBranchMeansZero': False}
    if remaining:
        relevant = {q['code'] for q in selected} | set(remaining)
        index['progress'] = {'basis': basis, 'completed': sorted(completed), 'remaining': remaining,
                             'completedFor': {c: v for c, v in completed_for.items() if c in relevant},
                             'failures': {c: v for c, v in failures.items() if c in remaining},
                             'pausedBySource': stopped, 'budgetSeconds': budget_seconds,
                             'budgetDeferred': budget_deferred, 'cooldownDeferred': cooldown_deferred,
                             'backlogDeferred': [c for c in remaining if c not in {q['code'] for q in selected}],
                             'newlyCompleted': newly_completed}
    save(index_path, stamp(index, old_index, now))
    return remaining


def batch_result(index):
    """Continue unattempted work; failed items wait for a later scheduled run."""
    progress = index.get('progress') or {}
    remaining = progress.get('remaining') or []
    resume = bool(index.get('status') == 'partial' and not index.get('collectionGate')
                  and remaining and (progress.get('budgetDeferred') or progress.get('backlogDeferred'))
                  and progress.get('newlyCompleted', 0) > 0
                  and not progress.get('pausedBySource')
                  and set(remaining) <= set(progress.get('budgetDeferred', [])) | set(progress.get('backlogDeferred', [])) | set(progress.get('failures', {})))
    return {'resume': resume, 'remaining': len(remaining),
            'state': 'complete' if index.get('status') == 'ok' else 'budget' if resume else 'blocked'}


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=Path('data/derivatives'))
    parser.add_argument('--config', type=Path, default=Path('automation/derivatives/warrant-branches.json'))
    parser.add_argument('--budget-seconds', type=int, default=900)
    parser.add_argument('--allow-budget-continuation', action='store_true')
    parser.add_argument('--continue-budget-batch', action='store_true', help='Do not retry items already failed in this workflow')
    args = parser.parse_args(argv)
    if not 60 <= args.budget_seconds <= 900:
        parser.error('--budget-seconds must be between 60 and 900')
    remaining = collect(args.output, read(args.config), budget_seconds=args.budget_seconds, calendar_fetcher=fetch_json, continuation=args.continue_budget_batch)
    index = read(args.output/'warrant-branches.json')
    result = batch_result(index)
    result['resume'] = result['resume'] and args.allow_budget_continuation
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as stream:
            stream.write(f"resume={str(result['resume']).lower()}\nremaining={result['remaining']}\n")
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf-8') as stream:
            waiting = sum(v.get('failureType') == 'AwaitingRankings'
                          for v in (index.get('progress') or {}).get('failures', {}).values())
            if waiting:
                stream.write(f"\nAwaiting same-day confirmation for {waiting} empty rankings. No zero imputed.\n")
            stream.write(f"\nWarrant batch: {result['state']}; {sum(i.get('status') == 'ok' for i in index.get('items', []))}/{len(index.get('items', []))} available; {result['remaining']} pending; automatic continuation: {result['resume']}.\n")
    print(json.dumps({'batch': result}), flush=True)
    return 1 if remaining and not result['resume'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
