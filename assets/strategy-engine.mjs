import {european} from './risk-lab.mjs';
import {interval,implied,hv} from './studio-model.mjs';
import {dateOK,tail,models} from './quant.mjs';
export const sum=a=>a.reduce((b,v)=>b+v,0),finite=Number.isFinite;
const avg=a=>a.length?sum(a)/a.length:null;
function test(ok,label){if(!ok)throw Error(label)}
function check(a){test(a.every(x=>finite(x)&&Math.abs(x)<1e14),'number')}
export const legKey=l=>l.cp+'-'+l.k;
export function legsFor(name,k,gap){
 const c=(k,n=1)=>({k,cp:'C',n}),p=(k,n=1)=>({k,cp:'P',n});
 const specs={call:[c(k)],vertical:[c(k),c(k+gap,-1)],straddle:[c(k),p(k)],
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
 test(tape.every((d,i)=>dateOK(d.date)&&(!i||d.date>tape[i-1].date)),'calendar');
 const rows=tape.filter(d=>d.date>=from&&d.date<=to&&d.date<=expiry);
 let balance=cash,held=0,opened=-1,pending=false,forced=false,peak=cash,maxDD=0,totalFees=0,totalSlip=0,rebalances=0;
 let waiting=false,missing=0,stopOrder=false,hedgeUnits=0,lastSpot=null,hedgePL=0,hedgeFees=0,entry=null,partial=0;
 const ledger=[],path=[];
 const shorts=sum(legs.map(l=>Math.max(0,-l.n))),marg=initial*shorts,required=maint*shorts;
 test(!shorts||marg>0&&required>0,'short margin');
 for(const [i,r] of rows.entries()){
  const exp=r.date===expiry;
  const settlement=exp&&final!=null;
  const live=r.bars.map((b,j)=>{
   const l=legs[j],close=settlement?Math.max(0,(l.cp==='C'?1:-1)*(final-l.k)):b?.[5]??b?.[2];
   const both=b?.[6]>0&&b?.[7]>=b[6];
   const ok=!!b&&b[3]>0&&b[2]>0&&!(b[6]>0&&b[7]>0&&b[7]<b[6]);
   const raw=both?((pending?-1:1)*l.n>0?b[7]:b[6]):b?.[2];
   const fill=settlement?close:ok&&(!x.quotesOnly||both)?raw+Math.sign((pending?-1:1)*l.n)*slip:null;
   return {close,fill,volume:b?.[3],valid:settlement||ok&&fill>0};
  });
  const markOK=live.length===legs.length&&live.every(b=>finite(b.close)&&b.close>=0);
  let tag='',filled=0,fees=0;
  if(hedgeUnits&&r.spot>0&&lastSpot>0){
   const change=hedgeUnits*(r.spot-lastSpot);balance+=change;hedgePL+=change;
  }
  if(r.spot>0)lastSpot=r.spot;
  if(exp&&held&&!settlement){waiting=true;tag='settlement pending'}
  const order=(!held&&opened<0&&!exp&&i>0)||(held&&(pending&&!exp||settlement));
  if(order&&markOK&&live.every(a=>a.valid)){
   const signed=held?-1:1;
   const available=settlement?held:Math.min(...live.map((b,j)=>Math.floor(b.volume*participation/100/Math.abs(legs[j].n))));
   const debit=sum(legs.map((l,j)=>signed*l.n*live[j].fill*mult));
   const per=sum(legs.map((l,j)=>Math.abs(l.n)*(fee+tax/100*live[j].fill*mult)));
   const need=debit+per+marg;
   const max=held||need<=0?qty:Math.floor(balance/need);
   const requested=held||qty;
   const size=Math.min(requested,available,max);
   if(size>0){
    if(size<requested)partial++;
    const verb=settlement?'settle':held?forced?'forced':stopOrder?'stop':'close':'open';
    filled=signed*size;fees=size*per;
    if(!settlement)totalSlip+=slip*mult*size*sum(legs.map(l=>Math.abs(l.n)));
    totalFees+=fees;balance-=size*debit+fees;held+=filled;
    if(opened<0){opened=i;entry=r.date}
    tag=verb;
    ledger.push([r.date,verb,size,debit*size,fees,...live.map(a=>a.fill)]);
   }else tag='insufficient cash / volume';
  }else if(order){missing++;tag='unfilled'}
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
   const next=held?-delta:0;
   const c=Math.abs(hedgeUnits-next)*cost;hedgeUnits=next;balance-=c;hedgeFees+=c;rebalances++;
  }
  const eq=held&&!markOK||hedgeUnits&&!(r.spot>0)?null:balance+mv;
  if(finite(eq)){
   peak=Math.max(peak,eq);maxDD=Math.max(maxDD,peak-eq);
   if(held&&eq<required*held){forced=true;pending=true;tag+=' · margin call'}
   if(held&&stop>0&&eq<=cash*(1-stop/100)){stopOrder=true;pending=true;tag+=' · stop'}
  }
  if(held&&i-opened+1>=days)pending=true;
  path.push({date:r.date,held,filled,eq,fees,delta,hedgeUnits,margin:held*marg,call:held&&eq!=null&&eq<held*required?held*marg-eq:0,tag});
  if(!held&&opened>=0&&!hedgeUnits)break;
 }
 const closed=opened>=0&&!held&&!hedgeUnits;
 const net=closed?balance-cash:null;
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
export function capitalStudy(values,cash,periods,seed=56){
 check(values);test(values.length>=10&&cash>0&&Number.isInteger(periods)&&periods>=1&&periods<=500,'capital');
 const sample=rng(seed),ending=[];let hits=0;
 for(let b=0;b<3000;b++){
  let account=cash;
  for(let j=0;j<periods;j++){
   account+=values[Math.floor(sample()*values.length)];
   if(account<=0){hits++;break}
  }
  ending.push(account-cash);
 }
 ending.sort((a,b)=>a-b);
 return {prob:hits/30,distribution:[.01,.05,.25,.5,.75,.95,.99].map(p=>[p*100,ending[Math.ceil(p*ending.length)-1]])};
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
export function calibrate(chain,settings){
 const sample=chain.filter(r=>r.iv>0&&r.price>0).sort((a,b)=>Math.abs(a.k-settings.spot)-Math.abs(b.k-settings.spot)).slice(0,5);
 test(sample.length>=3,'IV coverage');
 const log=[];
 for(const rho of [-.8,-.3,.2])for(const xi of [.15,.45])for(const longVol of [.85,1.15].map(k=>k*settings.vol)){
  const estimates=sample.map(r=>models({...settings,strike:r.k,rho,xi,longVol,steps:24,paths:800,seed:93}).heston);
  const rmse=Math.sqrt(avg(estimates.map((v,i)=>(v-sample[i].price)**2)));
  log.push({rho,xi,longVol,rmse,observations:sample.length});
 }
 return log.sort((a,b)=>a.rmse-b.rmse);
}
