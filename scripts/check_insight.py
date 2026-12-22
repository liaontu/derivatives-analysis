"""Smoke test a built directory or its public GitHub Pages deployment."""
import gzip
import json
import hashlib
import os
from pathlib import Path
import re
import sys
import time
from urllib.request import Request, urlopen


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def check(read, revision):
    html = read('index.html').decode()
    release = json.loads(re.search(r'id="release-data">([^<]+)</script>', html)[1])
    if revision and release.get('commit') != revision:
        raise ValueError('The new deployment has not reached this edge yet')
    for path, expected in release['entrypoints'].items():
        if sha(read(path)) != expected:
            raise ValueError('Asset does not match the release: '+path)
    groups = {}

    def load(key):
        group = key.split('/')[0] if '/' in key else 'root'
        if group not in groups:
            content = read('checks/'+group+'.json')
            if sha(content) != release['groups'][group]:
                raise ValueError('Incorrect checksum file '+group)
            groups[group] = json.loads(content)
        raw = read('data/derivatives/'+key+'.json'+('.gz' if group in release['packed'] else ''))
        if raw.startswith(b'\x1f\x8b'):
            raw = gzip.decompress(raw)
        if sha(raw) != groups[group][key]:
            raise ValueError('Incorrect data hash '+key)
        return json.loads(raw)

    manifest = load('manifest')
    latest = load('paper-market')['sessions'][-1]
    items = load('warrants-by-underlying/2330')['rows']
    if not items or any(r['underlying'] != '2330' for r in items):
        raise ValueError('Invalid sample warrant shard')
    if not load('overview-data')['futures']['rows'] or not load('source-register')['sources']:
        raise ValueError('No overview or source data')
    ledger = load('desk-ledger')
    lab = load('warrant-lab')
    if (ledger['labHash'] != lab['stateSha256'] or ledger['labDate'] != lab['lastMarketDate']
            or set(ledger['exits'])!=set(lab['accounts']) or len(ledger['sources'])!=len(manifest['sources'])
            or not ledger['tradingDays']):
        raise ValueError('Audit date, funding simulation or source list mismatch')
    linked = load('market-dates')
    if not all(linked.get(key) for key in ['market','TDCC','verified','sha256']):
        raise ValueError('Missing cross-site date evidence')
    register = load('source-register')
    scope = {'paid-data', 'resale', 'transfer', 'personalized-alerts', 'paid-research'}
    if (register.get('mode') != 'free-public' or {r['service'] for r in register.get('services', [])} != scope
            or any(r.get('enabled') is not False or r.get('allowedFields') != [] for r in register['services'])
            or any(r.get('commercialAllowlist') != [] for r in register['sources'])):
        raise ValueError('Unexpected service or commercial scope for public release')
    if load('catalog-review')['date'] != latest['date']:
        raise ValueError('Inconsistent paper catalogue')
    if not load('derivative-reports')['items'] or not load('market-history')['feeds']:
        raise ValueError('No reports or history')
    for group in ('derivative-reports','warrant-series-reports'):
        row=load(group)['items'][0]
        if load(group+'/'+row['id']).get('id') != row['id']:
            raise ValueError('Report identity mismatch '+row['id'])
        for ext in ('.html','.en.html'):
            preview=read('share/'+group+'/'+row['id']+ext).decode('utf-8')
            if 'property="og:image"' not in preview or 'report='+row['id'] not in preview:
                raise ValueError('Incorrect shared report '+row['id'])
    print(json.dumps(dict(commit=release.get('commit'), revision=release['revision'],
                          sources=len(manifest['sources']), sample=len(items), date=latest['date'])))


def main(target):
    revision = os.environ.get('GITHUB_SHA')
    if target.startswith('https://'):
        if target != 'https://liaontu.github.io/derivatives-analysis/':
            raise ValueError('Unexpected site')
        def read(path):
            url = target+path+'?edition='+(revision or str(int(time.time())))
            request = Request(url, headers={'Cache-Control':'no-cache','User-Agent':'insight-release-check'})
            with urlopen(request, timeout=20) as response:
                return response.read()
        for attempt in range(7):
            try:
                check(read, revision)
                return
            except (ValueError, TypeError, KeyError, OSError) as error:
                if attempt == 6:
                    raise
                print('Retrying after edge propagation:', error, flush=True)
                time.sleep(12)
    else:
        if __package__:
            from .verify_release import verify_site
        else:
            from verify_release import verify_site
        verify_site(Path(target))
        check(lambda path: (Path(target)/path).read_bytes(), revision)


if __name__ == '__main__':
    main(sys.argv[1])
