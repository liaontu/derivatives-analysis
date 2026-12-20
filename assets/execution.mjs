import {european} from './risk-lab.mjs';
// Immutable day bars. Bid/ask drive fills, last can be used only by explicit request.
export const money2=n=>{if(!Number.isFinite(n)||Math.abs(n)>9e13)throw Error('money');return Math.sign(n)*Math.round((Math.abs(n)+Math.abs(n)*Number.EPSILON)*100)/100};
export const displayMoney=v=>Number.isFinite(v)?money2(v).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';
export function execution(row,date,side,slip=0,allowLast=false){
 const reject=reason=>({fill:null,reason});
 if(!row)return reject('missing bar');
 const {bid,ask,price,volume}=row;
 if(row.date!==date||row.asOf&&row.asOf!==date||row.availableOn&&row.availableOn>date||row.age>0||row.stale)return reject('stale');
 if(row.halted||row.suspended)return reject('halt');
 if(!Number.isFinite(volume)||volume<=0)return reject('zero volume');
 if(!Number.isFinite(price)||price<=0)return reject('no last');
 const both=bid>0&&ask>0&&[bid,ask].every(Number.isFinite);
 if(both&&bid>ask)return reject('crossed');
 if(!both&&!allowLast)return reject('one-sided');
 if(side!==1&&side!==-1||!Number.isFinite(slip)||slip<0)return reject('settings');
 const fill=(both?(side===1?ask:bid):price)+side*slip;
 if(!(fill>0))return reject('slippage');
 return {fill,reason:'',basis:both?'bid/ask':'last override'};
}
// Require identical contract economics. Wider scans are not a peer ranking.
export function peers(details){
 const groups=new Map();
 for(const {q,t,score,reason} of details){
  if(reason||!Number.isFinite(score)||!q.issuer||!q.underlying||!q.expiry||!(q.strike>0&&q.ratio>0)||!['C','P'].includes(q.cp)||!t?.style||!t.lastTrade||t.lastTrade<q.date||t.lastTrade>q.expiry||t.date!==q.date||!(q.bidVolume>0&&q.askVolume>0&&q.spreadPct>=0&&Number.isFinite(q.spreadPct)))continue;
  const k=[q.date,q.underlying,q.cp,q.strike,q.expiry,q.ratio,t.style,t.lastTrade].join(' / ');
  if(!groups.has(k))groups.set(k,[]);
  groups.get(k).push({q,score});
 }
 return [...groups].filter(([,rows])=>new Set(rows.map(r=>r.q.issuer)).size>1).flatMap(([k,rows])=>rows.sort((a,b)=>b.score-a.score).map(({q,score})=>[k,q.issuer,q.code,q.spreadPct,displayMoney(score)]));
}
export function rollStudy(data,x,expiry){
 let held=null,mark=null;
 return Object.keys(data).sort().map(date=>{
  const months=data[date].filter(a=>/^\d{6}$/.test(a[0])).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
  const price=k=>{const v=months.filter(a=>String(a[0])===k);return v.length===1&&v[0][1]>0?v[0][1]:null};
  const active=months.map(m=>String(m[0])).filter(k=>expiry(k)>=date);
  const old=held||active[0],v=price(old),m=x.mult*x.qty;
  if(!old||expiry(old)<date){held=mark=null;return [date,old??'—','expired / reset',null,null,null,null]}
  if(!v){mark=null;return [date,old,'missing',null,null,null,null]}
  const pl=mark==null?null:money2(m*(v-mark));
  held=old;mark=v;
  const due=expiry(old)===date,roll=due||Date.parse(expiry(old))-Date.parse(date)<=86400000,far=active.find(k=>k>old),next=price(far);
  if(!roll)return [date,old,'mark',v,null,pl,0];
  if(!next){if(due)held=mark=null;return [date,old,'missing next',v,null,pl,null]}
  held=far;mark=next;
  return [date,old,(due?'expiry → ':'roll → ')+far,v,next-v,pl,money2(2*x.fee*x.qty)];
 });
}
export function reconcilePaper(previous,account,journal,book){
 if(!/^[\w\u3400-\u9fff-]{1,36}$/.test(account)||journal.format!=='derivatives-paper-journal-v1'||!Array.isArray(journal.commands))throw Error('journal');
 if(previous&&(previous.account!==account||previous.opened!==journal.opened||previous.commands.length>journal.commands.length||previous.commands.some((v,i)=>JSON.stringify(v)!==JSON.stringify(journal.commands[i]))))throw Error('版本衝突 / account conflict');
 const cents=v=>{if(!Number.isFinite(v)||!Number.isSafeInteger(Math.round(v*100)))throw Error('cash');return Math.round(v*100)};
 const rows=[];let cash=cents(book.initialCash);
 for(const {date,cash:balance,equity} of book.history){
  if(!date||date<journal.opened||rows.length&&date<=rows.at(-1)[0])throw Error('session order');
  const v=cents(balance);
  rows.push([date,(v-cash)/100,v/100,equity]);cash=v;
 }
 if(!rows.length||cash!==cents(book.cash)||previous&&rows.at(-1)[0]<previous.day)throw Error('cash mismatch / stale');
 const snapshot={account,opened:journal.opened,commands:journal.commands,day:rows.at(-1)[0],rows,positions:book.positions};
 const duplicate=JSON.stringify(snapshot)===JSON.stringify(previous);
 if(!duplicate&&previous&&previous.commands.length===snapshot.commands.length&&previous.day===snapshot.day)throw Error('行情或規則已修訂，請另存 / revised source');
 return {snapshot,duplicate};
}
export function syncMarkets(csv){
 const data=csv.trim().split(/\r?\n/),seen=new Set(),rows=[];
 if(data.shift()!=='A,ivA,B,ivB')throw Error('A,ivA,B,ivB');
 for(const line of data){
  const a=line.split(','),[left,u,right,v]=a,stamp=s=>/T\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$/.test(s)&&Number.isFinite(Date.parse(s));
  if(a.length!==4||![left,right].every(stamp)||![u,v].every(n=>n.trim()&&Number.isFinite(+n)))throw Error('timestamp / IV');
  const x=Date.parse(left),y=Date.parse(right),day=new Date(x).toISOString().slice(0,10);
  if(day!==new Date(y).toISOString().slice(0,10)||seen.has(day))throw Error('UTC 日期不一致或重複');
  seen.add(day);rows.push({day,ivA:+u,ivB:+v,minutes:(y-x)/60000});
 }
 return rows.sort((a,b)=>a.day.localeCompare(b.day));
}
export function resolveFinal(records,month,asOf){
 const matches=records.filter(r=>r.contract==='TXO'&&String(r.month)===String(month)&&r.date<=asOf&&(!r.known||r.known<=asOf)&&/^\d{4}-\d\d-\d\d$/.test(r.date)&&Number.isFinite(r.price)&&r.price>0);
 return matches.length===1?matches[0]:null;
}
export function positionDiff(a,b,path=''){
 if(a===b)return [];
 if(a&&b&&typeof a==='object'&&typeof b==='object'){
  const keys=[...new Set([...Object.keys(a),...Object.keys(b)])].sort();
  return keys.flatMap(k=>positionDiff(a[k],b[k],path?path+'.'+k:k));
 }
 return [[path,a??'—',b??'—']];
}
export function auditJournal(input){
 const idset=new Map(),duplicates=[],rows=[];
 for(const [i,r] of input.entries()){
  const key=r.id?.trim()||'line-'+(i+2),v=JSON.stringify([r.date,r.asset,r.pnl,r.fees,r.exposure]);
  if(idset.has(key)){if(idset.get(key)!==v)throw Error('conflicting id #'+(i+2));duplicates.push(i+2);continue}
  idset.set(key,v);rows.push({...r,line:i+2,id:key});
 }
 return {rows,duplicates};
}
export function auditBatch(prior,account,batch){
 if(!account||!batch.id||!Array.isArray(batch.entries)||batch.account!==account)throw Error('account');
 const state=structuredClone(prior??{account,cents:0,ids:[],receipts:[]});
 if(state.account!==account||!Number.isSafeInteger(state.cents))throw Error('ledger');
 const old=state.receipts.find(r=>r.id===batch.id);
 const body=JSON.stringify(batch.entries);
 if(old){if(old.body!==body)throw Error('batch conflict');return {...state,skipped:true}}
 const ids=new Set(state.ids);
 for(const r of batch.entries){
  if(!r.id||ids.has(r.id)||!Number.isFinite(r.amount))throw Error('duplicate or invalid entry');
  ids.add(r.id);state.cents+=Math.round(money2(r.amount)*100);
  if(!Number.isSafeInteger(state.cents))throw Error('overflow');
 }
 state.ids=[...ids];state.receipts.push({id:batch.id,body});state.skipped=false;return state;
}
export function riskExceptions(rows){
 let total=0,clusters=0,run=0,longest=0;
 for(const row of rows){if(row[3]){total++;if(!run)clusters++;longest=Math.max(++run,longest)}else run=0}
 return {total,clusters,longest};
}
export function intervalVol(series,from,to){
 const ds=series.filter(r=>r[0]>=from&&r[0]<=to);
 if(ds[0]?.[0]!==from||ds.at(-1)?.[0]!==to||ds.length<3||ds.some(r=>!(r[1]>0)))return null;
 const log=ds.slice(1).map((v,i)=>Math.log(v[1]/ds[i][1]));
 return 100*Math.sqrt(log.reduce((s,v)=>s+v*v,0)*365*86400000/(Date.parse(to)-Date.parse(from)));
}
export function reactionDay(days,day,clock=''){
 const local=clock?new Date(Date.parse(day+'T'+clock+':00+08:00')+28800000).toISOString().slice(11,16):null;
 return days.find(d=>d>day||d===day&&(!local||local<'13:30'))??null;
}
const csvDecimal=v=>/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v)&&Number.isFinite(+v)&&Math.abs(+v)<1e13;
export function flowStress(text,o){
 const goodDate=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 const number=csvDecimal;
 if(!goodDate(o.day)||!/^[A-Z]{3}$/.test(o.base)||![o.fx,o.raw,o.bp,o.fee,o.hedge].every(Number.isFinite)||o.fee<0||o.hedge<0||o.hedge>100||o.fx<=-100||o.raw<=-100)throw Error('scenario');
 const rows=text.trim().replace(/^\uFEFF/,'').split(/\r?\n/);
 if(rows.shift()!=='date,id,type,currency,amount,unit,fx,quote,shock,rate,reset,end,basis')throw Error('CSV header');
 if(!rows.length||rows.length>2000)throw Error('rows');
 const ids=new Set(),rates=new Map(),lines=[],byCurrency=new Map();
 for(const [n,line] of rows.entries()){
  const parts=line.split(',').map(s=>s.trim()),[d,id,type,ccy,amount,unit,fx,quote,shock,rate,reset,end,basis]=parts;
  const check=ok=>{if(!ok)throw Error('CSV #'+(n+2)+' · '+(id||'ID'))};
  check(parts.length===13&&id&&!ids.has(id)&&d===o.day&&/^[A-Z]{3}$/.test(ccy)&&number(amount)&&+amount>=0&&unit&&number(fx)&&+fx>0&&['direct','inverse'].includes(quote));
  ids.add(id);const exchange=quote==='inverse'?1/+fx:+fx;check((ccy!==o.base||exchange===1)&&(!rates.has(ccy)||Math.abs(rates.get(ccy)-exchange)<1e-7));
  rates.set(ccy,exchange);
  const raw=type==='raw',debt=['fixed','floating'].includes(type),income=type==='income';
  check(raw||debt||income||type==='expense');
  const material=raw?(shock===''?o.raw:+shock):0;
  check(!raw||(shock===''||number(shock))&&Number.isFinite(material)&&material>-100);
  const base=+amount*exchange*(income?1:-1),period=debt?(Date.parse(end)-Date.parse(d))/86400000:0;
  check(!debt||goodDate(end)&&period>=0&&number(rate)&&['360','365'].includes(basis)&&(type!=='floating'||goodDate(reset)));
  const reprice=type==='floating'?Math.max(0,Math.min(period,(Date.parse(end)-Date.parse(reset))/86400000)):0;
  const initial=debt?base*+rate/100*period/+basis:base;
  const fxChange=ccy===o.base?0:initial*o.fx/100;
  const materialChange=(initial+fxChange)*material/100;
  const interest=type==='floating'?base*(1+(ccy===o.base?0:o.fx/100))*o.bp/10000*reprice/+basis:0;
  const gross=fxChange+materialChange+interest;
  const cost=(ccy!==o.base||raw||type==='floating')?Math.abs(base)*o.fee/10000*o.hedge/100:0;
  const offset=-gross*o.hedge/100,net=gross+offset-cost;
  const a=byCurrency.get(ccy)||[0,0,0,0];
  if(!debt){a[income?0:1]+=initial;a[income?2:3]+=initial+net}
  byCurrency.set(ccy,a);
  if(![initial,gross,net].every(Number.isFinite))throw Error('overflow');
  lines.push({id,type,ccy,unit,exchange,initial,fxChange,materialChange,interest,offset,cost,net,gross,reprice,basis});
 }
 const summary=Object.fromEntries(['initial','fxChange','materialChange','interest','offset','cost','net','gross'].map(k=>[k,lines.reduce((s,r)=>s+r[k],0)]));
 const by=[...byCurrency],agg=Array.from({length:4},(_,i)=>by.reduce((s,[,v])=>s+v[i],0));
 const margin=(rev,exp)=>rev>0?100*(rev+exp)/rev:null;
 return {lines,summary,by:by.map(([ccy,a])=>[ccy,...a]),margin:margin(...agg),stressedMargin:margin(...agg.slice(2))};
}
export function stressAssets(csv,x,flows){
 if(![x.fx,x.stock,x.bp,x.vol].every(Number.isFinite)||x.fx<=-100||x.stock<=-100||!Number.isInteger(x.elapsed)||x.elapsed<0)throw Error('asset scenario');
 const rows=csv.trim().split(/\r?\n/),rates=new Map(flows.map(v=>[v.ccy,v.exchange])),ids=new Set(flows.map(v=>v.id));
 if(rows.shift()!=='date,id,ccy,fx,quote,kind,qty,spot,strike,days,vol,rate,carry'||rows.length>500)throw Error('asset header / 500');
 return rows.map((line,i)=>{
  const p=line.split(',').map(s=>s.trim()),[day,id,ccy,amount,q,kind]=p,[qty,spot,strike,days,vol,rate,carry]=p.slice(6).map(Number);
  const fx=q==='direct'?+amount:1/+amount;
  if(p.length!==13||!csvDecimal(amount)||!p.slice(6).every(csvDecimal)||day!==x.day||!id||ids.has(id)||!/^[A-Z]{3}$/.test(ccy)||!['direct','inverse'].includes(q)||!(fx>0&&Number.isFinite(fx)&&Number.isFinite(+amount))||ccy===x.base&&fx!==1||rates.has(ccy)&&Math.abs(rates.get(ccy)-fx)>1e-7||!['stock','C','P'].includes(kind)||p.slice(6).some(n=>!n||!Number.isFinite(+n))||!qty||spot<=0||!Number.isInteger(days)||days<0||kind!=='stock'&&!(strike>0&&vol>0&&vol+x.vol>0))throw Error('部位 / Asset #'+(i+2)+' '+id);
  rates.set(ccy,fx);ids.add(id);
  const price=v=>{
   const s=spot*(1+v*x.stock/100);
   return kind==='stock'?s:european({kind,spot:s,strike,days:Math.max(0,days-x.elapsed*v),vol:vol+x.vol*v,rate:rate+x.bp*v/100,carry})?.price;
  };
  const initial=qty*fx*price(0),local=qty*fx*price(1)-initial,exchange=ccy===x.base?0:(initial+local)*x.fx/100,net=local+exchange;
  if(!Number.isFinite(net))throw Error('model '+id);
  return {id,kind,ccy,initial,local,exchange,net};
 });
}
