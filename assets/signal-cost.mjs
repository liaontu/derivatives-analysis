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
export function holdout(rows,horizon,c,asOf,cut,ratio=100,delay=false){
 const valid=x=>typeof x==='string'&&/^20\d\d-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().startsWith(x);
 if(!valid(asOf)||!valid(cut)||cut>=asOf||!Number.isInteger(ratio)||ratio<0||ratio>100)return null;
 const sample=[],later=[],seen=new Set();
 let rejected=0,notFilled=0,ignored=0;
 const causes={zeroLots:0,noQuote:0,terms:0,delay:0,price:0,split:0,invalid:0};
 const samples=[[],[]];
 const lots=Math.floor(c.lots*ratio/100);
 for(const item of rows){
  if(!valid(item.signalDate)||item.signalDate>asOf)continue;
  const last=item.results.find(x=>x.horizon===Number(horizon)),first=item.results.find(x=>x.horizon===1);
  if(!last||!valid(last.date)||last.date>asOf){ignored++;continue}
  if(item.mode!=='forward'||item.representative!==true||!item.id||seen.has(item.id)||!valid(item.baselineDate)||
    item.signalDate>=item.baselineDate||item.baselineDate>=last.date||
    !/(?:Z|[+-]\d\d:\d\d)$/.test(item.recordedAt)||!(Date.parse(item.recordedAt)<Date.parse(item.baselineDate+'T09:00:00+08:00'))||
    (item.signalDate<=cut&&last.date>cut)){rejected++;causes[item.signalDate<=cut&&last.date>cut?'split':'invalid']++;continue}
  seen.add(item.id);
  const group=item.signalDate<=cut?sample:later,legs=[];
  for(const [k,leg] of Object.entries(last.legs)){
   const entry=first?.legs?.[k];
   const why=lots<1?'zeroLots':leg?.status!=='ok'?'noQuote':leg.termsStatus!=='same'?'terms':delay&&
      (!valid(first?.date)||first.date<=item.baselineDate||first.date>=last.date)?'delay':delay&&entry?.status!=='ok'?'noQuote':delay&&entry.termsStatus!=='same'?'terms':'';
   if(why){causes[why]++;notFilled++;continue}
   const v=legReturn(delay?entry.targetPrice:leg.basePrice,leg.targetPrice,{...c,lots});
   if(!v){notFilled++;causes.price++;continue}
   group.push(v);legs.push(v);
  }
  if(legs.length)samples[item.signalDate<=cut?0:1].push({net:legs.reduce((n,v)=>n+v.net,0)/legs.length,gross:legs.reduce((n,v)=>n+v.gross,0)/legs.length});
 }
 const mean=group=>({n:group.length,net:group.length?group.reduce((s,r)=>s+r.net,0)/group.length:null,gross:group.length?group.reduce((s,r)=>s+r.gross,0)/group.length:null});
 const detail=arr=>{const order=arr.map(x=>x.net).sort((a,b)=>a-b),mid=Math.floor(order.length/2);
  return {...mean(arr),median:order.length?(order[mid]+order[Math.floor((order.length-1)/2)])/2:null}};
 return {sample:detail(sample),later:detail(later),events:samples.map(detail),causes,rejected,notFilled,ignored,lots};
}
export function bindCosts(rows,state,asOf){
 const form=document.getElementById('signal-costs'),out=document.getElementById('cost-result');
 if(!form||!out)return;
 for(const [k,v] of Object.entries(state.costs??{}))form.elements.namedItem(k).value=v;
 const panel=document.createElement('details'),heading=document.createElement('summary');
 heading.textContent=text('分期檢查與成交假設','Out-of-sample and fill checks');panel.append(heading);
 const input=(label,id,type,value)=>{
  const l=document.createElement('label'),n=document.createElement('input');n.type=type;n.id=id;n.value=value;
  l.append(label,n);panel.append(l);return n;
 };
 const limit=input(text('訓練截止日','Training through'),'cost-cut','date',Number.isFinite(Date.parse(asOf))?new Date(Date.parse(asOf)-14*86400000).toISOString().slice(0,10):'');
 const partial=input(text('每腿成交比例 %','Assumed fill %'),'cost-fill','number',100);partial.min='0';partial.max='100';
 const delay=input(text('延至基準後第一交易日，以該日觀察價試算','Enter at first subsequent observation'),'cost-delay','checkbox','yes');
 const stats=document.createElement('p');stats.setAttribute('role','status');panel.append(stats);out.after(panel);
 function render(){
  stats.textContent='';
  if(!form.checkValidity()){out.textContent=text('請檢查試算參數','Check the scenario inputs');return;}
  const c=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,Number(v)]));state.costs=c;
  const r=summarizeCosts(rows,state.horizon,c,asOf);
  const pct=v=>v===null?'—':v.toFixed(2)+'%';
  const report=holdout(rows,state.horizon,c,asOf,limit.value,partial.valueAsNumber,delay.checked);
  const show=x=>x.n+' · '+pct(x.gross)+' → '+pct(x.net)+text('（費後中位數 ',' (median net ')+pct(x.median)+')';
  stats.textContent=report?[
   text('僅採基準日開盤前已封存、無重疊的前瞻樣本。跨界事件排除。數字為腿數、平均毛報酬與平均淨報酬。','Forward, pre-open representative observations only. Cross-boundary events excluded. Counts and mean gross → net.'),
   text('訓練 ','Train ')+show(report.sample),text('樣本外 ','Holdout ')+show(report.later),
   text('每事件等權，事件內只平均有效腿。訓練 ','Equal events using available legs only. Train ')+show(report.events[0]),text('事件樣本外 ','Holdout events ')+show(report.events[1]),
   text('未成交腿數，零張／無報價／條款異動／延遲超期／無效價格 ','Excluded legs: zero lots / no quote / terms / delayed past end / invalid price ')+['zeroLots','noQuote','terms','delay','price'].map(k=>report.causes[k]).join(' / '),
   text('跨分界事件 ','Crossing cutoff ')+report.causes.split+text('，其餘排除事件 ', ' · Other excluded events ')+report.causes.invalid,
   text('每腿成交張數向下取整 ','Filled lots, rounded down ')+report.lots,text('不成交或無資料 ','Unfilled or missing ')+report.notFilled,
   text('排除事件 ','Excluded events ')+report.rejected,text('未屆期 ','Pending ')+report.ignored,
   text('單日觀察窗延後進場時無有效期間，未成交不計入報酬。','One-day windows have no room for delayed entry. Unfilled legs earn no modeled return.')
  ].join(' · '):text('請確認比例及截止日，截止日需早於資料日。','Check fill and choose a cutoff before the observation date.');
  out.textContent=[state.mode==='forward'?text('啟用後封存','Forward observations'):text('歷史重建','Retrospective'),(r.from??'—')+' – '+(r.to??'—'),text('有效腿數 ','Eligible legs ')+r.used+'/'+r.count,text('有效訊號日 ','Distinct signal dates ')+r.dates,text('無成交 ','No trade ')+r.untraded,text('待觀察事件 ','Pending events ')+r.pending,text('平均毛報酬 ','Mean gross ')+pct(r.gross),text('平均費後 ','Mean net ')+pct(r.net),text('雙倍滑價後 ','Double slippage ')+pct(r.stress),r.used<30||r.dates<10||r.used/r.count<0.7?text('樣本或涵蓋不足','Insufficient sample or coverage'):text('逐腿試算，非帳戶績效','Per-leg scenario only')].join('  ·  ');
 }
 panel.oninput=render;form.oninput=render;form.onsubmit=e=>e.preventDefault();render();
}
