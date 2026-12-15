// Per-device research journal. Only a same-site view and user-entered observations are saved.
const limit=120, maxEntries=90;
const fail=()=>{throw Error('INVALID_JOURNAL')};
const text=(x,n)=>typeof x==='string'&&x.length<=n&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(x);
const dateOK=x=>typeof x==='string'&&/^20\d\d-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().startsWith(x);
const localDay=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
const idOK=id=>typeof id==='string'&&/^[a-z0-9-]{12,64}$/i.test(id);
export function viewLink(hash,routes){
 const [route,raw='']=hash.split('?');
 if(!/^#[a-z][a-z0-9-]{0,54}$/.test(route)||!routes.has(route.slice(1)))return '#overview';
 const out=new URLSearchParams();
 for(const [k,v] of new URLSearchParams(raw)){
  if(/^[a-z][a-z0-9_-]{0,32}$/i.test(k)&&!/(auth|session|access|email|key|secret|token|redirect|pass|search|^q$|return|note|state)/i.test(k)&&
    /^[\p{L}\p{N}.,_ +%-]{1,56}$/u.test(v)&&(!/^code$/i.test(k)||/^[0-9]{3,6}[a-z0-9]{0,2}$/i.test(v))&&out.size<18)out.set(k,v);
 }
 return route+(out.size?'?'+out:'');
}
export function readJournal(raw,site,routes){
 if(!raw||raw.version!==1||raw.site!==site||!Array.isArray(raw.books)||raw.books.length>limit)fail();
 const ids=new Set();
 return raw.books.map(b=>{
  if(!idOK(b.id)||ids.has(b.id)||!text(b.title,60)||!b.title.trim()||!text(b.route,1600)||
   viewLink(b.route,routes)!==b.route||!text(b.unit,12)||(b.due!==''&&!dateOK(b.due))||
   !Array.isArray(b.entries)||!b.entries.length||b.entries.length>maxEntries)fail();
  ids.add(b.id);
  const entries=b.entries.map(p=>{
   if(!dateOK(p.date)||!text(p.note,600)||!(p.value===null||Number.isFinite(p.value)&&Math.abs(p.value)<=1e14))fail();
   return {date:p.date,note:p.note,value:p.value};
  });
  return {id:b.id,title:b.title,route:b.route,unit:b.unit,due:b.due,entries};
 });
}
export function mergeJournal(current,incoming){
 const out=[...current];
 for(const item of incoming){
  const saved=out.find(x=>x.id===item.id);
  if(!saved)out.push(item);
  else if(JSON.stringify(saved)!==JSON.stringify(item))throw Error('VERSION_CONFLICT');
 }
 if(out.length>limit)fail();
 return out;
}
export function difference(entries){
 const values=entries.map(p=>p.value).filter(Number.isFinite);
 return values.length>1?values.at(-1)-values[0]:null;
}
const css=`
:host{display:contents;color-scheme:light}
*{box-sizing:border-box}dialog{font:15px/1.55 system-ui,sans-serif;color:#1d2b4c;background:#f5f7fc;border:0;box-shadow:0 22px 85px #06242540;padding:0;border-radius:18px;width:min(760px,96vw);max-width:96vw;max-height:90dvh;overflow:auto;overscroll-behavior:contain}
dialog::backdrop{background:#0b253876}header,nav,.actions,.line,footer{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
header{position:sticky;top:0;z-index:1;background:#fff;border-bottom:1px solid #dce2ef;padding:14px 22px;justify-content:space-between}
h2,h3,p{margin:0}h2{font-size:21px;letter-spacing:.015em}h3{font-size:16px;overflow-wrap:anywhere}
small,.hint,footer{color:#586682;font-size:13px}small{display:block}button,input,textarea,select,a{font:inherit;color:inherit;min-width:0}
button,a,input,textarea,select{border:1px solid #c5cee4;border-radius:9px;background:white;padding:8px 12px}
a,button{cursor:pointer;font-weight:600;text-decoration:none;line-height:1.45;font-size:14px;min-height:40px}button:hover,a:hover{border-color:var(--accent);color:var(--accent)}
button.primary,a.primary,button[aria-pressed=true]{background:var(--accent);color:white;border-color:var(--accent)}
button:disabled{opacity:.52;cursor:default}:focus-visible{outline:3px solid #cf8312;outline-offset:2px}
nav{padding:16px 22px 0}main{padding:14px 22px;display:grid;gap:12px}article,form,details{border-radius:13px;background:#fff;padding:16px;border:1px solid #e1e6f3;display:grid;gap:11px;min-width:0}
.line{justify-content:space-between}input,textarea{width:100%;font-size:16px;display:block;margin-top:4px}textarea{resize:vertical}label{font-size:14px;font-weight:600;min-width:0}
.grid{display:grid;grid-template-columns:1fr 1fr 1.3fr;gap:10px}.line input{flex:1;width:auto;min-width:130px}
.log{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:5px}.pill{background:#eef0ff;color:#4042af;border-radius:6px;padding:3px 8px;font-size:13px;font-weight:600}.warning{color:#984013;background:#fff1db}
summary{cursor:pointer;font-weight:600}details p{padding:7px 0}footer{padding:0 22px 18px}output:not(:empty){display:block;padding:10px 22px;background:#fff4d4;color:#774308;font-weight:600;overflow-wrap:anywhere}
@media(max-width:560px){header,main,footer,nav{padding-left:13px;padding-right:13px}.grid{grid-template-columns:1fr 1fr}.grid:not(.cash) label:last-child{grid-column:1/-1}.actions>*{flex:auto;text-align:center}article,form{padding:12px}h2{font-size:19px}}
`;

const api='https://flowscope-library.derivatives-view-tw.workers.dev';
const portal='https://flowscope-market.pages.dev/',insightHome='https://liaontu.github.io/derivatives-analysis/';
const bytes=new TextEncoder();
const hex=data=>Array.from(new Uint8Array(data),n=>n.toString(16).padStart(2,'0')).join('');
const secret=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
function encode(buffer){
 const a=new Uint8Array(buffer);let out='';
 for(let i=0;i<a.length;i+=8192)out+=String.fromCharCode(...a.subarray(i,i+8192));
 return btoa(out);
}
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function derive(pass,salt){
 if(pass.trim().length<10||pass.length>256)throw Error('PASSWORD');
 const base=await crypto.subtle.importKey('raw',bytes.encode(pass),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function lockSnapshot(payload,pass,site){
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const plain=bytes.encode(JSON.stringify(payload));
 if(plain.length>1048576)throw Error('LARGE');
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:bytes.encode(site)},await derive(pass,salt),plain);
 return ['v1',encode(salt),encode(iv),encode(cipher)].join('.');
}
export async function unlockSnapshot(data,pass,site){
 const [version,salt,iv,cipher]=data.split('.');
 if(version!=='v1')fail();
 const key=await derive(pass,decode(salt));
 try{
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData:bytes.encode(site)},key,decode(cipher));
  return JSON.parse(new TextDecoder().decode(plain));
 }catch{throw Error('DECRYPT')}
}
export function netProfit(values){
 if(values.length!==6||values.some(v=>!Number.isFinite(v)||v<0||v>1e12))throw Error('INVALID');
 const [buy,sell,quantity,openCost,closeCost,income]=values;
 const cost=buy*quantity+openCost,net=(sell-buy)*quantity-openCost-closeCost+income;
 if(!quantity||!buy||Math.max(cost,Math.abs(net))>Number.MAX_SAFE_INTEGER/100)throw Error('INVALID');
 return {cost,net,rate:100*net/cost,even:(cost+closeCost-income)/quantity};
}
export function cleanLists(lists,flow){
 if(!Array.isArray(lists)||lists.length!==2)fail();
 return lists.map((ids,i)=>{
  const re=flow?/^[a-z0-9_-]{1,35}$/i:i?/^[\w-]{1,24}$/:/^\d{5}[0-9A-Z]$/;
  if(!Array.isArray(ids)||ids.length>(flow?60:i?4:20)||ids.some(v=>typeof v!=='string'||!re.test(v)))fail();
  return [...new Set(ids)];
 });
}
async function request(route,body={},auth=''){
 const headers={'Content-Type':'application/json'};
 if(auth)headers.Authorization='Bearer '+auth;
 const response=await globalThis.fetch.call(globalThis,api+'/'+route,{method:'POST',body:JSON.stringify(body),credentials:'omit',referrerPolicy:'no-referrer',headers,redirect:'error',signal:AbortSignal.timeout(18000)});
 if(!response.ok)throw Error(String(response.status));
 return response.json();
}

function install(opener){
 const flow=opener.dataset.book==='flow',site=flow?'flow':'insight',key=flow?'flowscope-journal-v1':'insight-journal-v1';
 const tag=flow?'FlowScope':'Derivative Insight';
 const routes=new Set(['overview',...Array.from(document.querySelectorAll(flow?'[data-view]':'[data-nav]'),e=>flow?e.dataset.view:e.dataset.nav)]);
 const host=document.createElement('div');host.setAttribute('translate','no');document.body.append(host);
 const root=host.attachShadow({mode:'open'});
 root.innerHTML='<style>'+css+'</style><dialog aria-labelledby="j-title"><header><div><small>'+tag+'</small><h2 id="j-title"></h2></div><button id="close" type="button">×</button></header><nav></nav><output role="status"></output><main></main><footer></footer></dialog>';
 const $=sel=>root.querySelector(sel),dlg=$('dialog'),main=$('main'),nav=$('nav'),foot=$('footer');
 dlg.style.setProperty('--accent',flow?'#3f43aa':'#4146ab');
 const t=(z,e)=>document.documentElement.lang.startsWith('en')?e:z;
 const renderButton=()=>{opener.textContent=t('我的研究簿','Journal');opener.title=t('Google 登入、備份、損益試算與分享','Google sign-in, backups, P/L and sharing')};
 renderButton();new MutationObserver(renderButton).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
 const elem=(name,txt='',cls='')=>{const x=document.createElement(name);x.textContent=txt;x.className=cls;return x};
 const btn=(label,action,cls='')=>{const x=elem('button',label,cls);x.type='button';x.onclick=action;return x};
 const buttonLink=(label,url)=>{const a=elem('a',label);a.href=url;return a};
 const notify=message=>{$('output').textContent=message;dlg.scrollTop=0};
 let items=[],snapshot='',mode='',search='',dueOnly=false,available=true;
 const due=b=>b.due&&b.due<=localDay();
 const pack=books=>({version:1,site,books});
 function load(){
  search='';dueOnly=false;items=[];available=false;notify('');
  try{snapshot=localStorage.getItem(key);items=snapshot===null?[]:readJournal(JSON.parse(snapshot),site,routes);available=true}
  catch{notify(t('無法讀取本機資料，已停止寫入。可先下載原始備份。','Storage unavailable or invalid. Writes paused. Download a backup first.'))}
 }
 function save(next){
  try{
   const normalized=readJournal(pack(next),site,routes);
   if(!available||snapshot!==localStorage.getItem(key)){notify(t('其他分頁已更新，請關閉後再開啟。','Changed in another tab. Close and reopen.'));return false}
   const raw=JSON.stringify(pack(normalized));
   if(normalized.length)localStorage.setItem(key,raw);else localStorage.removeItem(key);
   snapshot=normalized.length?raw:null;items=normalized;return true;
  }catch{notify(t('無法儲存。請確認欄位、筆數與裝置空間。','Could not save. Check the fields, limits and device storage.'));return false}
 }
 function render(tab){
  mode=tab;if(tab!=='list')notify('');main.replaceChildren();nav.replaceChildren();foot.replaceChildren();dlg.scrollTop=0;
  const count=items.filter(due).length;
  for(const [k,title,action] of [['list',t('研究紀錄','Saved')+' '+items.length,list],['new',t('＋ 保存本頁','＋ Save view'),()=>edit()],['cloud',t('會員備份','Member backup'),cloud],['tools',t('損益與分享','P/L & sharing'),tools],['manage',t('檔案與隱私','Files & privacy'),manage]]){
   const button=btn(title,action);button.dataset.tab=k;button.setAttribute('aria-pressed',String(k===tab));button.disabled=!available&&k==='new';nav.append(button);
  }
  foot.append(elem('span',t('預設存於這台裝置，可自行備份。','Local by default. Back up regularly.')));
  if(count)foot.append(elem('span',t('待複查 ','Due ')+count,'pill warning'));
 }
 function list(){
  render('list');
  if(!items.length){
   const box=elem('article');box.append(elem('h3',t('留下今天的觀察，下次回來比較','Save an observation to compare later')));
   box.append(elem('p',flow?t('從個股、法人或 ETF 頁保存網址中的條件，記下資金變化，下次更新數值即可比較差額。','Save an equity or ETF view and track changes in your own figures.'):t('保存權證或期權頁的網址條件，記錄價差、波動率或試算成本，回來比較前後差異。','Save a warrant or options view and compare your own spreads, volatility or costs.')));
   if(available)box.append(btn(t('保存目前頁面','Save current view'),()=>edit(),'primary'));main.append(box);return;
  }
  const bar=elem('div','','line'),q=elem('input');q.type='search';q.value=search;q.placeholder=t('搜尋名稱或筆記','Search titles or notes');q.setAttribute('aria-label',q.placeholder);
  const filter=btn(t('待複查','Due now'),()=>{dueOnly=!dueOnly;show()});bar.append(q,filter);main.append(bar);
  const rows=elem('div');rows.style.display='grid';rows.style.gap='10px';rows.style.minWidth='0';main.append(rows);
  q.oninput=()=>{search=q.value;show()};
  function show(){
   filter.setAttribute('aria-pressed',String(dueOnly));rows.replaceChildren();
   for(const b of items.filter(x=>(!dueOnly||due(x))&&[x.title,...x.entries.map(p=>p.note)].join(' ').toLowerCase().includes(search.toLowerCase().trim())).sort((a,b)=>Number(!!due(b))-Number(!!due(a)))){
    const card=elem('article'),top=elem('div','','line'),p=b.entries.at(-1),diff=difference(b.entries);
    top.append(elem('h3',b.title));if(b.due)top.append(elem('span',t('複查 ','Review ')+b.due,due(b)?'pill warning':'pill'));
    card.append(top,elem('small',p.date+' · '+b.route.split('?')[0]));
    if(p.value!==null)card.append(elem('strong',p.value+' '+b.unit+(diff===null?'':t('　較首次 ','   Since first ')+(diff>0?'+':'')+Number(diff.toPrecision(10))+' '+b.unit)));
    if(p.note)card.append(elem('p',p.note,'log'));
    if(b.entries.length>1){
     const h=elem('details');h.append(elem('summary',t('歷次紀錄','History')+' · '+b.entries.length));
     for(const v of [...b.entries].reverse())h.append(elem('p',[v.date,v.value===null?'':v.value+' '+b.unit,v.note].filter(Boolean).join(' · '),'log'));
     card.append(h);
    }
    const actions=elem('div','','actions'),link=buttonLink(t('返回頁面','Reopen view'),b.route);link.onclick=()=>dlg.close();
    actions.append(link,btn(t('新增觀察','Add observation'),()=>edit(b),'primary'),btn(t('刪除','Delete'),()=>{
     if(confirm(t('刪除這本研究及全部歷次紀錄？','Delete this journal and all its entries?'))&&save(items.filter(x=>x.id!==b.id)))list();
    }));card.append(actions);rows.append(card);
   }
   if(!rows.children.length)rows.append(elem('p',t('沒有符合的紀錄','No matching entries.')));
  }
  show();
 }
 function edit(existing){
  notify('');render('new');
  const form=elem('form');
  const route=existing?.route||viewLink(location.hash,routes);
  form.append(elem('h3',existing?t('追加一筆觀察','New observation'):t('保存目前研究頁','Save this view')),elem('small',route+' · '+t('僅保留網址中的公開篩選條件，數值請自行記錄。','Only URL filters are saved. Enter your own figures.')));
  const field=(parent,name,title,type,value,max)=>{
   const label=elem('label',title),i=elem(type==='textarea'?'textarea':'input');i.name=name;
   if(type!=='textarea')i.type=type;else i.rows=3;
   if(max)i.maxLength=max;
   i.value=value;label.append(i);parent.append(label);return i;
  };
  const title=field(form,'title',t('研究名稱','Title'),'text',existing?.title||document.querySelector('#page-title')?.textContent.trim().slice(0,60)||tag,60);
  title.required=true;
  const row=elem('div','','grid');form.append(row);
  const v=field(row,'value',t('觀察數值','Value'),'number','');v.step='any';v.min=-1e14;v.max=1e14;
  const unit=field(row,'unit',t('單位','Unit'),'text',existing?.unit||'',12);unit.placeholder=flow?t('例如 億元','e.g. TWD M'):t('例如 %','e.g. %');unit.readOnly=!!existing;
  const date=field(row,'due',t('下次複查','Next review'),'date',existing?.due||'');date.min='2000-01-01';date.max='2099-12-31';
  const note=field(form,'note',t('觀察筆記','Note'),'textarea','',600);
  form.append(elem('small',t('複查提醒只在開啟研究簿時顯示。共用裝置上的其他人也能看到，請勿記錄敏感資料。','Review dates appear here only. Others on this device can see notes. Avoid sensitive information.')));
  const buttons=elem('div','','actions'),submit=elem('button',t('儲存紀錄','Save entry'),'primary');submit.type='submit';
  buttons.append(submit,btn(t('取消','Cancel'),list));form.append(buttons);main.append(form);
  form.onsubmit=event=>{
   event.preventDefault();
   if(!title.value.trim()||(existing&&!note.value.trim()&&v.value==='')){notify(t('請填寫名稱，追加時請填數值或筆記。','Provide a title and a value or note for a new observation.'));return}
   const record={id:existing?.id||crypto.randomUUID(),title:title.value.trim(),route,unit:unit.value.trim(),due:date.value,
    entries:[...(existing?.entries||[]),{date:localDay(),value:v.value===''?null:v.valueAsNumber,note:note.value.trim()}]};
   if(save([record,...items.filter(x=>x.id!==record.id)])){search='';dueOnly=false;list();notify(t('已儲存在此裝置','Saved on this device'))}
  };
 }
 function manage(){
  render('manage');
  const p=elem('article');main.append(p);
  p.append(elem('h3',t('資料管理','Your data')),elem('p',t('每站最多 120 本，每本 90 筆。本機紀錄預設不上傳，不隨會員登出刪除。備份包含私人筆記，請妥善保管。還原只新增本機沒有的紀錄，若同一筆內容不同會停止。','Up to 120 journals per site, 90 entries each. Local notes stay on sign-out and are only uploaded on request. Backups contain private notes. Restore adds missing journals only and stops on conflicts.')));
  const bar=elem('div','','actions'),file=elem('input');file.type='file';file.accept='.json';file.hidden=true;file.style.display='none';
  const download=btn(t('下載備份','Download backup'),()=>{
   const url=URL.createObjectURL(new Blob([snapshot??JSON.stringify(pack([]))],{type:'application/json'}));
   const a=buttonLink('',url);a.download=site+'-journal-'+localDay()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  });
  bar.append(download,file);
  if(available)bar.append(btn(t('匯入備份','Restore backup'),()=>file.click()),btn(t('清除研究簿','Clear journals'),()=>{
   if(confirm(t('確定清除此站全部本機研究簿？無法復原。','Permanently clear all local journals for this site?'))&&save([])){list();notify(t('已清除','Cleared'))}
  }));
  file.onchange=async()=>{
   const f=file.files[0];file.value='';if(!f)return;
   try{
    if(f.size>30000000)fail();
    const incoming=readJournal(JSON.parse(await f.text()),site,routes),next=mergeJournal(items,incoming);
    if(!dlg.open||mode!=='manage')return;
    if(next.length===items.length)return notify(t('沒有新紀錄','No new journals.'));
    if(confirm(t('新增研究簿數量 ','Add journals ')+(next.length-items.length)+'?')&&save(next)){list();notify(t('已匯入','Restored'))}
   }catch(e){notify(e.message==='VERSION_CONFLICT'?t('版本不同，已停止匯入並保留原檔。','Version conflict. No changes made.'):t('無法匯入。請檢查站別、格式與容量。','Check the site, file format and size.'))}
  };
  p.append(bar,elem('h3',t('服務與支援','Service & support')),elem('p',t('免費使用，不會扣款。盤後資料有延遲及缺漏，請以原始來源為準。限研究使用，不提供投資建議或代客下單。','Free, with no charges. Verify delayed or incomplete data at the source. Research only. No advice or order execution.')));
  const links=elem('div','','actions');
  links.append(buttonLink(t('聯絡支援','Contact support'),'mailto:sl25sl25sl251230@gmail.com?subject='+encodeURIComponent(tag+' support')));
  if(flow)links.append(buttonLink(t('隱私政策','Privacy'),'/privacy'+t('','#english')),buttonLink(t('使用條款','Terms'),'/terms'+t('','#english')));
  else{const a=buttonLink(t('資料來源','Data sources'),'#sources');a.onclick=()=>dlg.close();links.append(a)}
  p.append(links);
 }
 function open(){
  $('#j-title').textContent=t('我的研究簿','Journal');$('#close').setAttribute('aria-label',t('關閉','Close'));
  load();list();dlg.showModal();$('#close').focus();
 }
 $('#close').onclick=()=>dlg.close();
 dlg.onclose=()=>{main.replaceChildren();items=[];snapshot=null;opener.focus()};
 opener.addEventListener('click',()=>{open();count('journal')});

 const home=flow?portal:insightHome,onlineSite=location.origin===new URL(home).origin;
 const tallyKey=site+'-daily-counts',choice=site+'-allow-counts';
 const privateMode=()=>navigator.globalPrivacyControl===true||navigator.doNotTrack==='1';
 const allowed=()=>{try{return onlineSite&&!privateMode()&&localStorage.getItem(choice)==='yes'}catch{return false}};
 function count(event){
  if(!allowed())return;
  try{
   const day=localDay(),prev=JSON.parse(localStorage.getItem(tallyKey)||'{}');
   const state=prev?.day===day?prev:{day};
   if(state[event])return;
   state[event]=true;localStorage.setItem(tallyKey,JSON.stringify(state));
   request('count',{event}).catch(()=>{});
  }catch{}
 }
 count('home');
 function tools(){
  notify('');render('tools');
  const form=elem('form'),out=elem('div','','log'),grid=elem('div','','grid cash');
  out.setAttribute('role','status');
  form.append(elem('h3',t('現貨損益試算','Cash trade profit and loss')),elem('p',t('以同一幣別輸入買進、賣出單價及實際單位數。稅費與配息請填合計金額，未填以零計。無槓桿，不含匯差。','Use one currency and actual units. Enter total costs and distributions, or leave blank for zero. No leverage or FX. '),'hint'));
  const fields=[t('買進單價','Buy price'),t('賣出單價','Sell price'),t('單位數','Units'),t('買進費用','Buy fees'),t('賣出稅費','Sell fees & tax'),t('實收配息','Net distributions')].map((name,i)=>{
   const label=elem('label',name),x=elem('input');x.type='number';x.inputMode='decimal';x.step='any';x.min='0';x.required=i<3;x.placeholder=i<3?['100','110','1000'][i]:'0';label.append(x);grid.append(label);return x;
  });
  const go=btn(t('計算損益','Calculate'),null,'primary');go.type='submit';
  form.append(grid,go,out);form.oninput=()=>{out.textContent=''};
  form.onsubmit=e=>{
   e.preventDefault();
   try{
    const result=netProfit(fields.map(x=>Number(x.value)));
    const n=(v,d=2)=>v.toLocaleString(document.documentElement.lang,{maximumFractionDigits:d});
    out.textContent=t('淨損益 ','Net ')+n(result.net)+'  ·  '+n(result.rate)+'%\n'+t('投入成本 ','Initial cost ')+n(result.cost)+'  ·  '+t('損益兩平單價 ','Break-even ')+n(result.even,6);
    count('profit');
   }catch{out.textContent=t('買價及數量須大於零，請確認金額範圍。','Buy price and units must be positive. Check amount ranges.')}
  };
  const card=elem('article'),bar=elem('div','','actions'),link=elem('input'),line=elem('p','','hint');
  const hash=location.hash.split('?')[0],safe=routes.has(hash.slice(1))&&/^#[a-z-]+$/.test(hash)?hash:'#overview';
  const url=home+safe;
  link.readOnly=true;link.value=url;link.setAttribute('aria-label',t('公開頁面連結','Public URL'));
  const title=flow?'FlowScope':t('衍生視界','Derivative Insight');
  const blurb=flow?t('用盤後資料觀察資金與產業的變化。','Explore market flows and sectors after the close.'):t('比較期權、權證與盤後交易熱度。','Explore derivatives activity after the close.');
  if(navigator.share)bar.append(btn(t('分享至…','Share…'),async()=>{
   try{await navigator.share({title,text:blurb,url});count('share')}catch(e){if(e.name!=='AbortError')line.textContent=t('可改用複製連結。','Try copying the link.')}
  }));
  bar.append(btn(t('複製公開連結','Copy public link'),async()=>{
   try{await navigator.clipboard.writeText(url);line.textContent=t('已複製','Copied');count('share')}catch{link.select();line.textContent=t('請手動複製選取的網址。','Copy the selected URL.')}
  }));
  card.append(elem('h3',t('分享公開頁面','Share this page')),elem('p',t('不帶入自選、筆記、搜尋條件或登入資訊。','Excludes lists, notes, searches and account information.')),link,bar,line);
  main.append(form,card);
 }
 function analytics(p){
  const label=elem('label'),toggle=elem('input');toggle.type='checkbox';toggle.checked=allowed();toggle.disabled=!onlineSite||privateMode();
  toggle.style.cssText='display:inline-block;width:18px;height:18px;vertical-align:middle;margin:0 8px 0 0';
  label.append(toggle,document.createTextNode(t('同意傳送每日功能使用次數','Share anonymous daily usage counts')));
  toggle.onchange=()=>{
   try{
    if(toggle.checked){localStorage.setItem(choice,'yes');count('home')}
    else{localStorage.removeItem(choice);localStorage.removeItem(tallyKey)}
   }catch{toggle.checked=false;notify(t('無法保存偏好。','Could not save preference.'))}
  };
  p.append(label,elem('p',t('預設關閉。開啟後，造訪、研究簿、試算及分享每天每瀏覽器各計一次。只累計站別、日期及功能，不傳帳號、代碼或筆記。可隨時關閉。已彙總的數字無法個別移除。','Off by default. Counts visits, journal use, calculations and sharing once per browser per day. Only site, date and feature totals are saved, without account, ticker or notes. Switch off anytime. Aggregates cannot be individually removed.'),'hint'));
  if(privateMode())p.append(elem('small',t('依瀏覽器隱私設定停用。','Disabled by browser privacy settings.')));
 }
 const loginKey='insight-research-access',pendingKey='insight-research-proof';
 const listKeys=flow?['flowscope-watch-v1','flowscope-holder-watch-v1']:['derivatives-daily-watch','insight-comparison-v1'];
 const readRaw=()=>[...listKeys,key].map(k=>localStorage.getItem(k));
 function collect(raw){
  const lists=cleanLists(raw.slice(0,2).map((r,i)=>r===null?(flow&&!i?['tw-semi','us-tech','gold','treasury-long']:[]):JSON.parse(r)),flow);
  return {lists,journal:pack(raw[2]===null?[]:readJournal(JSON.parse(raw[2]),site,routes))};
 }
 function restore(before,next){
  if(JSON.stringify(before)!==JSON.stringify(readRaw()))throw Error('409');
  const keys=[...listKeys,key],after=[...next.lists,next.journal].map(v=>JSON.stringify(v));
  let i=0;
  try{for(;i<keys.length;i++)localStorage.setItem(keys[i],after[i])}
  catch(e){
   for(let j=0;j<i;j++)before[j]===null?localStorage.removeItem(keys[j]):localStorage.setItem(keys[j],before[j]);
   throw e;
  }
 }
 function getSession(k){
  try{return JSON.parse(sessionStorage.getItem(k)||'null')}catch{return null}
 }
 async function beginInsight(){
  const verifier=secret(),proof=hex(await crypto.subtle.digest('SHA-256',bytes.encode(verifier)));
  sessionStorage.setItem(pendingKey,JSON.stringify({verifier,expires:Date.now()+600000,back:viewLink(location.hash,routes)}));
  location.assign(portal+'?lang='+t('zh-Hant','en')+'#overview?insightProof='+proof);
 }
 function memberMessage(e){
  const labels={
   401:t('登入已失效，請重新登入。','Session expired. Please sign in again.'),
   409:t('資料版本已改變。請重新開啟會員備份，確認後再操作。','Data changed. Reopen the backup panel and check the version.'),
   429:t('操作頻繁，請稍後再試。','Please wait before trying again.'),
   LARGE:t('備份超過 1 MiB，請改用檔案備份。','Over 1 MiB. Use a file backup.'),
   PASSWORD:t('請輸入 10 到 256 個字元的備份密碼。','Use 10 to 256 characters.'),
   DECRYPT:t('解密失敗，請核對備份密碼。','Check your backup password.'),
   VERSION_CONFLICT:t('同一本研究簿有不同版本，已停止合併。請先匯出備份。','Conflicting journal versions. Export your local copy first.'),
   INVALID_JOURNAL:t('清單或研究簿格式、數量不符，請先匯出本機備份。','Invalid list, journal or size limit. Export a local copy first.')
  };
  return labels[e.message]||t('操作未完成，請確認連線與瀏覽器儲存權限，再重新開啟。','Operation incomplete. Check connection and storage permissions, then reopen.');
 }

 async function cloud(){
  notify('');render('cloud');
  const panel=elem('article'),actions=elem('div','','actions'),status=elem('p',t('確認登入狀態…','Checking sign-in…'));
  const active=()=>dlg.open&&mode==='cloud'&&panel.isConnected;
  const again=btn(t('重新確認','Check again'),cloud);
  const handle=action=>async()=>{
   if(!active()||panel.inert)return;
   panel.inert=true;notify('');
   try{await action()}catch(e){
    if(!active())return;
    if(e.message==='401'&&!flow)sessionStorage.removeItem(loginKey);
    notify(memberMessage(e));actions.append(again);
   }finally{panel.inert=false}
  };
  const button=(z,e,fn,style='')=>btn(t(z,e),handle(fn),style);
  
  panel.append(elem('h3',t('會員加密備份','Encrypted member backup')),status,actions);
  main.append(panel);
  const policy=elem('article');
  policy.append(elem('h3',t('自選與研究簿','Watchlists and journals')),elem('p',flow?t('備份 ETF、個股自選與研究簿。與帳號頁的清單同步分開。','Back up ETF and stock lists plus journals, separately from account list sync.'):t('備份每日追蹤、並排比較清單與研究簿。透過 FlowScope 使用 Google 登入，首次登入會建立免費會員。','Back up daily watch, comparison lists and journals. Google sign-in via FlowScope creates a free account on first use.')),
  elem('p',t('只有按下備份才會在本機加密後傳送。Cloudflare D1 保存每站最新一份密文、會員識別雜湊、版本及時間，直到手動刪除。刪除後保留版本以避免舊資料覆寫。忘記密碼無法解密。本機資料在登出後仍會保留。','Manual uploads only. Cloudflare D1 stores one locally encrypted copy per site, hashed member ID, revision and time until cleared. Revision markers prevent stale writes. Lost passwords cannot be recovered. Sign-out keeps local data.'),'hint'),
  buttonLink(t('隱私政策','Privacy'),portal+'privacy'+t('','#english')),buttonLink(t('使用條款','Terms'),portal+'terms'+t('','#english')));
  main.append(policy);
  const privacy=elem('article');analytics(privacy);main.append(privacy);
  if(!onlineSite){status.textContent=t('正式站提供免費 Google 登入。預覽版僅使用本機功能。','Google sign-in is available on the public site. Preview uses local features only.');actions.append(buttonLink(t('開啟正式站','Open public site'),home));return}
  try{
   const saved=getSession(loginKey);
   const session=saved?.expires>Date.now()?saved:null;
   if(!session)sessionStorage.removeItem(loginKey);
   if(!active())return;
   if(!session){
    status.textContent=t('首次以 Google 登入會建立免費帳號。登入前請先閱讀下方使用條款與隱私政策。','First sign-in creates a free account. Read the terms and privacy policy below.');
    actions.prepend(button('使用 Google 登入','Sign in with Google',beginInsight,'primary'));
    return;
   }
   const call=async(route,body={})=>{
    if(getSession(loginKey)?.session!==session.session)throw Error('401');
    return request(route,body,session.session);
   };
   status.textContent=t('此分頁登入至 ','Signed in until ')+new Date(session.expires).toLocaleTimeString();
   actions.append(button('登出','Sign out',async()=>{
    try{await call('logout')}finally{sessionStorage.removeItem(loginKey)}
    if(active())await cloud();
   }));
   const remote=await call('status');
   if(!active())return;
   panel.append(elem('p',remote.existsHere?t('上次備份 ','Last backup ')+new Date(remote.changed).toLocaleString()+' · v'+remote.revision:t('尚無雲端備份','No cloud backup yet.')));
   const input=elem('input'),label=elem('label',t('備份密碼（至少 10 字，請另設新密碼）','Backup passphrase (10+ characters, use a separate password)'));
   input.type='password';input.maxLength=256;input.autocomplete='off';label.append(input);
   const buttons=elem('div','','actions');
   panel.append(label,buttons);
   const describe=x=>t('兩份清單的項目數 ','List sizes ')+x.lists.map(l=>l.length).join(' / ')+t('，研究簿 ',' · Journals ')+x.journal.books.length;
   buttons.append(button('加密備份','Back up',async()=>{
    const before=readRaw(),local=collect(before);
    if(!confirm(describe(local)+'\n'+t('確定將此裝置資料加密並取代本站雲端版本？','Encrypt and replace this site’s cloud backup?')))return;
    const ciphertext=await lockSnapshot(local,input.value,site);
    if(!active())return;
    if(JSON.stringify(before)!==JSON.stringify(readRaw()))throw Error('409');
    await call('save',{ciphertext,revision:remote.revision});
    if(active()){await cloud();notify(t('備份已完成','Backed up.'))}
   },'primary'));
   if(remote.existsHere)buttons.append(button('合併至本機','Merge to device',async()=>{
    const before=readRaw(),local=collect(before),saved=await call('load');
    if(saved.revision!==remote.revision)throw Error('409');
    const data=await unlockSnapshot(saved.ciphertext,input.value,site);
    const incoming=cleanLists(data.lists,flow);
    const next={lists:cleanLists(local.lists.map((l,i)=>[...new Set([...l,...incoming[i]])]),flow),journal:pack(mergeJournal(local.journal.books,readJournal(data.journal,site,routes)))};
    if(!active()||!confirm(t('合併後 ','After merge ')+describe(next)+'\n'+t('保留本機紀錄並重新整理頁面？','Keep local records and reload?')))return;
    restore(before,next);location.reload();
   }),button('刪除雲端備份','Delete cloud backup',async()=>{
    if(!confirm(t('永久刪除本站雲端備份？本機不受影響。','Delete this cloud copy permanently? Device data stays.')))return;
    await call('clear',{revision:remote.revision});
    if(active()){await cloud();notify(t('已刪除雲端備份','Cloud copy deleted.'))}
   }));
  }catch(e){if(active()){status.textContent=memberMessage(e);actions.append(again)}}
 }
 function showCloud(){
  if(!dlg.open)open();
  cloud();
 }
 async function resumeMember(){
  const parts=new URLSearchParams(location.hash.split('?')[1]||'');
  if(parts.has('libraryResult')){
   const code=parts.get('libraryResult'),pending=getSession(pendingKey);
   history.replaceState(null,'',location.pathname+location.search+viewLink(pending?.back||'#overview',routes));
   sessionStorage.removeItem(pendingKey);
   if(code==='cancel')return;
   if(!(pending?.expires>Date.now())||!/^[a-f0-9]{64}$/.test(code))throw Error('401');
   const granted=await request('exchange',{code,verifier:pending.verifier});
   sessionStorage.setItem(loginKey,JSON.stringify(granted));showCloud();
  }
 }
 if(onlineSite)resumeMember().catch(e=>{if(!dlg.open)open();notify(memberMessage(e))});

}
if(typeof document!=='undefined')for(const opener of document.querySelectorAll('button[data-book]'))install(opener);

