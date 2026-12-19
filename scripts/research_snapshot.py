"""Versioned public research inputs. Missing cells stay null. No account or private files."""
import csv
import gzip
import hashlib
import io
import math
import json
import re
from collections import defaultdict
from pathlib import Path
from statistics import median


def load(path):
    return json.loads(gzip.decompress(path.read_bytes()) if path.suffix == '.gz' else path.read_bytes())


def issuer_history(root, cutoff, limit=20):
    """Recompute only from independently archived daily files, with integrity and date checks."""
    days = root/'warrant-liquidity/days'
    history = defaultdict(list)
    available = sorted(p for p in days.glob('*') if p.is_dir() and
                       re.fullmatch(r'\d{4}-\d{2}-\d{2}', p.name) and p.name <= cutoff)
    def number(value):
        value = value.strip().replace(',', '').rstrip('%')
        if value in ('', '--', '-', 'N/A'):
            return None
        n = float(value)
        return n if math.isfinite(n) and n >= 0 else None
    for folder in available[-limit:]:
        seen = set()
        for path in sorted(folder.glob('*.json*')):
            issuer = path.name.split('.')[0]
            if issuer in seen:
                continue
            try:
                doc = load(path)
                src = doc['source']
                sha = src['sha256']
                if (doc['date'] != folder.name or src['date'] != folder.name or str(src['issuer']) != issuer
                        or not re.fullmatch('[0-9a-f]{64}', sha)
                        or src['path'] != f'warrant-liquidity/raw/{sha}.csv.gz'):
                    continue
                raw = gzip.decompress((root/src['path']).read_bytes())
                if hashlib.sha256(raw).hexdigest() != sha:
                    continue
                codes, names, spread, depth = set(), set(), [], 0
                for r in csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))):
                    code = r['權證代號'].strip()
                    if code in codes or not re.fullmatch('[A-Z0-9]{6}', code):
                        raise ValueError('Issuer identity')
                    codes.add(code)
                    names.add(r['發行人'].strip())
                    diff = number(r['買賣價差比'])
                    if diff is not None:
                        spread.append(diff)
                    if (number(r['委託買量']) or 0) > 0 and (number(r['委託賣量']) or 0) > 0:
                        depth += 1
                if len(names) == 1 and len(codes) == doc['rowCount'] and codes:
                    name = names.pop()
                    history[name].append([folder.name, len(codes), depth, len(spread),
                                          round(median(spread), 4) if spread else None])
                    seen.add(issuer)
            except (KeyError, ValueError, TypeError, OSError, EOFError, csv.Error, AttributeError):
                continue
    return dict(history)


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
        out['issuerHistory'] = issuer_history(root, out['quoteDate'])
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
