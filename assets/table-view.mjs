// Read only currently rendered tables. Persist preferences, never table contents.
const text=x=>String(x??'').normalize('NFKC').replace(/\s+/g,' ').trim();
const collator=new Intl.Collator('zh-Hant',{numeric:true,sensitivity:'base'});
const value=x=>{const s=text(x).replace(/[,−]/g,c=>c===','?'':'-');return /^[-+]?\d+(\.\d+)?%?$/.test(s)?Number(s.replace('%','')):s};
export function viewRows(head,rows,{q='',sort=-1,desc=false,hide=[]}={}){
 const terms=text(q).toLowerCase().split(' '),indices=head.map((_,i)=>i).filter(i=>i===0||!hide.includes(i));
 const match=rows.filter(r=>terms.every(t=>text(r.join(' ')).toLowerCase().includes(t)));
 if(sort>=0&&sort<head.length)match.sort((a,b)=>{
  const p=value(a[sort]),r=value(b[sort]),empty=x=>['','—','-','N/A'].includes(x);
  if(empty(p)||empty(r))return +empty(p)-+empty(r);
  return (desc?-1:1)*(typeof p==='number'&&typeof r==='number'?p-r:collator.compare(p,r));
 });
 return [head,...match].map(r=>indices.map(i=>r[i]));
}
export function exportText(rows,sep=','){
 return rows.map(r=>r.map(x=>{
  const v=String(x??'').replace(/[\r\n\t]/g,' ');
  const safe=/^\s*[=+\-@]/.test(v.normalize('NFKC'))&&typeof value(v)!=='number'?"'"+v:v;
  return sep===','?'"'+safe.replaceAll('"','""')+'"':safe;
 }).join(sep)).join('\r\n')
}
function mount(){
 const source=document.querySelector('#dashboard-content,#content');if(!source||document.getElementById('table-reader'))return;
 const host=document.createElement('div');host.id='table-reader';host.setAttribute('translate','no');source.before(host);
 const root=host.attachShadow({mode:'open'});
 const t=(a,b)=>document.documentElement.lang.startsWith('en')?b:a;
 const add=(node,tag,s,attrs={})=>{const el=document.createElement(tag);el.textContent=s;node.append(el);for(const [key,v] of Object.entries(attrs))el.setAttribute(key,v);return el};
 add(root,'style',':host{display:block;min-width:0;margin:6px 0;font:14px/1.6 system-ui,sans-serif;color:#15423d}*{box-sizing:border-box}details{border:1px solid #c8dbd7;border-radius:10px;background:#f6fbfa;color:inherit;max-width:100%}summary{padding:10px 12px;font-weight:650;cursor:pointer}section{padding:0 12px 12px;min-width:0}.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:6px 0}button,select,input{background:white;color:#173d37;border:1px solid #8eaba6;border-radius:7px;font:inherit;padding:6px;min-width:0;max-width:100%}button,select,input[type=search]{min-height:40px}label{cursor:pointer;overflow-wrap:anywhere}button{cursor:pointer}button:hover{background:#d9eeea}*:focus-visible{outline:3px solid #c57114;outline-offset:2px}.sheet{overflow:auto;max-height:58vh;max-width:100%;background:#fff;color:#163e37;border-radius:8px}.dark,.dark td,.dark th{background:#102d32;color:#efffff}table{width:100%;border-spacing:0;font:inherit;color:inherit}th,td{background:white;text-align:right;padding:7px 10px;white-space:nowrap;border-bottom:1px solid #b6c9c833}th{position:sticky;top:0;z-index:2;background:#e0efec}tr>:first-child{text-align:left;position:sticky;left:0;z-index:1}tr>th:first-child{z-index:3}tr:hover td{box-shadow:inset 0 0 0 99px #54aa991a}output{display:block;overflow-wrap:anywhere}p{margin:4px 0}button:disabled{opacity:.55}');
 const box=add(root,'details',''),summary=add(box,'summary',''),panel=add(box,'section','');
 const btn=(n,s,fn)=>{const b=add(n,'button',s,{type:'button'});b.onclick=fn;return b};
 const bar=n=>add(n,'div','',{class:'bar'});
 const menu=(n,label,opts,pick)=>{const s=add(n,'select','',{'aria-label':label});opts.forEach(([v,l])=>add(s,'option',l,{value:v}));s.value=String(pick);return s};
 const read=()=>{
   const list=[];
   for(const table of source.querySelectorAll('table')){
    if(/^(reports|account|watchlist|paper|notes|private)$/.test(location.hash.slice(1).split('?')[0]))continue;
    if(!table.getClientRects().length||table.closest('dialog,[hidden],[aria-hidden=true]')||table.querySelector('input,textarea,select,table'))continue;
    const lines=[...table.rows].filter(r=>r.getClientRects().length&&!r.hidden);
    if(lines.length<2||!lines[0].querySelector('th'))continue;
    const data=lines.map(r=>[...r.cells].filter(c=>c.getClientRects().length).map(c=>text(c.innerText)));
    const [head,...rows]=data;
    if(head.length<2||rows.some(r=>r.length!==head.length))continue;
    list.push({head,rows,name:text(table.caption?.innerText||table.getAttribute('aria-label')||head.slice(0,3).join(' · ')).slice(0,96)});
   }
   return list
 };
 function render(){
  panel.replaceChildren();if(!box.open)return;
  const list=read(),top=bar(panel);
  const choice=menu(top,t('選擇表格','Table'),list.map(({name},i)=>[i,(i+1)+' · '+name]),0);
  btn(top,t('重新讀取','Reload'),render);
  if(!list.length){choice.remove();add(panel,'p',t('目前沒有可讀的單層表格。請等待資料載入或在報表頁重試。','No simple table is visible. Wait for loading or retry on a report page.'));return}
  const body=add(panel,'div','');
  const select=()=>{
   body.replaceChildren();const {head,rows,name}=list[choice.value];
   const key='table-view-v1/'+source.id+'/'+(/^(#[a-z-]{1,40})$/.test(location.hash.split('?')[0])?location.hash.split('?')[0]:'index')+'/'+head.length+'/'+choice.value;
   let saved;try{saved=JSON.parse(localStorage.getItem(key))}catch{}
   const pref=saved?.count===head.length?saved:{};
   let hide=Array.isArray(pref.hide)?pref.hide.filter(i=>Number.isInteger(i)&&i>0&&i<head.length):[];
   add(body,'p',t('目前畫面快照，只含已載入的列。改變來源篩選後請重新讀取。','Snapshot of visible loaded rows. Reload after changing source filters.'));
   const controls=bar(body),q=add(controls,'input','',{type:'search',placeholder:t('搜尋表格','Filter rows'),'aria-label':t('搜尋表格','Filter rows')});
   const order=menu(controls,t('排序','Sort'),[[-1,t('原順序','Original order')],...head.map((h,i)=>[i,h||'#'+(i+1)])],pref.sort??-1);
   const dir=menu(controls,t('方向','Direction'),[[0,t('小到大','Ascending')],[1,t('大到小','Descending')]],pref.desc?1:0);
   const size=menu(controls,t('字級','Size'),[14,16,18,22].map(x=>[x,x+'px']),pref.size||16);
   const theme=menu(controls,t('配色','Theme'),[['light',t('淺色','Light')],['dark',t('深色','Dark')]],pref.theme||'light');
   btn(controls,t('重設','Reset'),()=>{try{localStorage.removeItem(key)}catch{}select()});
   const cols=add(body,'details','');add(cols,'summary',t('顯示欄位','Columns'));const fields=bar(cols);
   head.forEach((h,i)=>{const label=add(fields,'label',''),c=add(label,'input','',{type:'checkbox'});label.append(h||'#'+(i+1));c.checked=!hide.includes(i);c.disabled=i===0;c.onchange=()=>{hide=c.checked?hide.filter(k=>k!==i):[...hide,i];refresh(true)}});
   const note=add(body,'output','',{role:'status'}),sheet=add(body,'div','',{class:'sheet',tabindex:0,role:'region','aria-label':name}),tools=bar(body);
   let result,page=0;
   const prev=btn(tools,t('上一頁','Previous'),()=>{page--;paint()}),next=btn(tools,t('下一頁','Next'),()=>{page++;paint()});
   const snapshot=()=>[[name],...result];
   btn(tools,'CSV',()=>{const url=URL.createObjectURL(new Blob(['\ufeff'+exportText(snapshot())],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='table-view.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),10000)});
   btn(tools,t('複製','Copy'),async()=>{try{await navigator.clipboard.writeText(exportText(snapshot(),'\t'));note.textContent+=' · '+t('已複製','Copied')}catch{note.textContent+=' · '+t('無法複製，請使用 CSV','Use CSV instead')}});
   btn(tools,t('列印','Print'),()=>{const w=window.open('','_blank');if(!w)return;w.opener=null;w.document.title=name;const p=w.document.createElement('pre');p.style='white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.7';p.textContent=exportText(snapshot(),'\t');w.document.body.append(p);w.print()});
   function paint(){
    sheet.replaceChildren();sheet.scrollTop=0;const total=result.length-1,from=page*60,to=Math.min(total,from+60);
    prev.disabled=page===0;next.disabled=to>=total;
    note.textContent=t('符合','Matched')+' '+total+' / '+rows.length+' · '+t('顯示','Showing')+' '+(total?from+1:0)+'–'+to+' · '+t('輸出所有符合列','Exports include all matches');
    const table=add(sheet,'table','',{'aria-label':name}),tr=add(add(table,'thead',''),'tr','');
    result[0].forEach(h=>add(tr,'th',h,{scope:'col'}));const dest=add(table,'tbody','');
    for(const row of result.slice(1+from,1+to)){const tr=add(dest,'tr','');row.forEach(x=>add(tr,'td',x))}
   }
   function refresh(save=false){
    const p={count:head.length,hide,sort:Number(order.value),desc:dir.value==='1',size:+size.value,theme:theme.value};
    result=viewRows(head,rows,{...p,q:q.value});page=0;sheet.style.fontSize=p.size+'px';sheet.className='sheet '+p.theme;paint();
    if(save)try{localStorage.setItem(key,JSON.stringify(p))}catch{note.textContent+=' · '+t('未儲存偏好','Preferences not saved')}
   }
   q.oninput=()=>refresh();order.onchange=dir.onchange=size.onchange=theme.onchange=()=>refresh(true);refresh()
  };
  choice.onchange=select;select()
 }
 function reset(){box.open=false;panel.replaceChildren();summary.textContent=t('表格閱讀器　選欄、篩選與匯出','Table reader · columns, filters and export')}
 box.ontoggle=render;reset();window.addEventListener('hashchange',reset);
 new MutationObserver(reset).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 window.addEventListener('pagehide',reset);
}
if(typeof document!=='undefined')mount();
