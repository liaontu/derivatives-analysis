// European, cash-settled teaching examples with continuous carry. One valuation unit.
import {el,field,button,select,table,t,fmt} from './study-kit.mjs';
const between=(n,a,b)=>Number.isFinite(n)&&a<=n&&n<=b;
const integer=(n,a,b)=>Number.isInteger(n)&&between(n,a,b);
const pdf=x=>Math.exp(-x*x/2)/Math.sqrt(2*Math.PI);
function cdf(x){
 // Integrate from zero with a convergent power series; avoid large tail cancellation.
 if(Math.abs(x)>8)return x<0?0:1;
 let sum=x,part=x;
 for(let j=3;j<401;j+=2){
  part*=x*x/j;
  const next=sum+part;
  if(next===sum)break;
  sum=next;
 }
 return Math.min(1,Math.max(0,.5+sum*pdf(x)));
}
export function european({spot,days,rate,carry,strike,vol,kind}){
 if(!between(spot,1e-6,1e9)||!between(strike,1e-6,1e9)||!integer(days,0,3650)||
    !between(rate,-20,50)||!between(carry,-20,50)||!between(vol,.01,500)||!['C','P'].includes(kind))return null;
 const side=kind==='C'?1:-1;
 if(days===0)return {price:Math.max(0,side*(spot-strike)),delta:null,gamma:null,theta:null,vega:null,rho:null};
 const T=days/365,w=Math.sqrt(T),r=rate/100,q=carry/100,sigma=vol/100;
 const d1=(Math.log(spot/strike)+(r-q+sigma*sigma/2)*T)/(sigma*w),d2=d1-sigma*w;
 const a=Math.exp(-q*T),b=Math.exp(-r*T),u=side*cdf(side*d1),v=side*cdf(side*d2);
 const g=pdf(d1)*a;
 return {price:Math.max(0,spot*a*u-strike*b*v),delta:a*u,gamma:g/(spot*sigma*w),
  theta:(-spot*g*sigma/(2*w)+q*spot*a*u-r*strike*b*v)/365,vega:spot*w*g/100,rho:strike*T*b*v/100};
}
const greeks=['delta','gamma','theta','vega','rho'];
export function portfolio(inputs,legs){
 if(!Array.isArray(legs)||!legs.length||legs.length>4||!between(inputs.multiplier,.0001,1e5)||
    !between(inputs.cost,0,1e9))return null;
 const parts=[];
 for(const leg of legs){
  if(!leg||!integer(leg.size,-1000,1000)||!leg.size||!between(leg.premium,0,1e7))return null;
  const {strike,vol,kind}=leg;
  const opt=european({...inputs,strike,vol,kind});
  if(!opt)return null;
  const units=leg.size*inputs.multiplier;
  parts.push({mark:opt.price,net:(opt.price-leg.premium)*units,...Object.fromEntries(greeks.map(k=>[k,opt[k]===null?null:opt[k]*units]))});
 }
 const total=k=>parts.every(p=>Number.isFinite(p[k]))?parts.reduce((s,p)=>s+p[k],0):null;
 const net=total('net')-inputs.cost;
 if(!between(net,-Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER))return null;
 return {parts,net,...Object.fromEntries(greeks.map(k=>[k,total(k)]))};
}
export function stress(inputs,legs){
 if(!portfolio(inputs,legs))return null;
 const shifts=[-30,-20,-10,-5,0,5,10,20,30];
 return shifts.map(move=>{
  const spot=inputs.spot*(1+move/100);
  const outcome=(days,shock=0)=>portfolio({...inputs,days,spot},legs.map(l=>({...l,vol:l.vol+shock})))?.net??null;
  return {move,spot,mark:outcome(inputs.days),lower:outcome(inputs.days,-5),higher:outcome(inputs.days,5),
   after:outcome(Math.max(inputs.days-7,0)),expiry:outcome(0)};
 });
}
export function volatilityGrid(points){
 // Irregular grids keep real gaps. Do not interpolate or treat missing nodes as zero.
 if(!Array.isArray(points)||points.length<1||points.length>144)return null;
 const strikes=new Set(),terms=new Set(),cells=new Map();
 for(const row of points){
  if(!Array.isArray(row)||row.length!==3)return null;
  const [k,d,v]=row,key=k+'/'+d;
  if(!between(k,.0001,1e8)||!integer(d,1,3650)||!between(v,.01,500)||cells.has(key))return null;
  cells.set(key,v);strikes.add(k);terms.add(d);
 }
 if(strikes.size>12||terms.size>12)return null;
 const ks=[...strikes].sort((a,b)=>a-b),ds=[...terms].sort((a,b)=>a-b);
 const rows=ks.map(k=>ds.map(d=>cells.get(k+'/'+d)??null));
 const diff=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?b-a:null;
 return {ks,ds,rows,term:rows.map(row=>ds.length>1?diff(row[0],row.at(-1)):null),
  skew:ds.map((_,i)=>ks.length>1?diff(rows[0][i],rows.at(-1)[i]):null)};
}
function chart(rows){
 const values=rows.flatMap(r=>[r.mark,r.expiry]);
 if(!values.every(Number.isFinite))return null;
 const hi=Math.max(0,...values),lo=Math.min(0,...values),span=hi-lo||1;
 const y=v=>18+138*(hi-v)/span;
 const svg=(tag,props={})=>{
  const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(props))n.setAttribute(k,v);
  return n;
 };
 const figure=svg('svg',{viewBox:'0 0 480 195',width:'100%',role:'img',
  'aria-label':t('現值與到期損益，詳細金額見表格','Model and expiry P/L. Exact values follow in the table.')});
 const x=move=>240+move*7;
 function label(text,left,top){
  const n=svg('text',{x:left,y:top,fill:'#29485a','font-size':14,'text-anchor':'middle'});
  n.textContent=text;figure.append(n);
 }
 figure.append(svg('path',{d:'M30 '+y(0)+'H450 M240 10V164',stroke:'#94aab6',fill:'none','stroke-dasharray':'4 4'}));
 for(const [k,color] of [['mark','#006b61'],['expiry','#a34216']]){
  figure.append(svg('polyline',{points:rows.map(r=>[x(r.move),y(r[k])].join(',')).join(' '),stroke:color,
   'stroke-width':3,'stroke-dasharray':k==='expiry'?'6 4':'none',fill:'none'}));
  for(const r of rows){
   const p=svg('circle',{cx:x(r.move),cy:y(r[k]),r:3.5,fill:color}),title=svg('title');
   title.textContent=r.move+'% · '+fmt(r[k],4);p.append(title);figure.append(p);
  }
 }
 for(const v of [-30,-20,-10,0,10,20,30])label(v+'%',x(v),184);
 label('0',13,y(0)+4);
 return figure;
}
function heatmap(area){
 const box=el('details'),key=t('波動率熱圖、偏斜與期限差','Volatility map, skew and term spread');
 box.append(el('summary',key));
 const title=t('每行依序輸入履約價、到期天數、波動率百分比。限同標的、同時點、同類型。','One strike, days, volatility % per line. Use a single underlying, time and option type.');
 const input=el('textarea',null,{rows:7,'aria-label':title,'data-view-only':'',maxlength:5800,id:'iv-points'});
 input.value='90,30,28\n100,30,23\n110,30,22\n90,60,26\n100,60,22\n110,60,21\n90,90,24\n100,90,21\n110,90,20';
 const out=el('div');
 box.append(el('p',title),input,el('small',t('範例為虛構輸入。差值取兩端節點，單位為百分點。缺值不插補。','Fictional sample. Spreads use endpoints in percentage points. Missing cells stay blank.')),out);
 function render(){
  out.replaceChildren();
  const parts=input.value.trim().split(/\r?\n/).map(s=>s.split(/[,，\s]+/).map(x=>/^(?:\d+\.?\d*|\.\d+)$/.test(x)?Number(x):NaN));
  const grid=volatilityGrid(parts);
  if(!grid){out.append(el('p',t('請檢查重複節點、正數與整數天數。最多 12 個履約價 × 12 個期限。','Check duplicates, positive values and whole days. Maximum 12 strikes × 12 terms.'),{role:'alert'}));return}
  const {ds,ks,rows,skew,term}=grid,vs=parts.map(x=>x[2]),min=Math.min(...vs),range=Math.max(...vs)-min||1;
  const check=gridReview(grid);
  out.append(el('p',t('缺格 ','Missing ')+check.missing+t(' · 相鄰履約價差逾 15 點 ',' · Adjacent strike jumps >15 pp ')+check.jumps+t(' · 同履約價較長期總變異下降 ',' · Total variance decreases ')+check.decreases+(check.scale?t(' · 請核對是否混用小數與百分比',' · Check decimal vs percent units'):'')+t('。僅為核對提示，不更改原值。',' · Review flags only, inputs unchanged.')));
  const cell=v=>{
   if(v===null)return '—';
   const n=el('span',fmt(v,4)+'%');
   n.style.cssText='display:block;border-radius:4px;padding:4px 7px;color:#103c44;background:hsl(170 51% '+(96-28*(v-min)/range)+'%)';
   return n;
  };
  table(out,key,[t('履約價','Strike'),...ds.map(d=>d+t(' 天','d')),t('長 − 短','Long − short')],
   [...rows.map((r,i)=>[String(ks[i]),...r.map(cell),fmt(term[i],4)]),[t('高履約價 − 低履約價','High − low strike'),...skew.map(v=>fmt(v,4)),'—']]);
 }
 input.addEventListener('input',render);render();area.append(box);
}
export function renderLab(box){
 const h=el('div'),controls=el('div'),group=el('div'),result=el('div');
 box.append(h,controls,group,result);
 h.append(el('p',t('教學試算，預設為虛構數字。各腿使用相同標的、幣別與到期日。歐式選擇權採 Black–Scholes–Merton，固定年化波動率、連續複利與股息率。未納入提前履約、保證金與流動性限制。','Illustrative inputs. Use one underlying, currency and expiry. European Black–Scholes–Merton with constant annual volatility and continuous rates and yield. No early exercise, margin or liquidity model.')),
  el('small',t('僅手動保存的情境留在本機。使用虛構資料，與研究簿及模擬訂單分開。','Only saved examples persist on this device. Use fictional data. Separate from orders.')));
 const fields=(parent,spec,values,prefix)=>{
  const group=el('div');group.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,124px),1fr));gap:10px;margin:8px 0';
  parent.append(group);
  return Object.fromEntries(spec.map(([k,name,min,max,step='any'])=>[k,field(group,name,prefix+k,values[k],{type:'number',min,max,step,'data-view-only':''})]));
 };
 const initial={spot:100,days:30,rate:2,carry:0,multiplier:1,cost:0};
 const shared=fields(controls,[['spot',t('標的價格','Spot'),.0001,1e7],['days',t('天數','Days'),0,3650,1],['rate',t('年利率 %','Rate %'),-20,50],['carry',t('股息率 %','Yield %'),-20,50],['multiplier',t('每口乘數','Multiplier'),.0001,1e5],['cost',t('總成本另扣','Extra cost'),0,1e9]],initial,'opt-');
 const seed=[{strike:100,kind:'C',size:1,vol:23,premium:3},{strike:110,kind:'C',size:-1,vol:22,premium:1}];
 const legs=[];let serial=0;
 const add=button(t('新增一腿','Add leg'),()=>{append({...seed[0]});render()},{id:'opt-add'});
 const reset=button(t('重設範例','Reset example'),()=>{for(const k in shared)shared[k].value=initial[k];legs.splice(0);group.replaceChildren();seed.forEach(append);extra.zero();render()});
 controls.append(add,reset,el('p',t('口數填正數代表買入，負數代表賣出。權利金為每單位成本，組合損益僅扣一次額外總成本。','Use positive size for long, negative for short. Premium is per unit. Extra cost is subtracted once.')));
 function append(v){
  const id='leg'+(++serial)+'-',row=el('fieldset');row.style.cssText='border:1px solid #bcd3dd;border-radius:10px;padding:12px;margin:12px 0;min-inline-size:0';
  const legend=el('legend');row.append(legend);
  const kind=select(row,t('類型','Type'),id+'kind',[['C',t('買權','Call')],['P',t('賣權','Put')]],v.kind);kind.setAttribute('data-view-only','');
  const entry={legend,kind,nodes:fields(row,[['strike',t('履約價','Strike'),.0001,1e7],['size',t('口數 ±','Size ±'),-1000,1000,1],['vol',t('年化波動 %','Volatility %'),.01,500],['premium',t('權利金','Premium'),0,1e7]],v,id)};
  entry.remove=button(t('移除此腿','Remove leg'),()=>{legs.splice(legs.indexOf(entry),1);row.remove();render();add.focus()});
  const drawer=el('details'),toggle=el('summary',t('編輯參數','Edit inputs'));
  drawer.open=true;drawer.append(toggle,...Array.from(row.children).slice(1));row.append(drawer);entry.drawer=drawer;entry.toggle=toggle;
  legs.push(entry);row.append(entry.remove);group.append(row);
 }
 const values=group=>Object.fromEntries(Object.entries(group).map(([k,n])=>[k,n.validity.valid?n.valueAsNumber:NaN]));
 function render(){
  const a=values(shared),inputs=legs.map((l,i)=>{
   l.legend.textContent=t('第 ','Leg ')+(i+1)+t(' 腿','');l.remove.disabled=legs.length<=1;
   l.toggle.textContent=t('參數 ','Inputs ')+l.kind.value+' · '+l.nodes.strike.value+' × '+l.nodes.size.value;
   return {...values(l.nodes),kind:l.kind.value};
  });
  add.disabled=legs.length>=4;
  result.replaceChildren();
  extra.draw();
  const p=portfolio(a,inputs);
  if(!p){result.append(button(t('定位輸入錯誤','Find invalid input'),()=>{
   const bad=[...controls.querySelectorAll('input'),...group.querySelectorAll('input')].find(n=>!n.value||!n.validity.valid||n.id.endsWith('-size')&&!n.valueAsNumber);
   if(bad){const panel=bad.closest('details');if(panel)panel.open=true;bad.focus()}
  }));result.append(el('p',t('請確認輸入範圍。天數及口數需為整數，口數不可為零。','Check ranges. Use integer days and nonzero whole sizes.'),{role:'alert'}));return}
  const records=[...p.parts,p],stressRows=stress(a,inputs);
  const names=inputs.map((l,i)=>String(i+1)+' · '+l.kind+' '+l.strike);
  table(result,t('理論價與各腿風險','Model price and leg sensitivities'),['',t('單價','Unit'),t('損益','P/L'),'Delta','Gamma','Theta','Vega','Rho'],
   records.map((x,i)=>[names[i]||t('合計','Total'),fmt(x.mark,5),fmt(x.net,4),...greeks.map(k=>fmt(x[k],6))]));
  result.append(el('small',t('Delta、Gamma 以標的每單位變化計，Theta 每曆日，Vega 與 Rho 每 1 個百分點。到期只計內含價值。','Delta and Gamma use one spot unit. Theta per calendar day. Vega and Rho per percentage point. Intrinsic value only at expiry.')));
  boundaryDetails(result,a,inputs,p);
  const graph=chart(stressRows);
  if(graph)result.append(el('p',t('實線為當前試算，虛線為到期損益。橫軸為標的漲跌，連線只表示取樣點。','Solid line shows current P/L, dashed shows expiry. Horizontal axis is spot change. Lines connect samples only.')),graph);
  if(graph)cursor(graph,stressRows,result);
  table(result,t('組合損益壓力測試','Scenario P/L'),[t('漲跌','Move'),t('標的','Spot'),t('目前','Now'),t('波動 −5 點','Vol −5 pp'),t('波動 +5 點','Vol +5 pp'),t('7 天後或到期','7d or expiry'),t('到期','Expiry')],
    stressRows.map(r=>[r.move+'%',...[r.spot,r.mark,r.lower,r.higher,r.after,r.expiry].map(v=>fmt(v,4))]));
  result.append(el('small',t('各欄獨立變更假設，超出模型範圍留空。圖表區間未涵蓋全部風險。','Columns are independent. Out-of-range scenarios stay blank. The display is not a risk limit.')));
 }
 controls.addEventListener('input',render);group.addEventListener('input',render);
 const extra=extras(h,()=>({a:values(shared),legs:legs.map(l=>({...values(l.nodes),kind:l.kind.value}))}),(a,rows)=>{
  for(const k in shared)shared[k].value=a[k];legs.splice(0);group.replaceChildren();rows.forEach(append);render()
 });
 const guide=detailBox(h,t('練習 · 到期、成本與敏感度','Practice · Expiry, costs and sensitivities'));
 guide.append(el('p',t('按重設後將成本由 0 改成 1，確認合計只減 1。再把天數改為 0，觀察時間敏感度消失。情境使用假設價格，結算價不保證可以成交。','Reset and change cost from 0 to 1. Net falls by one. Set days to zero and inspect the undefined time sensitivity. Settlement is not an executable quote.')));
 seed.forEach(append);render();heatmap(box);
}

// Exact expiry envelope on nonnegative spot, separated from the nine chart samples.
export function envelope(a,legs){
 if(!portfolio(a,legs))return null;
 const points=[...new Set([0,...legs.map(l=>l.strike)])].sort((x,y)=>x-y);
 const at=s=>legs.reduce((sum,l)=>sum+(Math.max(0,(s-l.strike)*(l.kind==='C'?1:-1))-l.premium)*l.size*a.multiplier,-a.cost);
 const pnl=points.map(at),tail=legs.reduce((sum,l)=>sum+(l.kind==='C'?l.size:0),0)*a.multiplier;
 if(pnl.some(x=>!Number.isFinite(x)||Math.abs(x)>Number.MAX_SAFE_INTEGER))return null;
 const roots=[],intervals=[];
 for(let i=0;i<points.length;i++){
  const x=points[i],p=pnl[i],next=points[i+1]??Infinity;
  const slope=legs.reduce((sum,l)=>sum+(l.kind==='C'?(l.strike<=x?l.size:0):(x<l.strike?-l.size:0)),0)*a.multiplier;
  if(!slope){
   if(Math.abs(p)<1e-9){
    if(intervals.at(-1)?.[1]===x)intervals.at(-1)[1]=next;
    else intervals.push([x,next]);
   }
   continue;
  }
  const root=x-p/slope;
  if(Number.isFinite(root)&&root>=x-1e-9&&root<=next+1e-9&&!roots.some(v=>Math.abs(root-v)<1e-8))roots.push(Math.max(0,root));
 }
 return {points,pnl,tail,roots:roots.filter(v=>!intervals.some(([x,y])=>v>=x-1e-9&&v<=y+1e-9)),intervals,
  min:tail<0?-Infinity:Math.min(...pnl),max:tail>0?Infinity:Math.max(...pnl)};
}
export function combined(a,legs,{move,iv,days,rates}){
 if(!between(move,-99,500)||!between(iv,-100,100)||!integer(days,0,a.days)||!between(rates,-30,30))return null;
 return portfolio({...a,spot:a.spot*(1+move/100),days:a.days-days,rate:a.rate+rates},legs.map(x=>({...x,vol:x.vol+iv})));
}
export function gridReview(grid){
 let missing=0,jumps=0,decreases=0,low=false,high=false;
 grid.rows.forEach((row,i)=>row.forEach((v,j)=>{
  if(v===null){missing++;return}
  if(v<=1)low=true;if(v>=10)high=true;
  const left=row[j-1],above=grid.rows[i-1]?.[j];
  if(Number.isFinite(above)&&Math.abs(v-above)>15)jumps++;
  if(Number.isFinite(left)&&v*v*grid.ds[j]<left*left*grid.ds[j-1])decreases++;
 }));
 return {missing,jumps,decreases,scale:low&&high};
}
function detailBox(parent,title){
 const d=el('details');d.append(el('summary',title));parent.append(d);return d;
}
function cursor(graph,rows,parent){
 const fieldWrap=el('div'),label=t('圖表游標','Chart cursor');
 const slider=field(fieldWrap,label,'opt-cursor',4,{type:'range',min:0,max:rows.length-1,step:1,'data-view-only':''});
 const line=document.createElementNS('http://www.w3.org/2000/svg','line');
 for(const [k,v] of Object.entries({y1:10,y2:160,stroke:'#0e5654','stroke-width':2}))line.setAttribute(k,v);
 graph.append(line);
 const current=el('output',null,{'aria-live':'polite',for:'opt-cursor'});
 const show=()=>{
  const r=rows[Number(slider.value)],x=240+r.move*7;
  line.setAttribute('x1',x);line.setAttribute('x2',x);
  current.textContent=r.move+'% · '+t('標的 ','Spot ')+fmt(r.spot,4)+t(' · 目前 ',' · Model ')+fmt(r.mark,4)+t(' · 到期 ',' · Expiry ')+fmt(r.expiry,4);
  slider.setAttribute('aria-valuetext',current.textContent);
 };
 graph.addEventListener('click',e=>{
  const matrix=graph.getScreenCTM();if(!matrix)return;
  const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse());
  const dist=r=>Math.abs(240+r.move*7-p.x);
  slider.value=rows.reduce((best,r,i)=>dist(r)<dist(rows[best])?i:best,0);show();
 });
 slider.oninput=show;fieldWrap.append(current);parent.append(fieldWrap);show();
}
function boundaryDetails(result,a,legs,p){
 const bounds=envelope(a,legs);if(!bounds)return;
 const n=x=>x===Infinity?'+∞':x===-Infinity?'−∞':fmt(x,6);
 const breaks=[...bounds.roots.map(n),...bounds.intervals.map(pair=>pair.map(n).join(' – '))];
 result.append(el('p',t('到期損益兩平價 ','Expiry break-even ')+(breaks.join(' / ')||t('無','None'))+
   t(' · 最低損益 ',' · Minimum P/L ')+n(bounds.min)+t(' · 最高損益 ',' · Maximum P/L ')+n(bounds.max),{id:'opt-bounds',class:'box'}));
 result.append(el('small',t('含成本，標的價格假設非負。∞ 表示理論上無界，計入整個區間，非圖中極值。','Includes costs over all nonnegative prices. Infinity means unbounded, beyond chart limits.')));
 const d=detailBox(result,t('各履約價轉折與移除一腿後的差異','Expiry knots and removing one leg'));
 table(d,t('到期轉折','At expiry'),[t('標的','Spot'),t('損益','P/L')],bounds.points.map((x,i)=>[n(x),n(bounds.pnl[i])]));
 if(legs.length>1){
  d.append(el('small',t('移除後仍扣同一筆總成本，差額為移除後減原組合。','Same total cost. Change equals remaining model value minus original.')));
  table(d,t('排除一腿','Omit a leg'),[t('移除','Removed'),t('餘下損益','P/L'),t('變化','Change'),'Delta','Gamma','Theta','Vega','Rho'],legs.map((l,i)=>{
   const alt=portfolio(a,legs.filter((_,j)=>i!==j));
   return [String(i+1),n(alt?.net),n(alt?.net-p.net),...greeks.map(k=>n(alt?.[k]))];
  }));
 }
}
const riskKey='insight-lab-v2';
const noShock={move:0,iv:0,days:0,rates:0};
export function validPlan(s){
 return !!(s?.model==='BSM/365-v1'&&typeof s.name==='string'&&s.name.trim().length>0&&s.name.length<=40&&typeof s.created==='string'&&Number.isFinite(Date.parse(s.created))&&new Date(s.created).toISOString()===s.created&&
  s.inputs&&between(s.inputs.spot,.0001,1e7)&&Array.isArray(s.legs)&&s.legs.every(l=>between(l?.strike,.0001,1e7))&&portfolio(s.inputs,s.legs)&&(s.shock===undefined||s.shock&&typeof s.shock==='object'&&combined(s.inputs,s.legs,s.shock)));
}
function extras(host,read,restore){
 const block=detailBox(host,t('聯合情境、保存與對照','Combined shocks and local comparisons'));
 block.id='opt-lab-controls';
 const shocks=[['move',t('標的漲跌 %','Spot %'),-99,500],['iv',t('波動率變動（百分點）','IV change, pp'),-100,100],['days',t('經過天數','Days elapsed'),0,3650],['rates',t('利率變動（百分點）','Rate change, pp'),-30,30]];
 const grid=el('div');grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,144px),1fr));gap:10px';block.append(grid);
 const inputs=Object.fromEntries(shocks.map(([k,name,min,max])=>[k,field(grid,name,'shock-'+k,0,{type:'number',step:k==='days'?1:'any',min,max,'data-view-only':''})]));
 const summary=el('p',null,{role:'status',id:'shock-result'}),notes=el('p',null,{role:'status'}),list=el('div');
 const getShock=()=>Object.fromEntries(Object.entries(inputs).map(([k,n])=>[k,n.valueAsNumber]));
 block.append(summary);
 const name=field(block,t('本機情境名稱','Device preset name'),'opt-name','',{maxlength:40,'data-view-only':''});
 function getSaved(){
  const raw=JSON.parse(localStorage.getItem(riskKey)||'[]');
  if(!Array.isArray(raw)||raw.length>12)throw Error();
  return raw;
 }
 function write(items){localStorage.setItem(riskKey,JSON.stringify(items))}
 function draw(){
  const {a,legs}=read(),base=portfolio(a,legs),shock=base&&combined(a,legs,getShock());
  summary.textContent=shock?t('聯合損益 ','Combined P/L ')+fmt(shock.net,5)+t(' · 相對基準 ',' · Difference ')+fmt(shock.net-base.net,5):
    t('請核對各腿與情境，經過天數不可超過剩餘天數。','Check inputs and days elapsed. Stay within expiry.');
  list.replaceChildren();
  let arr;
  try{arr=getSaved()}catch{list.append(el('p',t('本機版本不符或無法讀取。原檔保留。','Storage or version unavailable. Existing data preserved.')));return}
  const invalid=arr.map((x,i)=>validPlan(x)?-1:i+1).filter(x=>x>0);
  if(invalid.length){
   const issue=el('div',null,{class:'box'});
   issue.append(el('p',t('暫時略過無法重算的組合，原檔保留。請核對模型、到期日與數值。編號 ','Some presets cannot be recomputed. Check model, expiry and values. Original retained. Rows ')+invalid.join(', ')),
   button(t('另存有效組合並隔離原檔','Recover valid presets and keep original'),()=>{
    try{
     if(!confirm(t('將備份原清單並只載入有效組合。','Back up the current list and keep only valid presets?')))return;
     const raw=getSaved();if(JSON.stringify(raw)!==JSON.stringify(arr))throw Error();
     localStorage.setItem(riskKey+'-recovery-'+Date.now(),JSON.stringify(raw));write(raw.filter(validPlan));draw();notes.textContent=t('已復原，原檔保留在此裝置。','Recovered. Original kept on this device.');name.focus()
    }catch{notes.textContent=t('清單已變動或空間不足。原檔保留。','Changed data or insufficient space. Original kept.')}
   }));
   list.append(issue);
  }
  for(const [i,item] of arr.entries()){
   if(!validPlan(item))continue;
   const box=el('div',null,{class:'box'}),old=portfolio(item.inputs,item.legs),test=combined(item.inputs,item.legs,item.shock||noShock);
   box.append(el('b',item.name),el('p',item.created.slice(0,16)+' UTC · '+item.model+' · '+fmt(old.net,4)+' → '+fmt(test?.net,4)),
    button(t('載入','Load'),()=>{for(const k in inputs)inputs[k].value=item.shock?.[k]??0;name.value=item.name;restore(item.inputs,item.legs)}),
    button(t('刪除','Delete'),()=>{
     try{const raw=getSaved();if(JSON.stringify(raw)!==JSON.stringify(arr))throw Error();if(!confirm(t('移除這個組合？','Remove this preset?')))return;write(raw.filter((_,j)=>j!==i));draw();name.focus()}catch{notes.textContent=t('無法刪除','Delete failed')}
    }));
   for(const action of box.querySelectorAll('button'))action.setAttribute('aria-label',action.textContent+' · '+item.name);
   list.append(box);
  }
 }
 const zero=()=>{for(const n of Object.values(inputs))n.value='0';draw()};
 grid.oninput=draw;
 block.append(button(t('歸零變動','Clear shocks'),zero),button(t('儲存此組合','Save setup'),()=>{
  const {a,legs}=read(),item={name:name.value.trim(),created:new Date().toISOString(),model:'BSM/365-v1',inputs:a,legs,shock:getShock()};
  if(!validPlan(item)||!combined(a,legs,item.shock)){notes.textContent=t('請填名稱並檢查假設。','Name and valid inputs required.');return}
  try{const arr=getSaved();if(arr.length>=12){notes.textContent=t('已達 12 組，請先移除一組。','Limit 12. Remove a setup first.');return}
   write([item,...arr]);notes.textContent=t('已存在本裝置。','Saved on this device.');draw()
  }catch{notes.textContent=t('儲存失敗，保留原檔。','Not saved. Prior data kept.')}
 },{id:'opt-save'}),notes,list);
 return {draw,zero};
}
