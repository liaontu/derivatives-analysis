// A fixed-size long observation on each eligible leg. No simulated short
// sale, no aggregation across overlapping dates and no execution claims.
export const initialCosts={lots:1,commission:0.1425,minimum:20,tax:0.1,slip:1};
export function legReturn(a,b,c,stress=1){
 if(![a,b].every(x=>Number.isFinite(x)&&x>0)||![1,2].includes(stress))return null;
 if(!Number.isInteger(c.lots)||c.lots<1||c.lots>10000||
  ![c.minimum,c.commission,c.tax,c.slip].every(x=>Number.isFinite(x)&&x>=0)||
  c.commission>10||c.tax>10||c.minimum>10000||c.slip>20)return null;
 const units=1000*c.lots;
 const buy=a*units*(1+stress*c.slip/100),sell=b*units*(1-stress*c.slip/100);
 const fee=x=>Math.max(c.minimum,x*c.commission/100);
 const invested=buy+fee(buy);
 return {gross:100*(b/a-1),net:100*((sell-fee(sell)-sell*c.tax/100)/invested-1)};
}
export function summarizeCosts(rows,horizon,c,asOf){
 const usable=[],dates=new Set(),allDays=new Set();
 let count=0,untraded=0,pending=0;
 for(const item of rows){
  const r=item.results.find(r=>r.horizon===Number(horizon));
  if(!r?.date||r.date>asOf){pending++;continue;}
  allDays.add(item.signalDate);
  for(const leg of Object.values(r.legs)){
   count++;
   if(leg.status.startsWith('no-trade'))untraded++;
   if(leg.status!=='ok'||leg.termsStatus!=='same')continue;
   const v=legReturn(leg.basePrice,leg.targetPrice,c);
   if(!v)continue;
   dates.add(item.signalDate);
   usable.push({...v,stress:legReturn(leg.basePrice,leg.targetPrice,c,2).net});
  }
 }
 const mean=key=>usable.length?usable.reduce((sum,v)=>sum+v[key],0)/usable.length:null;
 const days=[...allDays].sort();
 return {from:days[0],to:days.at(-1),dates:dates.size,count,pending,untraded,used:usable.length,gross:mean('gross'),net:mean('net'),stress:mean('stress')};
}
const text=(zh,en)=>globalThis.insightLanguage?.lang==='en'?en:zh;
export function scenarioPanel(){
 const names={lots:['每腿張數','Lots per leg'],commission:['單邊手續費 %','Commission % per side'],minimum:['最低手續費（元）','Minimum fee (NT$)'],tax:['賣出稅率 %','Sale tax %'],slip:['單邊滑價 %','Slippage % per side']};
 return '<section class="panel"><h2>'+text('費後情境比較','Cost scenarios')+'</h2><p>'+text('依下方明細篩選。每腿獨立買入、賣出，僅納入兩端有成交且條款相同的觀察。數值沿用實驗室假設，可自行調整。','Uses the filters below. Each leg is a separate long observation with trades and matching terms at both endpoints. Defaults use the lab assumptions.')+'</p><form id="signal-costs" class="scenario-grid">'+Object.entries(initialCosts).map(([k,v])=>'<label>'+text(...names[k])+'<input type="number" name="'+k+'" required min="'+(k==='lots'?1:0)+'" max="'+({lots:10000,minimum:10000,slip:20}[k]??10)+'" step="'+(k==='lots'?1:'any')+'" value="'+v+'"></label>').join('')+'</form><output class="scenario-output" id="cost-result" aria-live="polite"></output></section>';
}
export function bindCosts(rows,state,asOf){
 const form=document.getElementById('signal-costs'),out=document.getElementById('cost-result');
 if(!form||!out)return;
 for(const [k,v] of Object.entries(state.costs??{}))form.elements.namedItem(k).value=v;
 function render(){
  if(!form.checkValidity()){out.textContent=text('請檢查試算參數','Check the scenario inputs');return;}
  const c=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,Number(v)]));state.costs=c;
  const r=summarizeCosts(rows,state.horizon,c,asOf);
  const pct=v=>v===null?'—':v.toFixed(2)+'%';
  out.textContent=[state.mode==='forward'?text('啟用後封存','Forward observations'):text('歷史重建','Retrospective'),(r.from??'—')+' – '+(r.to??'—'),text('有效腿數 ','Eligible legs ')+r.used+'/'+r.count,text('有效訊號日 ','Distinct signal dates ')+r.dates,text('無成交 ','No trade ')+r.untraded,text('待觀察事件 ','Pending events ')+r.pending,text('平均毛報酬 ','Mean gross ')+pct(r.gross),text('平均費後 ','Mean net ')+pct(r.net),text('雙倍滑價後 ','Double slippage ')+pct(r.stress),r.used<30||r.dates<10||r.used/r.count<0.7?text('樣本或涵蓋不足','Insufficient sample or coverage'):text('逐腿試算，非帳戶績效','Per-leg scenario only')].join('  ·  ');
 }
 form.oninput=render;form.onsubmit=e=>e.preventDefault();render();
}
