"""Versioned, read-only descriptive checks on published evidence."""
from collections import defaultdict
from datetime import date
from hashlib import sha256
import json
import math


def read(path):
    return json.loads(path.read_bytes())


def comparable(price):
    return type(price) in (int,float) and math.isfinite(price) and price > 0


def controls(data):
    # Lock the rule and select the comparison BEFORE looking at any exit price.
    config = {'version':'ranked-control-v1','maxExpiryGap':30,'maxVolumeRatio':2,'costPct':1}
    source = read(data/'warrant-signal-backtest/outcomes.json')
    ranking = defaultdict(dict)
    for path in (data/'warrant-branches').glob('*.json'):
        if not path.stem.isalnum():
            continue
        for row in read(path).get('history',[]):
            if row.get('date')==row.get('quoteDate') and row.get('rows') and comparable(row.get('quoteVolume')):
                ranking[path.stem][row['date']]=row['quoteVolume']
    items=[]
    events=defaultdict(list)
    for e in source['items']:
        if e.get('representative'):
            events[e['underlying']].append(e)
    for stock,group in sorted(events.items()):
        if not stock.isalnum():
            raise ValueError('Invalid underlying')
        path=data/'warrant-relationship/stocks'/(stock+'.json')
        days={d['date']:d for d in read(path)['days']} if path.is_file() else {}
        path=data/'warrant-history'/(stock+'.json')
        quotes=read(path)['quotes'] if path.is_file() else {}
        for event in group:
            signal=event['signalDate']
            row=days.get(signal)
            for leg in event['legs']:
                code=leg['code']
                vol=ranking.get(code,{}).get(signal)
                choices=[]
                reason='未找到可比對象'
                if not row or row.get('signalRules')!=source['signalRules'] or row.get('branchIssues') or 'hints' not in row:
                    reason='當日排行、規則或線索紀錄不足'
                elif not vol or not leg.get('expiry') or not leg.get('identityVerified'):
                    reason='訊號成交量或權證身分未核實'
                else:
                    excluded={v.get(k) for v in row['hints'] for k in ('a','b')}|{v['code'] for v in event['legs']}
                    for other,q in quotes.items():
                        volume=ranking.get(other,{}).get(signal)
                        if not volume or other in excluded or q.get('cp')!=leg['cp'] or q.get('market')!=leg['market']:
                            continue
                        if not q.get('expiry') or q['expiry']<=signal or signal in q.get('retainedDates',[]):
                            continue
                        gap=abs((date.fromisoformat(leg['expiry'])-date.fromisoformat(q['expiry'])).days)
                        ratio=max(vol,volume)/min(vol,volume)
                        if gap<=config['maxExpiryGap'] and ratio<=config['maxVolumeRatio']:
                            choices.append((gap,ratio,other))
                chosen=min(choices) if choices else None
                q=quotes[chosen[2]] if chosen else {}
                prices={r[0]:r[1] for r in q.get('rows',[]) if r[0] not in q.get('retainedDates',[])}
                for horizon in event['results']:
                    entry,end=event.get('baselineDate'),horizon.get('date')
                    observed=horizon['legs'][leg['key']]
                    value=observed.get('pct')
                    result={'id':event['id'],'mode':event['mode'],'group':event['group'],'stock':stock,'signal':signal,
                            'issue':code,'control':chosen[2] if chosen else None,'expiryGap':chosen[0] if chosen else None,
                            'volumeRatio':chosen[1] if chosen else None,'horizon':horizon['horizon'],'entry':entry,
                            'end':end,'status':reason,'version':config['version'],'costPct':config['costPct']}
                    if chosen:
                        if not end or end>source['asOf']:
                            result['status']='觀察期未滿'
                        elif observed.get('status')!='ok' or value is None or observed.get('termsStatus')!='same':
                            result['status']='訊號價格或條款不完整'
                        elif end>=q['expiry'] or not all(comparable(prices.get(d)) for d in (entry,end)):
                            result['status']='對照到期或基準、觀察價缺漏'
                        else:
                            benchmark=(prices[end]/prices[entry]-1)*100
                            result.update(status='共同有效',signalNet=value-config['costPct'],
                                          controlNet=benchmark-config['costPct'],difference=value-benchmark)
                    items.append(result)
    return {'asOf':source['asOf'],'rules':config,'sourceVersion':source['rules']['version'],'items':items}


def register(data):
    lab=read(data/'warrant-lab.json')
    model=lab['rules']
    history=read(data/'market-history.json')
    rows=[]
    for day in sorted(history['feeds']['futures']):
        path=data/'stock-institutional'/(day+'.json')
        evidence=read(path) if path.is_file() else {}
        members=evidence.get('membership') or {}
        rows.append({'date':day,'sourceDate':members.get('date'),'basis':members.get('basis'),
                     'rows':len(evidence.get('rows',[])),'hash':members.get('sha256'),
                     'asOf':bool(members.get('date')==day and members.get('sha256'))})
    return {'dates':rows,'version':model.get('version'),'rules':model,
            'hash':sha256(json.dumps(model,sort_keys=True).encode()).hexdigest(),
            'reviewCount':len(lab.get('reviews',[])), 'current':lab.get('currentRule'),
            'activated':lab.get('activationDate'),'lastDay':lab.get('lastMarketDate'),
            'decisions':lab.get('reviews',[])}

