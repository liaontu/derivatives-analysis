import {execution,money2} from './execution.mjs';
import {european} from './risk-lab.mjs';
import {interval,implied,hv,expiryOf,txSession} from './studio-model.mjs';
import {dateOK,tail,models} from './quant.mjs';
export const sum=a=>a.reduce((b,v)=>b+v,0),finite=Number.isFinite;
const avg=a=>a.length?sum(a)/a.length:null;
function test(ok,label){if(!ok)throw Error(label)}
function check(a){test(a.every(x=>finite(x)&&Math.abs(x)<1e14),'number')}
export const legKey=l=>l.cp+'-'+l.k;
export function legsFor(name,k,gap){
 const c=(k,n=1)=>({k,cp:'C',n}),p=(k,n=1)=>({k,cp:'P',n});
 const specs={bear:[c(k,-1),c(k+gap)],call:[c(k)],vertical:[c(k),c(k+gap,-1)],straddle:[c(k),p(k)],
 strangle:[p(k-gap),c(k+gap)],condor:[p(k-2*gap),p(k-gap,-1),c(k+gap,-1),c(k+2*gap)]};
 test(specs[name]?.every(l=>l.k>0&&finite(l.k))&&gap>0,'strikes');
 return specs[name];
}
export function setupTape(days,calendar,legs,spot){
 return calendar.map(date=>{
  const wanted=legs.map(l=>days[date]?.find(b=>b[0]===l.k&&b[1]===l.cp));
  return {date,spot:spot?.[date],bars:wanted};
 });
}
// TAIFEX index options. This model assumes all legs share one TXO expiry.
export function marginPlan(legs,x){
 const shorts=sum(legs.map(l=>Math.max(0,-l.n))),[a,b]=legs;
 if(x.offset&&legs.length===2&&a.cp===b.cp&&a.n===-b.n){
  const v=Math.max(0,(a.k-b.k)*a.n*(a.cp==='C'?1:-1))*x.mult;
  return {marg:v,required:v,basis:'vertical'};
 }
 return {marg:x.initial*shorts,required:x.maint*shorts,basis:shorts?'gross':'long'};
}
export function txoCost(price,final,settlement,fee,settleFee,n){
 test([price,fee,settleFee].every(v=>finite(v)&&v>=0)&&Number.isInteger(n)&&n>0&&(!settlement||final>0&&finite(final)),'TXO fees');
 const tax=settlement?(price>0?Math.round(final/1000):0):Math.round(price/20);
 const commission=money2(n*(settlement?(price>0?settleFee:0):fee));
 return [money2(commission+n*tax),commission,n*tax];
}
// A unit is the whole proportional complex order, never naked leftover legs.
// Only observed quotes can fill. Valuation can use a reported settlement, never a future price.
export function replay(tape,legs,x){
 const {from,to,expiry,stop,qty,cash,initial,maint,fee,tax,slip,participation,mult,days,hedge,cost,rate,carry,final}=x;
 check([stop,qty,cash,initial,maint,fee,tax,slip,participation,mult,days,hedge,cost,rate,carry]);
 test([from,to,expiry].every(dateOK)&&from<=to&&expiry>=from,'date');
 test(legs.length>0&&legs.length<=8&&new Set(legs.map(legKey)).size===legs.length&&legs.every(l=>['C','P'].includes(l.cp)&&l.k>0&&Number.isInteger(l.n)&&l.n&&Math.abs(l.n)<=100),'legs');
 test(qty>=1&&qty<=10000&&cash>0&&initial>=maint&&maint>=0&&days>0&&mult>0&&participation>0&&participation<=100&&
  [fee,tax,slip,cost,hedge,stop].every(n=>n>=0)&&[qty,days,hedge].every(Number.isInteger)&&stop<=100&&tax<=100,'settings');
 test(final==null||finite(final)&&final>0,'settlement');

 const rows=tape.filter(d=>d.date>=from&&d.date<=to&&d.date<=expiry);
 test(rows.every((d,i)=>dateOK(d.date)&&(!i||d.date>rows[i-1].date)),'calendar');
 const lot=x.lot??1,band=x.band??0;
 test(finite(lot)&&lot>0&&finite(band)&&band>=0,'hedge lot');
 let balance=money2(cash),held=0,opened=-1,pending=false,forced=false,peak=cash,maxDD=0,totalFees=0,totalSlip=0,rebalances=0;
 let waiting=false,missing=0,stopOrder=false,hedgeUnits=0,lastSpot=null,hedgePL=0,hedgeFees=0,entry=null,partial=0;
 const ledger=[],path=[];
 const {marg,required,basis}=marginPlan(legs,x);
 test(basis!=='gross'||marg>0&&required>0,'short margin');
 if(x.feeMode==='txo')test(mult===50&&x.settleFee>=0&&finite(x.settleFee),'TXO × 50');
 for(const [i,r] of rows.entries()){
  const exp=r.date===expiry;
  const settlement=exp&&final!=null&&x.settlementSource!=='pending'&&(!x.finalKnown||x.finalKnown<=r.date);
  const live=legs.map((l,j)=>{
   const b=r.bars[j],meta=typeof b?.[8]==='object'?b[8]:{};
   if(settlement){
    const intrinsic=Math.max(0,(l.cp==='C'?1:-1)*(final-l.k));
    return {close:intrinsic,fill:intrinsic,valid:true,basis:x.settlementSource||'manual settlement'};
   }
   const quote=b&&b[0]===l.k&&b[1]===l.cp?{date:r.date,...meta,bid:b[6],ask:b[7],volume:b[3],price:b[2]}:null;
   const q=execution(quote,r.date,Math.sign((pending?-1:1)*l.n),slip,x.quotesOnly===false);
   return {...q,close:q.fill!==null?(b[5]??b[2]):null,volume:b?.[3],valid:q.fill!==null};
  });
  const markOK=live.length===legs.length&&live.every(b=>finite(b.close)&&b.close>=0);
  let tag='',filled=0,fees=0,remainder=0,capacity=null;
  const detail=live.map((a,j)=>[legKey(legs[j]),a.reason||a.basis,a.fill]);
  if(hedgeUnits&&r.spot>0&&lastSpot>0){
   const change=money2(hedgeUnits*(r.spot-lastSpot));balance=money2(balance+change);hedgePL=money2(hedgePL+change);
  }
  if(r.spot>0)lastSpot=r.spot;
  if(exp&&held&&!settlement){waiting=true;tag='settlement pending'}
  const order=(!held&&opened<0&&!exp&&i>0)||(held&&(pending&&!exp||settlement));
  if(order&&markOK&&live.every(a=>a.valid)){
   const signed=held?-1:1;
   const available=settlement?held:Math.min(...live.map((b,j)=>Math.floor(b.volume*participation/100/Math.abs(legs[j].n))));
   capacity=available;
   const debit=money2(sum(legs.map((l,j)=>money2(signed*l.n*live[j].fill*mult))));
   const per=money2(sum(legs.map((l,j)=>{
    if(x.feeMode==='txo'){
     const fees=txoCost(live[j].fill,final,settlement,fee,x.settleFee,Math.abs(l.n));
     detail[j].push(...fees);return fees[0];
    }
    const charge=money2(Math.abs(l.n)*(fee+tax/100*live[j].fill*mult));
    detail[j].push(charge);return charge;
   })));
   const need=debit+per+marg;
   const max=held||need<=0?qty:Math.floor(balance/need);
   const requested=held||qty;
   const size=Math.min(requested,available,max);
   remainder=requested-size;
   if(size>0){
    if(size<requested)partial++;
    const verb=settlement?'settle':held?forced?'forced':stopOrder?'stop':'close':'open';
    filled=signed*size;fees=money2(size*per);
    if(!settlement)totalSlip=money2(totalSlip+slip*mult*size*sum(legs.map(l=>Math.abs(l.n))));
    totalFees=money2(totalFees+fees);balance=money2(balance-size*debit-fees);held+=filled;
    if(opened<0){opened=i;entry=r.date}
    tag=verb+(remainder?' · partial '+(max<available?'cash':'volume'):'');
    ledger.push([r.date,verb,size,money2(debit*size),fees,...live.map(a=>a.fill)]);
   }else tag='insufficient cash / volume';
  }else if(order){missing++;remainder=held||qty;tag='unfilled '+detail.filter((a,i)=>!live[i].valid).map(a=>a[0]+' '+a[1]).join(', ')}
  if(held&&!markOK)missing++;
  const mv=held&&markOK?held*mult*sum(legs.map((l,j)=>l.n*live[j].close)):0;
  const needHedge=hedge>0&&held&&markOK&&i>=opened&&(i-opened)%hedge===0&&r.spot>0&&!exp;
  let delta=null;
  if(needHedge){
   const ds=legs.map((l,j)=>{
    const a={kind:l.cp,spot:r.spot,strike:l.k,days:interval(r.date,expiry),rate,carry};
    const vol=implied(a,live[j].close);
    return vol?european({...a,vol})?.delta:null;
   });
   if(ds.every(finite))delta=held*mult*sum(legs.map((l,j)=>l.n*ds[j]));
  }
  if(delta!=null||(!held&&hedgeUnits&&r.spot>0)){
   const next=held?-Math.round(delta/lot)*lot:0;
   if(next!==hedgeUnits&&(!held||Math.abs(delta+hedgeUnits)>=band)){
    const c=money2(Math.abs(hedgeUnits-next)*cost);hedgeUnits=next;balance=money2(balance-c);hedgeFees=money2(hedgeFees+c);rebalances++;
   }
  }
  const eq=held&&!markOK||hedgeUnits&&!(r.spot>0)?null:money2(balance+mv);
  if(finite(eq)){
   peak=Math.max(peak,eq);maxDD=Math.max(maxDD,peak-eq);
   if(held&&eq<required*held){forced=true;pending=true;tag+=' · margin call'}
   if(held&&stop>0&&eq<=cash*(1-stop/100)){stopOrder=true;pending=true;tag+=' · stop'}
  }
  if(held&&i-opened+1>=days)pending=true;
  path.push({date:r.date,held,filled,eq,fees,delta,hedgeUnits,residual:delta==null?null:delta+hedgeUnits,detail,remainder,capacity,margin:held*marg,call:held&&eq!=null&&eq<held*required?held*marg-eq:0,tag});
  if(!held&&opened>=0&&!hedgeUnits)break;
 }
 const closed=opened>=0&&!held&&!hedgeUnits;
 const net=closed?money2(balance-cash):null;
 check([balance,totalFees,totalSlip,maxDD,hedgePL,hedgeFees]);
 return {ledger,path,net,entry,closed,held,missing,partial,forced,waiting,hedgePL,hedgeFees,rebalances,maxDD,totalFees,totalSlip};
}
export function covariance(left,right){
 test(left.length===right.length&&left.length>=3,'sample');
 const a=avg(left),b=avg(right);
 return sum(left.map((v,i)=>(v-a)*(right[i]-b)))/(left.length-1);
}
export function hedgeRatio(cash,tool){
 const v=covariance(tool,tool);return v>1e-16?-covariance(cash,tool)/v:null;
}
export function rng(seed){
 let x=seed>>>0;
 return ()=>((x=(Math.imul(x,1664525)+1013904223)>>>0)+.5)/4294967296;
}
const zscore=p=>{
 // Numeric standard normal quantile by bisection, 8-sigma range.
 const cdf=x=>{const a=Math.abs(x),k=1/(1+.2316419*a);
  const tail=Math.exp(-a*a/2)/Math.sqrt(2*Math.PI)*k*(.31938153+k*(-.356563782+k*(1.781477937+k*(-1.821255978+k*1.330274429))));
  return x<0?tail:1-tail};
 let lo=-8,hi=8;
 for(let i=0;i<55;i++){const m=(lo+hi)/2;if(cdf(m)>p)hi=m;else lo=m}
 return (lo+hi)/2;
};
export function lossMethods(values,c,seed=87){
 test(values.length>=20&&values.length<=10000&&c>=.8&&c<=.999,'observations');check(values);
 const random=rng(seed),mu=avg(values),sd=Math.sqrt(Math.max(0,covariance(values,values))),z=zscore(c);
 const simulated=Array.from({length:8000},()=>mu+sd*Math.sqrt(-2*Math.log(random()))*Math.cos(2*Math.PI*random()));
 const history=tail(values,c),normal={var:sd*z-mu,es:sd*Math.exp(-z*z/2)/Math.sqrt(2*Math.PI)/(1-c)-mu};
 const validation=[];
 for(let i=100;i<values.length;i++){
  const h=tail(values.slice(i-100,i),c);
  validation.push([i,values[i],h.var,-values[i]>h.var]);
 }
 return {history,normal,mc:tail(simulated,c),validation};
}
export function capitalStudy(values,cash,periods,seed=56,block=1,paths=3000){
 test(Number.isInteger(paths)&&paths>=100&&paths<=10000,"paths");
 check(values);test(values.length>=10&&cash>0&&Number.isInteger(periods)&&periods>=1&&periods<=500,'capital');
 test(Number.isInteger(block)&&block>0&&block<=values.length,'block');
 const sample=rng(seed),ending=[],drawdowns=[];let hits=0;
 for(let b=0;b<paths;b++){
  let account=cash,start,peak=cash,dd=0;
  for(let j=0;j<periods;j++){
   if(j%block===0)start=Math.floor(sample()*values.length);
   account+=values[(start+j%block)%values.length];
   peak=Math.max(peak,account);dd=Math.max(dd,100*(peak-account)/peak);
   if(account<=0){hits++;break}
  }
  ending.push(account-cash);drawdowns.push(dd);
 }
 ending.sort((a,b)=>a-b);
 drawdowns.sort((a,b)=>a-b);
 return {block,paths,hits,zeroUpper95:hits===0?-100*Math.expm1(Math.log(.05)/paths):null,
  p99DD:drawdowns[Math.ceil(.99*paths)-1],worstDD:drawdowns.at(-1),se:100*Math.sqrt(hits/paths*(1-hits/paths)/paths),prob:hits*100/paths,distribution:[.01,.05,.25,.5,.75,.95,.99].map(p=>[p*100,ending[Math.ceil(p*ending.length)-1]])};
}
export function resamplingGrid(values,{cash,periods,seed,block}){
 const samples=[];
 for(const paths of [1000,3000])for(const s of [seed,seed+1])for(const length of new Set([1,block,10])){
  samples.push({seed:s,...capitalStudy(values,cash,periods,s,length,paths)});
 }
 return samples;
}
export function density(rows,rate,T){
 const ds=rows.filter(r=>r.price>0&&r.k>0).sort((a,b)=>a.k-b.k);
 test(ds.length>=3&&T>0,'quotes');
 const slopes=[];
 for(let i=1;i<ds.length;i++){
  const d=ds[i].k-ds[i-1].k;test(d>0,'duplicate K');
  slopes.push((ds[i].price-ds[i-1].price)/d*Math.exp(rate*T/100));
 }
 const weights=slopes.slice(1).map((s,i)=>s-slopes[i]);
 const valid=slopes.every(s=>s<=1e-7&&s>=-1.0000001)&&weights.every(w=>w>=-1e-7);
 return {valid,points:ds.slice(1,-1).map((r,i)=>[r.k,weights[i],valid?Math.max(0,weights[i]):null]),total:valid?sum(weights):null};
}
export function optionLine(rows,date,expiry,spot,rate,carry,kind){
 const days=interval(date,expiry);
 return rows.filter(r=>r[1]===kind).map(r=>{
  const [k,cp,last,volume,oi,settle,bid,ask]=r;
  const mid=bid>0&&ask>=bid&&2*(ask-bid)/(ask+bid)<=.5?(bid+ask)/2:null;
  const iv=implied({kind,spot,strike:k,days,rate,carry},mid);
  return {k,price:mid,settle,volume,iv,spread:mid?100*(ask-bid)/mid:null};
 }).sort((a,b)=>a.k-b.k);
}
export function termQuality(curves){
 return curves.slice(1).map((curr,i)=>{
  const prev=curves[i],valid=[];
  for(const r of curr.line){
   const prior=prev.line.find(p=>p.k===r.k);
   if(!prior?.iv||!r.iv)continue;
   valid.push({k:r.k,gap:r.iv*r.iv*curr.days-prior.iv*prior.iv*prev.days});
  }
  return [prev.month,curr.month,valid.length,valid.filter(r=>r.gap<0).length];
 });
}
export function surfaceChecks(curves){
 return curves.map((c,i)=>{
  const prior=new Map((curves[i-1]?.line||[]).map(r=>[r.k,r.iv]));
  const solved=c.line.filter(r=>finite(r.iv)&&r.iv>0),flagged=[];
  for(const r of solved){
   if(prior.get(r.k)>0&&prior.get(r.k)**2*curves[i-1].days>r.iv**2*c.days)flagged.push(r.k);
  }
  return {month:c.month,total:c.line.length,solved:solved.length,quoted:c.line.filter(r=>r.price>0).length,liquid:solved.filter(r=>r.price>0&&r.volume>0).length,flagged};
 });
}
export function replayGaps(value){
 const {version,month,tape,legs,x,result}=value??{},missing=[];
 if(version!==2)missing.push('version 2');
 if(!/^\d{6}$/.test(month))missing.push('month');
 if(!Array.isArray(legs)||!legs.length||legs.length>8||legs.some(l=>!l?.cp||!(l.k>0)||!Number.isInteger(l.n)))missing.push('legs');
 if(!Array.isArray(tape)||!tape.length||tape.length>5000||tape.some(d=>!dateOK(d?.date)||!Array.isArray(d.bars)||d.bars.length!==legs?.length))missing.push('tape / bars');
 for(const k of 'from to expiry stop qty cash initial maint fee tax slip participation mult days hedge cost rate carry'.split(' '))if(x?.[k]==null)missing.push(k);
 if(!Array.isArray(result?.ledger)||!Array.isArray(result?.path))missing.push('ledger / path');
 return missing;
}
export function calibrate(chain,settings){
 const byStrike=chain.every(r=>r.days==null)&&Number.isInteger(settings.days)&&settings.days>0;
 const all=chain.map(r=>byStrike?{...r,days:settings.days}:r).filter(r=>finite(r.iv)&&r.iv>0&&finite(r.price)&&r.price>0&&r.k>0&&Number.isInteger(r.days)&&r.days>0);
 const tenors=[...new Set(all.map(r=>r.days))].sort((a,b)=>a-b),holdout=tenors.at(-1);
 test(byStrike||tenors.length>=2,'至少兩個有效期限 / 2 tenors');
 const near=d=>all.filter(r=>r.days===d).sort((a,b)=>Math.abs(a.k-settings.spot)-Math.abs(b.k-settings.spot)||a.k-b.k).slice(0,3);
 const sorted=byStrike?all.sort((a,b)=>Math.abs(a.k-settings.spot)-Math.abs(b.k-settings.spot)||a.k-b.k).slice(0,9):[];
 const train=byStrike?tenors:tenors.slice(0,-1).slice(-6);
 const sample=byStrike?sorted.slice(0,Math.min(5,sorted.length-1)):train.flatMap(near);
 const hold=byStrike?sorted.slice(sample.length):near(holdout);
 test(hold.length,'缺驗證組 / holdout');
 test(sample.length>=3,'訓練期可解點不足 / IV coverage');
 const vol=sample[0].iv,log=[],errors=new Set();
 const fixed=Math.sqrt(avg(hold.map(r=>(european({...settings,vol,days:r.days,strike:r.k})?.price-r.price)**2)));
 for(const rho of [-.8,-.3,.2])for(const xi of [.15,.45])for(const longVol of [.85,1.15].map(k=>k*vol)){
  const score=(rows,seed)=>Math.sqrt(avg(rows.map(r=>(models({...settings,vol,days:r.days,strike:r.k,rho,xi,longVol,steps:24,paths:800,seed}).heston-r.price)**2)));
  try{
   const rmse=score(sample,93);test(finite(rmse),'training RMSE');
   let validation=null;
   try{const error=score(hold,193);test(finite(error),'holdout RMSE');validation=error}catch(e){errors.add(e.message)}
   log.push({rho,xi,longVol,vol,fixed,rmse,validation,validationN:hold.length,observations:sample.length,train,holdout});
  }catch(e){errors.add(e.message)}
 }
 test(log.length,'無可用格點 / '+[...errors].join(', '));
 for(const row of log)row.errors=[...errors];
 return log.sort((a,b)=>a.rmse-b.rmse);
}

// A fixed envelope may be reserved again only after the previous position closes.
export function pooledCapital(runs,limit){
 test(finite(limit)&&limit>0&&runs.length>0,'capital');
 for(const {result:r} of runs){
  test(r.closed&&finite(r.net)&&r.path.length>0&&r.path.every((p,i)=>p.date&&(!i||p.date>r.path[i-1].date)),'open book / invalid marks');
 }
 const days=[...new Set(runs.flatMap(v=>v.result.path.map(p=>p.date)))].sort();
 const rows=days.map(date=>{
  let reserved=0,margin=0,change=0,realized=0,added=0,released=0;
  const active=[],allocations=[];
  for(const v of runs){
   const path=v.result.path,first=path.find(r=>r.filled>0),last=path.at(-1);
   test(v.result.closed&&first&&finite(v.x.cash)&&v.x.cash>0,'open book');
   if(date<first.date)continue;
   const label=(runs.indexOf(v)+1)+' · '+(v.name||v.allocation||'');
   if(date>last.date){if(days[days.indexOf(date)-1]===last.date){released+=v.x.cash;allocations.push([label,0,0,v.x.cash,0,v.result.net])}realized+=v.result.net;change+=v.result.net;continue}
   const p=path.find(r=>r.date===date);
   test(p&&finite(p.eq)&&finite(p.margin),'missing pooled mark');
   if(date===first.date)added+=v.x.cash;
   allocations.push([label,date===first.date?v.x.cash:0,v.x.cash,0,p.margin,p.eq-v.x.cash]);
   active.push(v.name||v.allocation||String(runs.indexOf(v)+1));reserved+=v.x.cash; margin+=p.margin; change+=p.eq-v.x.cash;
  }
  const equity=money2(limit+change),free=money2(Math.min(limit+realized-reserved,equity-margin));
  return {date,equity,reserved,margin,free,added,released,active,allocations,shortfall:Math.max(0,-free)};
 });
 return {rows,ok:rows.every(r=>r.free>=0)};
}
export function quotedRoll(data,x){
 const header='date,near,far,nearBid,nearAsk,nearQty,farBid,farAsk,farQty';
 const [keys,...values]=data.trim().split(/\r?\n/);
 test(keys===header&&values.length>0&&values.length<=2000&&Number.isInteger(x.qty)&&x.qty>0&&finite(x.mult)&&x.mult>0&&finite(x.fee)&&x.fee>=0,'roll input');
 let previous='';
 return values.map((line,i)=>{
  const [date,near,far,...raw]=line.split(',');
  test(dateOK(date)&&date>previous&&[near,far].every(m=>/^\d{4}(0[1-9]|1[0-2])$/.test(m))&&near<far&&date.slice(0,7).replace('-','')<=near&&raw.length===6,'row '+(i+2));
  previous=date;
  const session=txSession(date);
  if(!session)return [date,near,far,null,null,null,session===null?'calendar unknown':'closed'];
  if(date>expiryOf('',near).expiry)return [date,near,far,null,null,null,'expired'];
  if(!raw.every(v=>/^\d+(?:\.\d+)?$/.test(v.trim())))return [date,near,far,null,null,null,'unfilled'];
  const [bid,ask,n,b,a,f]=raw.map(Number);
  if(![bid,ask,b,a].every(v=>finite(v)&&v>0)||bid>ask||b>a||![n,f].every(v=>Number.isInteger(v)&&v>=x.qty))return [date,near,far,null,null,null,'unfilled'];
  return [date,near,far,a-bid,money2((ask-bid+a-b)*x.qty*x.mult/2),money2(2*x.fee*x.qty),'matched'];
 });
}

// Matched dates and strikes only. Initial volatility is fixed from training.
export function compareModels(training,settings,quotes,spot){
 const best=calibrate(training,settings)[0];
 const set=new Set(training.filter(r=>r.days===best.holdout&&r.iv>0&&r.price>0).map(r=>JSON.stringify([r.month,r.k])));
 const input=quotes.filter(r=>set.has(JSON.stringify([r.month,r.k]))&&r.days>0&&r.price>0&&r.iv>0);
 const stats=input.map(r=>{
  const prices=models({...settings,vol:best.vol,spot,future:spot,strike:r.k,days:r.days,rho:best.rho,xi:best.xi,longVol:best.longVol,steps:24,paths:800,seed:293});
  return [r.month,r.k,r.price,prices.heston,prices.bs];
 });
 const rmse=i=>stats.length?Math.sqrt(avg(stats.map(v=>(v[i]-v[2])**2))):null;
 return {stats,heston:rmse(3),fixed:rmse(4),best};
}
export function dailySurface(raw,day,end,spot,rate,carry,cp='C'){
 const points=optionLine(raw,day,end,spot,rate,carry,cp);
 const original=new Map(raw.filter(v=>v[1]===cp).map(r=>[r[0],r]));
 const flags=[],valid=points.filter(v=>v.price>0),spreads=[];
 for(const v of points){
  const r=original.get(v.k),[,,,,,,bid,ask]=r;
  if(!(bid>0&&ask>0))flags.push([v.k,'missing']);
  else if(ask<bid)flags.push([v.k,'crossed']);
  else if(!(v.price>0))flags.push([v.k,'wide']);
  if(v.price>0&&!v.iv)flags.push([v.k,'IV']);
  if(v.price>0&&!(v.volume>0))flags.push([v.k,'volume']);
  if(finite(v.spread))spreads.push(v.spread);
 }
 for(let i=1;i<valid.length-1;i++){
  const a=valid[i-1],b=valid[i],c=valid[i+1];
  if((b.price-a.price)/(b.k-a.k)>(c.price-b.price)/(c.k-b.k)+1e-9)flags.push([b.k,'non-convex',a.k,c.k]);
 }
 const solved=points.filter(v=>v.iv>0).length;
 return {n:points.length,solved,spread:spreads.length?avg(spreads):null,rate:points.length?100*solved/points.length:null,
  traded:valid.filter(v=>v.volume>0&&v.iv>0).length,flags:flags.map(([k,type,a,b])=>[day,cp,k,type,...original.get(k).slice(6,8),original.get(k)[3],a??'',b??''])};
}
export function compareRuns(a,b){
 const output=[],add=(k,x,y)=>{if(JSON.stringify(x)!==JSON.stringify(y))output.push([k,JSON.stringify(x)??'—',JSON.stringify(y)??'—'])};
 for(const k of ['version','month','source','legs'])add(k,a?.[k],b?.[k]);
 for(const key of new Set([...Object.keys(a?.x||{}),...Object.keys(b?.x||{})]))add('x.'+key,a?.x?.[key],b?.x?.[key]);
 const tape=t=>new Map((Array.isArray(t)?t:[]).map(r=>[r?.date,r]));
 const left=tape(a?.tape),right=tape(b?.tape);
 for(const day of new Set([...left.keys(),...right.keys()]))add('quotes '+day,left.get(day),right.get(day));
 return output;
}
export function sensitivity(tape,legs,x){
 const rows=[];
 for(const days of [1,2,3,5,7,10])for(const participation of [.01,.1,1,3,10,50])for(const fee of [0,20,40])for(const slip of [0,1,2]){
  const run=replay(tape,legs,{...x,days,participation,fee,slip});
  const count=sum(run.path.map(r=>Math.max(0,r.filled)));
  rows.push({days,participation,fee,slip,entry:run.entry,filled:count,rate:100*count/x.qty,fill:!count?'none':count<x.qty?'partial':'full',status:run.closed?'closed':count?'open':'empty',net:run.net});
 }
 return rows;
}
export function stability(rows){
 const out=[];
 for(const key of ['days','participation','fee','slip']){
  for(const v of new Set(rows.map(r=>r[key]))){
   const group=rows.filter(r=>r[key]===v),closed=group.filter(r=>r.status==='closed').map(r=>r.net).sort((a,b)=>a-b);
   const n=closed.length;
   out.push([key,v,group.length,n,group.filter(r=>r.status==='empty').length,group.filter(r=>r.status==='open').length,
    group.filter(r=>r.fill==='partial').length,avg(group.map(v=>v.rate)),n?closed[0]:null,n?(closed[(n-1)>>1]+closed[n>>1])/2:null,n?closed.at(-1):null,n?closed.at(-1)-closed[0]:null]);
  }
 }
 return out;
}
export function rollingHedge(rows,train,span,fixed,cost){
 test([train,span].every(n=>Number.isInteger(n)&&n>=3)&&finite(fixed)&&finite(cost)&&cost>=0,'windows');
 const windows=[];
 for(let i=train;i+span<=rows.length;i+=span){
  const a=rows.slice(i-train,i),b=rows.slice(i,i+span),fit=hedgeRatio(a.map(r=>r.cash),a.map(r=>r.hedge));
  const outcome=h=>{
   if(h===null)return [null,null];
   const net=b.map(r=>r.cash+h*r.hedge-Math.abs(h)*cost);
   return [sum(net),Math.sqrt(avg(net.map(v=>v*v)))];
  };
  windows.push([a[0].date,a.at(-1).date,b[0].date,b.at(-1).date,fit,...outcome(0),...outcome(fixed/100),...outcome(fit)]);
 }
 return windows;
}
export function exceptionMonths(data,validation,c){
 const dates=new Map(validation.map(r=>[r[0],r])),months=new Map();
 let last=false;
 data.forEach((r,i)=>{
  const key=r.date.slice(0,7),v=dates.get(i),m=months.get(key)||{n:0,lost:0,over:0,clusters:0,run:0,longest:0,continued:false};
  if(!v){m.lost++;last=false;m.run=0}
  else{
   if(!m.n&&last&&v[3])m.continued=true;
   m.n++;if(v[3]){m.over++;if(!last)m.clusters++;m.longest=Math.max(m.longest,++m.run)}else m.run=0;
   last=v[3];
  }
  months.set(key,m);
 });
 return [...months].map(([k,v])=>[k,v.n,v.lost,v.over,v.n?100*v.over/v.n:null,v.clusters,v.longest,v.continued?'↳':'',!v.n?'warm-up':v.n*(1-c)<5-1e-8?'thin':'observed']);
}
export function discipline(rows,unit){
 const periods=new Map();
 let losses=0,previous='';
 for(const r of rows){
  const d=new Date(r.date+'T00:00:00Z');
  test(dateOK(r.date)&&r.date>=previous,'date');
  previous=r.date;
  d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
  const key=unit==='week'?d.toISOString().slice(0,10):r.date.slice(0,7);
  const v=periods.get(key)||{fees:0,net:0,worst:0,turned:0,lines:[],deviations:0};
  v.lines.push(r.line);v.fees+=Number(r.fees);v.net+=r.pnl-r.fees;
  if(r.pnl>=0&&r.pnl-r.fees<0)v.turned++;
  if(r.deviation)v.deviations++;
  losses=r.pnl-r.fees<0?losses+1:0;v.worst=Math.max(losses,v.worst);periods.set(key,v);
 }
 return [...periods].map(([date,r])=>[date,r.lines.length,r.fees,r.net,r.worst,r.turned,r.deviations,r.lines.join(', ')]);
}
export function grossBridge(lines){
 const groups=['income','expense','raw','fixed','floating'].map(kind=>{
  const g=lines.filter(r=>r.type===kind);
  return [kind,...['initial','fxChange','materialChange','interest','offset','cost','net'].map(k=>g.reduce((s,v)=>s+v[k],0))];
 });
 const gross=groups.slice(0,3).reduce((s,v)=>s+v.at(-1),0),finance=groups.slice(3).reduce((s,v)=>s+v.at(-1),0);
 const offsets=lines.filter(r=>r.type==='raw').map(r=>{
  const spot=r.initial+r.fxChange;
  const point=spot?100*(r.initial/spot-1):null;
  const change=point==null?null:100*r.materialChange/spot;
  return [r.id,r.ccy,r.unit,change,point,point==null?null:change-point,r.fxChange+r.materialChange];
 });
 return {groups,gross,finance,offsets};
}
// Frozen cross-day benchmark. Average per-day RMSE, equal weighting per comparable date.
export function modelDates(rows=[["2026-09-01","2026-09-02",10,0,null,null,"no midpoint"],["2026-09-08","2026-09-09",12,2,806.7713914811169,904.7276607156971,""],["2026-09-15","2026-09-16",11,0,null,null,"no midpoint"],["2026-09-22","2026-09-23",12,1,361.18059541267667,566.2074812202882,""],["2026-10-01","2026-10-02",12,3,641.7682184491845,825.931844469935,""],["2026-10-08","2026-10-12",12,3,1195.8735446895669,1352.2452421599062,""],["2026-10-16","2026-10-19",12,1,879.8827662214694,1034.4361905871228,""],["2026-10-27","2026-10-28",12,0,null,null,"no midpoint"],["2026-11-03","2026-11-04",0,0,null,null,"至少兩個有效期限 / 2 tenors"],["2026-11-10","2026-11-11",12,0,null,null,"no midpoint"],["2026-11-17","2026-11-18",12,0,null,null,"no midpoint"],["2026-11-24","2026-11-25",0,0,null,null,"訓練期可解點不足 / IV coverage"],["2026-12-01","2026-12-02",12,1,521.8203478263576,807.3095184404701,""],["2026-12-08","2026-12-09",12,0,null,null,"no midpoint"],["2026-12-15","2026-12-16",12,0,null,null,"no midpoint"]]){
 const ok=rows.filter(r=>r[3]>0&&finite(r[4])&&finite(r[5])),mean=a=>a.length?avg(a.map(v=>v[4]-v[5])):null;
 const delta=mean(ok);
 return {delta,n:ok.length,rows:rows.map(r=>{
  if(!ok.includes(r))return [...r,null,null,null];
  const omit=mean(ok.filter(v=>v!==r));
  return [...r,r[4]-r[5],omit,omit==null?null:Math.sign(omit)!==Math.sign(delta)?'flip':'stable'];
 })};
}
export function isolateRuns(a,b){
 const calc=(data,strategy,costs)=>{
  const x={...strategy.x};
  for(const k of ['tax','fee','slip','cost','feeMode','settleFee'])x[k]=costs.x[k];
  const v=replay(data.tape,strategy.legs,x);
  test(v.closed&&finite(v.net),'unclosed');
  return v;
 };
 for(const r of [a,b]){
  test(!replayGaps(r).length&&r.tape.every(day=>day.bars.every((bar,i)=>bar&&bar[0]===r.legs[i].k&&bar[1]===r.legs[i].cp)),'missing / mismatched bars');
  test(JSON.stringify(calc(r,r,r))===JSON.stringify(r.result),'version mismatch');
 }
 test(a.month===b.month&&a.source===b.source&&a.tape.length===b.tape.length&&a.tape.every((r,i)=>r.date===b.tape[i].date)&&
  a.legs.length===b.legs.length&&a.legs.every((l,i)=>l.k===b.legs[i].k&&l.cp===b.legs[i].cp),'incompatible contracts or dates');
 const base=a.result.net,full=b.result.net,delta=money2(full-base);
 const effects=[calc(a,b,a),calc(b,a,a),calc(a,a,b)].map(v=>money2(v.net-base));
 return [base,full,...effects,money2(delta-sum(effects)),delta];
}
export function neighbours(rows){
 const keys=['days','participation','fee','slip'],out=[];
 for(const k of keys){
  const groups=new Map();
  for(const r of rows){const id=keys.filter(v=>v!==k).map(v=>r[v]).join('/');
   if(!groups.has(id))groups.set(id,[]);groups.get(id).push(r)}
  for(const g of groups.values()){
   g.sort((a,b)=>a[k]-b[k]);
   for(let i=1;i<g.length;i++){
    const a=g[i-1],b=g[i],ok=a.status==='closed'&&b.status==='closed'&&finite(a.net)&&finite(b.net);
    out.push([...keys.map(v=>a[v]),k,b[k],a.status,b.status,ok?a.net:null,ok?b.net:null,ok?money2(b.net-a.net):null,ok?(a.net*b.net<0?'flip':'same'):'excluded']);
   }
  }
 }
 return out.sort((a,b)=>Number(b.at(-1)==='flip')-Number(a.at(-1)==='flip')||Math.abs(b[10])-Math.abs(a[10]));
}
export function hedgeCosts(data,train,span,fixed,cost){
 test([train,span].every(n=>Number.isInteger(n)&&n>=3)&&finite(fixed)&&finite(cost)&&cost>=0,'windows');
 const n=train+Math.floor((data.length-train)/span)*span;
 if(n<=train)return [];
 const out=[];
 for(const frequency of new Set([0,-1,1,5,span])){
  let ratio=0,gross=0,turn=0,days=0;
  const results=[];
  for(let i=train;i<n;i++){
   let next=ratio;
   if(frequency===-1)next=fixed/100;
   if(frequency>0&&(i-train)%frequency===0){
    const fit=data.slice(i-train,i);next=hedgeRatio(fit.map(r=>r.cash),fit.map(r=>r.hedge));
   }
   if(!finite(next))break;
   const volume=Math.abs(next-ratio)+(i===n-1?Math.abs(next):0);
   turn+=volume;ratio=next;days++;
   const pnl=data[i].cash+ratio*data[i].hedge;gross+=pnl;results.push([pnl,volume]);
  }
  for(const fee of new Set([0,cost,2*cost])){
   const valid=days===n-train;
   out.push([frequency===0?'none':frequency===-1?'fixed':frequency,data[train].date,data[n-1].date,days,fee,...(valid?[turn,gross,turn*fee,gross-turn*fee,Math.sqrt(avg(results.map(([p,v])=>(p-v*fee)**2)))]:[null,null,null,null,null])]);
  }
 }
 return out;
}
export function exceptionDates(data,val,look=100){
 const map=new Map(val.map(r=>[r[0],r]));let cluster='';
 return data.map((r,i)=>{
  const v=map.get(i);
  if(!v?.[3])cluster='';else cluster||=r.date;
  return [r.date,v?data[i-look]?.date:'',v?data[i-1]?.date:'',v?-v[1]:null,v?.[2]??null,!v?'warm-up':v[3]?'breach':'within',cluster];
 });
}
export function grossFactors(lines,price=0,quantity=0,purchase=0){
 test([price,quantity,purchase].every(x=>finite(x)&&x>=-100&&x<=1000),'price / quantity');
 return lines.filter(l=>!['floating','fixed'].includes(l.type)).map(l=>{
  const income=l.type==='income',v=l.initial,f=l.fxChange,raw=l.materialChange*v/(v+f||1);
  const p=income?v*price/100:0,q=income?v*quantity/100:0,b=income?0:v*purchase/100;
  const end=(v+f+l.materialChange)*(income?(1+price/100)*(1+quantity/100):1+purchase/100);
  const cross=end-v-f-p-q-b-raw;
  return [l.id,v,f,p,q,b,raw,cross,l.offset,-l.cost,end+l.offset-l.cost];
 });
}
