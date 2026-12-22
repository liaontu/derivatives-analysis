import {execution,money2} from './execution.mjs';
import {european} from './risk-lab.mjs';
import {implied,interval,expiryOf,hv,stats} from './studio-model.mjs';
const finite=Number.isFinite, positive=n=>finite(n)&&n>0;
const sum=a=>a.reduce((s,x)=>s+x,0),avg=a=>a.length?sum(a)/a.length:null;
function check(ok,field='input'){if(!ok)throw Error(field)}
export function seriesCSV(text,fields,max=4000){
 const lines=text.trim().replace(/^\uFEFF/,'').split(/\r?\n/);
 check(lines.shift().trim()===fields.join(',')&&lines.length>0&&lines.length<=max,'CSV header / size');
 return lines.map((line,i)=>{
  const cells=line.split(',').map(v=>v.trim());
  check(cells.length===fields.length&&cells.every(v=>v&&v.length<=80&&!/["\0]/.test(v)),'CSV #'+(i+2));
  return Object.fromEntries(fields.map((k,j)=>[k,cells[j]]));
 });
}
export function dateOK(d){
 return /^\d{4}-\d{2}-\d{2}$/.test(d)&&finite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
}
export function dated(text,fields){
 const rows=seriesCSV(text,['date',...fields]);
 return rows.map(({date,...r},i)=>{
  check(dateOK(date)&&(!i||date>rows[i-1].date),'date #'+(i+2));
  const item={date};
  for(const k of fields){check(finite(+r[k])&&Math.abs(+r[k])<1e12,k);item[k]=+r[k]}
  return item;
 });
}
// All rates in percent except kappa, vol of variance and correlation.
export function models(x){
 const {spot,strike,days,rate,carry,borrow,vol,kind,steps,paths,seed,kappa,longVol,xi,rho,future,dividend,exDay}=x;
 const q=carry+borrow,r=rate/100,b=q/100,T=days/365,v=vol/100,side=kind==='C'?1:-1;
 check(['P','C'].includes(kind)&&[spot,strike,future,longVol].every(positive)&&finite(vol)&&vol>=0&&vol<=500&&[rate,carry,borrow,xi,kappa,rho,dividend].every(finite)&&
  [steps,paths,seed,days,exDay].every(Number.isInteger)&&Math.abs(rho)<=1&&steps>=10&&steps<=800&&paths>=100&&paths<=50000&&days>=0&&days<=3650&&dividend>=0&&exDay>=0&&exDay<=days&&xi>=0&&xi<=3&&kappa>=0&&kappa<=20&&longVol<=200&&seed>0,'bounds');
 const prepaid=spot-dividend*Math.exp(-r*exDay/365);
 check(!dividend||(!carry&&exDay>0),'現金股息不可重複計入股息率，除息日需在期間內');
 check(prepaid>0&&rate>=-20&&rate<=50&&q>=-20&&q<=50,'yield');
 const fixed=(f)=>Math.exp(-r*T)*Math.max(side*(f-strike),0);
 const exact=!v?{price:fixed(prepaid*Math.exp((r-b)*T))}:european({...x,spot:prepaid,carry:q});
 const black=!v?{price:fixed(future)}:european({...x,spot:future,carry:rate});
 check(exact&&black&&prepaid>0,'spot / yield');
 const payoff=s=>Math.max(side*(s-strike),0);
 function tree(american,n,frontier=null,asYield=false){
  const base=asYield?spot:prepaid;
  const yieldRate=asYield&&T?b-Math.log(prepaid/spot)/T:b;
  if(!T)return payoff(spot);
  if(!v){
   if(!american)return exact.price;
   const times=[...Array.from({length:n+1},(_,i)=>T*i/n),exDay/365];
   return Math.max(...times.map(t=>Math.exp(-r*t)*payoff(base*Math.exp((r-yieldRate)*t)+(!asYield&&t<=exDay/365?dividend*Math.exp(r*(t-exDay/365)):0))),exact.price);
  }
  const dt=T/n,u=Math.exp(v*Math.sqrt(dt)),dn=1/u,discount=Math.exp(-r*dt),p=(Math.exp((r-yieldRate)*dt)-dn)/(u-dn);
  check(p>=0&&p<=1,'CRR probability');
  const vals=Array.from({length:n+1},(_,j)=>payoff(base*u**(2*j-n)));
  for(let i=n-1;i>=0;i--)for(let j=0;j<=i;j++){
   const cont=discount*(p*vals[j+1]+(1-p)*vals[j]);
   const remaining=exDay/365-i*dt;
   const stock=base*u**(2*j-i)+(!asYield&&remaining>0?dividend*Math.exp(-r*remaining):0);
   if(frontier&&payoff(stock)>cont+1e-10){
    const prev=frontier[i];
    if(!prev||side*stock<side*prev[1])frontier[i]=[i*days/n,stock];
   }
   vals[j]=american?Math.max(cont,payoff(stock)):cont;
  }
  return vals[0];
 }
 let state=seed>>>0;
 const random=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)+.5)/4294967296;
 const n=Math.min(steps,64),dt=T/n,disc=Math.exp(-r*T);
 const convergence=[];
 const milestones=new Set([1,2,3,4,5,6,7,8,9,10].map(v=>Math.round(v*paths/10)));
 let sx=0,sx2=0,sh=0,sh2=0;
 for(let i=0;i<paths;i++){
  let s=prepaid,variance=v*v,W=0;
  for(let j=0;j<n;j++){
   const m=Math.sqrt(-2*Math.log(random())),angle=2*Math.PI*random(),z=m*Math.cos(angle),z2=m*Math.sin(angle);
   const a=Math.max(0,variance),noise=Math.sqrt(dt*a);
   W+=z*Math.sqrt(dt);
   s*=Math.exp((r-b-a/2)*dt+noise*z);
   variance+=kappa*((longVol/100)**2-a)*dt+xi*noise*(rho*z+Math.sqrt(1-rho*rho)*z2);
  }
  const a=disc*payoff(prepaid*Math.exp((r-b-v*v/2)*T+v*W)),h=disc*payoff(s);
  sx+=a;sx2+=a*a;sh+=h;sh2+=h*h;
  const count=i+1;
  if(milestones.has(count)){
   const err=(sum,sq)=>Math.sqrt(Math.max(0,sq-sum*sum/count)/(count*(count-1)));
   convergence.push([count,sx/count,err(sx,sx2),sh/count,err(sh,sh2)]);
  }
 }
 const error=(s,t)=>Math.sqrt(Math.max(0,t-s*s/paths)/(paths*(paths-1)));
 const result={bs:exact.price,black:black.price,tree:tree(false,steps),american:tree(true,steps),coarse:tree(true,steps>>1),
  mc:sx/paths,se:error(sx,sx2),heston:sh/paths,hse:error(sh,sh2),steps:n};
 check(Object.values(result).every(finite),'overflow');const boundaries=[],levels=[steps>>2,steps>>1,steps].map(n=>{
  const frontier=[],value=tree(true,n,frontier);
  boundaries.push({n,points:frontier.filter(Boolean),yieldApprox:dividend?tree(true,n,null,true):value});
  return [n,value];
 });
 return {...result,boundaries,convergence,levels,greeks:exact,converged:levels.slice(1).every(([,v],i)=>Math.abs(v-levels[i][1])<=Math.max(.01,.005*Math.abs(v))),prepaid};
}
export function quote(b,date,age=0){
 const [, ,last,volume,oi,settlement,bid,ask]=b;
 const issue=[];
 if(!positive(bid)||!positive(ask))issue.push('missing');
 else if(bid>ask)issue.push('crossed');
 else if(2*(ask-bid)/(ask+bid)>.5)issue.push('wide');
 if(age>0)issue.push('stale');
 const mid=issue.length?null:(bid+ask)/2;
 if(!positive(volume)||!positive(last))issue.push('no trade');
 else if(mid!=null&&(last<bid||last>ask))issue.push('last outside');
 return {date,mid,issue,last:positive(volume)&&positive(last)?last:null,settlement:positive(settlement)?settlement:null,volume,oi};
}
export function explainIV(inputs,price,basis,issues=[]){
 if(!positive(price)){
  const reason=basis==='last'?'no-trade':basis==='settlement'?'no-settlement':
   issues.includes('crossed')?'crossed':issues.includes('wide')?'wide':'missing-side';
  return {reason};
 }
 const lower=european({...inputs,vol:.01})?.price;
 const upper=european({...inputs,vol:500})?.price;
 if(!finite(lower)||!finite(upper)||lower>upper)return {reason:'invalid-input'};
 return {reason:price<=lower?'at-or-below-range':price>=upper?'at-or-above-range':'unresolved',lower,upper};
}
export function smile(series,date,expiry,spot,rate,carry,basis='mid'){
 const days=interval(date,expiry),points=[];
 if(!positive(spot)||!(days>0))return points;
 for(const b of series||[]){
  const [strike,kind]=b;
  if(!(strike>0)||!['P','C'].includes(kind))continue;
  const q=quote(b,date),price=q[basis];
  const inputs={kind,strike,spot,days,rate,carry},iv=implied(inputs,price);
  if(!iv){
   q.issue.push('IV');
   q.rejection=explainIV(inputs,price,basis,q.issue);
  }
  points.push({date,strike,kind,price,iv,days,expiry,q});
 }
 for(const kind of ['C','P']){
  const line=points.filter(x=>x.kind===kind&&x.iv!=null).sort((a,b)=>a.strike-b.strike);
  let prev;
  for(let i=1;i<line.length;i++){
   const a=line[i-1],b=line[i],slope=(b.price-a.price)/(b.strike-a.strike);
   if((kind==='C'?slope:-slope)>1e-8||Math.abs(slope)>Math.exp(-rate/100*days/365)+1e-6)b.q.issue.push('vertical');
   if(i>1&&slope<prev-1e-6)b.q.issue.push('convexity');
   prev=slope;
  }
 }
 return points;
}
export function percentile(values){
 const a=values.filter(finite),v=values.at(-1);
 if(a.length<2||!finite(v))return {};
 const lo=Math.min(...a),hi=Math.max(...a);
 return {rank:hi>lo?(v-lo)*100/(hi-lo):null,percent:a.filter(x=>x<=v).length*100/a.length};
}
export function lagPairs(xs,ys,lag){
 const pairs=xs.map((x,i)=>[x,ys[i+lag]]).filter(r=>r.every(finite));
 if(pairs.length<5)return {n:pairs.length};
 const center=i=>{const a=pairs.map(r=>r[i]),m=avg(a);return a.map(x=>x-m)};
 const x=center(0),y=center(1),den=Math.hypot(...x)*Math.hypot(...y);
 return {n:x.length,r:den?sum(x.map((v,i)=>v*y[i]))/den:null};
}
export function attribution(entry,move,volShift,elapsed){
 const totals={delta:0,gamma:0,theta:0,vega:0,change:0,cost:0,residual:0,opening:0};
 for(const l of entry.draft){
  const x={...entry.settings,...l},s=x.spot*move/100,k=x.qty*x.mult;
  const before=european(x),after=european({...x,spot:x.spot+s,vol:x.vol+volShift,days:x.days-elapsed});
  check(before&&before.delta!=null&&after&&elapsed>=0&&Number.isInteger(elapsed),'expiry / shock');
  totals.delta+=k*before.delta*s;totals.gamma+=k*before.gamma*s*s/2;
  totals.theta+=k*before.theta*elapsed;totals.vega+=k*before.vega*volShift;
  totals.change+=k*(after.price-before.price);totals.opening+=k*(before.price-x.premium);
  totals.cost+=Math.abs(x.qty)*(2*x.fee+2*x.slip*x.mult+(x.premium+after.price)*x.mult*x.tax/100);
 }
 totals.residual=totals.change-totals.delta-totals.gamma-totals.theta-totals.vega;
 totals.net=totals.opening+totals.change-totals.cost;
 check(Object.values(totals).every(finite));return totals;
}

export const riskFields=['type','asset','currency','units','price','fx','rate'];
// Day zero reconciles premium to model. Charge entry once and exit once.
export function attributionDays(entry,move,volShift,elapsed){
 check(Number.isInteger(elapsed)&&elapsed>=0&&elapsed<=3650&&entry.draft.length<=8,'days');
 const rows=[];
 for(const [index,l] of entry.draft.entries()){
  const base={...entry.settings,...l};
  let prev=base;
  for(let day=0;day<=elapsed;day++){
   const f=elapsed?day/elapsed:1;
   const next={...base,spot:base.spot*(1+move*f/100),vol:base.vol+volShift*f,days:base.days-day};
   const start=european(prev),end=european(next);
   check(start&&start.delta!=null&&end&&next.days>=0,'expiry / shock');
   const step=attribution({draft:[{...prev,premium:day?start.price:base.premium}]},100*(next.spot/prev.spot-1),next.vol-prev.vol,day?1:0);
   const charge=price=>Math.abs(base.qty)*(base.fee+base.slip*base.mult+price*base.mult*base.tax/100);
   step.cost=(day?0:charge(base.premium))+(day===elapsed?charge(end.price):0);
   step.net=step.opening+step.change-step.cost;
   rows.push({day,leg:index+1,...step});prev=next;
  }
 }
 return rows.sort((a,b)=>a.day-b.day||a.leg-b.leg);
}
export function exposures(text){
 const seen=new Map();
 return seriesCSV(text,riskFields,1000).map(({type,asset,currency,units,price,fx,rate},i)=>{
  const row={type,asset,currency,units:+units,price:+price,fx:+fx,rate:+rate};
  check(['income','expense','commodity','loan','equity','option'].includes(type)&&/^[A-Z]{3}$/.test(currency)&&
    [row.units,row.price,row.fx,row.rate].every(n=>finite(n)&&Math.abs(n)<1e12)&&row.fx>0&&row.price>=0&&row.units!==0&&
    (['equity','option'].includes(type)||row.units>0)&&Math.abs(row.rate)<=100&&
    (!seen.has(currency)||seen.get(currency)===row.fx),'CSV #'+(i+2));
  seen.set(currency,row.fx);return row;
 });
}
export function risk(rows,x,hedge=0){
 check(hedge>=0&&hedge<=100&&[x.fx,x.stock,x.raw,x.vol,x.bp,x.days,x.fee].every(finite)&&
   Math.min(x.fx,x.stock,x.raw)>=-100&&x.days>=0&&x.days<=3650&&x.fee>=0,'scenario');
 let sales=0,baseSales=0,cogs=0,baseCogs=0,debt=0,baseDebt=0,market=0,fee=0;
 const h=1-hedge/100;
 const breakdown=rows.map(a=>{
  const fxShock=a.currency===x.base?0:(x.fxBy?.[a.currency]??x.fx)/100;
  check(finite(fxShock)&&fxShock>=-1&&(!(a.currency===x.base)||a.fx===1),'FX / base');
  const fx=a.fx*(1+fxShock*h);
  let base=a.units*a.price*a.fx,marked=a.units*a.price*fx;
  if(a.type==='income'){baseSales+=base;sales+=marked}
  if(a.type==='expense'||a.type==='commodity'){
   if(a.type==='commodity')marked*=1+x.raw*h/100;
   baseCogs+=base;cogs+=marked;base=-base;marked=-marked;
  }
  if(a.type==='loan'){
   base*=-a.rate/100*x.days/365;marked*=-(a.rate/100+x.bp*h/10000)*x.days/365;
   baseDebt-=base;debt-=marked;
  }
  if(a.type==='equity'||a.type==='option'){
   // Option rows carry an assumed vega per unit in the rate column.
   marked=a.units*Math.max(0,a.price*(1+x.stock*h/100)+(a.type==='option'?a.rate*x.vol*h:0))*fx;
   market+=marked-base;
  }
  const cost=(fxShock!==0||a.currency!==x.base||!['income','expense'].includes(a.type))?
     Math.abs(a.units*a.price*a.fx)*(1-h)*x.fee/10000:0;
  fee+=cost;
  return {...a,base,marked,cost,change:marked-base-cost};
 });
 const gross=sales-cogs,baseGross=baseSales-baseCogs;
 const impact=gross-baseGross-(debt-baseDebt)+market-fee;
 check([impact,gross,fee,debt,baseGross].every(n=>finite(n)&&Math.abs(n)<Number.MAX_SAFE_INTEGER),'range');
 return {sales,cogs,gross,baseGross,margin:sales>0?100*gross/sales:null,oldMargin:baseSales>0?100*baseGross/baseSales:null,debt,baseDebt,market,fee,impact,breakdown};
}
export function tail(pnl,confidence){
 check(confidence>0&&confidence<1&&pnl.length>0&&pnl.every(finite),'risk sample');
 const losses=pnl.map(x=>-x).sort((a,b)=>b-a);
 const count=+(losses.length*(1-confidence)).toFixed(9);
 check(count>0);
 const n=Math.floor(count);
 return {var:losses[Math.max(0,Math.ceil(count)-1)],es:(sum(losses.slice(0,n))+(count-n)*(losses[n]??0))/count,count};
}
// Premium-funded long TXO. Entry is always AFTER the signal. Unavailable exits stop a run.
export function runBook(rows,o){
 const {look,hold,qty,participation,slip,fee,mult,cash,cutoff,threshold}=o;
 check([look,hold,qty].every(n=>Number.isInteger(n)&&n>0)&&[participation,slip,fee,mult,cash,threshold].every(finite)&&
  participation>0&&participation<=100&&mult>0&&slip>=0&&fee>=0&&cash>0&&threshold>=0,'book');
 const days=rows.filter(r=>!cutoff||r.date<=cutoff);
 check(days.every((r,i)=>dateOK(r.date)&&(!i||r.date>days[i-1].date)),'sessions');
 const checks=[],order=(r,s)=>execution(r,r.date,s,slip,o.allowLast===true);
 let balance=money2(cash),position=0,left=0,cost=0,amount=0,paid=0,last=null,missing=0,partial=0,exits=0;
 const ledger=[],pnl=[];
 const size=r=>Math.floor((positive(r.volume)?r.volume:0)*participation/100);
 for(let i=0;i<days.length;i++){
  const r=days[i],q=order(r,position?-1:1),mark=q.fill!=null;
  if(r.expiry&&position&&(!finite(r.settlement)||r.settlement<0||r.known>r.date)){checks.push([r.date,'pending settlement',position]);break}
  if(!r.expiry&&(q.reason||q.basis!=='bid/ask'))checks.push([r.date,q.reason||q.basis,position]);
  if(!mark)missing++;
  if(position){
   if(--left<=0||r.expiry){
    const price=r.expiry?r.settlement:q.fill;
    const fill=r.expiry?position:Math.min(position,size(r));
    if((r.expiry?!finite(price)||price<0:!mark||!positive(price))||!fill)continue;
    const proceeds=money2(fill*price*mult),charges=money2(fill*fee);
    balance=money2(balance+proceeds-charges);paid=money2(paid+charges);position-=fill;amount=money2(amount+proceeds);
    if(position)partial++;
    ledger.push([r.date,r.expiry?'settle':'sell',fill,price,balance]);
    if(!position){exits++;pnl.push(money2(amount-cost-paid));amount=0;paid=0;last=null}
   }
   continue;
  }
  if(r.expiry)break;
  if(i<look+1||!mark)continue;
  const prior=days.slice(i-look-1,i);
  if(prior.some(d=>order(d,1).reason))continue;
  if((prior.at(-1).price/prior[0].price-1)*100<threshold)continue;
  const price=q.fill,fill=Math.min(qty,size(r),Math.floor(balance/(price*mult+fee)));
  if(fill<1)continue;
  if(fill<qty)partial++;
  cost=money2(fill*price*mult);paid=money2(fill*fee);balance=money2(balance-cost-paid);position=fill;left=hold;last=r.date;
  ledger.push([r.date,'buy',fill,price,balance]);
 }
 return {...stats(pnl),checks,ledger,position,partial,missing,exits,balance,last};
}
export function walk(rows,params,train,test){
 const gap=params.embargo??0;
 check(Number.isInteger(gap)&&gap>=0&&gap<=365&&Number.isInteger(train)&&Number.isInteger(test)&&train>=10&&test>=4,'window');
 const eligible=rows.filter(r=>!params.cutoff||r.date<=params.cutoff);
 const thresholds=[...new Set([0,params.threshold/2,params.threshold,params.threshold*2])];
 const folds=[];
 check(eligible.every((r,i)=>!i||r.date>eligible[i-1].date),'overlap / dates');
 for(let i=train+gap;i+test<=eligible.length;i+=test){
  const fit=eligible.slice(i-train-gap,i-gap);
  const candidates=thresholds.map(threshold=>({threshold,...runBook(fit,{...params,threshold})})).filter(a=>a.exits&&!a.position).sort((a,b)=>b.profit-a.profit);
  const winner=candidates[0];
  const trial=winner?runBook(eligible.slice(i,i+test),{...params,threshold:winner.threshold}):null;
  folds.push([fit[0].date,fit.at(-1).date,eligible[i].date,eligible[i+test-1].date,winner?.threshold,winner?.profit,trial?.exits,trial?.position,trial&&!trial.position&&trial.exits?trial.profit:null]);
 }
 return folds;
}
export function margin({qty,mult,initial,maint,balance,entry,close,fee}){
 check([qty,mult,initial,maint,balance,entry,close,fee].every(finite)&&Number.isInteger(qty)&&qty&&mult>0&&initial>=maint&&maint>0&&entry>0&&close>=0&&fee>=0,'margin');
 const equity=balance+qty*mult*(close-entry)-fee;
 const required=initial*Math.abs(qty);
 return {equity,required,shortfall:equity<maint*Math.abs(qty)?required-equity:0};
}
