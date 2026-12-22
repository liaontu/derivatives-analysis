import {syncMarkets,resolveFinal,reactionDay,intervalVol,displayMoney} from './execution.mjs';
import {el,row,box,field,select,button,table,num,pct,stat,graph,read,save,csv,download,link,tr as t} from './studio-ui.mjs';
import {readJSON as load} from './release.mjs';
import {expiryOf,hv,interval} from './studio-model.mjs';
import {european} from './risk-lab.mjs';
import {models,quote,smile,dated,percentile,lagPairs,attributionDays,attribution,risk,exposures,tail,walk,margin,runBook,dateOK} from './quant.mjs';

const options=a=>a.map(v=>[String(v),String(v)]);
const f=(p,s,v,min=-1e10,max=1e10,step='any')=>field(p,s,v,{type:'number',min,max,step});
const val=n=>n.validity.valid&&n.value!==''?n.valueAsNumber:NaN;
const money=displayMoney;
export function controls(parent,list){
 const r=row(parent),fields={};
 for(const [k,label,v,min,max,step] of list)fields[k]=f(r,label,v,min,max,step);
 return ()=>Object.fromEntries(Object.entries(fields).map(([k,n])=>{
  if(!Number.isFinite(val(n)))throw Error(n.parentElement.firstChild.textContent);
  return [k,val(n)];
 }));
}
export function plot(p,h,body,name){
 table(p,h,body.slice(0,180));
 if(body.length>180)p.append(el('small',t('畫面列出前 180 筆，匯出可看全部。','First 180 shown. Export for all rows.')));
 if(body.length)button(p,t('下載明細','Download')+' · '+name,()=>csv(name,[h,...body]));
}
export function sheet(parent,title,text){
 const label=el('label',title),area=el('textarea',null,{rows:5,spellcheck:false,'aria-label':title});
 area.style.cssText='display:block;width:100%;min-height:112px;font:14px/1.6 monospace;white-space:pre;overflow:auto';
 area.value=text;label.append(area);parent.append(label);
 const file=field(row(parent),t('載入本機 CSV','Open local CSV'),'',{type:'file',accept:'.csv,.txt'});
 file.onchange=async()=>{const x=file.files[0];if(!x)return;
  if(x.size>500000){alert(t('檔案超過 500 KB','File exceeds 500 KB'));return}
  area.value=await x.text();area.dispatchEvent(new Event('input',{bubbles:true}));
 };
 button(parent,t('下載輸入範本','Download template'),()=>download('input.csv','text/csv;charset=UTF-8','\uFEFF'+text));return area;
}
export function runner(p,fn,name=t('重新計算','Calculate'),initial=true){
 const controls=row(p),out=el('div');p.append(out);let seq=0;
 const clear=()=>{seq++;out.replaceChildren(el('small',t('輸入已變更，請重新計算。','Inputs changed. Recalculate.')))};
 p.addEventListener('input',e=>{if(!out.contains(e.target))clear()});
 const run=async()=>{
  const n=++seq,slot=el('div');out.replaceChildren(el('p',t('計算中…','Working…'),{role:'status'}));
  try{await fn(slot);if(seq===n)out.replaceChildren(slot)}
  catch(e){if(seq===n)out.replaceChildren(el('p',t('請核對欄位、日期或來源。','Check input, date or data. ')+String(e.message).slice(0,95),{role:'alert',class:'rs-alert'}))}
 };
 button(controls,name,run,{class:'rs-primary'});if(initial)run();return run;
}
function pricing(p){
 const a=box(p,t('定價比較','Model comparison'),t('範例數值，可自行修改。連續股息率加借券成本作為持有收益率假設。單次現金股息由現價扣除折現值，二項樹提前履約時加回未除息部分。避免重複計入股息。','Illustrative inputs. Carry = yield + borrow. Deduct PV of one cash dividend. Do not double-count dividends.'));
 const side=select(row(a),t('方向','Right'),options(['C','P']));
 const args=controls(a,[['spot',t('現貨','Spot'),100,.001],['strike',t('履約','Strike'),100,.001],['future',t('期貨（Black-76）','Futures'),105,.001],['days',t('剩餘日','Days'),365,0,3650,1],['vol','IV %',20,0,300],['rate',t('利率 %','Rate %'),5,-20,50],['carry',t('股息率 %','Yield %'),0,0,50],['borrow',t('借券成本 %','Borrow %'),0,0,50],['dividend',t('現金股息','Cash dividend'),0,0],['exDay',t('幾日後除息','Ex-day offset'),0,0,3650,1]]);
 const detail=el('details');detail.append(el('summary',t('數值方法與 Heston 假設','Numerical settings & Heston')));a.append(detail);
 const sim=controls(detail,[['steps',t('樹步數','Tree steps'),200,10,800,1],['paths',t('路徑數','Paths'),5000,100,50000,1],['seed','Seed',173,1,4294967295,1],['kappa','κ',2,0,20],['longVol','√θ %',20,.1,200],['xi','ξ',.3,0,3],['rho','ρ',-.6,-1,1]]);
 runner(a,out=>{
  const x={...args(),...sim(),kind:side.value};if(x.dividend&&x.exDay<1)throw Error('ex-day');
  const m=models(x),grid=row(out);
  for(const [k,v] of [['Black–Scholes',m.bs],['Black-76',m.black],['American CRR',m.american],['Heston MC',m.heston]])stat(grid,k,num(v,5));
  plot(out,t(['模型','每單位價格','檢查項目','值'],['Model','Unit price','Check','Value']),[
   ['CRR European',m.tree,'CRR − BS',m.tree-m.bs],['CRR American',m.american,'N − N/2',m.american-m.coarse],
   ['GBM MC',m.mc,'± 1.96 SE',1.96*m.se],['Heston MC',m.heston,'± 1.96 SE',1.96*m.hse]
  ].map(([k,v,q,d])=>[k,num(v,6),q,num(d,6)]),'pricing');
  out.append(el('p',t('Black-76 採獨立期貨價。其餘模型採現貨。Heston 使用截斷歐拉離散，未自動校準，誤差帶只反映抽樣不確定性。','Black-76 uses the futures price. Heston uses full truncation Euler with uncalibrated inputs. Bands reflect sampling only.')+' MC steps '+m.steps));
  out.append(el('p',t('年率欄填 5 代表 5%，填 0.05 代表 0.05%。折現後現貨 ','Rates in percentage points. Prepaid spot ')+num(m.prepaid,6)+' · r='+x.rate/100+' · q='+(x.carry+x.borrow)/100+' · MC − BS '+num(m.mc-m.bs,6)));
  table(out,['CRR N','American','Δ vs finest','Δ vs previous','N exercise','Δ vs yield'],m.levels.map(([n,v],i)=>[n,num(v,6),num(v-m.american,6),i?num(v-m.levels[i-1][1],6):'—',m.boundaries[i].points.length,num(v-m.boundaries[i].yieldApprox,6)]));
  out.append(el('small',t('與最細步數的價差只反映離散化敏感度。以下按期間四分位比較各步數最近的可履約節點，無邊界留白。','Grid differences are not analytic errors. Nearest exercise boundaries at quarter times, no interpolation.')));
  table(out,['Step','25%','50%','75%'],m.boundaries.map(b=>[b.n,...[.25,.5,.75].map(f=>{
   const p=b.points.find(([d])=>Math.abs(d-x.days*f)<=x.days/(2*b.n)+1e-10);
   return p?num(p[1],4)+' @ '+num(p[0],2)+'d':'—';
  })]));
  const diag=el('details');out.append(diag);diag.append(el('summary',t('提前履約邊界與抽樣收斂','Exercise frontier and convergence')));
  diag.append(el('p',t('股息以現值扣除，另以相同預付現價的連續收益率比較。各時間步只列嚴格優於續持的邊界節點，買權取最低、賣權取最高股價。零波動與到期時不列邊界。','Escrowed dividend vs equivalent continuous yield. Lowest call or highest put exercise node, excluding ties. No frontier at expiry or zero volatility.')));
  plot(diag,['N','Day','Boundary'],m.boundaries.flatMap(r=>r.points.map(([d,v])=>[r.n,num(d,3),num(v,6)])),'boundary');
  graph(diag,m.convergence.map(r=>r[1]-m.bs),t('累積路徑估值減解析值','Cumulative MC minus analytic'));
  plot(diag,['Paths','GBM','SE','Heston','SE'],m.convergence.map(([n,...a])=>[n,...a.map(v=>num(v,6))]),'convergence');
  const multi=el('div');diag.append(multi);
  runner(multi,panel=>{
   const reports=[];
   for(const seed of [x.seed,x.seed%4294967295+1,(x.seed+1)%4294967295+1]){
    const start=performance.now(),q=models({...x,seed}),ms=performance.now()-start;
    for(const [count,mc,se,h,hse] of q.convergence.filter((v,i)=>i===4||i===9))
     reports.push([seed,count,num(mc,6),num(se,6),num(mc-q.bs,6),num(h,6),num(hse,6),count===x.paths?num(ms,2):'—']);
   }
   plot(panel,['Seed','Paths','GBM','SE','GBM − BS','Heston','SE','Full run ms'],reports,'seed-comparison');
  },t('比較三組種子與路徑數','Compare three seeds'),false);
  if(!m.converged)out.append(el('strong',t('步數比較尚未收斂，請調高步數並重新檢查。','Tree not converged. Increase steps.')));
  const labels=['delta','gamma','vega','theta','rho'];table(out,labels,[labels.map(k=>num(m.greeks[k],7))]);
  button(out,t('保存參數與結果','Export run'),()=>download('pricing.json','application/json',JSON.stringify({version:1,x,m})));
  link(out,t('下載 Python 定價驗算程式','Python cross-check'),'assets/model-audit.py.txt');
 });
 const c=box(p,t('調整前後契約核對','Contract adjustment'),t('輸入公告的新舊乘數與履約價，核對單口到期現金流。正式結算依交易所公告。','Confirm multipliers and strikes against the official notice. Illustrative cash settlement.'));
 const inputs=controls(c,[['k1',t('舊履約','Old K'),100,0],['k2',t('新履約','New K'),50,0],['m1',t('舊乘數','Old size'),100,1],['m2',t('新乘數','New size'),200,1],['s1',t('調整前結算價','Old settle'),110,0],['s2',t('調整後結算價','New settle'),55,0],['cash',t('現金補償','Adjustment'),0]]);
 const right=select(row(c),t('契約類型','Side'),options(['C','P']));
 runner(c,o=>{const x=inputs(),sign=right.value==='C'?1:-1,before=x.m1*Math.max(0,(x.s1-x.k1)*sign),after=x.m2*Math.max(0,(x.s2-x.k2)*sign)+x.cash;
  table(o,t(['調整前','調整後','差額'],['Before','After','Difference']),[[before,after,after-before].map(money)])});
}
function surface(parent,curves){
 const valid=curves.flatMap(c=>c.nodes.map(v=>v?.iv).filter(Number.isFinite));
 if(valid.length<3)return;
 const h=el('div');parent.append(h);
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 760 315');svg.setAttribute('role','img');svg.setAttribute('aria-label',t('IV 曲面，橫軸履約價，深度為到期天數，高度為 IV','IV surface by strike and expiry'));
 svg.style.cssText='width:100%;max-height:390px;display:block';h.append(svg);
 const tilt=f=>{svg.replaceChildren();const lo=Math.min(...valid),hi=Math.max(...valid);
  const pt=(x,i,v)=>[88+x*480/20+i*f,270-i*18-(v-lo)*145/Math.max(hi-lo,.001)];
  function add(tag,attrs,text){const n=document.createElementNS(ns,tag);for(const k in attrs)n.setAttribute(k,attrs[k]);if(text)n.textContent=text;svg.append(n);return n}
  for(let i=curves.length-1;i>=0;i--){
   const c=curves[i];add('text',{x:571+i*f,y:268-i*18,fill:'currentColor','font-size':14},c.label);
   c.nodes.forEach((q,j)=>{
    if(!q?.iv)return;
    const points=[pt(j,i,q.iv)];
    if(c.nodes[j+1]?.iv){
     points.push(pt(j+1,i,c.nodes[j+1].iv));
     const next=curves[i+1]?.nodes;
     if(next?.[j+1]?.iv&&next[j]?.iv)points.push(pt(j+1,i+1,next[j+1].iv),pt(j,i+1,next[j].iv));
     add('polygon',{points:points.map(p=>p.join(',')).join(' '),fill:'hsl('+(178+70*(q.iv-lo)/Math.max(.001,hi-lo))+' 45% 48% / .63)',stroke:'#408799','stroke-width':1.4});
    }
    const dot=add('circle',{cx:points[0][0],cy:points[0][1],r:3,fill:'currentColor'});
    const title=document.createElementNS(ns,'title');title.textContent=c.label+' · K '+q.strike+' · '+pct(q.iv);dot.append(title);
   });
  }
  add('text',{x:18,y:25,fill:'currentColor'},'IV '+pct(lo)+' – '+pct(hi));
  for(const j of [0,5,10,15,20])add('text',{x:70+24*j,y:302,fill:'currentColor'},String(curves[0].strikes[j]??''));
 };
 const slider=field(row(h),t('旋轉視角','View angle'),15,{type:'range',min:-9,max:20,step:1});slider.oninput=()=>tilt(+slider.value);tilt(15);
}
async function volatility(p){
 const [book,ctx,pm]=await Promise.all([load('options'),load('research-context'),load('paper-market').catch(()=>null)]);
 const a=box(p,t('TXO 報價曲面','TXO volatility surface')+' · '+book.date,t('使用一般盤月契約。雙邊中價排除缺邊、倒掛及價差超過中價 50% 的報價。成交價與掛單可能不同步。缺口不外推。','Monthly regular session. Exclude crossed, missing and >50% spreads from mids. Quotes may be asynchronous. No extrapolation.'));
 const line=row(a),side=select(line,t('方向','Right'),options(['C','P'])),basis=select(line,t('估值依據','Source'),[['mid',t('雙邊中價','Mid')],['last',t('有量成交','Last')],['settlement',t('結算','Settlement')]]);
 const args=controls(a,[['spot','TAIEX',ctx.spot?.rows[book.date]??'',.01],['rate',t('年利率 %','Rate %'),2,-10,40],['carry',t('股息率 %','Yield %'),0,0,40]]);
 const monthly=book.rows.filter(r=>r.date===book.date&&r.contract==='TXO'&&r.session==='一般'&&/^\d{6}$/.test(r.month)&&r.cp);
 const months=[...new Set(monthly.map(r=>r.month))].sort().slice(0,7);
 const dates=el('details');dates.append(el('summary',t('確認到期日，* 為第三週三估計','Verify expiry, * estimated third Wednesday')));a.append(dates);
 const bar=row(dates),calendar=months.map(month=>{const e=expiryOf(book.date,month,pm?.sessions);return field(bar,month+(e.source==='paper'?'':' *'),e.expiry,{type:'date'})});
 runner(a,o=>{
  const x=args(),all=[],curves=[];
  const strikes=[...new Set(monthly.map(q=>q.strike))].sort((a,b)=>Math.abs(a-x.spot)-Math.abs(b-x.spot)).slice(0,21).sort((a,b)=>a-b);
  const summary=months.map((month,i)=>{
   const data=monthly.filter(r=>r.month===month&&r.cp===side.value).map(r=>[r.strike,r.cp,r.last,r.volume,r.oi,r.price,r.bid,r.ask]);
   const pts=smile(data,book.date,calendar[i].value,x.spot,x.rate,x.carry,basis.value);
   all.push(...pts.map(v=>({...v,month})));const valid=pts.filter(v=>v.iv!=null);
   curves.push({label:month,strikes,nodes:strikes.map(k=>pts.find(q=>q.strike===k))});
   const near=valid.sort((a,b)=>Math.abs(a.strike-x.spot)-Math.abs(b.strike-x.spot))[0];
   return [month,calendar[i].value,valid.length+'/'+data.length,near?.strike,pct(near?.iv),pts.filter(q=>q.q.issue.length).length];
  });
  surface(o,curves);
  const labels={
   'missing-side':t('缺有效買價或賣價','Missing bid or ask'),crossed:t('買賣倒掛','Crossed quotes'),
   wide:t('價差超過中價 50%','Spread over 50%'),'no-trade':t('缺有效成交量或成交價','No valid trade'),
   'no-settlement':t('缺結算價','Missing settlement'),'invalid-input':t('輸入待查','Invalid inputs'),
   'at-or-below-range':t('價格低於或等於模型下界','At or below model range'),
   'at-or-above-range':t('價格高於或等於模型上界','At or above model range'),unresolved:t('其他未解','Unresolved')
  };
  const counts=new Map();
  for(const {q} of all)if(q.rejection)counts.set(q.rejection.reason,(counts.get(q.rejection.reason)||0)+1);
  if(counts.size){
   o.append(el('p',t('未解原因','Unresolved')+' · '+[...counts].map(([k,n])=>labels[k]+' '+n).join(' / ')));
   o.append(el('small',t('上下界是以現有參數及波動率 0.01% 與 500% 算出的價格。邊界值不反推 IV，未解資料維持空白。',
    'Bounds use the selected inputs and volatilities of 0.01% and 500%. Endpoints are excluded. Missing IVs stay blank.')));
  }
  const point=select(row(o),t('查詢曲面報價','Inspect a quote'),all.map((v,i)=>[String(i),v.month+' · '+v.kind+' '+v.strike+' · '+pct(v.iv)]));
  const inspect=el('p',null,{'aria-live':'polite','data-iv-quote':''});o.append(inspect);
  point.onchange=()=>{
   const v=all[+point.value],issue=v?.q.rejection;
   inspect.textContent=v?['TXO',book.date,v.month,v.kind,v.strike,v.expiry,basis.value,v.price??'—',
    issue?labels[issue.reason]:pct(v.iv),v.q.issue.join(', ')].filter(x=>x!=='').join(' · '):'—';
  };point.onchange();
  table(o,t(['期別','到期','可用','最近價平','IV','待核對'],['Month','Expiry','Valid','Near ATM','IV','Flagged']),summary);
  // The quote picker uses positions in all. Sort a separate view for the export.
  plot(o,['Date','TXO','Side','Basis','Expiry','K','Bid / ask mid','Last','IV','Flags','Input','IV exclusion','Price at 0.01%','Price at 500%'],
   [...all].sort((a,b)=>Math.abs(a.strike-x.spot)-Math.abs(b.strike-x.spot)).map(q=>[book.date,q.month,q.kind,basis.value,q.expiry,q.strike,
    num(q.q.mid),num(q.q.last),pct(q.iv),q.q.issue.join(', '),q.price??'',q.q.rejection?.reason??'',q.q.rejection?.lower??'',q.q.rejection?.upper??'']),'IV-surface');
 });
}

async function replay(p){
 const [index,ctx,refs]=await Promise.all([load('option-history'),load('research-context'),load('market-completion').then(v=>load(v.references.path.replace(/\.json$/,''))).catch(()=>null)]);
 const a=box(p,t('逐日鏈與樣本外檢驗','Chain replay & walk-forward'),t('只使用截至所選日期的收盤紀錄。日盤 TXO，單一合約動能，下一交易日收盤模擬買進。成交量上限為日量乘參與率，缺價不成交，期末持倉不計入已實現損益。','Only closes up to the selected date. TXO long momentum, next close, volume-capped fills, no synthetic exits.'));
 const r=row(a),month=select(r,t('期別','Month'),options(index.contracts.TXO.map(q=>q.month).filter(s=>/^\d{6}$/.test(s)).sort().reverse()),index.dates.at(-1).slice(0,7).replace('-',''));
 const holder=el('div');a.append(holder);let seq=0;
 async function refresh(){
  const id=++seq;holder.replaceChildren();
  const data=await load('option-history/TXO/'+month.value);if(seq!==id)return;
  const dates=Object.keys(data.days).sort(),sessions=index.dates.filter(d=>d>=dates[0]&&d<=dates.at(-1));
  const form=box(holder,month.value),line=row(form),cut=select(line,t('回放至','As of'),options(dates.slice().reverse()));
  const listDate=field(line,t('查核掛牌日（選填）','Verified listing date'),'',{type:'date'});
  const side=select(line,t('方向','Right'),options(['C','P'])),strike=select(line,t('履約價','Strike'),[]);
  const keys=()=>{
   const counts=new Map();
   for(const day of dates)if(day<=cut.value)for(const b of data.days[day]){
    if(b[1]===side.value&&b[3]>=50&&b[2]>0)counts.set(b[0],(counts.get(b[0])||0)+1);
   }
   const rows=data.days[cut.value].filter(b=>b[1]===side.value).sort((a,b)=>(counts.get(b[0])??0)-(counts.get(a[0])??0));
   strike.replaceChildren(...rows.map(b=>new Option(b[0]+' · '+(counts.get(b[0])??0),b[0])));
  };
  form.append(el('small',t('履約價依截至回放日的有價且日量至少 50 口天數排序。事後選約有偏差，請在驗證前固定契約。到期當日收盤不代替正式結算。','Strikes ranked by days with price and ≥50 volume through cutoff. Ex-post selection bias applies. Last trade is not final settlement.')));
  cut.onchange=side.onchange=keys;keys();
  const official=()=>resolveFinal(refs?.settlements||[],month.value,cut.value);
  const mode=select(line,t('成交依據','Execution'),[['strict',t('雙邊報價','Bid/ask')],['last',t('缺邊時允許最後成交價（假設）','Allow last if missing side')]]);
  const expiry=field(line,t('到期日（估計，請核對）','Expiry (estimate)'),official()?.date||expiryOf('',month.value).expiry,{type:'date'});
  cut.onchange=()=>{keys();expiry.value=official()?.date||expiryOf('',month.value).expiry};
  const clock=field(line,t('公告時間（台北）','Time Asia/Taipei'),'13:30',{type:'time'});
  const ev=field(line,t('財報或法說日期','Event date'),'',{type:'date'});
  const params=controls(form,[['look',t('回看','Lookback'),2,1,60,1],['threshold',t('漲幅門檻 %','Trigger %'),5,0],['hold',t('持有日','Hold'),2,1,60,1],['qty',t('口數','Size'),2,1,10000,1],['participation',t('參與率 %','Participation %'),2,.001,100],['slip',t('滑價點','Slip'),1,0],['fee',t('單邊總費稅／口','Cost per side'),25,0],['mult',t('乘數','Unit'),50,.01],['cash',t('本金','Cash'),1000000,1],['train',t('訓練日','Train'),30,10,240,1],['test',t('測試日','Test'),10,4,90,1],['embargo',t('隔離日數','Gap sessions'),0,0,365,1]]);
  runner(form,o=>{
   const x={...params(),allowLast:mode.value==='last',cutoff:cut.value},k=+strike.value,cp=side.value;
   if(!dateOK(expiry.value)||!k)throw Error('expiry / strike');
   const ds=sessions.filter(d=>d<=cut.value&&d<=expiry.value);
   const spots=ctx.spot?.rows??{},last=data.days[cut.value];
   if(listDate.value&&listDate.value>ds[0])throw Error('掛牌日與封存衝突 / listing conflict');
   const calendar=index.dates.filter(d=>d<=cut.value&&d>=month.value.slice(0,4)-1+'-01-01');
   const absent=calendar.filter(d=>!data.days[d]);
   o.append(el('p',t('封存首見非掛牌日。當期缺報 ','First archive is not listing. Missing ')+absent.filter(d=>d>=(listDate.value||ds[0])).length));
   if(absent.length)plot(o,['Date','Archive'],absent.map(d=>[d,listDate.value&&d<listDate.value?t('未掛牌','Not listed'):d<(listDate.value||ds[0])?t('未確認','Unknown'):t('缺報','Missing')]),'archive');
   const quotes=last.map(b=>{const q=quote(b,cut.value);return [b[0],b[1],q.last,q.settlement,b[6],b[7],b[3],b[4],q.issue.join(' ')]});
   const stamp=official(),verified=stamp&&stamp.date===expiry.value;
   o.append(el('p',verified?t('公告結算指數 ','Reported settlement ')+stamp.price:t('截至所選日期無相符公告，到期未結算將保留持倉。','No matching final. Expired positions stay open.')));
   const history=ds.map(d=>{
    const b=data.days[d]?.find(b=>b[0]===k&&b[1]===cp);
    const set=data.days[d]?.filter(b=>b[1]===cp&&Math.abs(b[0]-spots[d])<spots[d]*.12)||[];
    const line=smile(set,d,expiry.value,spots[d],2,0,'settlement').filter(v=>v.iv);
    const near=ratio=>line.filter(v=>Math.abs(v.strike/spots[d]-ratio)<.012).sort((a,b)=>Math.abs(a.strike-spots[d]*ratio)-Math.abs(b.strike-spots[d]*ratio))[0]?.iv;
    const low=near(.95),high=near(1.05),iv=near(1),idx=index.dates.indexOf(d);
    const win=index.dates.slice(Math.max(0,idx-20),idx+1);const realized=win.length===21&&win.every(d=>spots[d]>0)?hv(win.map(t=>spots[t])):null;
    return {date:d,expiry:d===expiry.value,settlement:verified&&d===stamp.date?Math.max(0,(cp==='C'?1:-1)*(stamp.price-k)):null,bid:b?.[6],ask:b?.[7],price:b?.[2],volume:b?.[3],iv,low,high,realized,skew:high!=null&&low!=null?high-low:null,spread:iv!=null&&realized!=null?iv-realized:null};
   });
   const ranks=percentile(history.map(d=>d.iv)),bar=row(o);
   stat(bar,'ATM IV',pct(history.at(-1)?.iv),ds.at(-1));stat(bar,'IV Rank',pct(ranks.rank));stat(bar,'IV Percentile',pct(ranks.percent));stat(bar,'IV − HV20',pct(history.at(-1)?.spread));
   o.append(el('p',t('同到期別，取 K/S 95%、100%、105% 附近 1.2 百分點內的最近結算價，利率 2%、股息 0。缺同日指數則留白。','Nearest K/S within 1.2pp of 95/100/105%, settlement, 2% rate and zero yield. Missing data left blank.')));
   graph(o,history.map(d=>d.skew),'IV 105 − IV 95');
   if(ev.value){
    const i=history.findIndex(q=>q.date===reactionDay(ds,ev.value,clock.value));
    o.append(el('p',t('採台指選擇權 IV，13:30 起事件順延至次一觀察日。非個股波動率。','Index IV only. Events from 13:30 roll forward.')));
    const event=box(o,t('事件前後（首個同日或後續交易日）','Event window (next available session)'));
    if(i>0&&ev.value>=ds[0])table(event,['Date','IV','HV20','IV − HV','Δ IV (pp)'],history.slice(Math.max(0,i-3),i+4).map(d=>[d.date,pct(d.iv),pct(d.realized),pct(d.spread),d.iv&&history[i-1].iv?num(d.iv-history[i-1].iv):'—']));
    else event.append(el('p',t('缺少事件前後資料','Insufficient event window')));
   }
   const b=box(o,t('部分成交與滾動驗證','Partial fills & rolling evaluation'));
   if(index.missingDates?.some(d=>typeof d!=='string'||d>=ds[0]&&d<=x.cutoff))b.append(el('p',t('交易日缺期，暫停回測。','Missing dates. Backtest disabled.')));
   else{
    const variants=[0,.5,1,2].map(m=>runBook(history,{...x,slip:x.slip*m}));
    table(b,t(['滑價倍數','平倉','部分成交','未平倉','缺報日','已實現','最大回撤'],['Slip ×','Trades','Partial','Open','Gaps','Realized','Drawdown']),variants.map((s,i)=>[[0,.5,1,2][i],s.exits,s.partial,s.position,s.missing,s.exits?money(s.profit):'—',s.exits?money(s.maxLoss):'—']));
    b.append(el('p',t('每輪依訓練期已平倉淨利選 0、半倍、一倍或兩倍門檻。測試期獨立起算，未平倉或無交易不填寫績效。','Train on closed P/L across 0, 0.5, 1 and 2× thresholds. Independent test folds. Suppress open or empty results.')));
    const folds=walk(history,x,x.train,x.test);
    b.append(el('p',t('各窗獨立起算，重疊或重複日期拒算，期末未平不延續。隔離日數 ','Independent folds. Duplicate dates rejected. Open positions excluded. Gap ')+x.embargo));
    if(folds.length)plot(b,['Train end','Gap','Test start','Prior test overlaps','Closed','Unresolved'],folds.map((v,i)=>[v[1],x.embargo,v[2],i&&folds[i-1][3]>=v[2]?'yes':'no',v[6]??'—',v[7]??'—']),'walk-boundaries');
    if(!folds.length)b.append(el('p',t('期間不足，沒有完整的驗證窗。','No complete folds.')));
    else plot(b,['Train','End','Test','End','%','Fit','N','Open','Test P/L','Status'],folds.map(r=>[...r,r[4]==null?t('訓練無可用策略','No fit'):r[7]?t('未平','Open'):r[6]?t('已結清','Closed'):t('無成交','No trades')]),'walk');
    const details=el('div');b.append(details);
    const compare=[],windows=[];
    for(const pair of new Set([x.train+'/'+x.test,'10/4','15/5','20/10','40/10']))for(const f of [0,.5,1,2]){
     const [train,test]=pair.split('/').map(Number),folds=walk(history,{...x,slip:f*x.slip},train,test);
     const profits=folds.filter(r=>Number.isFinite(r[8])).map(r=>r[8]);
     windows.push([pair,f,folds.length,profits.length,profits.length?money(profits.reduce((a,b)=>a+b,0)/profits.length):'—',folds.length?'':'short window']);
     for(const r of folds)compare.push([pair,f,...r,r[4]==null?'no fit':r[7]?'open':r[6]?'closed':'no fill']);
    }
    table(b,['Train/test','Slip ×','Folds','Closed','Mean P/L','Check'],windows);
    if(compare.length)plot(b,['Window','Slip ×','Train','End','Test','End','Threshold','Fit','N','Open','P/L','Status'],compare,'walk-cost');
    const show=s=>{details.replaceChildren();plot(details,['Date','Side','Qty','Fill','Cash'],s.ledger.map(r=>[...r.slice(0,4),money(r[4])]),'fills');plot(details,['Date','Quality','Held'],s.checks,'rejections')};
    [0,.5,1,2].forEach((m,i)=>button(b,t('查看滑價 ','Inspect slip ')+m+'×',()=>show(variants[i])));show(variants[2]);
    button(b,t('匯出 Python 重現檔','Export Python input'),()=>download('replay.json','application/json',JSON.stringify({version:2,month:month.value,k,cp,x,history,ledger:variants[2].ledger})));
    link(b,t('Python 驗算程式','Python verification'),'assets/replay.py.txt');
   }
   plot(o,['Date','K/S 95','ATM','K/S 105','Skew','HV20'],history.map(d=>[d.date,...[d.low,d.iv,d.high,d.skew,d.realized].map(pct)]).reverse(),'skew');
   const series=ds.map(d=>[d,spots[d]]),n=history.filter(d=>Number.isFinite(d.iv)).length;
   o.append(el('p','N = '+n+t(' · 百分位含同值，短樣本請審慎解讀。以下為事後觀察，不進入回放。',' · Percentile includes ties. Ex-post only.')));
   plot(o,['Date','DTE','IV','RV → expiry','IV − RV'],history.slice().reverse().map(d=>{const rv=intervalVol(series,d.date,expiry.value);return [d.date,interval(d.date,expiry.value),pct(d.iv),rv==null?t('待觀察／缺值','Pending'):pct(rv),d.iv!=null&&rv!=null?pct(d.iv-rv):'—']}),'matched-rv');
   plot(o,['K','Side','Last','Settle','Bid','Ask','Volume','OI','Flags'],quotes,'TXO-'+cut.value);
  });
 }
 month.onchange=()=>refresh().catch(()=>holder.replaceChildren(el('p',t('無法核對該期資料','Series unavailable'))));await refresh();
}
function versions(p){
 const plans=read('insight-plans-v2',[]),a=box(p,t('部位版本與損益歸因','Saved sets & attribution'),t('在「組合壓力」保存不同時間的設定，選取兩版分別重估。分解項以開倉模型 Greeks 估計，殘差保留非線性和交互效果。','Save versions in Portfolio first. Revalue each under the same shocks. Residual includes interaction and higher-order effects.'));
 if(plans.length){
  const names=plans.map(x=>[x.id,x.name+' · '+x.at.slice(0,19)+' UTC']),line=row(a),one=select(line,'A',names),two=select(line,'B',names,names[1]?.[0]);
  const args=controls(a,[['move',t('股價 %','Spot %'),2,-99,500],['iv',t('IV 百分點','IV pp'),2,-99,300],['elapsed',t('經過日','Days'),1,0,3650,1]]);
  runner(a,o=>{
   const x=args(),selected=[one,two].map(s=>plans.find(v=>v.id===s.value));
   const [v,w]=selected.map(q=>attribution(q,x.move,x.iv,x.elapsed));
   const rows=Object.keys(v).map(k=>[k,money(v[k]),money(w[k]),money(w[k]-v[k])]);
   plot(o,['P/L','A','B','B − A'],rows,'attribution');
   const detail=el('details');o.append(detail);detail.append(el('summary',t('每日各腿歸因與費用','Daily attribution per leg')));
   detail.append(el('p',t('情境依日線性移動價格及 IV，首日計入開倉價差和進場成本，末日計出場成本。逐日重估後，各因子分配可能有別於一次估計。','Illustrative linear spot and IV path. Entry costs on day zero and exit costs once. Daily revaluation redistributes factors.')));
   const fields=['opening','delta','gamma','theta','vega','residual','cost','net'];
   const legDays=selected.map(q=>attributionDays(q,x.move,x.iv,x.elapsed));
   const checks=legDays.flatMap((legs,i)=>{
    const totals=new Map();
    for(const leg of legs){
     const v=totals.get(leg.day)||{net:0,residual:0,explain:0};
     v.net+=leg.net;v.residual+=leg.residual;v.explain+=leg.opening+leg.delta+leg.gamma+leg.theta+leg.vega-leg.cost;
     totals.set(leg.day,v);
    }
    return [...totals].map(([d,v])=>[['A','B'][i],d,v.net,v.explain,v.residual,v.net-v.explain-v.residual]);
   }).sort((a,b)=>Math.abs(b[4])-Math.abs(a[4]));
   const ranked=checks.slice().sort((a,b)=>Math.abs(b[4])-Math.abs(a[4]));
   const choose=select(row(detail),t('依組合殘差絕對值排序','Largest group residuals'),ranked.map(([k,d,,,v])=>[k+'/'+d,k+' · '+d+' · '+money(v)]));
   const trace=el('div');detail.append(trace);
   const show=()=>{
    const [k,d]=choose.value.split('/'),i=k==='A'?0:1,q=selected[i];trace.replaceChildren();
    const parts=legDays[i].filter(r=>r.day===+d);
    table(trace,['Leg','Entry','Spot','IV','DTE','Fees','Residual','Net'],parts.map(r=>{
     const z={...q.settings,...q.draft[r.leg-1]},f=x.elapsed?r.day/x.elapsed:1;
     return [r.leg,z.premium,z.spot*(1+x.move*f/100),z.vol+x.iv*f,z.days-r.day,r.cost,r.residual,r.net].map(money);
    }));
    trace.append(el('p',q.name+' · '+q.at+' · '+t('為情境日序，價格及費用採儲存假設。','Scenario days, saved price and cost inputs.')));
   };
   choose.onchange=show;show();
   plot(detail,['Plan','Day','Repriced','Explained','Residual','Balance error'],checks.map(([s,d,...r])=>[s,d,...r.map(v=>num(v,7))]),'residual-ranking');
   plot(detail,['Plan','Day','Leg',...fields],legDays.flatMap((legs,i)=>legs.map(v=>[['A','B'][i],v.day,v.leg,...fields.map(k=>money(v[k]))])),'daily-attribution');
   table(o,['Version','Source','Spot','C/P','K','Qty','Days','IV'],selected.flatMap((q,i)=>q.draft.map(l=>[['A','B'][i],q.sourceDay,q.settings.spot,l.kind,l.strike,l.qty,l.days,l.vol])));
  });
 }
 const m=box(p,t('期貨保證金壓力測試','Futures collateral'),t('輸入適用的每口原始及維持保證金。以單一部位收盤結算，低於維持額時計算補回原始額的缺口。','Illustrative single position. Enter your applicable initial and maintenance requirements.'));
 const v=controls(m,[['qty',t('口數 ±','Lots ±'),1],['entry',t('進場','Entry'),20000],['close',t('結算','Settle'),19000],['mult',t('乘數','Multiplier'),50],['balance',t('起始權益','Equity'),120000],['initial',t('原始／口','Initial'),110000],['maint',t('維持／口','Maintenance'),90000],['fee',t('費稅','Costs'),100]]);
 runner(m,o=>{const r=margin(v());table(o,t(['結算權益','原始需求','補繳缺口'],['Equity','Initial','Call']),[[r.equity,r.required,r.shortfall].map(money)])});
 const e=box(p,t('權證與選擇權等效曝險','Delta equivalents'),t('同一標的，每張 1,000 單位。以使用者輸入的每單位 Delta 計算，正負方向分開。','Same underlying. Enter per-unit delta before ratio. 1,000 units per warrant lot.'));
 const z=controls(e,[['lots',t('權證張數','Warrant lots'),10],['delta','Δ W',.45,-1,1],['ratio',t('行使比例','Ratio'),.1,.000001],['option','Δ O',.5,-1,1],['size',t('每口單位','Units'),1000,1]]);
 runner(e,o=>{const x=z(),units=x.lots*x.delta*1000*x.ratio,each=x.option*x.size,contracts=each?units/each:null,whole=each?Math.sign(contracts)*Math.round(Math.abs(contracts)):null;
  table(o,['Δ W','Δ O',t('等效口數','Contracts'),t('整口','Whole'),t('剩餘 Δ','Residual Δ')],[[num(units),num(each),num(contracts,5),num(whole),each?num(units-whole*each):'—']])});
}

function enterprise(p){
 const a=box(p,t('亞洲衍生商品與企業風險實驗室','Corporate risk lab'),t('範例可替換。資料只在此分頁運算，切換工具前請先下載。採簡單 UTF-8 CSV，首列欄名固定，不使用引號或千位逗號。','Replace the example. Session memory only. Download before switching tools. Simple UTF-8 CSV without quotes or thousands separators.'));
 a.append(el('p',t('income 收入、expense 支出、commodity 採購、loan 借款、equity 股票、option 選擇權。units × price 為原幣金額，fx 為每單位原幣換算本位幣。rate 為年息百分比，選擇權則填每單位 Vega。股價壓力按部位市值比例估算，選擇權另加 Vega 近似。','Income, expense, commodity purchases, loan, equity, option. Units × price in original currency. FX in base per unit. Rate in % or per-unit option vega. Market shock is proportional to position value plus option vega.')));
 const positions=sheet(a,t('營運與部位','Operating book'),'type,asset,currency,units,price,fx,rate\nincome,sales,USD,1,100000,32,0\nexpense,payroll,TWD,1,600000,1,0\ncommodity,copper,USD,5,9000,32,0\nloan,credit,TWD,1,2000000,1,2\nequity,stock,JPY,100,3200,0.21,0\noption,call,TWD,50,300,1,15');
 const bar=row(a),base=field(bar,t('本位幣','Base currency'),'TWD',{maxlength:3}),individual=field(bar,t('各幣變動 %（可留空）','FX overrides %'),'',{placeholder:'USD=-5,JPY=3'});
 const inputs=controls(a,[['fx',t('外幣 %','FX %'),-5,-100,500],['raw',t('原物料 %','Commodity %'),10,-100,500],['stock',t('市值 %','Market %'),-10,-100,500],['vol',t('IV 百分點','IV pp'),3,-100,500],['bp',t('利率變化 bp','Rates bp'),100,-2000,5000],['days',t('融資天數','Loan days'),90,1,3650,1],['hedge',t('避險 %','Hedge %'),40,0,100],['fee',t('避險成本 bp','Cost bp'),10,0,5000],['limit',t('損失限額','Loss limit'),100000,0],['confidence',t('信心水準 %','Confidence %'),95,90,99.9]]);
 a.append(el('p',t('避險假設為按比例抵銷各項衝擊，按避險名目額收取成本。利率影響單利融資成本。毛利以匯入收入減支出與採購估算，利息及金融部位另列。','Hedging offsets each shock proportionally. Fees apply to hedged notional. Simple interest, operating margin before interest and investment P/L.')));
 const alignment=box(p,t('跨市場收盤對時','Close alignment'),t('兩欄時間須附時區，依 UTC 同日配對。正期數為 A 領先，日內時差仍須留意。相關不代表因果。','Offset timestamps, same UTC date. Positive lag means A leads. Correlation only.'));
 const pairs=sheet(alignment,'ISO 8601 · IV Δ','A,ivA,B,ivB\n2026-01-05T13:30+08:00,1,2026-01-05T16:00-05:00,2');
 runner(alignment,o=>{
  const rows=syncMarkets(pairs.value);
  table(o,['UTC','IV Δ A','IV Δ B','B − A min'],rows.map(r=>Object.values(r)));
  if(rows.length<10)throw Error('至少 10 對 / 10 pairs');
  table(o,['Lag','N','r'],Array.from({length:11},(_,i)=>{const v=lagPairs(rows.map(r=>r.ivA),rows.map(r=>r.ivB),i-5);return [i-5,v.n,num(v.r,4)]}));
 },t('核對兩市場','Check pairs'),false);
 const details=el('details');details.append(el('summary',t('匯入歷史壓力樣本，計算 VaR、ES 與波動傳導','Historical scenarios, VaR / ES and volatility lags')));a.append(details);
 const sample=sheet(details,t('同期間衝擊，依日期遞增。ivA、ivB 為兩市場 IV 變化百分點','Aligned shocks in ascending dates. ivA / ivB are IV changes in pp.'),'date,fx,raw,stock,vol,bp,ivA,ivB\n2026-01-02,-1,2,-2,1,15,1,2\n2026-01-05,2,0.5,1,-1,-5,-1,-2');
 details.append(el('p',t('上方只有兩筆格式範例。至少 100 筆且尾部至少 5 筆才顯示歷史風險。每筆的 FX 衝擊適用全部外幣，不套用個別覆寫。','Two example rows only. At least 100 observations and 5 in the tail. Scenario FX applies to all foreign currencies.')));
 runner(a,o=>{
  const rows=exposures(positions.value),currency=base.value.trim().toUpperCase(),fxBy={};
  if(!/^[A-Z]{3}$/.test(currency))throw Error('base');
  for(const pair of individual.value.trim().split(',').filter(Boolean)){
   const [code,value,...extra]=pair.trim().split('=');
   if(!rows.some(r=>r.currency===code)||code===currency||code in fxBy||extra.length||!value||!Number.isFinite(+value))throw Error('FX');
   fxBy[code]=+value;
  }
  const x={...inputs(),base:currency,fxBy},v=risk(rows,x,x.hedge),summary=row(o);
  stat(summary,t('毛利','Gross'),money(v.gross),currency);stat(summary,t('毛利率','Margin'),pct(v.margin),t('原估 ','Base ')+pct(v.oldMargin));
  stat(summary,t('總變化','P/L impact'),money(v.impact),currency);
  stat(summary,t('損失限額','Loss limit'),v.impact< -x.limit?t('超限','Breached'):t('範圍內','Within'),money(x.limit));
  const ratios=[...new Set([0,25,50,75,100,x.hedge])].sort((a,b)=>a-b);
  const compare=ratios.map(r=>{const v=risk(rows,x,r);return [r,v.sales,v.cogs,v.gross,v.debt,v.market,v.fee,v.impact].map(money)});
  plot(o,t(['避險 %','營收','成本','毛利','利息','部位變動','避險成本','合計變化'],['Hedge %','Sales','Cost','Gross','Interest','Market Δ','Fee','Net Δ']),compare,'hedges');
  plot(o,t(['項目','幣別','原估','壓力後','成本','淨影響'],['Asset','CCY','Base','Stress','Fee','Net']),v.breakdown.map(r=>[r.asset,r.currency,...[r.base,r.marked,r.cost,r.change].map(money)]),'budget');
  const history=dated(sample.value,['fx','raw','stock','vol','bp','ivA','ivB']);
  const pnl=history.map(s=>risk(rows,{...x,...s,fxBy:{}},x.hedge).impact);
  const estimate=tail(pnl,x.confidence/100),enough=pnl.length>=100&&estimate.count>=5;
  const section=box(o,'VaR / Expected Shortfall · '+x.confidence+'%',t('歷史法，採最差尾部加權平均損失。樣本日數 ','Historical scenarios, fractional tail-weighted loss. N = ')+pnl.length);
  if(enough){
   const grid=row(section);stat(grid,'VaR',money(estimate.var));stat(grid,'ES',money(estimate.es));stat(grid,t('ES 超限','ES breach'),estimate.es>x.limit?t('是','Yes'):t('否','No'));
  }else section.append(el('p',t('樣本不足，未發布風險估值。','Insufficient historical observations.')));
  if(history.length>=10){
   const lags=Array.from({length:11},(_,i)=>i-5).map(l=>{const pair=lagPairs(history.map(q=>q.ivA),history.map(q=>q.ivB),l);return [l,pair.n,num(pair.r,4)]});
   table(section,[t('A 領先 B 期數','A leads B'),'N','r'],lags);
   section.append(el('small',t('相關性不代表因果。','Correlation does not establish causality.')));
  }
  const report={version:1,generated:new Date().toISOString(),x,rows,compare,scenario:v,history,tail:enough?estimate:null};
  button(o,t('下載本機風險報告（含輸入）','Download report with inputs'),()=>download('risk-report.json','application/json',JSON.stringify(report,null,2)));
  button(o,t('列印／存為 PDF','Print / PDF'),()=>window.print());
 });
}
export const quantViews=()=>[
 [t('企業風險','Corporate risk'),enterprise],[t('多模型定價','Pricing'),pricing],[t('波動率曲面','IV surface'),volatility],
 [t('回放驗證','Replay'),replay],[t('版本與歸因','Attribution'),versions]
];
