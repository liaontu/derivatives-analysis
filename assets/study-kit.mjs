// Shared local history. No login, automatic upload or cross-account import.
export const t=(zh,en)=>document.documentElement.lang.startsWith('en')?en:zh;
export const day=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
export const dateOK=s=>typeof s==='string'&&/^20\d\d-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s);
export const fmt=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:d}):'—';
export const change=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?(a>b?'+':'')+fmt(a-b,4):'—';
export function el(tag,txt,attrs={}){
 const node=document.createElement(tag);
 if(txt!=null)node.textContent=txt;
 for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);
 return node;
}
export function button(label,fn,attrs={}){
 const b=el('button',label,{type:'button',...attrs});b.onclick=fn;return b;
}
export function field(parent,label,id,value='',attrs={}){
 const wrap=el('label',label),input=el('input',null,{id,autocomplete:'off',...attrs});
 input.value=value;wrap.append(input);parent.append(wrap);return input;
}
export function select(parent,label,id,items,value){
 const wrap=el('label',label),box=el('select',null,{id});
 for(const [k,v] of items)box.append(el('option',v,{value:k}));
 if(value!=null)box.value=value;
 wrap.append(box);parent.append(wrap);return box;
}
const bytes=x=>new TextEncoder().encode(JSON.stringify(x)).length;
export function combine(current,incoming,site,validate){
 const rows=new Map();
 for(const input of [current,incoming]){
  if(input?.site!==site||input.version!==1||!Array.isArray(input.rows)||input.rows.length>80)throw Error('schema');
  const batch=new Set();
  for(const item of input.rows){
   if(batch.has(item?.id))throw Error('conflict');
   batch.add(item?.id);
   if(!/^[\da-f-]{36}$/.test(item?.id)||typeof item.name!=='string'||!item.name.trim()||item.name.length>40||
    !Number.isSafeInteger(item.time)||item.time<1||item.time>4102444800000||!validate(item))throw Error('schema');
   if(rows.has(item.id)&&JSON.stringify(rows.get(item.id))!==JSON.stringify(item))throw Error('conflict');
   rows.set(item.id,item);
  }
 }
 const result={site,version:1,rows:[...rows.values()].sort((a,b)=>b.time-a.time)};
 if(rows.size>80||bytes(result)>1500000)throw Error('limit');
 return result;
}
const css=':host{display:block;min-width:0;max-width:100%;margin:0 0 16px;line-height:1.58;font:inherit;color:#14364a}*{box-sizing:border-box}details{background:#fff;border:1px solid #bcd2d8;border-radius:14px;padding:.85rem 1rem;font-size:.95rem;overflow-wrap:anywhere}details details{margin:.7rem 0;padding:.7rem;border-radius:9px}summary{cursor:pointer;font-weight:700;color:#075957}summary span{font-weight:400;margin-left:.65rem;font-size:.85rem}h3,p{margin:.65rem 0}h3{font-size:1.05rem}small{font-size:.84rem}a{color:#006261}label{font-weight:600;flex:1 1 9rem;min-width:0}button,select,input{font:inherit;color:inherit;border-radius:8px;border:1px solid #89aab2;min-height:42px;background:white;padding:.46rem .6rem;max-width:100%}input,select{display:block;width:100%;margin-top:.25rem}button{cursor:pointer;font-weight:650;color:#075957}button.primary{background:#075957;color:white;border-color:#075957}button:disabled{opacity:.55;cursor:auto}:focus-visible{outline:3px solid #bc6414;outline-offset:2px}.line{display:flex;gap:.6rem;flex-wrap:wrap;align-items:end;margin:.75rem 0}.scroll{max-width:100%;overflow:auto;max-height:55vh}.scroll:empty{display:none}table{width:100%;border-spacing:0;font-variant-numeric:tabular-nums;text-align:left;font-size:.9rem}th,td{padding:.52rem .48rem;border-bottom:1px solid #deeaed;min-width:6rem;vertical-align:top}th{background:#ecf5f5;position:sticky;top:0;z-index:1}tbody th{top:auto}tr>:first-child{position:sticky;left:0;z-index:2;min-width:5rem;max-width:9rem;background:#eef6f6}thead th:first-child{z-index:3}.warn,[role=status]:not(:empty){background:#fff5df;color:#753b07;border-radius:7px;padding:.5rem .65rem}.box{padding:.6rem;background:#eef8f8;border-radius:9px;margin:.65rem 0}button:hover{box-shadow:0 0 0 2px #719fa7}@media(max-width:520px){details{padding:.65rem}.line{gap:.45rem}label{flex-basis:7rem}th,td{font-size:.82rem;min-width:4.9rem;padding:.4rem .28rem}tr>:first-child{min-width:4.5rem;max-width:5rem}summary span{display:block;margin:0}}';
export const line=(parent,cls='line')=>{const n=el('div',null,{class:cls});parent.append(n);return n};
export function table(parent,caption,heads,rows){
 const wrap=line(parent,'scroll');wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',caption);
 const tbl=el('table'),row=el('tr'),thead=el('thead'),body=el('tbody');wrap.append(tbl);tbl.append(el('caption',caption),thead,body);thead.append(row);
 for(const h of heads){const cell=el('th',null,{scope:'col'});cell.append(h);row.append(cell)}
 for(const values of rows){
  const r=el('tr');body.append(r);
  values.forEach((v,i)=>{const cell=i?el('td'):el('th',null,{scope:'row'});cell.append(v??'—');r.append(cell)});
 }
}
// Only coarse, device-local cohorts. Never retain identifiers, instruments, prices or names here.
export function recordUsage(metrics,action,today,opened=''){
 const m={...metrics},inc=k=>{m[k]=Number.isSafeInteger(m[k])&&m[k]>=0?m[k]+1:1};
 if(!dateOK(today)||!['save','start','restore','issuerComparison','reopen','laterEdition'].includes(action))return m;
 if(action==='start'&&m.start)return m;
 inc(action);
 if(action==='save'&&!dateOK(m.firstSavedDay)){m.firstSavedDay=today;m.firstSave=1}
 if(action==='reopen'&&dateOK(opened)&&opened<today){
  if(!m.firstLaterOpen)m.firstLaterOpen=1;
  if(m.lastDay!==today){inc('laterDays');m.lastDay=today}
  if(dateOK(m.firstSavedDay)){
   const age=(Date.parse(today)-Date.parse(m.firstSavedDay))/86400000;
   if(age===1)m.dayOne=1;
   if(age===7)m.daySeven=1;
  }
 }
 return m;
}
export function eventCounter(write){
 const seen=new Set();
 return (action,key)=>{
  if(key!==undefined){
   const id=JSON.stringify([action,key]);
   if(seen.has(id))return;
   seen.add(id);
  }
  write(action);
 };
}
export function mount({site,title,lead,validate,draw}){
 const host=el('div',null,{'data-study':site,translate:'no'});
 const anchor=document.querySelector(site==='flow'?'#save-notice':'#notice');
 if(!anchor)return;
 anchor.before(host);
 const root=host.attachShadow({mode:'open'}),shell=el('details'),heading=el('summary'),panel=el('div'),status=el('p',null,{role:'status'});
 root.append(el('style',css),shell);shell.append(heading,panel);
 const key=(site==='flow'?'flowscope':site)+'-studies-v1',empty={site,version:1,rows:[]};
 let savedMessage='',dirty=false,draftKey='',frozen=false;
 const warn=()=>t('有未儲存的變更，確定捨棄？','Discard unsaved changes?');
 const permit=()=>!dirty||confirm(warn());
 const markDirty=()=>{dirty=true};
 window.addEventListener('beforeunload',ev=>{if(dirty){ev.preventDefault();ev.returnValue=''}});
 const guard=el('small',null,{class:'guard'});
 const meter=el('span');
 const showQuota=()=>{meter.textContent=state.rows.length+' / 80 · '+fmt(bytes(state)/1000,1)+' / 1,500 kB'};
 root.querySelector('style').textContent+=' .guard{display:block;margin:.55rem 0;color:#725226}button:active{transform:none}summary{min-height:28px}.line>button{min-height:44px}.scroll{overscroll-behavior-inline:contain}.scroll:focus-visible{outline-offset:-3px}th,td{overflow-wrap:anywhere}th[scope=row]{box-shadow:1px 0 0 #c4d8db}td{min-width:6.3rem}input,select{font-size:max(1rem,16px)}.line label{display:flex;flex-direction:column}.box:empty{display:none} @media(max-width:500px){.scroll td{min-width:5.1rem}.scroll{scrollbar-width:auto}summary{min-height:35px}}';
 window.addEventListener('storage',e=>{
  if(e.key!==key&&e.key!==null)return;
  if(dirty){frozen=true;notify(t('其他分頁已修改，請先保留草稿再重新開啟','Another tab changed these records. Keep your draft and reopen.'));return}
  if(shell.open)render();else{panel.replaceChildren();refresh()}
 });
 const notify=msg=>{if(msg||!savedMessage)status.textContent=msg||''};
 let raw,state,ready=false,epoch=0;
 function refresh(){
  ready=false;
  try{raw=localStorage.getItem(key);state=combine(empty,raw==null?empty:JSON.parse(raw),site,validate);ready=true}
  catch{state=empty;notify(t('本機資料無法讀取，已停止寫入','Cannot read local records. Writes disabled.'))}
  heading.replaceChildren(title(),el('span',lead()+' · '+state.rows.length+' / 80'));
  guard.replaceChildren(t('僅存本機，共用裝置請先匯出再清除','Device only. Export and clear on shared devices.'),' · ',meter);
  showQuota();
 }
 function write(incoming,removeId){
  try{
   if(!ready||frozen||raw!==localStorage.getItem(key))throw Error('conflict');
   const next=combine({...state,rows:state.rows.filter(x=>x.id!==removeId)},incoming,site,validate);
   const s=JSON.stringify(next);localStorage.setItem(key,s);raw=s;state=next;
   refresh();return true;
  }catch(e){notify(e.message==='conflict'?t('版本衝突，請重新開啟','Conflict. Reopen to reload.'):t('格式或容量不符，原紀錄保留','Invalid file or limit reached. Original retained.'));return false}
 }
 function render(){
  dirty=false;frozen=false;const seq=++epoch;savedMessage='';notify('');refresh();panel.replaceChildren();
  panel.append(guard);
  const picker=line(panel),label=t('已存紀錄','Saved records');
  const choices=select(picker,label,'history',[['',t('新建','New')],...state.rows.map(r=>[r.id,r.name+' · '+new Date(r.time+28800000).toISOString().slice(0,16).replace('T',' ')])]);
  const area=line(panel,'work'),bar=line(panel),tools=el('details'),note=el('p');
  panel.append(status,tools);
  tools.append(el('summary',t('備份與使用統計','Backup and usage')),el('p',t('僅存於此瀏覽器，共用裝置的其他人也能看到。最多 80 筆、1.5 MB。匯入只合併新紀錄。','Browser only. Visible to others on this device. Up to 80 records and 1.5 MB. Imports only add new records.')));
  const controls=line(tools),upload=field(controls,t('合併備份','Merge backup'),'restore','',{type:'file',accept:'.json'});
  const metricsKey=key+'-counts';
  const tracked=eventCounter(action=>count(action));
  const names={firstSave:t('首次保存','First save'),firstLaterOpen:t('首次跨日開啟','First later open'),laterDays:t('跨日使用天數','Return days'),dayOne:'D1',daySeven:'D7',start:t('啟用','Start'),save:t('儲存','Saved'),reopen:t('手動開啟','Manual opens'),laterEdition:t('跨期比較','Later edition'),issuerComparison:t('跨發行商','Cross issuer'),restore:t('復原','Restored')};
  function count(action,opened){
   try{
    let m=JSON.parse(localStorage.getItem(metricsKey));
    if(!m){note.textContent=t('未啟用統計','Counting off');return}
    if(action){m=recordUsage(m,action,day(),opened);localStorage.setItem(metricsKey,JSON.stringify(m))}
    note.textContent=t('本機使用次數','Device counts')+' · '+Object.entries(m).filter(([k,n])=>Object.hasOwn(names,k)&&Number.isSafeInteger(n)).map(([k,n])=>names[k]+' '+n).join(' / ');
   }catch{note.textContent='—'}
  }
  controls.append(button(t('匯出紀錄','Export records'),()=>{
   const a=el('a',null,{download:site+'-studies.json'});a.href=URL.createObjectURL(new Blob([JSON.stringify(state)],{type:'application/json'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500)
  }),button(t('啟用本機計數','Enable local counts'),()=>{try{if(!localStorage.getItem(metricsKey))localStorage.setItem(metricsKey,'{}');count('start')}catch{notify('Storage unavailable')}}),
  button(t('停用並清除計數','Clear and stop counts'),()=>{try{localStorage.removeItem(metricsKey);count()}catch{notify('Storage unavailable')}}));
  const purge=button(t('清除本機快照及計數','Clear local snapshots and counts'),()=>{
   if(!permit()||!confirm(t('請先匯出。確定永久刪除此站本機快照與計數？研究簿須另行清除。','Export first. Permanently clear this site’s local snapshots and counters? Journals are separate.')))return;
   try{
    if(!ready||raw!==localStorage.getItem(key))throw Error();
    localStorage.removeItem(key);localStorage.removeItem(metricsKey);render();notify(t('已清除','Cleared'))
   }catch{notify(t('請先重新開啟','Reopen first'))}
  },{id:'clear-studies'});
  controls.append(purge);
  tools.append(note,el('p',t('統計預設關閉，只記操作次數與日期，不傳送個股、姓名與研究內容。匯出檔含研究紀錄，請妥善保管。','Counts and calendar dates are off by default and stay on this device. Exported records are private. Store securely.')));count();
  area.oninput=bar.oninput=e=>{if(!e.target.hasAttribute('data-view-only'))markDirty()};
  upload.onchange=async()=>{
   try{const f=upload.files[0];if(!f)return;if(f.size>1500000)throw Error();const data=JSON.parse(await f.text());
    if(seq!==epoch)return;
    const merged=combine(state,data,site,validate),added=merged.rows.length-state.rows.length;
    if(!added){notify(t('沒有新紀錄','No new records'));return}
    if(!permit()||!confirm(t('合併到此裝置，新增筆數','Merge into this device. Records to add')+' '+added+' / '+merged.rows.length+' · '+fmt(bytes(merged)/1000,1)+' kB'))return;
    if(write(data)){tracked('restore');render();notify(t('合併完成','Merge complete'))}
   }catch{notify(t('無法匯入','Import failed'))}finally{upload.value=''}
  };
  const name=field(bar,t('紀錄名稱','Record name'),'name','',{maxlength:40});
  let generation=0,collect;
  function show(record){
   const id=++generation;savedMessage='';area.replaceChildren();notify('');name.value=record?.name||'';
   choices.value=record?.id||'';draftKey=choices.value;dirty=false;remove.disabled=!record;
   const active=()=>seq===epoch&&generation===id;
   collect=draw({area,record,rows:state.rows,notify,count:tracked,active,markDirty});
  }
  const remove=button(t('刪除此筆','Delete record'),()=>{
   if(choices.value&&permit()&&confirm(t('確定刪除此筆紀錄？','Delete this record?'))&&write(empty,choices.value))render()
  });
  picker.append(remove);choices.onchange=()=>{
   if(!permit()){choices.value=draftKey;return}
   const record=state.rows.find(r=>r.id===choices.value);
   if(record&&!frozen)count('reopen',new Date(record.time+28800000).toISOString().slice(0,10));
   if(frozen){render();return}
   show(record);
  };
  bar.append(button(t('另存快照','Save new snapshot'),()=>{
   if(!name.value.trim()){name.focus();notify(t('請輸入名稱','Enter a name'));return}
   const value=collect();if(!value)return;
   const item={...value,id:crypto.randomUUID(),time:Date.now(),name:name.value.trim()};
   if(write({...empty,rows:[item]})){count('save');render();savedMessage=t('已儲存，原紀錄保留','Saved as a new record');notify(savedMessage)}
  },{id:'save',class:'primary'}));
  show(state.rows[0]);
  picker.append(button(t('放棄變更並重讀','Discard changes and reload'),()=>{if(permit())render()},{id:'reload-studies'}));
 }
 shell.ontoggle=()=>{
  if(dirty)return;
  if(shell.open)render();else{++epoch;panel.replaceChildren();refresh()}
 };
 refresh();let lang=document.documentElement.lang;new MutationObserver(()=>{if(lang!==document.documentElement.lang){lang=document.documentElement.lang;if(dirty){notify(t('已保留草稿，儲存後套用語言','Draft retained. The language will change when you save.'));return}refresh();if(shell.open)render()}}).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
}
