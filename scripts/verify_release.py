"""Release gates for the public snapshot. No user account or billing inputs."""
import collections
import datetime as dt
import hashlib
import gzip
import json
import math
import re
from pathlib import Path


def load(path):
    return json.loads(path.read_bytes())


def audit_rows(rows, date, unit, expected, keys):
    seen=set()
    errors=[]
    for pos,r in enumerate(rows):
        identity=tuple(r.get(k) for k in keys)
        reasons=[]
        if identity in seen:
            reasons.append('duplicate')
        if any(x is None or x=='' for x in identity):
            reasons.append('key')
        seen.add(identity)
        if r.get('date') != date:
            reasons.append('date')
        if r.get('unit',unit) != expected:
            reasons.append('unit')
        for k in ('open','low','high','last','volume','oi','price'):
            x=r.get(k)
            if x is not None and (isinstance(x,bool) or not isinstance(x,(int,float)) or not math.isfinite(x) or
                (k in ('volume','oi') and (x<0 or x!=int(x)))):
                reasons.append(k)
        if not reasons and r.get('high') is not None and r.get('low') is not None and (
            r['low']>r['high'] or any(r.get(k) is not None and not r['low']<=r[k]<=r['high'] for k in ('open','last'))):
            reasons.append('range')
        if reasons:
            errors.append({'row':pos,'key':identity,'reason':reasons})
    return errors


def release_index(data):
    def read(name):
        return load(data/(name+'.json'))
    totals=collections.defaultdict(lambda:{'files':0,'bytes':0,'versions':0})
    for name in ('derivative-reports','warrant-series-reports'):
        found=set()
        for item in read(name)['items']:
            key=item['id']
            if not re.fullmatch('[a-zA-Z0-9_-]+',key) or key in found:
                raise ValueError(f'Invalid edition ID in {name} {key}')
            found.add(key)
            bucket=totals[item['periodEnd'][:7]]
            for ext in ('.json','.html'):
                path=data/name/(key+ext)
                if not path.is_file() or path.stat().st_size==0:
                    raise ValueError(f'Missing {name} edition {key}{ext}')
                bucket['files']+=1
                bucket['bytes']+=path.stat().st_size
            bucket['versions']+=1
    for feed,keys in [('futures',['contract','month','session']),('options',['contract','month','session','strike','cp'])]:
        source=read(feed)
        failures=audit_rows(source['rows'],source['date'],'contracts','contracts',keys)
        if failures:
            raise ValueError(f'{feed} snapshot rejected, previous deployment retained. {len(failures)} invalid records. {failures[:4]}')
    ranking=read('warrant-branches')
    missing=[r['code'] for r in ranking['items'] if r['status']!='ok' or r['quoteDate']!=r['date']]
    dependencies=[
        dict(page='warrant-report',required='warrant-branches',optional='warrant-history',
             result=f'{len(missing)} pending · verified only' if missing else 'Verified coverage only'),
        dict(page='series-report',required='warrant-history',optional='warrant-branches',
             result='Partial branch coverage' if missing else 'Ranked branches only'),
        dict(page='warrant-volume-report',required='warrant-history',optional='warrant-spreads',result='Five observations required'),
        dict(page='position-report',required='futures-institutional / pcr',optional='futures-large',result='No overlap totals'),
        dict(page='derivative-report',required='market-history',optional='US COT',result='Separate reporting dates')]
    dated=collections.defaultdict(list)
    journal={}
    for day in read('daily-reports/warrant-journal/index')['dates']:
        d=read('daily-reports/warrant-journal/'+day)
        for r in d.get('branchSources',[]):
            if r.get('date')==day:
                dated[r['code']].append(day)
        journal[day]={k:d.get('summary',{}).get(k) for k in ('candidates','shortlist','branchRequested','branchCovered')}
    paper=[]
    for session in read('paper-market')['sessions']:
        book=session.get('warrantBook')
        if not book:
            continue
        folder=data/'paper-warrants'/session['date']
        hashes={k:hashlib.sha256((folder/(k+'.json.gz')).read_bytes()).hexdigest() for k in book['buckets']}
        paper.append({'date':session['date'],'scheme':book.get('bucketScheme'),'hashes':hashes})
    return dict(paper=paper,branchDates=dated,journal=journal,months=[dict(month=k,**v) for k,v in sorted(totals.items(),reverse=True)],
                dependencies=dependencies,branchPending=missing)


def verify_site(out):
    """Run before upload. A missing shard or broken local dependency stops activation."""
    home=(out/'index.html').read_text('utf8')
    release=json.loads(re.search('id="release-data">([^<]+)</script>',home)[1])
    routes=set(re.findall('data-nav="([^"]+)"',home))
    js=(out/'assets/app.mjs').read_text('utf8')
    if len(routes)!=27 or any(not re.search(r"['\"]?"+re.escape(k)+r"['\"]?\s*:\s*\[",js) for k in routes):
        raise ValueError('Navigation does not match application routes')
    for asset in [out/'index.html',out/'paper/index.html',*out.glob('assets/*.mjs'),*out.glob('paper/*.mjs')]:
        text=asset.read_text('utf8')
        paths=(re.findall(r'(?:(?:from|import)\s*\(?\s*)[\'"](\./[^\'"]+\.m?js)[\'"]',text)
               if asset.suffix=='.mjs' else re.findall(r'(?:src|href)="([^"]+\.(?:css|mjs|webmanifest))"',text))
        for path in paths:
            if not (asset.parent/path).is_file():
                raise ValueError(f'Broken dependency {asset.name} -> {path}')
    for name,expected in release.get('entrypoints',{}).items():
        if hashlib.sha256((out/name).read_bytes()).hexdigest()!=expected:
            raise ValueError('Changed application file '+name)
    for group,expected in release['groups'].items():
        manifest=(out/'checks'/(group+'.json')).read_bytes()
        if hashlib.sha256(manifest).hexdigest()!=expected:
            raise ValueError('Broken integrity index '+group)
        for key,checksum in json.loads(manifest).items():
            location=out/'data/derivatives'/(key+('.json.gz' if group in release['packed'] else '.json'))
            if not location.is_file() or not location.stat().st_size:
                raise ValueError(f'Missing shard {key} · affected dataset {group}')
            raw=location.read_bytes()
            if group in release['packed']:
                try:
                    raw=gzip.decompress(raw)
                except (OSError,EOFError) as error:
                    raise ValueError(f'Unreadable shard {key} · affected dataset {group}') from error
            if hashlib.sha256(raw).hexdigest()!=checksum:
                raise ValueError(f'Changed shard {key} · affected dataset {group}')
    for base in ('derivative-reports','warrant-series-reports'):
        for r in load(out/'data/derivatives'/(base+'.json'))['items']:
            for suffix in ('.html','.en.html','.json.gz' if base in release['packed'] else '.json'):
                if not (out/'data/derivatives'/base/(r['id']+suffix)).is_file():
                    raise ValueError('Invalid report link '+r['id']+suffix)
            for ext in ('.html','.en.html'):
                filename=r['id']+ext
                content = (out/'data/derivatives'/base/filename).read_text('utf-8')
                if base in release['packed'] and f'href="{r["id"]}.json"' in content:
                    raise ValueError('Broken JSON download in '+filename)
                preview=(out/'share'/base/filename).read_text('utf-8')
                if (f'data/derivatives/{base}/{filename}' not in preview or 'property="og:title"' not in preview
                        or 'property="og:image"' not in preview or 'report='+r['id'] not in preview):
                    raise ValueError('Invalid preview '+filename)
    return len(routes)
