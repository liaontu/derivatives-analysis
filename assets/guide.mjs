// Only public aggregates may enter a support receipt. Never serialize a URL,
// DOM contents, access tokens, device details, watchlists or research notes.
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().startsWith(value)?value:null;
const time=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
const counts=(a,b)=>Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>=0&&a<=b&&b>0?[a,b]:null;
export function dailyState(m,v){
 const r=v?.summary||v?.report?.periods?.[1]?.totals?.combined;
 const day=date(m.latestReport);
 const sample=day&&day===(v?.summary?.date||v?.report?.date)?counts(r?.known,r?.total):null;
 const markets=['TWSE','TPEX','TDCC','market'].map(id=>date(m.sourceDates?.[id]));
 const slots=['morning','evening'].map(k=>['completed','pending'].includes(m.schedule?.[k])?m.schedule[k]:null);
 return {site:'FlowScope',day,sample,markets,slots,scheduled:date(m.schedule?.date),release:time(m.generatedAt),
  revised:Number.isSafeInteger(m.endpoints?.['reports/latest']?.coverage?.revised)?m.endpoints['reports/latest'].coverage.revised:null,
  limited:!sample||sample[0]<sample[1]||markets[0]!==day||markets[1]!==day||v?.report?.status==='partial'};
}
export function marketState(health,jobs,quotes){
 const groups=(Array.isArray(health?.groups)?health.groups:[]).filter(x=>x?.id);
 const markets=['tw-derivatives','tw-warrants','us-daily'].map(id=>groups.find(g=>g.id===id));
 const checks=[0,1,2].map(i=>{
  const job=jobs[i],c=job?.coverage,ratio=counts(c?.verified,c?.total);
  return {ratio,checked:time(job?.checkedAt),ok:!!ratio&&ratio[0]===ratio[1]&&c.complete===true&&job.outcome==='success'&&job.execution==='success'};
 });
 const quoteDate=date(quotes?.date);
 const sample=quoteDate&&quotes?.status==='ok'&&quoteDate===markets[1]?.dataThrough?counts(quotes.matched,quotes.catalogue):null;
 return {site:'Derivative Insight',day:date(markets[0]?.dataThrough),release:time(health?.checkedAt),quoteDate,sample,
  markets:markets.map(g=>date(g?.dataThrough)),checks,
  limited:!sample||sample[0]<sample[1]||checks.some(c=>!c.ok)||markets.some(g=>!date(g?.dataThrough))||groups.some(g=>g.status!=='current')};
}
export function support(state,category){
 const topic=['Data','Access','Privacy','Feedback'].includes(category)?category:'Feedback';
 const subject=state.site+' / '+topic+' / '+(state.day||'unknown');
 return 'mailto:sl25sl25sl251230@gmail.com?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(
  JSON.stringify(state,null,2)+'\n\n問題與重現步驟 / What happened and steps to reproduce\n\n請勿填入密碼、驗證碼或持倉 / No passwords, codes or holdings');
}
export function mountGuide({flow,open,load,t}){
 const heading=document.querySelector('.page-heading');
 if(!heading||document.querySelector('[data-reader-guide]'))return;
 const host=document.createElement('div');host.dataset.readerGuide='';host.translate=false;
 heading.after(host);
 const root=host.attachShadow({mode:'open'});
 function el(tag,parent,label,cls){
  const n=document.createElement(tag);if(label!=null)n.textContent=label;if(cls)n.className=cls;parent.append(n);return n;
 }
 el('style',root,':host{display:block;min-width:0;color:#19294b;font:inherit;line-height:1.55;margin:10px 0 15px}*{box-sizing:border-box}button,select,a{font:inherit;font-weight:600;color:#3444ae;cursor:pointer}button,select{background:#fff;border:1px solid #ced7ec;border-radius:10px;min-height:44px;padding:8px 13px}button:hover,a:hover,summary:hover{color:#1d2a96;background:#eff3ff}button:focus-visible,select:focus-visible,summary:focus-visible,a:focus-visible{outline:3px solid #3352cf;outline-offset:2px}details{border-radius:14px;border:1px solid #d6dff2;background:#fff;box-shadow:0 3px 12px #253d7206}summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px;justify-content:space-between;border-radius:14px;padding:9px 14px;min-height:54px;font-size:14px}summary::-webkit-details-marker{display:none}summary b{font-size:14px;color:#3544b8;flex-shrink:0}summary b:after{content:" ＋"}details[open] summary b:after{content:" −"}summary span{display:flex;flex-wrap:wrap;align-items:center;gap:1px 12px}small{font-size:13px;color:#445675;font-weight:500}small.warn{color:#914308}section{padding:5px 16px 17px;font-size:14px}nav,.actions{display:flex;gap:7px;flex-wrap:wrap;align-items:center}nav button{flex:1;border:0;background:#f0f3fc;padding:7px}button[aria-pressed=true]{background:#343fba;color:#fff}.grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(225px,100%),1fr))}.step{display:flex;flex-direction:column;align-items:stretch;gap:6px;text-align:left;padding:13px;overflow-wrap:anywhere}.step strong:after{content:" ↗";float:right;color:#5165bc}.step small{font-weight:400}h2{font-size:17px;line-height:1.4;margin:17px 0 9px}p{color:#42516b;margin:8px 0 13px}.line{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;border-bottom:1px solid #e2e7f4;padding:9px 1px;font-variant-numeric:tabular-nums}.line strong{color:#152e5a}a{display:inline-flex;min-height:44px;align-items:center;padding:4px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;max-height:220px;overflow:auto;background:#f5f7fb;padding:12px;border-radius:8px}@media(max-width:540px){summary{padding:9px 11px;font-size:13px}summary span{display:grid}section{padding:4px 11px 12px}.step{padding:10px}nav button{font-size:13px;padding:5px 3px}}@media print{:host{display:none}}');
 const container=el('details',root),summary=el('summary',container),info=el('span',summary),stamp=el('strong',info),chip=el('small',info),toggle=el('b',summary);
 const section=el('section',container),nav=el('nav',section),body=el('div',section);
 const button=(p,label,fn)=>{const b=el('button',p,label);b.type='button';b.onclick=fn;return b};
 const link=(p,label,url)=>{const a=el('a',p,label);a.href=url;return a};
 const fmt=pair=>pair?pair.map(n=>n.toLocaleString('en-US')).join(' / '):'—';
 const clock=v=>v?new Date(Date.parse(v)+28800000).toISOString().slice(0,16).replace('T',' '):'—';
 let view=0,state,busy=false,failed=false,category='Data';
 const line=(name,value)=>{const row=el('div',body,null,'line');el('span',row,name);el('strong',row,value??'—')};
 const jump=id=>{
  if(typeof id==='number')return open(id);
  if(id==='book')return document.querySelector('button[data-book]')?.click();
  container.open=false;
  location.hash=id;document.getElementById('main')?.focus({preventScroll:true});window.scrollTo(0,0);
 };
 function start(){
  el('h2',body,t('今天想先了解什麼？','What would you like to explore?'));
  const tasks=flow?[
   ['reports',t('今天資金往哪裡走？','Where did money move?'),t('讀最新日報，比較一天和五天的產業流向。先看涵蓋檔數，再看估算金額。','Compare one and five days in the latest report. Check coverage before estimated totals.')],
   [4,t('公司營收有成長嗎？','Is revenue growing?'),t('從台積電 2330 開始，切換月營收與季度財報。分清楚年增、月增和推估值。','Start with TSMC 2330. Compare monthly revenue, annual growth and quarterly estimates.')],
   [14,t('供應鏈消息有依據嗎？','What supports a supply link?'),t('查看公司關係、資料出處及適用日期，將待查線索和已揭露事項分開。','Check company relationships, sources and dates. Distinguish leads from disclosures.')]
  ]:[
   ['derivative-report',t('今天的期權市場怎麼了？','What changed today?'),t('從日報查看期貨和選擇權。未平倉是還沒結清的口數，和當日成交量分開看。','Read the daily report. Open interest counts outstanding contracts, separately from daily volume.')],
   [1,t('同一檔股票的權證怎麼比？','How do warrants compare?'),t('選相同標的與日期，比較剩餘天數和買賣價差。沒有報價時，先保留空白。','Match underlying and date. Compare time left and bid–ask spread. Missing quotes stay blank.')],
   [2,t('價格變動會影響多少？','What if prices change?'),t('用模擬部位調整價格、波動和手續費，觀察損益。試算不會送出委託。','Change price, volatility and fees on a simulated position. No order is placed.')]
  ];
  const grid=el('div',body,null,'grid');
  for(const [id,title,detail] of tasks){
   const btn=button(grid,'',()=>jump(id));btn.className='step';el('strong',btn,title);el('small',btn,detail);
  }
  el('p',body,t('盤後資料可能延遲或修訂，僅供研究。找不到工具時，可在研究中心按 Alt + K。','End-of-day data can be delayed or revised. Research only. Press Alt + K inside Research to find a tool.'));
  const actions=el('div',body,null,'actions');
  button(actions,t('記下研究想法','Write a note'),()=>jump('book'));
  button(actions,t('整理常用工具','Pin tools'),()=>open(16));
 }
 function sources(){
  el('h2',body,t('這一版可以看哪些資料？','What does this edition cover?'));
  if(!state)el('p',body,busy?t('核對中…','Checking…'):t('暫時無法核對，請重新載入後再判斷。','Unable to verify this edition. Reload before using it.'));
  else{
   const names=flow?[t('上市法人','Listed'),t('上櫃法人','OTC'),t('集保週資料','Weekly holdings'),t('海外市場','Global markets')]:[t('台灣期權','TW futures & options'),t('權證','Warrants'),t('美國日資料','US daily')];
   names.forEach((n,i)=>line(n,state.markets[i]));
   if(flow){
    line(t('日報金額涵蓋檔數','Report sample'),fmt(state.sample));
    if(state.sample)el('p',body,t('有 '+(state.sample[1]-state.sample[0])+' 檔未計入金額，缺值不當成零。集保每週更新，日期可能較早。',(state.sample[1]-state.sample[0])+' excluded from totals. Missing values are not zero. Holdings update weekly.'));
    if(state.revised!=null)line(t('日報與後續資料有修訂差異','Revised since report'),String(state.revised));
    line(t('排程日','Schedule date'),state.scheduled);
    state.slots.forEach((s,i)=>line(i?t('晚班','Evening'):t('早班','Morning'),s==='completed'?t('已發布','Published'):s==='pending'?t('待讀回確認','Awaiting readback'):t('尚無完成紀錄','No receipt yet')));
   }else{
    state.checks.forEach((c,i)=>line([t('行情','Markets'),t('分點','Brokers'),t('報價','Quotes')][i]+' · '+clock(c.checked),fmt(c.ratio)+' · '+(c.ok?t('完成','Passed'):t('待核對','Review'))));
    line(t('報價檔日期','Quote file'),state.quoteDate);
    line(t('與名錄配對的權證','Matched warrants'),fmt(state.sample));
    el('p',body,state.sample?t('名錄有 '+(state.sample[1]-state.sample[0])+' 檔未配對。配對成功仍可能缺少買價或賣價，請查看個別權證。',(state.sample[1]-state.sample[0])+' catalogue entries were unmatched. A matched record may lack a bid or ask.'):t('報價與名錄尚未完成同日核對。','Same-day matching is unconfirmed.'));
    el('p',body,t('上方工作數顯示檢查結果。各市場依當地交易日更新。','Job counts refer to checks. Each market follows its own calendar.'));
   }
   line(flow?t('資料產生時間（台北）','Data generated (Taipei)'):t('資料檢查時間（台北）','Checked (Taipei)'),clock(state.release));
  }
  const a=el('div',body,null,'actions');
  button(a,t('查看完整紀錄','View full checks'),()=>jump(flow?15:'sources'));
  button(a,t('重新載入網站','Reload site'),()=>location.reload());
 }
 function help(){
  el('h2',body,t('免費使用與帳號','Free access and accounts'));
  el('p',body,t('目前沒有收費或自動續訂。可直接查閱公開資料。使用研究簿時，請先備份這台裝置的筆記，再切換帳號或清除瀏覽資料。','No charges or automatic renewals. Public data is available without sign-in. Back up local notes before switching accounts or clearing your browser.'));
  if(flow)el('p',body,t('2027 年 1 月 1 日起的日報摘要維持公開，閱讀該日起的全文須登入 Google。','Summaries remain public. Full reports dated 1 January 2027 onward require Google sign-in.'));
  const a=el('div',body,null,'actions');
  button(a,t('開啟研究簿','Open journal'),()=>jump('book'));
  if(flow)button(a,t('帳號與設定','Account settings'),()=>document.querySelector('button[data-action="account"]')?.click());
  for(const [name,path] of [[t('隱私政策','Privacy'),'privacy'],[t('免費條款','Free terms'),'terms']])
   link(a,(flow?'':'FlowScope · ')+name,'https://flowscope-market.pages.dev/'+path+t('','#english'));
  el('h2',body,t('回報問題','Report a problem'));
  el('p',body,t('只附下方公開資料摘要。下載或開啟草稿後由你決定是否寄出，請勿附上密碼、驗證碼或持倉。','Only the public details below are included. You choose whether to send a draft. Never include passwords, codes or holdings.'));
  const label=el('label',body,t('問題類別　','Topic ')),select=el('select',label);
  for(const [id,name] of [['Data',t('資料更正','Correction')],['Access',t('帳號或登入','Access')],['Privacy',t('個資或刪除','Privacy or deletion')],['Feedback',t('使用回饋','Feedback')]])el('option',select,name).value=id;
  select.value=category;
  const ticket=state||{site:flow?'FlowScope':'Derivative Insight',day:null};
  const details=el('details',body);el('summary',details,t('預覽公開資料摘要','Preview public details'));
  const json=JSON.stringify(ticket,null,2);el('pre',details,json);
  const actions=el('div',body,null,'actions'),mail=link(actions,t('開啟郵件草稿','Open mail draft'),support(ticket,category));
  select.onchange=()=>{category=select.value;mail.href=support(ticket,category)};
  button(actions,t('下載摘要','Download details'),()=>{
   const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([json],{type:'application/json'}));a.download='support-'+category+'-'+(ticket.day||'unknown')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  });
  el('p',body,'sl25sl25sl251230@gmail.com');
 }
 function render(){
  stamp.textContent=state?.day?(flow?t('日報 ','Report '):t('台灣期權 ','TW market '))+state.day:failed?t('日期待確認','Unverified date'):t('核對資料中','Checking dates');
  chip.textContent=state?(state.checks.some(c=>!c.ok)?t('部分工作待核對','Review job status'):state.sample?t('報價配對 ','Quotes ')+fmt(state.sample):t('配對待確認','Unverified matches')):'';
  chip.className=state?.limited?'warn':'';
  toggle.textContent=container.open?t('收起','Close'):t('使用指南','Guide');
  nav.setAttribute('aria-label',t('使用指南','Guide'));
  if(!container.open)return;
  if(!nav.children.length)for(let i=0;i<3;i++)button(nav,'',()=>{view=i;render()});
  [...nav.children].forEach((b,i)=>{b.textContent=[t('快速開始','Start'),t('資料狀態','Coverage'),t('帳號與支援','Support')][i];b.setAttribute('aria-pressed',String(i===view))});
  body.replaceChildren();[start,sources,help][view]();
 }
 async function check(){
  if(busy)return;
  busy=true;failed=false;
  try{state=await load();failed=!state?.day}catch{state=null;failed=true}
  finally{busy=false;render()}
 }
 container.ontoggle=render;
 let language=document.documentElement.lang;
 new MutationObserver(()=>{
  if(language===document.documentElement.lang)return;
  language=document.documentElement.lang;render();
 }).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 window.addEventListener('pageshow',e=>{if(e.persisted)check()});
 render();check();
}
