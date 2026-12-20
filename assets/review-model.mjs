// Calculations shared by the interactive views, downloads and acceptance tests.
import {compare} from './stock-options.mjs';
const finite=Number.isFinite;
export const percent=(a,b)=>finite(a)&&finite(b)&&b>0?100*a/b:null;
const pctChange=(a,b)=>b>0&&finite(a)?100*(a/b-1):null;
export function coverage(days){
 const rows=days.map(d=>{
  const {C,P}=d.sides;
  const volume=[C?.volume,P?.volume].every(finite)?C.volume+P.volume:null;
  return {date:d.date,count:d.count,ranked:d.branchWarrants,volume,observed:d.branchVolume,
   coverage:percent(d.branchVolume,volume),missing:(C?.missingVolume||0)+(P?.missingVolume||0)};
 });
 const valid=rows.filter(r=>finite(r.volume)&&finite(r.observed));
 const sum=k=>valid.reduce((n,r)=>n+r[k],0);
 return {rows,days:valid.length,share:percent(sum('observed'),sum('volume'))};
}
export function volumeSeries(history,code){
 const rows=history.quotes[code]?.rows||[],prices=new Map(history.underlyingPrices);
 let trade;
 return rows.map(([date,price,volume],i)=>{
  const prior=rows[i-1],base=rows.slice(Math.max(0,i-5),i);
  const avg=base.length===5&&base.every(v=>finite(v[2]))?base.reduce((v,x)=>v+x[2],0)/5:null;
  const traded=volume>0&&price>0;
  const aligned=Boolean(traded&&trade&&prior?.[0]===trade.date&&prices.get(date)>0&&prices.get(trade.date)>0);
  const out={code,date,price:traded?price:null,previousTrade:trade?.date??null,pricePct:traded?pctChange(price,trade?.price):null,
    volume,previousQuote:prior?.[0]??null,previousVolume:prior?.[2]??null,dailyPct:pctChange(volume,prior?.[2]),
    average:avg,multiple:avg>0&&finite(volume)?volume/avg:null,baseline:base.map(r=>r[0]).join(' / '),aligned,
    stockPct:aligned?pctChange(prices.get(date),prices.get(trade.date)):null};
  if(traded)trade={date,price};
  return out;
 });
}
export function institutionalRows(rows){
 return rows.map(r=>{
  const reason=!finite(r.spot)?'No stock close':!finite(r.stockPct)?'No stock return':
   !finite(r.volumeEligible)?'No volume baseline':r.volumeEligible<=0?'No eligible warrants':'Matched';
  return {date:r.date,market:r.market,code:r.code,name:r.name,spot:r.spot,base:r.spotBaseDate,
    stockPct:r.stockPct,eligible:r.volumeEligible,reason};
 });
}
export const contracts=[['TX','臺股期貨',1],['MTX','小型臺指期貨',4],['TMF','微型臺指期貨',20]];
export function positions(hist,investor){
 const ordered=[...hist].sort((a,b)=>a.date.localeCompare(b.date));
 return ordered.flatMap((d,i)=>contracts.map(([symbol,name,divisor])=>{
   const pick=s=>s?.rows.find(r=>r.contract===name&&r.investor===investor);
   const r=pick(d),p=pick(ordered[i-1]);
   return {date:d.date,investor,symbol,months:'All',netTrade:r?.net,prior:ordered[i-1]?.date,
    priorLong:p?.longOi,priorShort:p?.shortOi,long:r?.longOi,short:r?.shortOi,net:r?.netOi,
    change:finite(r?.netOi)&&finite(p?.netOi)?r.netOi-p.netOi:null,
    divisor,equivalent:finite(r?.netOi)?r.netOi/divisor:null};
 }));
}
export const txTotal=rows=>rows.length===3&&new Set(rows.map(r=>r.symbol)).size===3&&rows.every(r=>finite(r.equivalent))?rows.reduce((n,r)=>n+r.equivalent,0):null;
export function optionPairs(day){
 return Object.entries(day.stocks).flatMap(([symbol,stock])=>stock.pairs.map(pair=>{
   const v=compare(pair,stock);
   const traded=pair.C?.volume>0&&pair.P?.volume>0&&finite(v.close);
   const quoted=finite(v.sellSynthetic)||finite(v.buySynthetic);
   return {date:day.date,symbol,code:stock.code,month:pair.month,strike:pair.strike,traded,quoted,
    both:traded&&quoted,close:traded?v.close:null,bidEdge:v.sellSynthetic,askEdge:v.buySynthetic};
 }));
}
export function windowDates(days,signal,horizon=5){
 const start=days.indexOf(signal);
 return {signal,base:start<0?null:days[start+1]??null,end:start<0?null:days[start+1+horizon]??null};
}
export function gate(valid,total,dates){
 const shortage=Math.max(0,Math.ceil(total*.7)-valid);
 return {valid,total,dates,remaining:Math.max(0,30-valid),daysLeft:Math.max(0,10-dates),
  completeness:percent(valid,total),shortage,ready:valid>=30&&dates>=10&&valid<=total&&total>0&&valid*10>=total*7};
}
export function costLedger({gross,contracts,multiplier,commission,tax,slippage,exercise,funding}){
 const inputs=[contracts,multiplier,commission,tax,slippage,exercise,funding];
 if(!finite(gross)||!Number.isInteger(contracts)||contracts<1||multiplier<=0||inputs.some(x=>!finite(x)||x<0))return null;
 const fees=contracts*(commission+tax+slippage*multiplier+exercise)+funding;
 return {gross,fees,net:gross-fees,version:'NTD-round-trip-v1'};
}
export function testRule(items,rule){
 if(!['all','C','P'].includes(rule.side)||![rule.multiple,rule.lots,rule.cost].every(x=>finite(x)&&x>=0&&x<=1e7))throw Error('Invalid parameters');
 return items.filter(r=>(rule.side==='all'||r.cp===rule.side)&&finite(r.volume)&&r.volume>=rule.lots
   &&finite(r.volumeEvidence?.multiple)&&r.volumeEvidence.multiple>=rule.multiple)
   .map(r=>({date:r.date,code:r.code,underlying:r.underlying,side:r.cp,volume:r.volume,multiple:r.volumeEvidence.multiple,price:r.price,
    costPerLot:rule.cost,unitCost:finite(r.price)&&r.volume>0?r.price*1000+rule.cost:null})).sort((a,b)=>a.code.localeCompare(b.code));
}
export function diffReports(left,right){
 const changes=[];
 const leaf=(x)=>x==null||typeof x!=='object';
 const visit=(a,b,path)=>{
  if(a===b)return;
  if(!leaf(a)&&!leaf(b)&&Array.isArray(a)===Array.isArray(b)){
    const byKey=(v,key)=>Object.fromEntries(v.map(r=>[r[key],r]));
    if(Array.isArray(a)){
     const key=['id','code','date','contract','key'].find(k=>[a,b].every(x=>x.every(y=>y?.[k]!=null)&&new Set(x.map(y=>y[k])).size===x.length));
     if(key){a=byKey(a,key);b=byKey(b,key)}
    }
    for(const k of new Set([...Object.keys(a),...Object.keys(b)]))visit(Object.hasOwn(a,k)?a[k]:undefined,Object.hasOwn(b,k)?b[k]:undefined,path?path+'.'+k:k);
    return;
  }
  const val=x=>leaf(x)?x:JSON.stringify(x);
  changes.push({field:path,action:a===undefined?'Added':b===undefined?'Removed':'Changed',before:val(a),after:val(b)});
 };
 visit(left,right,'');return changes;
}
export function alertQueue(items,settings,history,stamp,minute){
 const {quietStart:start,quietEnd:end,interval,events}=settings;
 const hour=Math.floor(minute/60);
 const quiet=start===end?false:start<end?hour>=start&&hour<end:hour>=start||hour<end;
 if(quiet||!settings.enabled||stamp-(history.last??-Infinity)<interval*60000)return [];
 return items.flatMap(r=>{
  const tags=(r.tags||[]).filter(x=>events.includes(x)).sort();
  if(!tags.length||!r.date||!finite(r.volume)||r.volume<=0||!finite(r.price)||r.price<=0)return [];
  const key=r.date+':'+r.code,version=JSON.stringify([tags,r.price,r.volume,r.volumeEvidence?.multiple,r.spreadEvidence?.z]);
  if(history.seen?.[key]===version)return [];
  const prior=history.seen?.[key];
  let changed=[];
  if(prior){
   try{
    const before=JSON.parse(prior),after=JSON.parse(version);
    changed=['signals','price','volume','multiple','z'].filter((_,i)=>JSON.stringify(before[i])!==JSON.stringify(after[i]));
   }catch{changed=['version']}
  }
  return [{key,version,date:r.date,code:r.code,price:r.price,volume:r.volume,reason:tags.join(', '),revision:!!prior,changes:changed.join(', ')}];
 });
}
export function safeCSV(columns,rows,translate=x=>x){
 const cell=x=>{
   let s=String(x??'');
   if(typeof x==='string'&&/^\s*[=+@-]/.test(s))s="'"+s;
   return '"'+s.replaceAll('"','""')+'"';
 };
 return '\uFEFF'+[columns.map(c=>cell(c[1])).join(','),...rows.map(r=>columns.map(c=>cell(translate(r[c[0]]))).join(','))].join('\r\n');
}

// CFTC 2026 tentative releases, including delayed Mondays. No extrapolation.
// https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm
const cotSchedule=['05 09 16 23 30','06 13 20 27','06 13 20 27','03 10 17 24','01 08 15 22 29','05 12 22 26',
 '06 10 17 24 31','07 14 21 28','04 11 18 25','02 09 16 23 30','06 16 20 30','04 11 16 18 23 30',...["04 06 08 13 15 20 22 27 29","03 05 10 12 17 19 24 26","03 05 10 12 17 19 24 26 31","02 07 09 14 16 21 23 28 30","05 07 12 14 19 21 26 28","02 04 09 11 16 21 23 25 30","02 07 09 14 16 21 23 28 30","04 06 11 13 18 20 25 27","01 03 08 10 15 17 22 24 29","01 06 08 13 15 20 22 27 29","03 05 10 15 17 19 24 29","01 03 08 10 15 17 22 27 29"]]
 .flatMap((days,m)=>days.split(' ').map(day=>{
   const noon=Date.UTC(2026,m,+day,12);
   const hour=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',hourCycle:'h23'}).format(noon));
   const time=noon+((15-hour)*60+30)*60000;
   const dow=new Date(noon).getUTCDay(),distance=noon<Date.UTC(2026,11,16)?(dow+5)%7:dow===1?5:2;
   return {time,asOf:new Date(noon-distance*86400000).toISOString().slice(0,10)};
 }));
export function cotWindow(observed,now=Date.now()){
 if(!observed||!Number.isFinite(now)||now<Date.UTC(2026,0,1)||now>=Date.UTC(2028,0,1))return null;
 const next=cotSchedule.find(r=>r.asOf>observed);
 if(!next)return null;
 return {expected:next.asOf,scheduled:new Date(next.time).toISOString(),state:now<next.time?'Waiting':'Overdue'};
}

export function pairedCorrelation(points){
 const rows=points.filter(v=>v.every(Number.isFinite));
 const n=rows.length;
 const mean=i=>rows.reduce((s,v)=>s+v[i],0)/n;
 const mx=mean(0),my=mean(1);
 let a=0,b=0,c=0;
 for(const [x,y] of rows){a+=(x-mx)*(y-my);b+=(x-mx)**2;c+=(y-my)**2}
 return {n,r:n>=2&&b*c>0?a/Math.sqrt(b*c):null};
}
export function leadLag(days){
 const observations=days.map((v,i)=>({date:v.date,spot:v.spotPct,tx:v.futurePct,
  nextDay:days[i+1]?.date??null,next:days[i+1]?.spotPct??null}));
 const same=pairedCorrelation(observations.map(x=>[x.tx,x.spot]));
 const lag=pairedCorrelation(observations.map(x=>[x.tx,x.next]));
 return {observations,same,lag};
}
export function timePartition(event,cut){
 if(!event.date||!cut)return null;
 if(event.date>=cut)return 'evaluation';
 return !event.exitDate||event.exitDate>=cut?'purged':'development';
}
export function termRows(doc,code){
 const rows=(doc.codes?.[code]||[]).flatMap(({values,observations})=>observations.map(([date,terms])=>{
  const [side,strike,ratio,expiry,last,style]=values;
  return {date,terms,code,side,strike,ratio,expiry,last,style,source:doc.dates[date]};
 })).sort((a,b)=>a.date.localeCompare(b.date));
 const days=Object.keys(doc.dates).sort();
 return rows.map((r,i)=>{
  const prev=rows[i-1];
  const gap=prev&&days[days.indexOf(r.date)-1]!==prev.date;
  const status=!prev?'Baseline':gap?'Gap':!r.terms||!prev.terms?'Missing':
   ['side','strike','ratio','expiry','last','style'].some(k=>r[k]!==prev[k])?'Changed':'Same';
  return {...r,status,sameDay:r.terms===r.date};
 });
}
