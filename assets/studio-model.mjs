import {european} from './risk-lab.mjs';
const valid=Number.isFinite;
const pos=v=>valid(v)&&v>0;
export const interval=(start,end)=>Math.round((Date.parse(end)-Date.parse(start))/86400000);
export function implied(inputs,premium){
 if(!pos(premium)||!Number.isInteger(inputs.days)||inputs.days<=0)return null;
 const mark=vol=>european({...inputs,vol})?.price;
 let low=.01,high=500;
 if(!(mark(low)<premium&&mark(high)>premium))return null;
 for(let i=0;i<42;i++){
  const mid=(low+high)/2;
  if(mark(mid)<premium)low=mid;else high=mid;
 }
 return (low+high)/2;
}
export function hv(values,period=20){
 const closes=values.slice(-period-1);
 if(closes.length!==period+1||period<2||!closes.every(pos))return null;
 const changes=closes.slice(1).map((v,i)=>Math.log(v/closes[i]));
 const mean=changes.reduce((s,v)=>s+v,0)/period;
 return 100*Math.sqrt(252*changes.reduce((s,v)=>s+(v-mean)**2,0)/(period-1));
}
const scheduledClosures={2026:'0101 0212 0213 0216 0217 0218 0219 0220 0227 0403 0406 0501 0619 0925 0928 1009 1026 1225',2027:'0101 0202 0203 0204 0205 0208 0209 0210 0301 0405 0406 0430 0609 0915 0928 1011 1025 1224 1231'};
export function txSession(date){
 if(!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)return false;
 const holidays=scheduledClosures[date.slice(0,4)];
 if(!holidays)return null;
 return ![0,6].includes(new Date(date).getUTCDay())&&!holidays.split(' ').includes(date.slice(5,10).replace('-',''))&&!['2026-07-10','2026-10-23'].includes(date);
}
export function expiryOf(date,month,sessions){
 const match=sessions?.at(-1)?.rows.find(r=>r.month===month&&r.contract==='TXO'&&r.settlementDate>date);
 if(match)return {expiry:match.settlementDate,source:'paper'};
 if(!/^\d{6}$/.test(month))return {};
 // Indicative third Wednesday only. Not used by the settlement engine.
 const d=new Date(Date.UTC(+month.slice(0,4),+month.slice(-2)-1,1));
 d.setUTCDate(15+(3-d.getUTCDay()+7)%7);
 // TWSE scheduled closures only. Reported settlements take precedence over this estimate.
 const original=d.getUTCDate();
 while([0,6].includes(d.getUTCDay())||txSession(d.toISOString().slice(0,10))===false)d.setUTCDate(d.getUTCDate()+1);
 return {expiry:d.toISOString().slice(0,10),source:d.getUTCDate()===original?'estimate':'calendar'};
}
export function portfolioAt(legs,spot,move,shock,elapsed,hedge=0){
 if(!legs.length||![spot,move,shock,elapsed,hedge].every(valid)||spot<=0||move<=-100||elapsed<0||!Number.isInteger(elapsed))return null;
 const target=spot*(1+move/100);
 const total={net:0,delta:0,gamma:0,theta:0,vega:0,hedge:hedge*(target-spot),costs:0};
 for(const l of legs){
  if(!Number.isInteger(l.qty)||!l.qty||!pos(l.mult)||!pos(l.premium)||![l.fee,l.slip,l.tax].every(v=>valid(v)&&v>=0)||l.tax>100||!valid(l.vol)||l.vol+shock<=0||l.days<elapsed)return null;
  const val=european({kind:l.kind,strike:l.strike,days:l.days-elapsed,rate:l.rate,carry:l.carry,spot:target,vol:l.vol+shock});
  if(!val)return null;
  const size=l.qty*l.mult;
  const costs=Math.abs(l.qty)*(2*l.fee+2*l.slip*l.mult+(l.premium+val.price)*l.mult*l.tax/100);
  total.costs+=costs;total.net+=(val.price-l.premium)*size-costs;
  for(const k of ['delta','gamma','theta','vega']){
   total[k]=val[k]===null||total[k]===null?null:total[k]+val[k]*size;
  }
 }
 total.hedged=total.net+total.hedge;
 return Object.values(total).every(v=>v===null||valid(v)&&Math.abs(v)<Number.MAX_SAFE_INTEGER)?total:null;
}
export function roll(rows,spot){
 const sorted=rows.filter(r=>/^\d{6}$/.test(r[0])&&pos(r[1])).sort((a,b)=>a[0].localeCompare(b[0]));
 const sum=sorted.reduce((s,r)=>s+(r[2]??0),0),all=sorted.every(r=>valid(r[2])&&r[2]>=0);
 return sorted.map(([month,price,oi,volume],i)=>({month,price,oi,volume,basis:pos(spot)?price-spot:null,
  spread:i?price-sorted[i-1][1]:null,share:all&&sum?100*oi/sum:null}));
}
export function stats(pnls,start=0){
 let equity=start,peak=start,maxLoss=0,won=0,lost=0,win=0,loss=0;
 const path=[start];
 for(const pnl of pnls){
  if(!valid(pnl))throw Error('Missing P/L');
  equity+=pnl;peak=Math.max(peak,equity);maxLoss=Math.max(maxLoss,peak-equity);path.push(equity);
  if(pnl>0){won++;win+=pnl}else if(pnl<0){lost++;loss-=pnl}
 }
 return {path,profit:equity-start,maxLoss,winRate:pnls.length?won*100/pnls.length:null,payoff:won&&lost?win/won/(loss/lost):null};
}
// Signal at close, next session close entry, no overlapping positions or filling missing days.
export function simulate(days,{lookback,hold,threshold,direction,slip,cost,mult=50,tax=0}){
 if(![lookback,hold].every(x=>Number.isInteger(x)&&x>0)||![slip,cost,tax].every(v=>valid(v)&&v>=0)||!valid(threshold)||![1,-1].includes(direction)||!pos(mult))throw Error('Settings');
 const trades=[];let excluded=0;
 for(let i=lookback;i+1+hold<days.length;i++){
  const sample=days.slice(i-lookback,i+hold+2);
  if(sample.some(x=>!pos(x.price)||!pos(x.volume))){excluded++;continue}
  const signal=(days[i].price/days[i-lookback].price-1)*100;
  if(direction*signal<threshold)continue;
  const buy=days[i+1],sell=days[i+1+hold];
  if(sell.price<=slip){excluded++;continue}
  const gross=(sell.price-buy.price)*mult;
  const fees=2*cost+2*slip*mult+(buy.price+sell.price)*mult*tax/100;
  trades.push({signal:days[i].date,entry:buy.date,exit:sell.date,gross,fees,net:gross-fees});
  i+=hold;
 }
 return {trades,excluded,...stats(trades.map(t=>t.net))};
}
export function historicalTerms(archive,history,code,date){
 const same=(history?.underlyingPrices??[]).filter(row=>row[0]===date);
 const map=new Map();
 if(same.length!==1||!pos(same[0][1])||history.underlying!==code||!archive?.dates?.[date])return map;
 for(const [id,versions] of Object.entries(archive.codes||{})){
  const matches=versions.filter(v=>v.observations.some(([when,asof])=>when===date&&asof===date));
  if(matches.length!==1)continue;
  const [cp,strike,ratio,expiry,lastTrade,style]=matches[0].values;
  if(!['C','P'].includes(cp)||!pos(strike)||!pos(ratio)||!(expiry>date)||!(lastTrade>=date))continue;
  map.set(id,{code:id,underlying:code,date,termsDate:date,cp,strike,ratio,expiry,lastTrade,style,underlyingPrice:same[0][1]});
 }
 return map;
}
export function quality(q,issuer,weights=[25,20,20,15,10,10],analysis={}){
 if(!q||!issuer||weights.length!==6||weights.some(w=>!valid(w)||w<0))return null;
 const total=weights.reduce((s,w)=>s+w,0);
 if(!total||!pos(issuer.count)||!pos(q.askVolume)||!pos(q.bidVolume)||!valid(q.spreadPct)||q.spreadPct<0||
  ![q.periodMaxAskIvChange,q.periodMaxBidIvChange,issuer.ask?.[0],issuer.bid?.[0],analysis.theo,analysis.theta].every(valid)||!pos(q.close)||!pos(analysis.theo))return null;
 const values=[Math.min(q.askVolume,q.bidVolume)/100,1-q.spreadPct/10,1-Math.abs(analysis.theo-q.close)/q.close,
  1-Math.max(Math.abs(q.periodMaxAskIvChange),Math.abs(q.periodMaxBidIvChange))/20,
  1-Math.abs(analysis.theta)/q.close*10,issuer.depth/issuer.count];
 return values.reduce((s,x,i)=>s+weights[i]*Math.max(0,Math.min(1,x)),0)*100/total;
}
export function warrantValue(q,spot,days,vol,rate,carry){
 if(!pos(q.ratio)||!pos(spot)||!['C','P'].includes(q.cp))return null;
 if(days===0&&pos(q.strike))return {theo:Math.max(0,(q.cp==='C'?1:-1)*(spot-q.strike))*q.ratio,theta:null};
 const v=european({kind:q.cp,spot,days,vol,rate,carry,strike:q.strike});
 return v?{theo:v.price*q.ratio,theta:v.theta==null?null:v.theta*q.ratio}:null;
}
