import {test} from 'node:test';
import assert from 'node:assert/strict';
const {initialCosts,legReturn,summarizeCosts}=await import(import.meta.url.includes('/assets/')?'./signal-cost.mjs':'../web/derivatives/signal-cost.mjs');
test('net uses fees on both sides, sale tax and adverse slippage',()=>{
 const c=initialCosts;
 assert.equal(legReturn(1,1,c).net,100*((990-20-.99)/1030-1));
 assert.ok(legReturn(1,1,c,2).net<legReturn(1,1,c).net);
 assert.equal(legReturn(null,1,c),null);
 assert.equal(legReturn(1,1,{...c,lots:0}),null);
 assert.equal(legReturn(1,2,{lots:1,minimum:0,commission:0,slip:0,tax:0}).net,100);
});
test('only matured, traded, matching terms enter the means',()=>{
 const leg={basePrice:1,targetPrice:1.2,status:'ok',termsStatus:'same'};
 const row={signalDate:'2026-10-01',results:[{date:'2026-10-07',horizon:3,legs:{a:leg,b:{...leg,termsStatus:'unknown'},c:{status:'no-trade-base'}}}]};
 const out=summarizeCosts([row,row],3,initialCosts,'2026-10-10');
 assert.deepEqual([out.used,out.dates,out.count,out.untraded],[2,1,6,2]);
 assert.equal(summarizeCosts([row],3,initialCosts,'2026-10-03').net,null);
});
