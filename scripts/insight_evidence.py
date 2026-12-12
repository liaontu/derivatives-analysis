"""Read-only indexes of the public snapshot. Never overwrite a published input."""
from collections import Counter
from pathlib import Path
import gzip
import hashlib
import json
import sys


def read(path):
    return json.loads(path.read_bytes())


def roster_hash(codes):
    return hashlib.sha256(json.dumps(sorted(codes)).encode()).hexdigest()


def study_dates(data, register):
    path=data/'observed-rosters.json'
    saved=read(path) if path.exists() else {'directory':{},'branches':{}}
    for row in register['dates']:
        day=row['date']
        old=saved['directory'].get(day)
        if not old:
            continue
        if roster_hash(old['codes'])!=old['hash']:
            raise ValueError('Directory evidence mismatch '+day)
        verified=bool(old.get('observedSameDay') and old.get('checkedDay')==day and old['hash']==row['hash'])
        row.update(archivedDate=old['checkedDay'],recorded=old['recorded'],commit=old.get('commit'),
                   archiveMatches=verified,asOf=row['asOf'] or verified,rosterSize=len(old['codes']))
    register['rankDates']=sorted(saved['branches'])
    return register


def ranks(data):
    sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
    from automation.derivatives.warrant_journal import build,load_calendar
    rows=[]
    manifest=read(data/'daily-reports/warrant-journal/index.json')
    latest=manifest['dates'][-1]
    d=read(data/'daily-reports/warrant-journal'/(latest+'.json'))
    try:
        result,_=build(data,load_calendar(data),rows)
    except (OSError, ValueError, KeyError, IndexError):
        return dict(date=latest,rows=[],state='inputs-unavailable')
    expected=[x['code'] for x in d['shortlist']]
    if (result['date']!=latest or len(rows)!=d['summary']['candidates'] or
        [x['code'] for x in rows if x['reason']=='selected']!=expected or
        result['rules']!=d['rules'] or result['shortlist']!=d['shortlist']):
        return dict(date=latest,rows=[],state='mismatch')
    return dict(date=latest,revision=d['revision'],state='matched-replay',rows=rows,
                version=d['rules']['version'],limit=d['rules']['shortlistSize'],perStock=d['rules']['maxPerUnderlying'])


def revision_index(data):
    changes=[]
    for name in ('derivative-reports','warrant-series-reports'):
        groups={}
        for r in read(data/(name+'.json'))['items']:
            groups.setdefault((r['kind'],r['periodStart'],r['periodEnd']),[]).append(r)
        for rows in groups.values():
            if len(rows)<2:
                continue
            previous=None
            for item in sorted(rows,key=lambda x:(x.get('generatedAt',''),x.get('revision',0))):
                report=read(data/name/(item['id']+'.json'))
                events=report.get('events') or {}
                parts={v['id']:v.get('sha256') or v.get('date') for v in report.get('sources',[]) if isinstance(v,dict) and v.get('id')}
                if events.get('sha256'):
                    parts['TXO-events']=events['sha256']
                if name=='warrant-series-reports':
                    parts['warrant-series']=report.get('contentSha256')
                count=events.get('watchTotal') if name=='derivative-reports' else (report.get('market') or {}).get('warrants')
                if previous:
                    prev,before,old_count=previous
                    keys=sorted(k for k in set(parts)|set(before) if parts.get(k)!=before.get(k))
                    changes.append(dict(family=name,kind=item['kind'],date=item['periodEnd'],first=rows_first,
                        old=prev['id'],new=item['id'],source=', '.join(keys) or None,at=item['generatedAt'],
                        before=old_count,after=count,delta=count-old_count if None not in (count,old_count) else None))
                else:
                    rows_first=item['generatedAt']
                previous=item,parts,count
    return sorted(changes,key=lambda v:(v['date'],v['at']),reverse=True)


def sessions(data,history):
    rows=[]
    for family in ('futures','options'):
        for day,v in sorted(history['feeds'][family].items(),reverse=True):
            source=(data/v['path']).resolve()
            if not source.is_relative_to(data.resolve()):
                raise ValueError('Invalid archive path')
            raw=gzip.decompress(source.read_bytes())
            if hashlib.sha256(raw).hexdigest()!=v['sha256']:
                raise ValueError('Session receipt mismatch '+day)
            doc=json.loads(raw)
            if doc['date']!=day:
                raise ValueError('Invalid trading date')
            counts=Counter()
            unique=set()
            repeated=wrong=unknown=0
            for r in doc['rows']:
                key=tuple(r.get(k) for k in ('contract','month','session','strike','cp'))
                if key in unique:
                    repeated+=1
                    continue
                unique.add(key)
                if r.get('date')!=day:
                    wrong+=1
                    continue
                if r.get('session') not in ('一般','盤後'):
                    unknown+=1
                    continue
                counts[r['session']]+=1
            rows.append(dict(feed=family,date=day,regular=counts['一般'],night=counts['盤後'],duplicate=repeated,
                             wrongDay=wrong,other=unknown,rows=len(doc['rows']),sha=v['sha256']))
    return rows


def operational(data):
    history=read(data/'market-history.json')
    ix=read(data/'warrant-branches.json')
    pending=[]
    for x in ix['items']:
        if x['status']=='ok' and x['quoteDate']==x['date']:
            continue
        fail=ix.get('progress',{}).get('failures',{}).get(x['code'],{})
        pending.append(dict(code=x['code'],date=x['quoteDate'],volume=x['volume'],last=x.get('date'),retry=fail.get('retryAfter'),
                            attempts=fail.get('count'),reason=fail.get('failureType')))
    health=read(data/'update-health.json')
    observed=[]
    for day in reversed(health.get('dailyObservations',[])):
        for group,x in day.get('firstCurrentAt',{}).items():
            observed.append(dict(id=group,day=day['day'],date=x['dataDate'],first=x['at'],last=day['latestCheckAt'],checks=day['checks']))
    coverage=[dict(id=r['id'],verified=r.get('verifiedThrough') or max(r['dates'],default=None),dates=len(r['dates']),expected=r.get('expected'),
                   missing=', '.join(r.get('missingDates') or []),state=r.get('status')) for r in history['coverage']]
    logs=[]
    notices=[]
    for kind in ('market','branches','series-reports','liquidity'):
        receipt=read(data/('check-'+kind+'.json'))
        notices.extend(dict(n,job=kind) for n in receipt.get('notices',[]))
        for key,module in receipt.get('modules',{}).items():
            f=module.get('incident') or {}
            logs.append(dict(job=kind,step=key,checked=module.get('checkedAt'),lastGood=module.get('lastSuccessAt'),
                             state=f.get('state') or module.get('status'),first=f.get('firstAt'),count=f.get('attempts'),
                             restored=f.get('recoveredAt'),run=receipt.get('runId')))
    return dict(notices=sorted(notices,key=lambda n:n['at'],reverse=True),termStocks=sorted(p.stem for p in (data/'observed-terms').glob('*.json')),coverage=coverage,observed=observed,pending=pending,logs=logs,sessions=sessions(data,history),
                changes=revision_index(data))


def linked_dates():
    """Expose dates only. The verified public snapshot stays explicitly dated when the host is offline."""
    import datetime as dt
    import os
    import urllib.request
    saved = dict(market='2026-12-11', TDCC='2026-12-04', verified='2026-12-12T14:39:30+00:00',
                 sourceDate='2026-12-12T14:36:15.776Z', cached=True,
                 sha256='bda509e81bb10baefd18ec5c37bad2e9a8ebaa1120765e22148d6b0e167cdd4c')
    if os.getenv('GITHUB_ACTIONS') != 'true' and os.getenv('INSIGHT_PUBLIC_DATES') != '1':
        return saved
    url='https://flowscope-market.pages.dev/data/manifest.json'
    request=urllib.request.Request(url, headers={'User-Agent':'Derivative-Insight/1.0 (+https://liaontu.github.io/derivatives-analysis/)'})
    try:
        with urllib.request.urlopen(request,timeout=10) as response:
            if response.url!=url:
                return saved
            raw=response.read(500000)
            data=json.loads(raw)
            dates={k:dt.date.fromisoformat(data['sourceDates'][k]).isoformat() for k in ('market','TDCC')}
            return dict(dates, cached=False, sha256=hashlib.sha256(raw).hexdigest(),
                        sourceDate=data.get('generatedAt'), verified=dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds'))
    except (OSError,ValueError,KeyError,TypeError,AttributeError):
        return saved

def pending_exits(data, lab, calendar):
    """Show every open date. A price reconstruction cannot create a fill or an execution receipt."""
    import datetime as dt
    from automation.derivatives.warrant_lab import pending_reasons
    journal = {j['marketDate']:j for j in lab['journal']}
    history = {}
    exits = {}
    for account, state in lab['accounts'].items():
        positions = {r['code']: r for r in state['positions']}
        rows = exits[account] = []
        for order in state['orders']:
            code = order['code']
            if order['side'] != 'sell' or order.get('status') != 'pending' or code not in positions:
                continue
            pos = positions[code]
            stock = pos['underlying']
            if not stock.isalnum() or len(stock)>8:
                continue
            if stock not in history:
                docs = []
                for group in ('warrant-history','observed-terms'):
                    path = data/group/(stock+'.json')
                    docs.append(read(path) if path.is_file() else {})
                history[stock] = docs
            quotes, terms = history[stock]
            quote = quotes.get('quotes',{}).get(code,{})
            prices = {r[0]:r[1:3] for r in quote.get('rows',[]) if r[0] not in quote.get('retainedDates',[])}
            observations = {}
            for sample in terms.get('codes',{}).get(code,[]):
                for day, effective in sample['observations']:
                    observations[day] = dict(zip(('cp','strike','ratio','expiry','lastTrade','style'),sample['values']),
                                             termsDate=effective, underlying=stock, code=code)
            first = None
            cursor = dt.date.fromisoformat(order['decisionDate'])
            while cursor.isoformat() < lab['lastMarketDate']:
                cursor += dt.timedelta(days=1)
                day = cursor.isoformat()
                try:
                    if not calendar.is_open(cursor):
                        continue
                    days = calendar.age(pos['entryDate'],day)
                except ValueError:
                    if day not in journal:
                        continue
                    days = None
                first = first or day
                entry = journal.get(day,{})
                action = next((r for r in entry.get('actions',[]) if r.get('code')==code and
                               r.get('account')==account and r.get('type')=='unfilled-sell'),{})
                price, volume = prices.get(day,(None,None))
                if 'volume' in action:
                    price, volume = action['price'], action['volume']
                cap = int(volume*lab['rules']['participation']) if volume is not None and volume >= 0 else None
                sample = observations.get(day)
                quote_row = dict(sample or {}, date=day, price=price, volume=volume) if day in prices or 'volume' in action else None
                reasons = action.get('reasons')
                if not reasons:
                    reasons = pending_reasons(pos,quote_row,day)
                    if quote_row and not sample:
                        reasons = [x for x in reasons if x not in ('changed-terms','stale-terms')] + ['no-terms']
                    if reasons == ['unverified']:
                        reasons = ['check-action']
                rows.append(dict(code=code,date=day,entry=pos['entryDate'],decision=order['decisionDate'],
                                 first=first,days=days,lotSize=pos['lots'],volume=volume,limit=cap,price=price,
                                 terms=(sample or {}).get('termsDate'),reasons=reasons,recorded=bool(action.get('reasons')),
                                 execution='unfilled' if action else 'no-action' if entry else 'no-journal',
                                 hash=entry.get('inputSha256')))
    return exits


def registered_windows(data, lab):
    from automation.derivatives.warrant_lab import register_rules, digest
    file = data/'warrant-lab-locks.json'
    if not file.exists():
        return []
    registry = read(file)
    if register_rules(registry,lab,lab['generatedAt']) != registry:
        raise ValueError('Missing rule registration')
    results = []
    for lock in registry['locks']:
        if lock['version'] != lab['rules']['version']:
            continue
        baseline = next((j for j in lab['journal'] if j['marketDate']==lock['after']),None)
        if not baseline or baseline['stateSha256'] != lock['baseline']:
            raise ValueError('Baseline disagrees with paper history')
        keys = lock['candidates']
        samples = {k:{p['date']:p for p in lab['accounts'][k]['curve']} for k in keys}
        dates = [j['marketDate'] for j in lab['journal'] if j['marketDate']>lock['after']
                 and j['at']>lock['registeredAt']][:lock['sessions']]
        # The separate audit window is fixed. Incomplete observations never move its end.
        complete = [d for d in dates if all(samples[k].get(d,{}).get('complete') and
                     (samples[k][d].get('equity') or 0)>0 for k in keys)]
        for item in lock['config']['strategies']:
            key = item['id']
            results.append(dict(rule=key, version=lock['version'],params=digest(item),volume=item.get('volume'),
                        z=item.get('z'),hold=item.get('hold'),locked=lock['registeredAt'],incumbent=key==lock['incumbent'],
                        after=lock['after'],first=dates[0] if dates else None,last=dates[-1] if dates else None,
                        observed=len(dates),complete=len(complete),target=lock['sessions'],lock=lock['hash']))
    return results


def desk_ledger(data):
    import datetime as dt
    sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
    from automation.derivatives.trading_calendar import load_calendar
    calendar = load_calendar(data)
    lab = read(data/'warrant-lab.json')
    sources = [{k:r.get(k) for k in ('id','date','status','publishedAt','fetchedAt')}
               for r in read(data/'manifest.json')['sources']]
    calendar_days = []
    for year in read(data/'trading-calendar.json')['years']:
        cursor = dt.date(int(year),1,1)
        while cursor.year == int(year):
            if calendar.is_open(cursor):
                calendar_days.append(cursor.isoformat())
            cursor += dt.timedelta(days=1)
    return dict(sources=sources, tradingDays=sorted(calendar_days), exits=pending_exits(data,lab,calendar),
                windows=registered_windows(data,lab),labDate=lab['lastMarketDate'],labHash=lab['stateSha256'])
