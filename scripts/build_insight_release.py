"""Build a separate, size-limited static tree from a public derivatives checkout."""
import argparse
from collections import defaultdict
import gzip
import hashlib
import json
import os
import re
from pathlib import Path
from datetime import date
import shutil
import subprocess
import tempfile

# Only analysis shards read by the site loader. Keep direct APIs, HTML, media,
# external paper clients and existing .gz archives at their original paths.
PACK = {'derivative-reports', 'observed-terms', 'warrant-history', 'option-history', 'warrant-liquidity',
        'stock-institutional', 'stock-warrant-directory', 'market-completion',
        'market-supplement', 'warrants-by-underlying', 'warrant-branches',
        'stock-institutional-trends', 'option-settlement-study', 'warrant-spreads',
        'warrant-relationship', 'stock-option-watch'}
LIMIT = 1_000_000_000


def packed_report_links(data):
    # Standalone HTML also links to the machine-readable edition. The main
    # app restores the original JSON on download. Standalone pages have no JS.
    folder = data / 'derivative-reports'
    for path in folder.glob('*.html'):
        filename = path.name.removesuffix('.html').removesuffix('.en') + '.json'
        html = path.read_text(encoding='utf-8')
        link = f'href="{filename}"'
        if link not in html:
            continue
        if not (folder / (filename + '.gz')).is_file():
            raise ValueError('Missing downloadable report ' + filename)
        html = html.replace(link, f'download href="{filename}.gz"')
        html = html.replace('>下載 JSON</a>', '>下載 JSON (.gz)</a>').replace(
            '>Download JSON</a>', '>Download JSON (.gz)</a>')
        path.write_bytes(html.encode('utf-8'))


def share_views(out):
    """Give each public edition its own crawler-visible URL. Leave the archived files intact."""
    from html import escape
    origin = 'https://liaontu.github.io/derivatives-analysis/'
    labels = {'daily': ('日報', 'Daily'), 'weekly': ('週報', 'Weekly'),
              'monthly': ('月報', 'Monthly'), 'period': ('期間報告', 'Period')}
    (out/'share').mkdir(exist_ok=True)
    (out/'share/reader.css').write_text("body{margin:0;font:16px/1.55 system-ui;color:#193848}header{padding:18px max(5vw,16px);background:#f2f8f8;border-bottom:1px solid #a7c9c6}nav{display:flex;align-items:center;gap:1em;flex-wrap:wrap}a{color:#075c53;text-underline-offset:4px}h1{font-size:clamp(20px,3vw,32px);line-height:1.25;margin:.4em 0}p{margin:5px 0}small{overflow-wrap:anywhere;color:#456}iframe{width:100%;height:78vh;border:0}:focus-visible{outline:3px solid #126e97}",encoding='utf-8')
    public_urls=[]
    for name, route, titles in [
        ('derivative-reports', 'derivative-report', ('期貨與選擇權', 'Futures & options')),
        ('warrant-series-reports', 'series-report', ('權證市場', 'Warrant market'))
    ]:
        folder = out/'share'/name
        folder.mkdir(parents=True)
        for row in json.loads((out/'data/derivatives'/(name+'.json')).read_bytes())['items']:
            key, kind = row['id'], row['kind']
            if not re.fullmatch('[A-Za-z0-9_-]+',key) or kind not in labels:
                raise ValueError('Unsupported report identifier '+key)
            for en in (False,True):
                lang, ext = ('en','.en.html') if en else ('zh-Hant','.html')
                alternate = key+('.html' if en else '.en.html')
                alt = '繁體中文' if en else 'English'
                through = escape(row.get('dataThrough') or row['periodEnd'])
                start,end = escape(row['periodStart']),escape(row['periodEnd'])
                brand = 'Derivative Insight' if en else '衍生視界'
                label = escape(titles[en])+' · '+labels[kind][en]
                title = f'{label} · {end} · {key}'
                status = ('Archived revision' if en else '已封存舊版') if row.get('archiveState')=='superseded' else ('Dated edition' if en else '定期報告')
                desc = (f'{status} · {start} – {end} · Data through {through}. View the saved report and compare revisions.'
                        if en else f'{status} · {start} 至 {end} · 資料截至 {through}。可查看當時的原始報告與版本差異。')
                path = f'data/derivatives/{name}/{key}{ext}'
                url = f'{origin}share/{name}/{key}{ext}'
                app = f'../../?lang={lang}#{route}?kind={kind}&amp;report={key}'
                if not (out/path).is_file():
                    raise ValueError('Missing original '+path)
                archived = row.get('archiveState') == 'superseded'
                index_policy = '<meta name="robots" content="noindex,follow">' if archived else ''
                if not archived:
                    public_urls.append(url)
                file = folder/(key+ext)
                file.write_text(f"""<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title} · {brand}</title><meta name="description" content="{desc}">
<link rel="canonical" href="{url}"><link rel="alternate" hreflang="{'zh-Hant' if en else 'en'}" href="{alternate}">
<meta property="og:title" content="{title}"><meta property="og:type" content="article">
<meta property="og:url" content="{url}"><meta property="og:description" content="{desc}">
<meta property="og:image" content="{origin}paper/icon-512.png"><meta property="og:image:alt" content="{brand}">
<meta property="og:site_name" content="{brand}"><meta name="twitter:card" content="summary">
<link rel="stylesheet" href="../reader.css">{index_policy}</head>
<body><header><nav><b>{brand}</b><a href="{app}">{'Compare editions' if en else '開啟此版本與修訂比較'}</a>
<a href="../../{path}">{'Open full report' if en else '展開完整報告'}</a><a href="{alternate}" lang="{'zh-Hant' if en else 'en'}">{alt}</a></nav>
<h1>{label} · {end}</h1><p>{desc}</p><small>{key}</small></header><main>
<iframe title="{title}" sandbox src="../../{path}"></iframe></main></body></html>""",encoding='utf-8')

    if len(public_urls)!=len(set(public_urls)):
        raise ValueError('Duplicate share route')
    (out/'sitemap.xml').write_text('<?xml version="1.0" encoding="utf-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+
        ''.join('<url><loc>'+escape(u)+'</loc></url>' for u in [origin]+sorted(public_urls))+'</urlset>',encoding='utf-8')


def capacity_plan(sizes, before=None, limit=LIMIT):
    previous = (before or {}).get('categoryBytes', {})
    total = sum(sizes.values())
    delta = {k:sizes.get(k,0)-previous.get(k,0) for k in set(sizes)|set(previous)}
    return {'bytes':total,'status':'blocked' if total>=limit else 'warning' if total>=limit-limit//10 else 'ok',
            'buffer':limit-limit//10-total, 'remaining':limit-total,
            'net':total-sum(previous.values()) if previous else None,
            'largest':sorted((delta if previous else sizes).items(),key=lambda x:(-x[1],x[0]))[:5]}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def validate_catalog(data):
    catalog = json.loads((data/'warrant-catalog.json').read_bytes())
    codes = json.loads((data/'warrant-code-index.json').read_bytes())['codes']
    found = {}
    for item in catalog['items']:
        stock = item['code']
        if not stock.isalnum():
            raise ValueError('Invalid underlying')
        rows = json.loads((data/'warrants-by-underlying'/(stock+'.json')).read_bytes())['rows']
        if len(rows) != item['count'] or any(r['underlying'] != stock for r in rows):
            raise ValueError('Inconsistent shard '+stock)
        for row in rows:
            if row['code'] in found:
                raise ValueError('Duplicate warrant '+row['code'])
            found[row['code']] = stock
    if found != codes or len(found) != catalog['count']:
        raise ValueError('Warrant index does not match shards')
    return len(found)


def stock_snapshot(data):
    """One public aggregate file, independent of the user and their watchlist."""
    def read(name):
        path = data / (name + '.json')
        if not path.exists() and path.with_suffix('.json.gz').exists():
            return json.loads(gzip.decompress(path.with_suffix('.json.gz').read_bytes()))
        return json.loads(path.read_bytes())

    rankings = read('warrant-branches')
    spreads = {item['code']: item for item in read('warrant-spreads')['items']}
    option_day = read('stock-option-watch').get('latest')
    options = {}
    if option_day:
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', option_day):
            raise ValueError("Bad stock option date")
        for row in read('stock-option-watch/' + option_day)['stocks'].values():
            options.setdefault(row['code'], 0)
            options[row['code']] += len(row['pairs'])
    branches = defaultdict(list)
    for row in rankings['items']:
        branches[row['underlying']].append(row)
    result = {}
    for item in read('warrant-catalog')['items']:
        code = item['code']
        if not re.fullmatch('[0-9]{4}', code):
            continue
        rows = read('warrants-by-underlying/'+code)['rows']
        day = max((row['date'] for row in rows if row.get('date')), default=None)
        if not day:
            continue
        active = [r for r in rows if r.get('date') == day]
        by_code = {r['code']:r for r in active}
        trades = [r for r in active if type(r.get('volume')) in (int, float) and r['volume'] >= 0]
        def volume(cp):
            matches = [r['volume'] for r in trades if r['cp']==cp]
            return sum(matches) if matches else None
        ranked = [r for r in branches[code] if r['code'] in by_code and r.get('quoteDate') == day]
        comparable = [r for r in ranked if r.get('status')=='ok' and r.get('date')==day
                      and r.get('count',0)>0 and r.get('volume')==by_code[r['code']].get('volume')]
        spread = spreads.get(code, {})
        result[code] = dict(date=day, total=len(rows), known=len(trades), calls=volume('C'),
                            puts=volume('P'), ranked=len(comparable), tracked=len(ranked),
                            signals=spread.get('signals') if spread.get('status')=='ok' and spread.get('date')==day else None,
                            options=options.get(code), optionDate=option_day)
    return {'version':1, 'stocks':result}


def extra_views(data):
    def read(key):
        return json.loads((data/(key+'.json')).read_bytes())

    if __package__:
        from .insight_research import controls, register
        from .insight_evidence import study_dates, operational, ranks, linked_dates, desk_ledger
    else:
        from insight_research import controls, register
        from insight_evidence import study_dates, operational, ranks, linked_dates, desk_ledger
    if __package__:
        from .verify_release import release_index
    else:
        from verify_release import release_index
    yield 'release-index', release_index(data)
    yield 'ranked-controls', controls(data)
    yield 'study-register', study_dates(data,register(data))
    yield 'audit-rollup', operational(data)
    yield 'desk-ledger', desk_ledger(data)
    yield 'journal-ranks', ranks(data)
    yield 'market-dates', linked_dates()
    # Avoid transferring full contract history and thousands of individual
    # publication receipts before the first chart can be drawn.
    futures, inst = read('futures'), read('futures-institutional')
    receipt = read('check-series-reports')
    proof = receipt.get('publication') or {}
    receipt['publication'] = {k:v for k,v in proof.items() if k not in ('verifiedFiles','expected')}
    receipt['publication']['fileCount'] = len(proof.get('verifiedFiles',[]))
    contracts = {'TX','TXF','MTX','MXF','TMF','TE','TEF','TF','TFF'}
    history = read('market-history')
    branches = read('warrant-branches')
    yield 'stock-snapshot', stock_snapshot(data)
    yield 'overview-data', {
        'futures': {'date':futures['date'],'rows':[r for r in futures['rows'] if r['contract'] in contracts and r['session']=='一般' and '/' not in r['month']]},
        'institutional': {'date':inst['date'],'rows':[r for r in inst['rows'] if r['contract']=='臺股期貨']},
        'historyStatus':history['status'], 'historyWindow':[history.get('start'),history.get('end')],
        'branchStatus':branches.get('status'), 'pendingCount':branches.get('errorCount'),
        'receipt':receipt,
    }
    research = read('stock-institutional-research/outcomes')
    paired = []
    for item in research['items']:
        row = {k:item.get(k) for k in ('id','code','date','market','rule','inputRevised')}
        row['warrant'] = {'code':(item.get('warrant') or {}).get('code')}
        row['outcomes'] = {n:{k:x.get(k) for k in ('entryDate','exitDate','phase','stockPct','warrantPct')}
                           for n,x in item['outcomes'].items()}
        paired.append(row)
    yield 'paired-events', {'asOf':research['asOf'], 'items':paired}
    directory = read('stock-warrant-directory')
    branch = read('warrant-branches')
    quality = read('warrant-liquidity')
    sources = []
    def register(name, url, day, fetched, method):
        sources.append({'name':name, 'endpoint':url, 'date':day, 'checked':fetched,
                        'method':method, 'attribution':'列明來源、資料日與原始連結，其他標示義務待核對',
                        'terms':'https://www.twse.com.tw/zh/terms/use.html' if 'twse.com.tw/' in url else None,
                        'rights':dict.fromkeys(['display','download','redistribute','paid','transfer'], '待核對')})
    for r in read('manifest')['sources']:
        raw = (r.get('provenance') or {}).get('rawEvidence') or {}
        register(r['label'],raw.get('url') or r['url'],r.get('date'),r.get('fetchedAt'),
                 '官方報表查詢' if raw.get('parameters') else '公開端點／來源報表')
    labels={'listedCompanies':'上市公司','otcCompanies':'上櫃公司','listedIssues':'上市權證發行','otcIssues':'上櫃權證發行'}
    for k, url in directory['sourceUrls'].items():
        register(labels.get(k,k),url,directory['sourceDates'].get(k),directory.get('checkedDay'),'OpenAPI')
    for name, url in [('交易日曆','https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json&date=YYYY0101'),
                      ('集中市場公告','https://www.twse.com.tw/rwd/zh/news/newsList?response=json')]:
        register(name,url,None,None,'官方 JSON')
    register('富邦證券／嘉實資訊','https://fubon-ebrokerdj.fbs.com.tw/z/zc/zco/zco_{code}_1.djhtm',
             None,branch.get('updatedAt'),'公開排行 HTML，買賣各前 15 名')
    register('權證報價品質','https://warrants.twse.com.tw/Query.aspx',quality.get('date'),
             quality.get('checkedAt'),'逐家公開表單 CSV')
    if (data/'research-context.json').exists():
        context = read('research-context')
        for key, title, url in [
            ('spot','加權指數收盤','https://www.twse.com.tw/rwd/zh/TAIEX/MI_5MINS_HIST'),
            ('margin','上市融資融券','https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN'),
            ('borrow','上市借券賣出餘額','https://www.twse.com.tw/rwd/zh/marginTrading/TWT93U'),
            ('events','上市公司重大訊息','https://openapi.twse.com.tw/v1/opendata/t187ap04_L'),
            ('usd','Frankfurter · EUR per USD','https://api.frankfurter.dev/v1/'),
            ('wti','EIA · WTI 現貨','https://www.eia.gov/dnav/pet/hist/rwtcd.htm')]:
            register(title,url,context.get(key,{}).get('date'),None,
                     '來源暫缺，保留上次資料' if key in context.get('unavailable',[]) else '公開日資料')
    terms={
        'taifex.com.tw':'https://www.taifex.com.tw/cht/6/iTRule',
        'tpex.org.tw':'https://www.tpex.org.tw/zh-tw/service/data/product/regulation.html',
        'cboe.com':'https://www.cboe.com/data/market-data-services/document-library',
        'twse.com.tw':'https://twse-regulation.twse.com.tw/TW/law/DAT08_print.aspx?FLCODE=FL007129'}
    from urllib.parse import urlsplit
    for row in sources:
        host=urlsplit(row['endpoint']).hostname or ''
        row['terms']=next((v for k,v in terms.items() if host==k or host.endswith('.'+k)),row['terms'])
        row['commercialAllowlist']=[]
        row['evidence']='Reference only, no commercial approval inferred'
    # This deployment serves public research only. A missing decision never enables another use.
    scopes = ['paid-data', 'resale', 'transfer', 'personalized-alerts', 'paid-research']
    yield 'source-register', {'sources':sources,'mode':'free-public',
        'services':[dict(service=s, enabled=False, allowedFields=[], evidence=None, reviewedAt=None)
                    for s in scopes]}
    session = read('paper-market')['sessions'][-1]
    day = session['date']
    folder = data/'paper-warrants'/day

    def unpack(key):
        doc = json.loads(gzip.decompress((folder/(key+'.json.gz')).read_bytes()))
        if doc['date'] != day:
            raise ValueError('Paper archive day mismatch')
        return doc

    catalog = unpack('catalog')['items']
    eligible = {r[0] for r in catalog}
    if len(eligible) != session['warrantBook']['count']:
        raise ValueError('Paper catalog count mismatch')
    codes = read('warrant-code-index')['codes']
    quotes = read('warrants-preview')
    dates = {s['date'] for s in read('manifest')['sources'] if s['id'] in ('twse-warrants','tpex-warrants')}
    result = {'date':day, 'sameDay':dates=={day}, 'market':len(codes),'preview':len(quotes['rows']),
              'paper':len(eligible),'next':session['nextSession'], 'excluded':[], 'onlyPaper':[]}
    if result['sameDay']:
        book = {r['code']:r for bucket in session['warrantBook']['buckets'] for r in unpack(bucket)['rows'] if r['code'] not in eligible}
        for code in sorted(set(codes)-eligible):
            r = book.get(code,{})
            if r.get('settlementOnly'):
                reason = '僅供結算'
            elif r.get('lastTrade') and r['lastTrade'] < session['nextSession']:
                reason = '已過下次撮合可用的最後交易日'
            elif r.get('quoteUnavailable'):
                reason = '缺少當日報價，不可下單'
            elif r.get('nextHalt'):
                reason = '下期暫停交易'
            elif not r.get('lastTrade'):
                reason = '最後交易日或條款待核對'
            else:
                reason = '其他限制，待核對'
            result['excluded'].append({'code':code,'name':r.get('name'),'lastTrade':r.get('lastTrade'),'reason':reason})
        result['onlyPaper'] = sorted(eligible-set(codes))
    yield 'catalog-review', result


def media_html(path):
    html = path.read_text(encoding='utf-8')
    icon = '../../paper/icon-192.png' if path.parent.name!='media' else '../paper/icon-192.png'
    html = html.replace('<meta charset="utf-8">', f'<meta charset="utf-8"><link rel="icon" href="{icon}">', 1)
    prefix = '../' if path.parent.name=='media' else '../../'
    html = html.replace('<meta charset="utf-8">', f'<meta charset="utf-8"><link rel="stylesheet" href="{prefix}assets/language.css"><script type="module" src="{prefix}assets/i18n.mjs"></script>', 1)
    html = html.replace('<main><nav aria-label="返回導覽">','<main><nav aria-label="返回導覽"><button type="button" lang="en" data-language-switch>English</button>',1)
    if '<video' not in html:
        return html
    def subtitles(match):
        block = match.group()
        if '<track' in block:
            return block
        source = re.search(r'<source src="([^"]+)"', block)
        if not source:
            return block
        name = {'full-video.mp4':'captions.vtt', 'video.mp4':'captions.vtt',
                'vertical-highlights.mp4':'highlights-captions.vtt'}.get(source[1])
        if not name or not (path.parent/name).is_file():
            return block
        clip = 'highlights' if source[1]=='vertical-highlights.mp4' else 'cross' if source[1]=='full-video.mp4' else 'stock'
        return block.replace('</video>', f'<track kind="captions" src="{name}" srclang="zh-Hant" label="繁體中文" default><track kind="captions" src="{prefix}assets/{clip}.en.vtt" srclang="en" label="English (translated)"></video>')
    html = re.sub(r'<video[^>]*>.*?</video>', subtitles, html, flags=re.S)
    html = re.sub(r'<video\b([^>]*)>',lambda m:'<video preload="none"'+re.sub(r'\s+preload=(?:"[^"]*"|\x27[^\x27]*\x27|[^\s>]+)','',m[1])+'>',html)
    return html.replace('</h1>', '</h1><p>衍生視界收錄的 FlowScope 市場研究專題。圖卡與影片依製作時的行情整理，最新資料請回分析站核對。</p>', 1)


# Only ingestion evidence, never consumer datasets, dated reports or media.
def evidence_only(path):
    return (path.startswith('market-history/sources/') and path.endswith('.raw.gz')
            or path.startswith(('research-inputs/', 'stock-institutional-sources/')) and path.endswith('.json.gz'))


def quote_evidence(data):
    """Move only verified ingestion CSV copies to the commit archive. Keep the latest three sessions on both hosts."""
    root=data/'warrant-liquidity'
    if not (root/'days').is_dir() or not (root.parent.parent.parent/'.git').exists():
        return {}
    folders=sorted(p for p in (root/'days').iterdir() if p.is_dir() and re.fullmatch(r'20\d\d-\d\d-\d\d',p.name))
    if len(folders)<=3 or not (data/'warrant-liquidity.json').exists():
        return {}
    active=json.loads((data/'warrant-liquidity.json').read_bytes()).get('date')
    if not active:return {}
    files={}
    for folder in folders[:-3]:
        if folder.name>=active:continue
        for pointer in sorted(folder.glob('????.json')):
            if not re.fullmatch('[A-Z0-9]{4}',pointer.stem):continue
            receipt=json.loads(pointer.read_bytes())
            src=receipt.get('source',{})
            sha=src.get('sha256','')
            name=src.get('path','')
            if (not re.fullmatch('[0-9a-f]{64}',sha) or name!='warrant-liquidity/raw/'+sha+'.csv.gz'
                or src.get('issuer')!=pointer.stem or src.get('date')!=folder.name or receipt.get('date')!=folder.name):
                continue
            raw=(data/name).read_bytes()
            if digest(gzip.decompress(raw))!=sha:raise ValueError('Invalid quotation evidence '+name)
            files[name]=dict(date=folder.name,issuer=pointer.stem,csvSha256=sha,rows=receipt.get('rowCount'))
    return files


def evidence_index(source, entries):
    revision = None
    if (source/'.git').exists() and entries:
        revision = subprocess.check_output(['git','rev-parse','HEAD'], cwd=source, text=True).strip()
        tree = subprocess.check_output(['git','ls-tree','-r',revision,'--','data/derivatives'], cwd=source, text=True)
        tracked = {line.split('\t',1)[1]:line.split()[2] for line in tree.splitlines()}
        missing = [p for p, row in entries.items() if tracked.get(p) != row['blob']]
        if missing:
            raise ValueError('Ingestion evidence missing from the original revision: '+str(missing[:3]))
    elif entries and os.environ.get('GITHUB_REPOSITORY') == 'liaontu/derivatives-analysis' and os.environ.get('GITHUB_ACTIONS') and source == Path.cwd().resolve():
        raise ValueError('Cannot verify original evidence without checkout')
    prefix = 'https://raw.githubusercontent.com/liaontu/derivatives-analysis/'+revision+'/' if revision else None
    return dict(commit=revision, base=prefix, files=entries)


def build(source, target):
    if target.exists() or target.is_relative_to(source):
        raise ValueError('Specify a new destination outside the input tree')
    data = source/'data/derivatives'
    count = validate_catalog(data)
    hashes = defaultdict(dict)
    evidence = {}
    quotes = quote_evidence(data)
    report = dict(inputBytes=0, dataBytes=0, warrants=count, packedFiles=0, limitBytes=LIMIT)
    target.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        out = Path(tmp)/'site'
        out.mkdir()
        for folder in ['assets','paper','data','media','automation/derivatives']:
            directory = source/folder
            if folder == 'automation/derivatives':
                paths = [directory/'taiwan-calendar.json']
            else:
                paths = directory.rglob('*')
            for path in paths:
                if path.is_symlink():
                    raise ValueError('Symlink is not a public asset')
                if path.name.endswith('.test.mjs') or path.suffix in ('.tmp','.pyc') or '__pycache__' in path.parts:
                    continue
                if not path.is_file() or any(part.startswith('.') for part in path.relative_to(source).parts):
                    continue
                if path.is_relative_to(data) and (path.relative_to(data).as_posix() in quotes or evidence_only(path.relative_to(data).as_posix())):
                    raw = path.read_bytes()
                    report['inputBytes'] += len(raw)
                    blob = hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
                    evidence[path.relative_to(source).as_posix()] = dict(sha256=digest(raw), size=len(raw), blob=blob, **quotes.get(path.relative_to(data).as_posix(),{}))
                    continue
                dest = out/path.relative_to(source)
                dest.parent.mkdir(exist_ok=True, parents=True)
                report['inputBytes'] += path.stat().st_size
                if folder == 'media' and path.suffix=='.html':
                    dest.write_text(media_html(path),encoding='utf-8')
                    continue
                if folder == 'data':
                    report['dataBytes'] += path.stat().st_size
                if path.is_relative_to(data) and path.suffix == '.json':
                    raw = path.read_bytes()
                    key = path.relative_to(data).as_posix()[:-5]
                    group = key.split('/')[0] if '/' in key else 'root'
                    hashes[group][key] = digest(raw)
                    if group in PACK:
                        dest = dest.with_suffix('.json.gz')
                        zipped = gzip.compress(raw, compresslevel=9, mtime=0)
                        if gzip.decompress(zipped) != raw:
                            raise ValueError(key)
                        dest.write_bytes(zipped)
                        report['packedFiles'] += 1
                        continue
                shutil.copyfile(path, dest)
        subprocess.run(['node', str(source/'scripts/english_reports.mjs'), str(out/'data/derivatives')], check=True)
        if 'derivative-reports' in PACK:
            packed_report_links(out/'data/derivatives')
        for key, value in extra_views(data):
            raw = encode(value)
            (out/'data/derivatives'/(key+'.json')).write_bytes(raw)
            hashes['root'][key] = digest(raw)
        evidence_raw = encode(evidence_index(source, evidence))
        (out/'data/derivatives/source-archive.json').write_bytes(evidence_raw)
        hashes['root']['source-archive'] = digest(evidence_raw)
        report.update(evidenceFiles=len(evidence), evidenceBytes=sum(i['size'] for i in evidence.values()))
        share_views(out)
        if __package__:
            from .research_snapshot import snapshot
        else:
            from research_snapshot import snapshot
        study = encode(snapshot(data))
        (out/'data/derivatives/studio.json').write_bytes(study)
        hashes['root']['studio'] = digest(study)
        # Small, per-section integrity maps, fetched on demand.
        groups = {}
        (out/'checks').mkdir()
        for group, values in hashes.items():
            raw = encode(values)
            groups[group] = digest(raw)
            (out/'checks'/(group+'.json')).write_bytes(raw)
        revision = digest(encode(groups))[:16]
        # Independent stdlib repricing of the exact browser bundle before publishing.
        import runpy
        crosscheck = runpy.run_path(str(out/'assets/model-audit.py.txt'))['gate']
        js = """import {models} from './quant.mjs';
const base={kind:'C',spot:100,future:103,strike:100,vol:20,days:365,steps:200,paths:200,rate:5,carry:0,borrow:0,seed:47,kappa:1,xi:.25,rho:-.5,longVol:20,dividend:0,exDay:0};
const cases=[{},{kind:'P'},{spot:300},{spot:30},{days:0},{vol:0},{days:1},{kind:'P',dividend:1.4,exDay:100,borrow:.5},{kind:'P',days:4,carry:2}];
console.log(JSON.stringify(cases.map(v=>{const x={...base,...v};return {x,m:models(x)}})))"""
        cases = json.loads(subprocess.check_output(['node','--input-type=module','-e',js],cwd=out/'assets',timeout=45))
        if len(cases)!=9 or not all(crosscheck(case) for case in cases):
            raise ValueError('pricing gate')
        critical = ['assets/execution.mjs','assets/hub.mjs','assets/strategy-engine.mjs','assets/strategy-suite.mjs','assets/model-audit.py.txt','assets/quant-desk.mjs','assets/quant.mjs','assets/replay.py.txt','assets/studio.css','assets/studio.mjs','assets/studio-ui.mjs','assets/guide.mjs','assets/studio-model.mjs','assets/desk.css','assets/signal-cost.mjs','assets/audit-desk.mjs','assets/us.mjs','assets/review.mjs','assets/review-model.mjs','assets/review.css','assets/i18n.mjs','assets/en-text.mjs','assets/en-copy.mjs','assets/en-catalog.mjs','assets/language.css',
                    'assets/market-history.mjs','assets/daily-table.mjs','assets/pipeline-health.mjs','assets/app.mjs','assets/workspace.mjs','assets/workspace.css','assets/release.mjs','assets/research-book.mjs',
                    'assets/comparison.mjs','assets/study-kit.mjs',
                    'paper/index.html','paper/daily.mjs','paper/app.mjs','paper/reflection.mjs','paper/paper.css','paper/sw.js',
                    'paper/engine/accounting.js','paper/engine/combinations.js','paper/engine/ticket.js']
        manifest = dict(revision=revision, packed=sorted(PACK), groups=groups, commit=os.environ.get('GITHUB_SHA'),
                        entrypoints={p:digest((out/p).read_bytes()) for p in critical})
        html = (source/'index.html').read_text(encoding='utf-8')
        html = html.replace('<head>', '<head><script type="application/json" id="release-data">'+encode(manifest).decode()+'</script>', 1)
        (out/'index.html').write_text(html, encoding='utf-8')
        (out/'.nojekyll').touch()
        sizes, dated = defaultdict(int), defaultdict(int)
        for item in out.rglob('*'):
            if not item.is_file():
                continue
            name, size = item.relative_to(out).as_posix(), item.stat().st_size
            group = name.split('/')[2] if name.startswith('data/derivatives/') and name.count('/') >= 3 else name.split('/')[0]
            sizes[group] += size
            match = re.search(r'(?<!\d)20\d{2}-\d{2}-\d{2}(?!\d)', name)
            if match:
                try:
                    stamp = date.fromisoformat(match[0])
                except ValueError:
                    continue
                if stamp <= date.today():
                    dated[match[0]] += size
        recent = dict(sorted(dated.items())[-7:])
        peak = max(recent.values(), default=0)
        report.update(revision=revision, siteBytes=sum(sizes.values()), categoryBytes=sizes,
                      datedFilesOnly=recent, daysAtPeakDatedVolume=max(0,LIMIT-sum(sizes.values()))//peak if peak else None)
        report['remainingBytes'] = LIMIT - report['siteBytes']
        # Publish only aggregate byte counts. Include the capacity file in its own total.
        base_bytes = report['siteBytes']
        capacity_size = 0
        for _ in range(10):
            report['siteBytes'] = base_bytes + capacity_size
            sizes['capacity.json'] = capacity_size
            report['remainingBytes'] = LIMIT - report['siteBytes']
            report['daysAtPeakDatedVolume'] = max(0, report['remainingBytes']) // peak if peak else None
            capacity = encode(dict(schema=1, commit=manifest['commit'], revision=revision,
                                   categoryBytes=sizes, siteBytes=report['siteBytes'], limitBytes=LIMIT,
                                   remainingBytes=report['remainingBytes'], warningBytes=LIMIT // 10,
                                   datedFilesOnly=recent, daysAtPeakDatedVolume=report['daysAtPeakDatedVolume']))
            if len(capacity) == capacity_size:
                break
            capacity_size = len(capacity)
        else:
            raise ValueError('Capacity summary length did not converge')
        (out/'capacity.json').write_bytes(capacity)
        plan = capacity_plan(sizes)
        print('Capacity before publication', plan)
        if report['remainingBytes'] <= LIMIT // 10:
            print(f"::warning::Published site capacity remaining {report['remainingBytes']:,} bytes. Preserve the archive and plan a storage migration.")
        if report['siteBytes'] >= LIMIT:
            raise ValueError(report)
        out.rename(target)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    print(json.dumps(build(args.source.resolve(), args.destination.resolve()), indent=2))

