"""Optional end-of-day inputs. A bad response never replaces a confirmed series."""
import datetime as dt
import html
import json
import re
from pathlib import Path
from urllib.request import urlopen
from concurrent.futures import ThreadPoolExecutor

TWSE = 'https://www.twse.com.tw/rwd/zh/'
OPEN = 'https://openapi.twse.com.tw/v1/opendata/t187ap04_L'
WTI = 'https://www.eia.gov/dnav/pet/hist/rwtcd.htm'
USD = 'https://api.frankfurter.dev/v1/'

def read(url):
    with urlopen(url,timeout=18) as response:
        if not response.url.startswith('https://'):
            raise ValueError('Transport')
        body=response.read(6000001)
        if len(body)>6000000: raise ValueError('Size')
    text=body.decode('utf-8-sig')
    return text if url==WTI else json.loads(text)

def roc(s):
    v=s.replace('/','').strip()
    if not re.fullmatch(r'\d{7}',v): raise ValueError('Date')
    return dt.date(int(v[:3])+1911,int(v[3:5]),int(v[5:])).isoformat()

def count(s):
    s=str(s).replace(',','').strip()
    return int(s) if s.isdigit() else None

def credit(obj,day,borrow=False):
    if obj['stat']!='OK' or obj['date']!=day.replace('-',''): raise ValueError('Date mismatch')
    table=obj if borrow else obj['tables'][-1]
    idx=[8,12] if borrow else [5,6,11,12]
    expected=['前日餘額','當日餘額'] if borrow else ['前日餘額','今日餘額']*2
    if [table['fields'][i] for i in idx]!=expected: raise ValueError('Units')
    out={}
    for row in table['data']:
        code=row[0].strip()
        if not re.fullmatch(r'\d{4}',code): continue
        if code in out: raise ValueError('Duplicate')
        out[code]=[count(row[i]) for i in idx]
    if len(out)<100: raise ValueError('Incomplete')
    return {'date':day,'rows':out}

def oil(text):
    result={}
    for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>',text,re.S|re.I):
        cells=[html.unescape(re.sub(r'<[^>]*>','',x)).strip() for x in re.findall(r'<td\b[^>]*>(.*?)</td>',row,re.S|re.I)]
        if len(cells)!=6 or not re.match(r'^\d{4} [A-Z][a-z]+-',cells[0]): continue
        monday=dt.datetime.strptime(cells[0].split(' to ')[0].replace('- ','-'),'%Y %b-%d').date()
        for i,value in enumerate(cells[1:]):
            if re.fullmatch(r'\d+\.\d+',value): result[(monday+dt.timedelta(days=i)).isoformat()]=float(value)
    return dict(sorted(result.items())[-120:])

def refresh(day,previous,fetch=read):
    end=dt.date.fromisoformat(day)
    compact=day.replace('-','')
    def spots():
        result={}
        for k in [0,1,2,3]:
            month=(end.replace(day=1)-dt.timedelta(days=30*k-12 if k else 0)).strftime('%Y%m01')
            doc=fetch(TWSE+'TAIEX/MI_5MINS_HIST?response=json&date='+month)
            if doc['fields'][-1]!='收盤指數': raise ValueError('TAIEX fields')
            for r in doc['data']:
                date=roc(r[0])
                if date<=day: result[date]=float(r[-1].replace(',',''))
        return result
    def news():
        rows=fetch(OPEN)
        out=[{'code':r['公司代號'].strip(),'date':roc(r['發言日期']),'subject':r['主旨 '].strip()[:175]} for r in rows if re.fullmatch(r'\d{4}',r['公司代號'].strip()) and r['主旨 '].strip()]
        if not out: raise ValueError('No announcements')
        latest=max(x['date'] for x in out)
        if latest>dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date().isoformat():raise ValueError('Future news')
        seen=set()
        items=[]
        for r in sorted(out+previous.get('events',{}).get('rows',[]),key=lambda r:r['date'],reverse=True):
            key=(r['code'],r['date'],r['subject'])
            if key not in seen:
                items.append(r)
                seen.add(key)
        return {'date':latest,'rows':items[:1500]}
    def dollar():
        doc=fetch(USD+(end-dt.timedelta(days=170)).isoformat()+'..?base=EUR&symbols=USD')
        if doc['base']!='EUR':raise ValueError('FX base')
        return {d:round(1/v['USD'],7) for d,v in doc['rates'].items() if v.get('USD',0)>0 and d<=day}
    tasks={'spot':spots,'wti':lambda:oil(fetch(WTI)),'usd':dollar,'events':news,
           'margin':lambda:credit(fetch(TWSE+'marginTrading/MI_MARGN?response=json&date='+compact+'&selectType=ALL'),day),
           'borrow':lambda:credit(fetch(TWSE+'marginTrading/TWT93U?response=json&date='+compact),day,True)}
    output={**previous,'target':day,'unavailable':[]}
    with ThreadPoolExecutor(3) as pool:
        jobs={key:pool.submit(fn) for key,fn in tasks.items()}
        for key,future in jobs.items():
            try:
                obj=future.result()
                if key in ('spot','wti','usd'):
                    values={d:v for d,v in obj.items() if dt.date.fromisoformat(d)<=end and 0<v<1000000}
                    if len(values)<10:raise ValueError('Coverage')
                    obj={'date':max(values),'rows':dict(sorted(values.items()))}
                if obj['date']<previous.get(key,{}).get('date',''): raise ValueError('Regressed')
                output[key]=obj
            except Exception:
                output['unavailable'].append(key)
    return output

if __name__=='__main__':
    root=Path('data/derivatives')
    target=json.loads((root/'stock-institutional.json').read_bytes())['date']
    path=root/'research-context.json'
    data=refresh(target,json.loads(path.read_bytes()) if path.exists() else {})
    path.with_suffix('.tmp').write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'),allow_nan=False),encoding='utf8')
    path.with_suffix('.tmp').replace(path)
    print(target,'Unavailable inputs:',data['unavailable'])
