"""Append verified regular-session prices to the mobile paper account's settlement history."""
import argparse
from datetime import date, timedelta
from functools import lru_cache
import json
import math
from pathlib import Path
from urllib.request import Request, urlopen

if __package__:
    from . import market_history as history
    from . import trading_calendar as calendar
    from . import paper_warrants
else:
    import market_history as history
    import trading_calendar as calendar
    import paper_warrants


class SessionCalendar:
    def __init__(self, output):
        self.calendar = calendar.load_calendar(output)

    def is_open(self, value):
        if value.year not in self.calendar.years:
            year = value.year
            extra = calendar.parse_year(calendar.retry_transient(lambda: calendar.fetch_json(calendar.HOLIDAYS + str(year) + '0101')), year)
            years = {**self.calendar.data['years'], str(year):extra}
            self.calendar = calendar.TradingCalendar({'schemaVersion':1,'years':years})
        return self.calendar.is_open(value)


def next_session(cal, day):
    cursor = date.fromisoformat(day) + timedelta(days=1)
    while not cal.is_open(cursor):
        cursor += timedelta(days=1)
    return cursor.isoformat()


def expiry(cal, month):
    first = date(int(month[:4]), int(month[4:]), 1)
    third_wednesday = first + timedelta(days=(2 - first.weekday()) % 7 + 14)
    if cal.is_open(third_wednesday):
        return third_wednesday.isoformat()
    return next_session(cal, third_wednesday.isoformat())


def positive(value):
    return isinstance(value, (float, int)) and math.isfinite(value) and value > 0


@lru_cache(maxsize=8)
def warrant_month(code, month):
    for host in ('www.twse.com.tw','wwwc.twse.com.tw'):
        url = f'https://{host}/rwd/zh/afterTrading/STOCK_DAY?date={month}01&stockNo={code}&response=json'
        try:
            with urlopen(Request(url, headers={'User-Agent':'FlowScope paper trading','Accept':'application/json'}), timeout=25) as res:
                return parse_warrant_month(json.load(res),code,month)
        except (OSError,ValueError) as exc:
            if host == 'wwwc.twse.com.tw':
                raise
            print(f'{code} {month} primary TWSE monthly report unavailable: {exc}',flush=True)


def parse_warrant_month(doc, code, month):
    if doc.get('stat') != 'OK' or code not in doc['title'].split():
        raise ValueError(f'{code}: official daily warrant report unavailable')
    daily = {}
    for values in doc['data']:
        row = dict(zip(doc['fields'], values, strict=True))
        y, m, d = map(int, row['日期'].split('/'))
        day = date(y + 1911, m, d).isoformat()
        if day.replace('-', '')[:6] != month or day in daily:
            raise ValueError('Unexpected warrant date')
        daily[day] = {k: history.number(row[field]) for k, field in
                      [('open','開盤價'),('high','最高價'),('low','最低價'),('close','收盤價'),('volume','成交股數')]}
    return daily


def regular_rows(output, index, kind, day, contract):
    doc = history.load_day(output, index['feeds'][kind][day])
    if doc['date'] != day or doc['feed'] != kind:
        raise ValueError('Archive date or market mismatch')
    return [r for r in doc['rows'] if r['date'] == day and r['session'] == '一般' and
            r['contract'] == contract and len(r['month']) == 6 and r['month'].isdigit()]


def bar(row):
    traded = positive(row.get('volume'))
    result = {k: row.get(k) if traded else None for k in ('open','high','low')}
    if traded and not all(positive(v) for v in result.values()):
        raise ValueError('Dated OHLC archive is not complete yet')
    value = row.get('price')
    if not positive(value) and not (value == 0 and row.get('contract') == 'TXO'):
        raise ValueError('Missing official settlement price')
    if traded and not (result['low'] <= result['open'] <= result['high']):
        raise ValueError('Opening price outside the daily range')
    return {**result, 'settle': row['price'], 'volume': row.get('volume')}


def index_contracts(output, index, day, previous, cal):
    futures = regular_rows(output, index, 'futures', day, 'TMF')
    options = regular_rows(output, index, 'options', day, 'TXO')
    # Restrict expiry calendar lookups to the nearest month. Later years may not be published yet.
    near = next(m for m in sorted({r['month'] for r in futures}) if expiry(cal, m) > day)
    expiry_day = expiry(cal, near)
    future = next(r for r in futures if r['month'] == near)
    future_bar = bar(future)
    base = {'month': near, 'settlementDate': expiry_day, 'currency': 'TWD'}
    rows = [{**base, 'class':'stock_futures','contract':'TMF','key':'TMF:'+near,
             'name':'微型臺指期貨','shares':10,'initialAmount':35050,'maintenanceAmount':26900, **future_bar}]
    # Keep existing strikes until settlement. Add a bounded pair of monthly ladders
    # only from verified regular-session rows, without changing past snapshots.
    prior = [r for r in previous if r.get('contract') == 'TXO' and r.get('settlementDate','') > day]
    months = sorted({r['month'] for r in options if r['month'] >= near})[:2]
    for month in sorted(set(months) | {r['month'] for r in prior}):
        old_month = [r for r in prior if r['month'] == month]
        if month != near and not old_month and int(month[:4]) not in cal.calendar.years:
            continue
        expiry_day = expiry(cal, month)
        if expiry_day <= day:
            continue
        for cp, label in [('C','臺指買權'),('P','臺指賣權')]:
            existing = [r['strike'] for r in old_month if r['cp']==cp]
            quotes = [r for r in options if r['month']==month and r['cp']==cp]
            by_strike = {r['strike']:r for r in quotes}
            if len(by_strike)!=len(quotes) or not set(existing).issubset(by_strike):
                raise ValueError('Missing or ambiguous option contract for settlement')
            ranked = sorted((r for r in quotes if positive(r.get('open')) and positive(r.get('volume')) and positive(r.get('price'))),
                            key=lambda r:(abs(r['strike']-future['price']),-r['volume'],r['strike']))
            new = [r['strike'] for r in ranked if r['strike'] not in existing][:max(0,4-len(existing))]
            if month == near and not existing and not new:
                raise ValueError('No tradable near-month option')
            for strike in existing+new:
                selected = by_strike[strike]
                rows.append({**base,'month':month,'settlementDate':expiry_day,
                             'class':'stock_options','contract':'TXO','cp':cp,'strike':strike,'shares':50,
                             'key':f'TXO:{month}:{strike:g}:{cp}','name':f'{label} {strike:,.0f}', **bar(selected)})
    expired = [r for r in previous if r.get('settlementDate') == day]
    if expired:
        settlements = history.read(output/'market-completion/references.json')['settlements']
        for old in expired:
            # TMF and monthly TXO use the same TAIEX final settlement index, distinct from daily settlement.
            final = next(r['price'] for r in settlements if r['month'] == old['month'] and r['date'] == day and r['contract'] == 'TXO')
            rows.append({**old,'settlementOnly':True,'finalSettlement':final,'open':None,'high':None,'low':None,'settle':None})
    return rows


def listed_warrant(day, previous, listed, series, get_month):
    previous = next((r for r in previous if r['class'] == 'warrants'), None)
    code = previous['code'] if previous else '065059'
    info = next((r for r in listed if r['code'] == code and r['date'] == day), None)
    terms = info or previous
    if not terms:
        raise ValueError('Missing dated TWSE warrant terms')
    if day > terms['expiry']:
        # Start a new warrant only after its predecessor has settled.
        choices = [r for r in listed if r['date'] == day and r['market'] == 'TWSE' and r['cp'] == 'C'
                   and positive(r.get('volume')) and (r.get('lastTrade') or '') > day and positive(r.get('ratio'))]
        terms = max(choices, key=lambda r: (r['volume'], r['code']))
        code = terms['code']
        previous = None
    row = {k:terms[k] for k in ('code','name','cp','expiry','lastTrade','strike','ratio')}
    row.update({'key':code,'class':'warrants','units':1000,'currency':'TWD'})
    if previous and (previous['ratio'],previous['strike']) != (row['ratio'],row['strike']):
        row['contractEvents'] = [{'requiresTransformation':True}]
    series_row = next((r for r in series['quotes'].get(code,{}).get('rows',[]) if r[0] == day), None)
    if day >= row['expiry']:
        spot = next(r[1] for r in series['underlyingPrices'] if r[0] == day and positive(r[1]))
        return {**row,'settlementOnly':True,'underlyingClose':spot,'close':None}
    if (series_row and series_row[2] == 0) or day > row['lastTrade']:
        mark = (info or {}).get('price') or (previous or {}).get('close')
        if not positive(mark):
            raise ValueError('Warrant has no valuation')
        return {**row,'close':mark,'open':None,'high':None,'low':None,'noTrade':True}
    quote = get_month(code, day[:7].replace('-','')).get(day)
    if not quote or not all(positive(quote[k]) for k in ('open','high','low','close','volume')):
        raise ValueError(f'{code} {day}: waiting for verified TWSE OHLC')
    if not series_row or series_row[1] != quote['close']:
        raise ValueError('Warrant daily close disagrees with the dated site archive')
    return {**row, **quote}


def align_calendar(data, cal, status):
    sessions = data['sessions']
    latest = sessions[-1]
    if not cal.is_open(date.fromisoformat(latest['date'])):
        raise ValueError('Latest session conflicts with the trading calendar')
    latest['nextSession'] = next_session(cal, latest['date'])
    data['calendar'] = {**cal.calendar.data, 'version': cal.calendar.version,
                        'status': status, 'timeZone': 'Asia/Taipei'}


def update(output, get_month=warrant_month):
    paper_warrants.prepare_otc(output)
    index = history.read(output/'market-history.json')
    series = history.read(output/'warrant-history/2330.json')
    listed = history.read(output/'warrants-by-underlying/2330.json')['rows']
    cal = SessionCalendar(output)
    status = history.read(output/'manifest.json', {}).get('calendarStatus', {}).get('status','retained')
    target = output/'paper-market.json'
    data = history.read(target, {'schemaVersion':1, 'sessions':[]})
    sessions = data['sessions']
    @lru_cache(maxsize=2)
    def register(url):
        return paper_warrants.fetch_doc(url)

    def get(url):
        if url in (paper_warrants.MASTER['otcIssues'],paper_warrants.MOPS_OTC_CSV):
            return register(url)
        return paper_warrants.fetch_doc(url)

    retry = [i for i,s in enumerate(sessions) if
             s.get('warrantBook',{}).get('termsPendingCount') or s.get('warrantBook',{}).get('schedulePending')]
    latest = min(max(index['feeds']['futures']), max(index['feeds']['options']), max(r['date'] for r in listed))
    cursor = sessions[-1]['date'] if sessions else None
    day = next_session(cal, cursor) if cursor else latest
    for i, session in enumerate(sessions):
        if session['date'] >= paper_warrants.FIRST_DAY and 'warrantBook' not in session:
            session['warrantBook'] = paper_warrants.publish(output, session, sessions[i-1] if i else None,get=get)
            history.save(target, data)
    while day <= latest:
        previous = sessions[-1]['rows'] if sessions else []
        rows = index_contracts(output, index, day, previous, cal)
        rows.append(listed_warrant(day, previous, listed, series, get_month))
        session = {'date':day,'previousDate':cursor,'nextSession':next_session(cal,day),'rows':rows}
        if day >= paper_warrants.FIRST_DAY:
            session['warrantBook'] = paper_warrants.publish(output, session, sessions[-1] if sessions else None,get=get)
        sessions.append(session)
        align_calendar(data, cal, status)
        history.save(target, data)
        cursor, day = day, sessions[-1]['nextSession']
    for i in retry:
        session = sessions[i]
        repaired = paper_warrants.publish(output,session,sessions[i-1] if i else None,get=get)
        if repaired != session['warrantBook']:
            session['warrantBook'] = repaired
            history.save(target, data)
    align_calendar(data, cal, status)
    history.save(target, data)
    print('Paper trading data through', sessions[-1]['date'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, default=Path('data/derivatives'))
    update(parser.parse_args().output)
