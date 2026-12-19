// Local workspace. Only explicitly created notes are portable between origins.
export function notebook(raw){
 const d=JSON.parse(raw);
 if(d?.schema!=='research-v1'||!Array.isArray(d.entries)||d.entries.length>300)throw Error('schema');
 const entries=d.entries.map(({id,at,tag,body,due,site})=>{
  if(![id,at,tag,body,due,site].every(s=>typeof s==='string')||!/^[a-z0-9-]{8,80}$/i.test(id)||!Number.isFinite(Date.parse(at))||!tag||!body||tag.length>55||body.length>3000||site.length>25||due&&!/^\d{4}-\d\d-\d\d$/.test(due))throw Error('entry');
  return {id,at,tag,body,due,site};
 });
 if(new Set(entries.map(r=>r.id)).size!==entries.length)throw Error('duplicate');
 return entries;
}
export function mergeNotes(local,incoming,policy){
 const byId=new Map(local.map(r=>[r.id,r]));let conflicts=0,added=0;
 for(const r of incoming){
  const old=byId.get(r.id);
  if(!old){byId.set(r.id,r);added++;continue}
  if(old.at===r.at&&old.body===r.body&&old.tag===r.tag&&old.due===r.due)continue;
  conflicts++;
  if(policy==='incoming')byId.set(r.id,r);
  if(policy==='both'&&![...byId.values()].some(v=>v.body===r.body&&v.tag===r.tag&&v.due===r.due&&v.at===r.at))byId.set(crypto.randomUUID(),r);
 }
 const entries=[...byId].map(([id,v])=>({...v,id})).sort((a,b)=>b.at.localeCompare(a.at));
 return {entries,added,conflicts};
}
export function xmlBook(rows){
 const escape=x=>String(x??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 return '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Research"><Table>'+
 rows.map(r=>'<Row>'+r.map(v=>'<Cell><Data ss:Type="'+(Number.isFinite(v)?'Number':'String')+'">'+escape(v)+'</Data></Cell>').join('')+'</Row>').join('')+'</Table></Worksheet></Workbook>';
}
export function attachHub({site,bar,top,views,open,dialog,el,button,row,box,field,select,table,download,read,save,tr:t,day,activity,metrics}){
 const idx=views.length,prefix='hub-v1-'+site,keys=prefix+'-notes',pref=prefix+'-pin',events=prefix+'-edits',names=views.map(v=>v[0]);
 const valid=v=>Number.isInteger(v)&&v>=0&&v<idx;
 const pinned=()=>read(pref,[]).filter(valid).slice(0,5);
 function jump(){open(idx)}
 function shortcuts(){
  bar.querySelectorAll('[data-pin]').forEach(b=>b.remove());
  for(const id of pinned().reverse()){
   const b=button(bar,'★ '+names[id],()=>open(id),{'data-pin':'yes'});bar.prepend(b);
  }
 }
 button(top,t('工具搜尋','Find'),jump);
 button(bar,t('工作區','Workspace'),jump);
 document.addEventListener('keydown',e=>{
  if(dialog.open&&e.altKey&&e.key.toLowerCase()==='k'){e.preventDefault();jump()}
 });
 shortcuts();
 views.push([t('我的工作區','Workspace'),p=>{
  const a=box(p,t('我的研究工具','Research tools'),t('按 Alt + K 回到這裡。依序加入最多 5 個首頁捷徑。','Alt + K to return here. Pin up to five launch shortcuts in order.'));
  const search=field(row(a),t('找工具或筆記','Find tools or notes'),'',{type:'search',maxlength:80}),items=el('div');a.append(items);search.focus();
  const guided=select(row(a),t('使用引導','Guide'),[['start',t('第一次研究','First study')],['deep',t('進階檢查','Advanced')]],read(prefix+'-guide','start'));
  const guide=el('p');a.append(guide);
  function hint(){guide.textContent=guided.value==='start'?t('先選一個標的，檢查日期和資料來源，再調整一項條件。將結果和下一次要確認的問題寫入筆記。','Pick an instrument, check dates and sources, then change one input. Record results and the next question.'):t('固定觀察截止日，保留假設，對照缺值、交易成本和樣本外結果。表格下方可匯出 Excel XML。','Fix a cutoff, preserve assumptions and check gaps, costs and out-of-sample results. Use Excel XML under tables.')}
  hint();guided.onchange=()=>{save(prefix+'-guide',guided.value);hint()};
  button(a,t('列印本頁或存為 PDF','Print or save PDF'),()=>window.print());
  const b=box(p,t('跨站筆記與提醒','Shared notes and reminders'),t('僅存此瀏覽器。用 JSON 在兩站或裝置間搬移筆記，請妥善保管未加密的檔案。到期提醒在開啟研究中心時顯示。','This browser only. Transfer unencrypted JSON manually between sites or devices. Due reminders appear when visiting.'));
  const form=row(b),tag=field(form,t('標的／主題','Topic'),'',{maxlength:55}),due=field(form,t('複查日','Review'),'',{type:'date'});
  const body=el('textarea',null,{rows:3,maxlength:3000,'aria-label':t('研究內容','Note')});body.style.width='100%';b.append(body);
  const edit=row(b),status=el('p','',{role:'status'});b.append(status);let editing,observed;
  const notes=()=>read(keys,[]);
  const commit=(data,action)=>{
   if(data.length>300){status.textContent=t('已超過 300 筆。','Over 300 records.');return false}
   if(!save(keys,data))return false;
   save(events,[[new Date().toISOString(),action,data.length],...read(events,[])].slice(0,60));
   status.textContent=t('已儲存 ','Saved ')+data.length;refresh();return true;
  };
  const reset=()=>{editing=null;observed=null;tag.value=due.value=body.value=''};
  button(edit,t('儲存筆記','Save note'),()=>{
   if(!tag.value.trim()||!body.value.trim()||!due.validity.valid){status.textContent=t('請填寫主題和內容。','Enter topic and body.');return}
   const local=notes();
   if(editing&&local.find(v=>v.id===editing)?.at!==observed){status.textContent=t('版本已改變，請重新選取。','Changed elsewhere. Reload note.');return}
   if(commit([{id:editing||crypto.randomUUID(),at:new Date().toISOString(),site,tag:tag.value.trim(),body:body.value.trim(),due:due.value},...local.filter(n=>n.id!==editing)],'save')){reset();metrics(site,'save')}
  });
  button(edit,t('取消編輯','Cancel'),reset);
  button(edit,t('匯出筆記','Export notes'),()=>download(site+'-notes.json','application/json',JSON.stringify({schema:'research-v1',entries:notes()})));
  const backup=row(b),input=field(backup,t('匯入預覽','Preview import'),'',{type:'file',accept:'.json'}),choice=select(backup,t('相同識別碼發生衝突','Conflicts'),[['both',t('兩版都留','Keep both')],['local',t('保留本機','Local')],['incoming',t('使用匯入版','Incoming')]]);
  const preview=el('div'),list=el('div');b.append(preview,list);let version=0;
  input.onchange=choice.onchange=async()=>{
   const token=++version;preview.replaceChildren();
   try{
    const f=input.files[0];if(!f)return;if(f.size>4200000)throw Error('size');
    const inc=notebook(await f.text());if(token!==version)return;
    const before=notes(),v=mergeNotes(before,inc,choice.value);
    preview.append(el('p',t('新增／衝突／合併後 ','New / conflicts / total ')+[v.added,v.conflicts,v.entries.length].join(' / ')));
    table(preview,['Site','Topic','Date'],inc.slice(0,10).map(n=>[n.site,n.tag,n.at]));
    button(preview,t('確認合併','Apply merge'),()=>{
     if(JSON.stringify(before)!==JSON.stringify(notes()))return input.onchange();
     if(commit(v.entries,'merge')){preview.replaceChildren();input.value=''}
    });
   }catch{preview.append(el('p',t('請核對檔案格式或大小。','Review file size and format.'),{role:'alert'}))}
  };
  const audit=box(p,t('本機操作紀錄與使用統計','Local audit and usage'),t('活動統計須自行開啟。匯出紀錄不含筆記內容。','Activity counts are opt-in. Edit logs contain no note text.'));
  const log=el('div');audit.append(log);activity(audit,site);
  button(audit,t('清除操作記錄','Clear edit log'),()=>{save(events,[]);refresh()});
  function refresh(){
   const q=search.value.trim().toLowerCase(),pins=pinned();items.replaceChildren();list.replaceChildren();log.replaceChildren();
   const group=row(items);
   for(const [i,name] of names.entries())if(name.toLowerCase().includes(q)){
    const pair=row(group),on=pins.includes(i);button(pair,name,()=>open(i));
    button(pair,on?'★':'☆',()=>{
     if(!on&&pins.length>=5){status.textContent=t('最多五項。','Five pins maximum.');return}
     save(pref,on?pins.filter(id=>id!==i):[...pins,i]);shortcuts();refresh();
    },{'aria-pressed':String(on),'aria-label':t('釘選 ','Pin ')+name});
   }
   const filtered=notes().filter(n=>[n.tag,n.body].join(' ').toLowerCase().includes(q));
   for(const n of filtered){
    const card=box(list,n.tag+' · '+n.site+' · '+n.at.slice(0,10),n.body),r=row(card);
    if(n.due)r.append(el('strong',(n.due<=day()?'● ':'')+n.due));
    button(r,t('編輯','Edit'),()=>{editing=n.id;observed=n.at;tag.value=n.tag;due.value=n.due;body.value=n.body;body.focus()});
    button(r,t('刪除','Delete'),()=>{if(confirm(t('刪除這筆筆記？','Delete note?')))commit(notes().filter(v=>v.id!==n.id||v.at!==n.at),'remove')});
   }
   const history=read(events,[]);if(history.length)table(log,['UTC','Action','N'],history);
  }
  search.oninput=refresh;refresh();
 }]);
 const count=read(keys,[]).filter(r=>r.due&&r.due<=day()).length;
 if(count)button(bar,t('待複查 ','Due ')+count,jump);
}
