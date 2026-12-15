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
*{box-sizing:border-box}dialog{font:15px/1.55 system-ui,sans-serif;color:#183436;background:#f5f8f7;border:0;box-shadow:0 22px 85px #06242540;padding:0;border-radius:18px;width:min(760px,96vw);max-width:96vw;max-height:90dvh;overflow:auto;overscroll-behavior:contain}
dialog::backdrop{background:#0b253876}header,nav,.actions,.line,footer{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
header{position:sticky;top:0;z-index:1;background:#fff;border-bottom:1px solid #dbe5e2;padding:14px 22px;justify-content:space-between}
h2,h3,p{margin:0}h2{font-size:21px;letter-spacing:.015em}h3{font-size:16px;overflow-wrap:anywhere}
small,.hint,footer{color:#4a6568;font-size:13px}small{display:block}button,input,textarea,select,a{font:inherit;color:inherit;min-width:0}
button,a,input,textarea,select{border:1px solid #bdcecd;border-radius:9px;background:white;padding:8px 12px}
a,button{cursor:pointer;font-weight:600;text-decoration:none;line-height:1.45;font-size:14px;min-height:40px}button:hover,a:hover{border-color:var(--accent);color:var(--accent)}
button.primary,a.primary,button[aria-pressed=true]{background:var(--accent);color:white;border-color:var(--accent)}
button:disabled{opacity:.52;cursor:default}:focus-visible{outline:3px solid #cf8312;outline-offset:2px}
nav{padding:16px 22px 0}main{padding:14px 22px;display:grid;gap:12px}article,form,details{border-radius:13px;background:#fff;padding:16px;border:1px solid #d9e4e2;display:grid;gap:11px;min-width:0}
.line{justify-content:space-between}input,textarea{width:100%;font-size:16px;display:block;margin-top:4px}textarea{resize:vertical}label{font-size:14px;font-weight:600;min-width:0}
.grid{display:grid;grid-template-columns:1fr 1fr 1.3fr;gap:10px}.line input{flex:1;width:auto;min-width:130px}
.log{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:5px}.pill{background:#e3f2ef;color:#115a53;border-radius:6px;padding:3px 8px;font-size:13px;font-weight:600}.warning{color:#984013;background:#fff1db}
summary{cursor:pointer;font-weight:600}details p{padding:7px 0}footer{padding:0 22px 18px}output:not(:empty){display:block;padding:10px 22px;background:#fff4d4;color:#774308;font-weight:600;overflow-wrap:anywhere}
@media(max-width:560px){header,main,footer,nav{padding-left:13px;padding-right:13px}.grid{grid-template-columns:1fr 1fr}.grid label:last-child{grid-column:1/-1}.actions>*{flex:auto;text-align:center}article,form{padding:12px}h2{font-size:19px}}
`;
function install(opener){
 const flow=opener.dataset.book==='flow',site=flow?'flow':'insight',key=flow?'flowscope-journal-v1':'insight-journal-v1';
 const tag=flow?'FlowScope':'Derivative Insight';
 const routes=new Set(['overview',...Array.from(document.querySelectorAll(flow?'[data-view]':'[data-nav]'),e=>flow?e.dataset.view:e.dataset.nav)]);
 const host=document.createElement('div');host.setAttribute('translate','no');document.body.append(host);
 const root=host.attachShadow({mode:'open'});
 root.innerHTML='<style>'+css+'</style><dialog aria-labelledby="j-title"><header><div><small>'+tag+'</small><h2 id="j-title"></h2></div><button id="close" type="button">×</button></header><nav></nav><output role="status"></output><main></main><footer></footer></dialog>';
 const $=sel=>root.querySelector(sel),dlg=$('dialog'),main=$('main'),nav=$('nav'),foot=$('footer');
 dlg.style.setProperty('--accent',flow?'#146252':'#075d75');
 const t=(z,e)=>document.documentElement.lang.startsWith('en')?e:z;
 const renderButton=()=>{opener.textContent=t('我的研究簿','Journal');opener.title=t('保存本頁、記錄數值與複查日期','Save this view and track your observations')};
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
  mode=tab;main.replaceChildren();nav.replaceChildren();foot.replaceChildren();dlg.scrollTop=0;
  const count=items.filter(due).length;
  for(const [k,title,action] of [['list',t('研究紀錄','Saved')+' '+items.length,list],['new',t('＋ 保存本頁','＋ Save view'),()=>edit()],['manage',t('備份與隱私','Backup & privacy'),manage]]){
   const button=btn(title,action);button.dataset.tab=k;button.setAttribute('aria-pressed',String(k===tab));button.disabled=!available&&k==='new';nav.append(button);
  }
  foot.append(elem('span',t('僅存於這台裝置的瀏覽器，請定期備份。','Stored in this browser only. Back up regularly.')));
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
  p.append(elem('h3',t('資料管理','Your data')),elem('p',t('每站最多 120 本，每本 90 筆。本機紀錄不會上傳，不隨會員登出刪除。備份包含私人筆記，請妥善保管。還原只新增本機沒有的紀錄，若同一筆內容不同會停止。','Up to 120 journals per site, 90 entries each. Local notes stay on sign-out and are not uploaded. Backups contain private notes. Restore adds missing journals only and stops on conflicts.')));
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
 opener.addEventListener('click',open);
}
if(typeof document!=='undefined')for(const opener of document.querySelectorAll('button[data-book]'))install(opener);

