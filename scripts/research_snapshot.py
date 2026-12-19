"""Versioned public research inputs. Missing cells stay null. No account or private files."""
import gzip
import json
import re
from collections import defaultdict
from pathlib import Path
from statistics import median


def load(path):
    return json.loads(gzip.decompress(path.read_bytes()) if path.suffix == '.gz' else path.read_bytes())


def snapshot(root):
    root = Path(root)
    out = {'dealer': {}, 'futures': {}, 'issuers': {}, 'version': 1}
    index = root / 'stock-institutional.json'
    dates = sorted(set(load(index)['dates']))[-30:] if index.exists() else []
    out['sessions'] = dates
    for day in dates:
        path = root/'stock-institutional'/(day+'.json')
        if not path.exists():
            path = path.with_suffix('.json.gz')
        if not path.exists():
            continue
        doc = load(path)
        if doc.get('date') != day:
            continue
        seen = set()
        for row in doc['rows']:
            code = row['code']
            if not re.fullmatch(r'\d{4}', code) or row.get('date') != day:
                continue
            cell = out['dealer'].setdefault(code, [None] * len(dates))
            cell[dates.index(day)] = None if code in seen else row.get('dealer')
            seen.add(code)
    positions = {day: i for i, day in enumerate(dates)}
    sources = {}
    for path in sorted((root/'market-completion/stocks').glob('*.json*')):
        match = re.fullmatch(r'(TWSE|TPEX)-(\d{4})\.json(?:\.gz)?', path.name)
        if not match or not positions:
            continue
        market, code = match.groups()
        doc = load(path)
        fields = doc.get('fields', [])
        if doc.get('market') != market or doc.get('code') != code or not all(
                k in fields for k in ('date', 'dealer', 'institutionalStatus')):
            continue
        ix, val, status = (fields.index(k) for k in ('date', 'dealer', 'institutionalStatus'))
        cell = out['dealer'].setdefault(code, [None] * len(dates))
        for r in doc['rows']:
            i = positions.get(r[ix])
            if i is None or r[status] != 'reported' or not isinstance(r[val], int):
                continue
            if (code, i) in sources or cell[i] not in (None, r[val]):
                cell[i] = None
            else:
                cell[i] = r[val]
            sources[code, i] = market
    index = root/'market-history.json'
    if index.exists():
        days = load(index)['feeds'].get('futures', {})
        for date in sorted(days)[-80:]:
            path = days[date]['path']
            if not re.fullmatch(r'market-history/futures/[\d-]+[a-f0-9]+\.json\.gz', path) or not (root/path).exists():
                continue
            day = load(root/path)
            if day['date'] != date:
                continue
            rows = [r for r in day['rows'] if r['contract']=='TX' and r['session']=='一般'
                    and re.fullmatch(r'\d{6}', r['month']) and r['date']==date and (r['price'] or 0)>0]
            out['futures'][date] = sorted([[r['month'],r['price'],r['oi'],r['volume']] for r in rows])
    # One observation per security. The 30-day fields are source aggregates,
    # never imputed as separate daily quotes.
    stats = defaultdict(list)
    index = root/'warrant-liquidity.json'
    if index.exists():
        out['quoteDate'] = load(index)['date']
        for path in (root/'warrant-liquidity/stocks').glob('*.json*'):
            doc = load(path)
            if doc['date'] != out['quoteDate']:
                continue
            for r in doc['rows']:
                if r.get('issuer') and r.get('date') == out['quoteDate']:
                    stats[r['issuer']].append(r)
    for key, rows in stats.items():
        def med(field):
            valid = [r[field] for r in rows if isinstance(r.get(field), (float,int)) and r[field]>=0]
            return [round(median(valid),4) if valid else None, len(valid)]
        out['issuers'][key] = dict(count=len(rows), spread=med('spreadPct'),
            ask=med('periodMaxAskIvChange'), bid=med('periodMaxBidIvChange'),
            depth=sum((r.get('askVolume') or 0)>0 and (r.get('bidVolume') or 0)>0 for r in rows))
    return out
