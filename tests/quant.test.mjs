import test from 'node:test';
import assert from 'node:assert/strict';
import {explainIV} from '../assets/quant.mjs';
test('IV diagnostics preserve the chosen basis and solver endpoints',()=>{
 const b=[110,'P',0,0,1,1,0,2];
 const read=(basis,bar=b)=>smile([bar],'2026-01-01','2026-01-31',100,2,0,basis)[0];
 assert.equal(read('mid').q.rejection.reason,'missing-side');
 assert.equal(read('last').q.rejection.reason,'no-trade');
 assert.equal(read('settlement').q.rejection.reason,'at-or-below-range');
 assert.equal(read('mid',[...b.slice(0,6),2,1]).q.rejection.reason,'crossed');
 assert.equal(read('mid',[...b.slice(0,6),1,10]).q.rejection.reason,'wide');
 assert.equal(read('settlement',[110,'P',0,0,1,null,0,1]).q.rejection.reason,'no-settlement');
 const input={spot:100,kind:'P',strike:110,days:30,rate:2,carry:0};
 const {lower,upper}=explainIV(input,1000,'settlement');
 for(const [edge,reason] of [[lower,'at-or-below-range'],[upper,'at-or-above-range']]){
  const point=read('settlement',[110,'P',0,0,1,edge,0,0]);
  assert.equal(point.iv,null);assert.equal(point.q.rejection.reason,reason);
 }
 assert.equal(read('settlement',[110,'P',0,0,1,12,0,0]).q.rejection,undefined);
});
import {models,risk,tail,exposures,runBook,walk,margin,quote,percentile,lagPairs,attribution,smile,dated} from '../assets/quant.mjs';
const x={kind:'C',spot:100,strike:100,future:100,vol:20,carry:0,borrow:0,days:365,rate:5,steps:400,paths:10000,seed:19,dividend:0,exDay:0,longVol:20,xi:0,kappa:1,rho:0};
test('independent reference values and Heston constant variance limit',()=>{
 const m=models(x);
 assert.ok(Math.abs(m.bs-10.450583572)<1e-7);
 assert.ok(Math.abs(m.black-7.577082146)<1e-6);
 assert.ok(Math.abs(m.tree-m.bs)<.006);
 assert.ok(Math.abs(m.heston-m.mc)<1e-9);
 assert.ok(Math.abs(m.mc-m.bs)<4*m.se);
 assert.ok(Math.abs(m.american-m.tree)<1e-7);
});
test('early exercise, reproducibility and invalid parameters',()=>{
 const p=models({...x,kind:'P',paths:300});
 assert.ok(p.american>p.tree);
 assert.deepEqual(p,models({...x,kind:'P',paths:300}));
 assert.throws(()=>models({...x,rho:2}));
 assert.throws(()=>models({...x,dividend:200}));
});
const book=exposures('type,asset,currency,units,price,fx,rate\nincome,a,USD,1,10,30,0\nexpense,b,TWD,1,80,1,0\nloan,l,TWD,1,100,1,5');
const s={base:'TWD',fx:-10,stock:0,raw:0,vol:0,bp:100,days:365,fee:0};
test('operating, funding and full-hedge identity',()=>{
 assert.equal(risk(book,s).impact,-31);
 assert.equal(risk(book,s,100).impact,0);
 assert.throws(()=>risk(book,{...s,base:'USD'}));
 assert.deepEqual(tail([-10,-4,0,6],.625),{var:4,es:8,count:1.5});
 assert.throws(()=>dated('date,a\n2026-02-31,50',['a']));
});
test('liquidity, point-in-time limit and partial exit',()=>{
 const rows=[10,12,20,25,30,35].map((price,i)=>({price,bid:price,ask:price,volume:i<3?30:10,date:'2026-01-0'+(i+1)}));
 const p={look:1,threshold:1,hold:1,qty:5,slip:0,participation:10,fee:1,cash:1000,mult:1};
 const run=runBook(rows,p);assert.equal(run.ledger[0][2],3);assert.equal(run.profit,24);assert.equal(run.position,0);
 assert.equal(runBook(rows,{...p,cutoff:'2026-01-04'}).position,2);
 assert.equal(margin({qty:-2,mult:10,initial:100,maint:80,entry:10,close:15,balance:200,fee:0}).shortfall,100);
 assert.deepEqual(walk(rows,p,10,4),[]);
});
test('no prices from crossed quotes, missing IV rank and lag alignment',()=>{
 assert.equal(quote([90,'C',2,1,2,3,4,3],'d').mid,null);
 assert.equal(percentile([1,2,3]).rank,100);
 assert.equal(percentile([1,2,null]).rank,undefined);
 assert.ok(lagPairs([1,2,3,4,5,6],[0,1,2,3,4,5],1).r>.999);
 assert.equal(smile([[100,'C',1,0,0,1,5,4]],'2026-01-01','2026-01-20',100,2,0)[0].iv,null);
});
test('attribution reconciles to total change',()=>{
 const a=attribution({settings:x,draft:[{qty:1,mult:10,fee:1,tax:0,slip:0,premium:9}]},5,1,3);
 assert.ok(Math.abs(a.delta+a.gamma+a.theta+a.vega+a.residual-a.change)<1e-8);
});
