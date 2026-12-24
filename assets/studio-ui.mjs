import {mountGuide,marketState} from './guide.mjs';
// Public research tools. Keep private selections and practice ledgers on this device.
import {attachHub,xmlBook} from './hub.mjs';
export const tr=(zh,en)=>document.documentElement.lang.startsWith('en')?en:zh;
export const num=(v,d=2)=>Number.isFinite(v)?v.toLocaleString('en-US',{maximumFractionDigits:d}):'—';
export const pct=v=>Number.isFinite(v)?num(v)+'%':'—';
export const day=()=>new Date(Date.now()+28800000).toISOString().slice(0,10);
export function el(tag,text,attrs={}){
 const e=document.createElement(tag);
 if(text!=null)e.textContent=text;
 for(const [k,v] of Object.entries(attrs))if(v!=null)e.setAttribute(k,String(v));
 return e;
}
export function box(parent,title,note){
 const section=el('section',null,{class:'rs-block'});
 if(title)section.append(el('h3',title));
 if(note)section.append(el('p',note,{class:'rs-note'}));
 parent.append(section);return section;
}
export function row(p){const r=el('div',null,{class:'rs-row'});p.append(r);return r}
export function button(p,title,fn,attr={}){
 const b=el('button',title,{type:'button',...attr});b.onclick=fn;p.append(b);return b;
}
export function link(p,title,url){const a=el('a',title,{href:url,target:'_blank',rel:'noopener noreferrer'});p.append(a);return a}
export function field(p,title,value,attrs={}){
 const label=el('label',title),x=el('input',null,{type:typeof value==='number'?'number':'text',step:'any',...attrs});
 x.value=value??'';label.append(x);p.append(label);return x;
}
export function select(p,title,items,init){
 const label=el('label',title),s=el('select');
 for(const [id,name] of items)s.append(el('option',name,{value:id}));
 if(init!=null&&items.some(([k])=>String(k)===String(init)))s.value=init;
 label.append(s);p.append(label);return s;
}
export function table(p,heads,body){
 const wrap=el('div',null,{class:'rs-grid',tabindex:0,role:'region','aria-label':heads.join(' · ')});
 const t=el('table'),head=t.createTHead().insertRow();
 for(const title of heads)head.append(el('th',title,{scope:'col'}));
 const b=t.createTBody();
 for(const r of body){
  const line=b.insertRow();
  for(const v of r){
   const td=line.insertCell();
   if(v instanceof Node)td.append(v);else td.textContent=v??'—';
  }
 }
 wrap.append(t);p.append(wrap);
 if(body.length){
  const a=el('details',null,{class:'rs-export'});a.append(el('summary',tr('匯出可見列','Export visible rows')));p.append(a);
  const get=()=>[...t.rows].map(r=>[...r.cells].map(c=>c.textContent));
  button(a,'CSV',()=>csv('research',get()));
  button(a,'Excel XML',()=>download('research.xml','application/xml',xmlBook(get())));
 }
 if(!body.length)p.append(el('p',tr('目前沒有符合條件的資料。','No matching records.')));
 return wrap;
}
export function stat(p,label,value,note=''){
 const m=el('div',null,{class:'rs-stat'});m.append(el('span',label),el('strong',value),el('small',note));p.append(m);
}
export function csv(name,rows){
 const text=rows.map(r=>r.map(v=>{
  const raw=v==null?'':String(v);
  const secure=typeof v==='string'&&/^\s*[=+@-]/.test(raw)?"'"+raw:raw;
  return '"'+secure.replaceAll('"','""')+'"';
 }).join(',')).join('\r\n');
 download(name+'.csv','text/csv;charset=utf-8','\uFEFF'+text);
}
export function download(name,type,text){
 const url=URL.createObjectURL(new Blob([text],{type}));el('a',null,{href:url,download:name}).click();setTimeout(()=>URL.revokeObjectURL(url),20000);
}
export function read(k,d){try{return JSON.parse(localStorage.getItem(k)??'null')??d}catch{return d}}
export function save(k,data){
 try{localStorage.setItem(k,JSON.stringify(data));return true}catch{alert(tr('無法儲存，請檢查瀏覽器容量。','Could not save. Check browser storage.'));return false}
}
export function graph(p,values,label){
 if(values.filter(Number.isFinite).length<2)return;
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 const valid=values.filter(Number.isFinite),lo=Math.min(0,...valid),hi=Math.max(0,...valid);
 svg.setAttribute('viewBox','0 0 720 146');svg.setAttribute('role','img');svg.setAttribute('aria-label',label);
 const y=v=>131-116*(v-lo)/(hi-lo||1);
 const path=(d,color,w)=>{const x=document.createElementNS(ns,'path');x.setAttribute('d',d);x.setAttribute('fill','none');x.setAttribute('stroke',color);x.setAttribute('stroke-width',w);svg.append(x)};
 path('M 8 '+y(0)+' H712','#9aaba6',1);
 path(values.map((v,i)=>Number.isFinite(v)?(Number.isFinite(values[i-1])?'L':'M')+(8+i*704/(values.length-1))+' '+y(v):'').join(' '),'currentColor',2.75);
 const hint=el('small',label+' · '+num(lo)+' – '+num(hi));
 p.append(svg,hint);
 const cursor=document.createElementNS(ns,'path');cursor.setAttribute('stroke','currentColor');cursor.setAttribute('stroke-dasharray','4 3');svg.append(cursor);
 let pos=0;svg.setAttribute('tabindex','0');svg.setAttribute('role','slider');svg.setAttribute('aria-valuemin','1');svg.setAttribute('aria-valuemax',values.length);
 function move(index){
  pos=Math.max(0,Math.min(values.length-1,Math.round(index)));
  hint.textContent=label+' · '+(pos+1)+' / '+values.length+' · '+num(values[pos],4);
  cursor.setAttribute('d','M '+(8+pos*704/(values.length-1))+' 7 V138');svg.setAttribute('aria-valuenow',pos+1);svg.setAttribute('aria-valuetext',hint.textContent);
 }
 move(values.length-1);
 svg.onpointermove=svg.onpointerdown=e=>{const a=svg.getScreenCTM();if(a)move((new DOMPoint(e.clientX,e.clientY).matrixTransform(a.inverse()).x-8)*(values.length-1)/704)};
 svg.onkeydown=e=>{const to={ArrowLeft:pos-1,ArrowRight:pos+1,Home:0,End:values.length-1};if(Object.hasOwn(to,e.key)){e.preventDefault();move(to[e.key])}};
}
export function metrics(site,event){
 const key='studio-activity-'+site;
 if(!read(key+'-enabled',false))return;
 const log=read(key,{});
 if(event){
  const d=day();log[d]??={};log[d][event]=(log[d][event]||0)+1;
  for(const x of Object.keys(log).sort().slice(0,-120))delete log[x];
  save(key,log);
 }
 return log;
}
export function activity(p,site){
 const key='studio-activity-'+site;
 const r=row(p),content=el('div');p.append(content);
 const render=()=>{
  const log=metrics(site);content.replaceChildren();r.replaceChildren();
  button(r,log?tr('停用並清除本機統計','Stop and clear counts'):tr('啟用本機使用統計','Enable device activity'),()=>{
   if(save(key+'-enabled',!log)){if(log)localStorage.removeItem(key);else metrics(site,'visit');render()}
  });
  if(!log)return;
  const recent=Object.entries(log).filter(([d])=>Date.parse(day())-Date.parse(d)<7*864e5);
  const sum=k=>recent.reduce((a,[,v])=>a+(v[k]||0),0);
  const line=row(content);
  stat(line,tr('近七日使用天數','Active days'),recent.length+' / 7');
  stat(line,tr('自選檢視日','List days'),recent.filter(([,v])=>v.list).length);
  stat(line,tr('試算次數','Runs'),sum('calc'));
  stat(line,tr('保存次數','Saves'),sum('save'));
  stat(line,tr('複查次數','Reviews'),sum('review'));
  button(r,tr('匯出活動','Export activity'),()=>csv(site+'-activity',[['date','visits','lists','runs','saves','reviews'],...Object.entries(log).map(([d,v])=>[d,...['visit','list','calc','save','review'].map(k=>v[k]||0)])]));
 };
 render();
}
export function mount(site,anchor,title,views){
 if(!anchor||document.querySelector('.rs-launch'))return;
 const bar=el('div',null,{class:'rs-launch'}),dialog=el('dialog',null,{class:'rs-dialog','aria-label':title});
 const top=el('header'),nav=el('nav',null,{'aria-label':title}),content=el('div',null,{class:'rs-body'});
 top.append(el('h2',title));button(top,tr('關閉 ×','Close ×'),()=>dialog.close());
 dialog.append(top,nav,content);document.body.append(dialog);anchor.before(bar);
 let current=0,revision=0;
 const open=async i=>{
  current=i;
  if(!dialog.open)dialog.showModal();
  const seq=++revision;
  for(const [j,b] of [...nav.children].entries())b.setAttribute('aria-pressed',String(i===j));
  nav.children[i]?.scrollIntoView({block:'nearest',inline:'nearest'});
  const page=el('div');content.replaceChildren(page);dialog.scrollTop=0;content.scrollTop=0;
  const loading=el('p',tr('正在核對資料…','Checking inputs…'),{role:'status'});page.append(loading);
  try{await views[i][1](page,()=>seq===revision);loading.remove()}
  catch(e){loading.textContent=tr('資料不齊或版本已變更。請重新讀取，缺值不會推算。','Inputs unavailable or version changed. Reload to retry.');button(page,tr('再試一次','Retry'),()=>open(i));console.warn('Research panel',e.name)}
 };
 dialog.onclose=()=>revision++;
 const extra=views.pop();
 attachHub({site,bar,top,views,open,dialog,el,button,row,box,field,select,table,download,read,save,tr,day,activity,metrics});
 views.push(extra);
 mountGuide({flow:false,open,t:tr,load:async()=>{
  const {readJSON}=await import('./release.mjs');
  const [health,quotes,...jobs]=await Promise.all(['update-health','warrant-liquidity','check-market','check-branches','check-liquidity'].map(key=>readJSON(key).catch(()=>null)));
  return marketState(health,jobs,quotes);
 }});
 for(const [i,[name]] of views.entries()){
  button(nav,name,()=>open(i));
  if(i<4||i===6||i===11)button(bar,name,()=>open(i));
 }
 button(bar,tr('全部工具 ↗','All tools ↗'),()=>open(current));
 if(views.length>6)nav.style.cssText='overflow-x:auto;flex-wrap:nowrap;white-space:nowrap';
 for(const n of nav.children)n.style.flexShrink='0';
 metrics(site,'visit');
 const requested=new URLSearchParams(location.search).get('studio');
 if(requested&&/^\d+$/.test(requested)&&views[+requested])open(+requested);
 return open;
}
