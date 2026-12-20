import {peers} from './execution.mjs';
import {strategyViews} from './strategy-suite.mjs';
import {quantViews} from './quant-desk.mjs';
import {readJSON as load} from './release.mjs';
import {el,box,row,button,link,stat,field,select,table,graph,read,save,num,pct,csv,metrics,activity,mount,tr} from './studio-ui.mjs';
import {roll,hv,implied,historicalTerms,quality,warrantValue,expiryOf,interval,portfolioAt,simulate} from './studio-model.mjs';
const key='insight-plans-v2',site='insight',fmt=v=>num(v,3),warn=(p,s)=>p.append(el('p',s,{class:'rs-alert'}));
const optional=file=>load(file).catch(()=>null);
function value(x){return x.validity.valid&&x.value!==''?x.valueAsNumber:NaN}
function input(p,label,v,min=0,max=1e8,step='any'){return field(p,label,v,{type:'number',min,max,step})}
function press(title,fn){const b=el('button',title,{type:'button'});b.onclick=fn;return b}
function bind(arr,fn){for(const n of arr)n.onchange=fn}
const direction=x=>x>0?'+'+num(x):num(x);
const today=(obj)=>obj?.rows?.[obj?.date];
async function futures(p){
 const [book,c]=await Promise.all([load('studio'),optional('research-context')]),dates=Object.keys(book.futures).sort().reverse();
 const a=box(p,tr('臺股期貨期限結構','TX term structure'),tr('一般時段各月結算價。基差用同日加權指數收盤估算，兩者取價時間可能不同。未平倉占比變化僅供觀察換月。','Regular session settlement minus same-date index close. OI migration is a roll proxy.'));
 const choice=select(row(a),tr('資料日','Session'),dates.map(d=>[d,d])),out=el('div');a.append(out);
 function paint(){
  out.replaceChildren();
  const d=choice.value,idx=dates.indexOf(d),prev=dates[idx+1],spot=c?.spot?.rows?.[d];
  const curve=roll(book.futures[d],spot),before=roll(book.futures[prev]||[]);
  if(!spot)warn(out,tr('同日指數尚未核實，基差留白。','No same-day index close.'));
  if(!curve.length)return;
  const top=row(out);stat(top,'TAIEX',num(spot),d);stat(top,tr('近月基差','Basis'),direction(curve[0].basis),curve[0].month);
  stat(top,tr('次月減近月','Calendar spread'),direction(curve[1]?.spread));
  const rows=curve.map(r=>{const old=before.find(x=>x.month===r.month);
   return [r.month,num(r.price),direction(r.basis),direction(r.spread),num(r.volume),num(r.oi),pct(r.share),old?.share!=null&&r.share!=null?direction(r.share-old.share):'—']});
  const h=tr(['到期月','結算','基差','相鄰月差','量','未平倉','占比','較上筆百分點'],['Month','Settle','Basis','Spread','Volume','OI','Share','Δ pp']);
  table(out,h,rows);button(out,tr('匯出期限結構','Export curve'),()=>csv('TX-'+d,[h,...rows]));
  const span=dates.slice(idx,idx+30).reverse();
  const series=span.map(k=>roll(book.futures[k],c?.spot?.rows?.[k])[0]?.basis);
  graph(out,series,tr('最近 30 筆各日近月基差（點），含換月','30 recent front-month basis observations, rolls included'));
  const vol=hv(span.map(k=>c?.spot?.rows?.[k]));
  stat(row(out),tr('指數 HV20','Index HV20'),pct(vol),tr('對數報酬樣本標準差 × √252','Log return sample SD × √252'));
 }
 choice.onchange=paint;paint();
}
let draft=[],sourceDay='',defaultSpot,assumptions={};
function addLeg(contract,price,vol,days,date,spot,sign,rate,carry){
 if(draft.length>=8){alert(tr('每組最多 8 腿。','Eight legs per set.'));return}
 if(sourceDay&&date!==sourceDay){alert(tr('資料日期不同，請先清空組合。','Clear the set before changing dates.'));return}
 if(draft.length&&(!sourceDay||assumptions.rate!==rate||assumptions.carry!==carry||assumptions.spot!==spot||assumptions.mult!==50)){
  alert(tr('請先儲存並清空其他基準的情境。','Save and clear the scenario with different assumptions first.'));return
 }
 if(!draft.length)assumptions={spot,rate,carry,mult:50};
 draft.push({kind:contract.cp,strike:contract.strike,month:contract.month,premium:price,vol,days,qty:sign});
 sourceDay=date;defaultSpot=spot;
}
async function chain(p){
 const [o,c,pm]=await Promise.all([load('options'),optional('research-context'),optional('paper-market')]);
 const rows=o.rows.filter(r=>r.contract==='TXO'&&r.session==='一般'&&r.date===o.date&&r.strike>0);
 const months=[...new Set(rows.map(r=>r.month))].sort();
 const a=box(p,'TXO · '+o.date,tr('以一般時段結算價估算 IV。交易量為零時不帶入交易。請核對到期日及股息率。','IV from regular-session settlement. No import for zero volume. Verify expiry and carry.'));
 const bar=row(a),month=select(bar,tr('到期別','Expiry'),months.map(k=>[k,k]),months.find(k=>/^\d{6}$/.test(k)));
 const spot=input(bar,tr('指數','Spot'),c?.spot?.rows?.[o.date]??'',.01);
 const expiry=field(bar,tr('結算日','Settlement'),'',{type:'date'}),rate=input(bar,tr('年利率 %','Rate %'),2,-10,50),carry=input(bar,tr('股息率 %','Yield %'),0,-10,50);
 const info=el('p'),out=el('div');a.append(info,out);
 function reset(){
  const guess=expiryOf(o.date,month.value,pm?.sessions);
  expiry.value=guess.expiry||'';
  info.textContent=guess.source==='paper'?tr('使用模擬契約結算日。','Paper contract expiry.'):guess.source?tr('月契約暫用第三個週三，假日請自行校正。','Estimated third Wednesday. Adjust for holidays.'):tr('請輸入此期別結算日。','Enter expiry date.');
  draw();
 }
 function draw(){
  out.replaceChildren();
  const px=value(spot),days=interval(o.date,expiry.value);
  const map=new Map(),dots=[];
  for(const r of rows.filter(r=>r.month===month.value)){
   const v=implied({spot:px,strike:r.strike,kind:r.cp,days,rate:value(rate),carry:value(carry)},r.price);
   const level=map.get(r.strike)??{};map.set(r.strike,level);
   level[r.cp]={r,v};
   if(v&&((r.strike<px&&r.cp==='P')||(r.strike>=px&&r.cp==='C')))dots.push([r.strike,v]);
  }
  const status=el('p','',{role:'status'});
  const ctr=row(out);button(ctr,tr('開啟組合壓力測試','Open stress test'),()=>open(2));
  const jump=()=>{document.querySelector('.rs-dialog[open]')?.close();document.querySelector('[data-study]')?.shadowRoot?.querySelector('details > summary')?.closest('details')?.setAttribute('open','');
   let ticks=0;const t=setInterval(()=>{const lab=document.querySelector('[data-study]')?.shadowRoot?.querySelector('#risk-lab');if(lab){lab.open=true;lab.scrollIntoView({block:'start'});lab.querySelector('summary').focus();clearInterval(t)}else if(++ticks>=40)clearInterval(t)},100)};
  button(ctr,tr('開啟原多腿損益與 Greeks','Original multi-leg lab'),jump);
  out.append(status);
  const msg=()=>{status.textContent=tr('已加入 ','Selected ')+draft.length+tr(' 腿。買入或賣出只加入試算。',' legs. Simulation only.')};
  msg();
  if(!px||!(days>0))warn(out,tr('需同日指數與未到期日期才能反推 IV。','Enter same-day spot and a future expiry.'));
  const strikes=[...map.keys()].sort((a,b)=>a-b);
  const actions=q=>{
   if(!q?.v||!q.r.volume||!(q.r.price>0))return '—';
   const host=el('div');
   for(const s of [1,-1])button(host,s===1?tr('買','Buy'):tr('賣','Sell'),()=>{addLeg(q.r,q.r.price,q.v,days,o.date,px,s,value(rate),value(carry));msg()},{'aria-label':q.r.cp+' '+q.r.strike+' '+s});
   return host;
  };
  const grid=table(out,['C',tr('未平倉','OI'),'C IV',tr('買權結算','Call'),tr('履約價','Strike'),tr('賣權結算','Put'),'P IV',tr('未平倉','OI'),'P'],strikes.map(k=>{
   const {C,P}=map.get(k);
   return [actions(C),num(C?.r.oi),pct(C?.v),num(C?.r.price),num(k),num(P?.r.price),pct(P?.v),num(P?.r.oi),actions(P)];
  }));
  const atm=strikes.reduce((best,k)=>Math.abs(k-px)<Math.abs(best-px)?k:best,strikes[0]);
  const focus=grid.querySelectorAll('tbody tr')[strikes.indexOf(atm)];
  if(px>0&&focus){focus.cells[4].style.fontWeight='800';requestAnimationFrame(()=>{grid.scrollTop=Math.max(0,focus.getBoundingClientRect().top-grid.getBoundingClientRect().top-grid.clientHeight/2)})}
  dots.sort((a,b)=>a[0]-b[0]);
  graph(out,dots.map(x=>x[1]),tr('價外 IV 偏斜，履約價由低到高（等距樣本）','OTM IV by strike, equal observation spacing'));
  const term=months.filter(k=>/^\d{6}$/.test(k)).map(m=>{
   const e=expiryOf(o.date,m,pm?.sessions),d=interval(o.date,e.expiry);
   const r=rows.filter(r=>r.month===m&&r.cp==='C'&&r.volume>0).sort((a,b)=>Math.abs(a.strike-px)-Math.abs(b.strike-px))[0];
   return [m,e.expiry+(e.source==='paper'?'':' *'),r?.strike,r?pct(implied({spot:px,strike:r.strike,kind:'C',days:d,rate:value(rate),carry:value(carry)},r.price)):'—'];
  });
  table(out,tr(['期限結構','結算日 * 推算','最近價平履約價','買權 IV'],['Term','Expiry * estimated','ATM strike','Call IV']),term);
  const hv20=hv(Object.entries(c?.spot?.rows??{}).filter(([d])=>d<=o.date).sort().map(x=>x[1]));
  stat(row(out),'HV20',pct(hv20),o.date);
 }
 month.onchange=reset;bind([spot,rate,carry,expiry],draw);reset();
}
function stressView(p){
 const a=box(p,tr('跨期部位與避險情境','Calendar risk & hedge'),tr('同一標的歐式選擇權。口數正買負賣，手續費為單邊每口，稅費以進出權利金估算。避險為線性指數曝險，僅試算至最短天期。','One underlying, European options. Signed quantities, per-side fee, premium-based tax. Linear hedge to earliest expiry.'));
 const plans=()=>read(key,[]);
 const line=row(a),name=field(line,tr('情境名稱','Plan'),'',{maxlength:45}),picker=select(line,tr('已保存','Saved'),[['','—'],...plans().map(t=>[t.id,t.name])]);
 const r=row(a);
 const spot=input(r,tr('標的','Spot'),defaultSpot??100,.01),mult=input(r,tr('乘數','Multiplier'),defaultSpot?50:1,.001),fee=input(r,tr('單邊費用','Fee'),0),tax=input(r,tr('稅率 %','Tax %'),0,0,100),slip=input(r,tr('單邊滑價點','Slippage'),0);
 const scenario=row(a),shock=input(scenario,tr('IV 變化點','IV shock'),0,-100,500),elapsed=input(scenario,tr('經過天數','Elapsed days'),0,0,3650,1),hedge=input(scenario,tr('避險每點金額','Hedge / point'),0,-1e7,1e7),rate=input(scenario,tr('利率 %','Rate %'),2,-20,50),carry=input(scenario,tr('股息率 %','Yield %'),0,-20,50);
 const fields={spot,mult,fee,tax,slip,shock,elapsed,hedge,rate,carry};
 for(const [k,v] of Object.entries(assumptions))if(fields[k])fields[k].value=v;
 const note=el('p','',{role:'status'}),legsBox=el('div'),output=el('div');
 a.append(note,legsBox);const tools=row(a);a.append(output);
 const settings=()=>Object.fromEntries(Object.entries(fields).map(([k,x])=>[k,value(x)]));
 const fill=()=>{
  legsBox.replaceChildren();
  note.textContent=(sourceDay?'TXO · '+sourceDay:tr('手動情境，請加入部位或從選擇權鏈帶入。','Manual setup. Add a leg or import from the chain.'));
  draft.forEach((l,i)=>{
   const b=row(legsBox);
   b.append(el('strong',l.month||'#'+(i+1)));
   const inputs={kind:select(b,tr('類型','Type'),[['C','C'],['P','P']],l.kind),strike:input(b,tr('履約價','Strike'),l.strike,.001),
    days:input(b,tr('剩餘日','Days'),l.days,0,3650,1),qty:input(b,tr('口數 ±','Size ±'),l.qty,-1000,1000,1),vol:input(b,'IV %',l.vol,.01,500),
    premium:input(b,tr('權利金','Premium'),l.premium,.0001)};
   for(const [k,n] of Object.entries(inputs))n.oninput=()=>{l[k]=k==='kind'?n.value:value(n);draw()};
   button(b,tr('移除','Remove'),()=>{draft.splice(i,1);if(!draft.length){sourceDay='';defaultSpot=null;assumptions={}}fill()});
  });
  draw();
 };
 function draw(){
  output.replaceChildren();if(!draft.length)return;
  const s=settings(),legs=draft.map(l=>({...s,...l}));
  const moves=Array.from({length:41},(_,i)=>i-20);
  const results=moves.map(m=>portfolioAt(legs,s.spot,m,s.shock,s.elapsed,s.hedge)),v=results[20];
  if(!v||results.some(r=>!r)){warn(output,tr('請核對口數、波動率、費用與天期。','Check quantity, IV, costs and elapsed time.'));return}
  const head=row(output);stat(head,tr('模型損益','P/L'),num(v.net));stat(head,tr('內含往返成本','Costs'),num(v.costs));stat(head,tr('試算避險後 Delta','Hedged delta'),v.delta==null?'—':fmt(v.delta+s.hedge));
  table(output,['Delta','Gamma','Theta','Vega'],[[v.delta,v.gamma,v.theta,v.vega].map(fmt)]);
  graph(output,results.map(z=>z.hedged),tr('避險後損益 · 標的 −20% 至 +20%','Hedged P/L · spot −20% to +20%'));
  const h=tr(['標的變動','估值損益','避險後損益','費用','Delta'],['Move','P/L','Hedged','Costs','Delta']);
  const body=results.map((r,i)=>[pct(moves[i]),num(r.net),num(r.hedged),num(r.costs),fmt(r.delta)]);
  table(output,h,body.filter((_,i)=>i%5===0));button(output,tr('匯出完整情境','Export scenarios'),()=>csv('TXO-stress',[h,...body]));
  return true;
 }
 for(const n of Object.values(fields))n.oninput=()=>{assumptions=settings();draw()};
 button(tools,tr('新增一腿','Add leg'),()=>{if(draft.length<8){draft.push({kind:'C',strike:value(spot),days:30,qty:1,vol:20,premium:3});fill()}});
 button(tools,tr('清空試算','Clear'),()=>{draft=[];sourceDay='';defaultSpot=null;assumptions={};fill()});
 button(tools,tr('儲存本機情境','Save on device'),()=>{
  if(!draw()||!name.value.trim()||plans().length>=80){note.textContent=tr('請填名稱與有效部位，最多 80 組。','Enter a name and valid legs. Up to 80 plans.');return}
  const id=crypto.randomUUID();const entry={id,name:name.value.trim(),sourceDay,draft,settings:settings(),at:new Date().toISOString()};
  if(save(key,[entry,...plans()])){picker.add(new Option(entry.name,id));picker.value=id;metrics(site,'save');note.textContent=tr('已儲存','Saved')}
 },{class:'rs-primary'});
 button(tools,tr('刪除選取紀錄','Delete selected'),()=>{if(picker.value&&confirm(tr('確定刪除這組情境？','Delete this plan?'))&&save(key,plans().filter(x=>x.id!==picker.value)))picker.remove(picker.selectedIndex)});
 picker.onchange=()=>{const item=plans().find(x=>x.id===picker.value);if(!item)return;
  sourceDay=item.sourceDay;draft=item.draft;name.value=item.name;defaultSpot=item.settings.spot;assumptions={...item.settings};
  for(const k in fields)fields[k].value=item.settings[k];fill();metrics(site,'review')};
 for(const n of Object.values(fields))n.onchange=()=>{if(draw())metrics(site,'calc')};
 fill();
}
async function warrants(p){
 const [studio,qualityIndex]=await Promise.all([load('studio'),load('warrant-liquidity')]);
 const a=box(p,tr('同標的權證比較','Warrant quality'),tr('同日、同代號、履約價及行使比例相符才計分。歐式近似模型採自訂年化波動與零股息，不適用特殊條款或提前履約。分數只描述輸入條件。','Matched same-day terms only. European approximation, assumed volatility and zero carry. Excludes special features and early exercise.'));
 const r=row(a),stock=field(r,tr('股票代碼','Stock'),'2330',{maxlength:6}),cp=select(r,tr('方向','Side'),[['C',tr('認購','Call')],['P',tr('認售','Put')]]);
 const days=input(r,tr('最多剩餘天數','Max DTE'),365,1,2000,1),vol=input(r,tr('模型波動率 %','Model IV %'),30,.1,300);
 const match=row(a),targetK=input(match,tr('目標履約價（0 不限）','Target strike (0 all)'),0),tolerance=input(match,tr('容許差 %','Tolerance %'),5,0,100),minDays=input(match,tr('最少剩餘天數','Min DTE'),1,1,2000,1);
 const weight=el('details');weight.append(el('summary',tr('評分公式與權重','Scoring weights')));a.append(weight);
 const labels=tr(['雙邊量','價差','定價偏差','IV 穩定','時間衰減','發行商雙邊率'],['Depth','Spread','Pricing','Stability','Decay','Issuer']);
 const form=row(weight),weights=labels.map((v,i)=>input(form,v,[25,20,20,15,10,10][i],0,100));
 weight.append(el('p',tr('雙邊取小量除以 100。價差 10%、理論偏差 100%、近月最大 IV 變化 20 點、每日耗損 10% 分別線性降至零。發行商採當日雙邊量覆蓋率。各項限 0–1 並按權重正規化；缺值不評。','Depth capped at 100 units. Linear penalties to zero at 10% spread, 100% price error, 20pp monthly IV move and 10% daily decay. Issuer two-sided coverage. Normalized weights.')));
 const view=el('div');a.append(view);let seq=0;
 async function draw(){
  const id=++seq;view.replaceChildren();
  const code=stock.value.trim();
  if(!/^\d{4,6}$/.test(code)||!weights.every(n=>Number.isFinite(value(n)))||!value(days)||!value(vol)){warn(view,tr('請核對代碼和條件。','Check inputs.'));return}
  view.append(el('p',tr('核對條款中…','Checking terms…')));
  const [data,terms]=await Promise.all([optional('warrant-liquidity/stocks/'+code),optional('warrants-by-underlying/'+code)]);
  if(id!==seq)return;view.replaceChildren();
  if(!data?.rows?.length||!terms?.rows?.length){warn(view,tr('此代碼缺少報價或條款。','No matched quotes.'));return}
  let map=new Map(terms.rows.map(t=>[t.code,t]));
  const quotes=data.rows.filter(q=>q.cp===cp.value&&q.days>=value(minDays)&&q.days<=value(days)&&Number.isFinite(value(targetK))&&(!value(targetK)||Math.abs(q.strike-value(targetK))<=value(targetK)*value(tolerance)/100));
  const date=data.date,docDate=terms.rows[0].date;
  if(date!==docDate){
   const [archive,history]=await Promise.all([optional('observed-terms/'+code),optional('warrant-history/'+code)]);
   if(id!==seq)return;
   map=historicalTerms(archive,history,code,date);
   warn(view,tr('歷史比較，僅採報價當天留存的條款與標的收盤價。最新名錄日 ','Historical comparison using archived same-day terms and spot only. Latest catalogue ')+docDate);
  }
  const good=qualityIndex.date===date&&studio.quoteDate===date&&!qualityIndex.pendingIssuers?.length&&map.size>0;
  if(!good)warn(view,tr('報價待查，僅列歷史觀測。','Historical data only. ')+date+' / '+docDate);
  const details=quotes.map(q=>{
   const t=map.get(q.code);
   const aligned=good&&t&&t.underlying===code&&q.underlying===code&&t.termsDate===date&&t.date===date&&q.date===date&&t.cp===q.cp&&t.strike===q.strike&&t.ratio===q.ratio&&t.expiry===q.expiry;
   const model=aligned?warrantValue(q,t.underlyingPrice,interval(date,q.expiry),value(vol),2,0):null;
   const reason=!aligned?tr('條款或日期不符','Terms/date'):!model?tr('模型不適用','Model'):!(q.askVolume>0&&q.bidVolume>0&&Number.isFinite(q.spreadPct)&&q.spreadPct>=0)?tr('缺雙邊量或價差','Missing sides'):'';
   return {q,t,model,reason,score:model&&!reason?quality(q,studio.issuers[q.issuer],weights.map(value),model):null};
  }).sort((a,b)=>(b.score??-1)-(a.score??-1)||a.q.days-b.q.days);
  const top=row(view);stat(top,tr('報價日','Quotes'),date);stat(top,tr('符合條件','Matched'),details.length);stat(top,tr('可評分','Scored'),details.filter(x=>x.score!=null).length);
  const h=tr(['代號','發行商','剩餘天數（來源）','型式','價差 %','買量 / 賣量','買 IV / 賣 IV','收盤','模型價','每日 Theta','分數'],['Code','Issuer','DTE','Style','Spread %','Bid / ask size','Bid / ask IV','Close','Model','Theta','Score']);
  h.push(tr('排除原因','Exclusion'));
  const values=details.slice().sort((a,b)=>a.q.code.localeCompare(b.q.code)).map(({q,t,model,score,reason})=>[q.code,q.issuer,q.days,t?.style??'—',num(q.spreadPct),num(q.bidVolume)+' / '+num(q.askVolume),num(q.bidIv)+' / '+num(q.askIv),num(q.close),fmt(model?.theo),num(model?.theta,5),num(score,1),reason||(score==null?tr('資料待核','Check data'):'—')]);
  const peerRows=peers(details);
  warn(view,tr('同型式、履約價、比例、到期與最後交易日的雙邊報價才納入跨商比較。美式權證以歐式近似，未計提前履約。','Exact peers only. European approximation excludes early exercise.'));
  if(peerRows.length)table(view,['Terms','Issuer','ID','Spread %','Score'],peerRows);
  else warn(view,tr('同條件不足兩家。下表僅列各券評估，不作跨商排名。','No exact pair. Individual diagnostics only.'));
  details.sort((a,b)=>a.q.code.localeCompare(b.q.code));
  const compared=new Set(details.filter(r=>r.score!=null).map(r=>r.q.issuer));
  if(compared.size<2)warn(view,tr('有完整資料的發行商不足兩家，無法比較跨商排名。','Insufficient comparable issuers.'));
  table(view,h,values.slice(0,100));button(view,tr('匯出完整比較','Export all'),()=>csv('warrant-'+code+'-'+date,[['date',date,'vol',value(vol),'weights',...weights.map(value)],h,...values]));
  const ok=details.filter(t=>t.model&&t.q.close>0);
  if(ok.length){
   const b=box(view,tr('權證壓力試算','Warrant stress'),tr('一張 1,000 單位，以收盤買入，年利率 2%。費率與滑價為試算假設，未含手續費低消。美式權證以歐式近似。','1,000 units at close. Assumed fees and slippage, no minimum. Rate 2%. European proxy for American-style warrants.'));
   const bar=row(b),choice=select(bar,tr('代號','Code'),ok.map(({q})=>[q.code,q.code])),pass=input(bar,tr('經過天數','Days elapsed'),1,0,1000,1),cost=input(bar,tr('其他費用（元）','Extra TWD'),0);
   const fees=row(b),units=input(fees,tr('張數','Lots'),1,1,10000,1),fee=input(fees,tr('單邊手續費 %','Fee %'),0,0,10),tax=input(fees,tr('賣出稅率 %','Sale tax %'),0,0,10),slip=input(fees,tr('單邊滑價（元／單位）','Slippage / unit'),0);
   const result=el('p','',{role:'status'});b.append(result);
   const d=el('div');b.append(d);
   const run=()=>{d.replaceChildren();const {q,t}=ok.find(x=>x.q.code===choice.value);
    const remain=interval(date,q.expiry)-value(pass);
    if(!(remain>=0&&[cost,units,fee,tax,slip].every(n=>Number.isFinite(value(n))))){
     result.textContent=tr('請核對到期日、張數及費稅。','Check expiry and costs.');return
    }
    const n=value(units)*1000,buy=q.close+value(slip),factor=1-(value(fee)+value(tax))/100;
    const paid=buy*n*(1+value(fee)/100)+value(cost);
    result.textContent=tr('含額外費用的投入金額 NT$','Initial cost TWD ')+num(paid)+tr(' · 每單位損益兩平報價 ',' · Break-even quote ')+num(paid/n/factor+value(slip),5);
    table(d,['Δ S','IV −5','IV','IV +5'],[-10,-5,0,5,10].map(m=>[pct(m),...[-5,0,5].map(j=>{
     const z=warrantValue(q,t.underlyingPrice*(1+m/100),remain,value(vol)+j,2,0);
     return z?num(Math.max(0,z.theo-value(slip))*n*factor-paid):'—';
    })]));
    const path=[...new Set([0,1,3,5,10,20,remain].filter(v=>v<=remain))].sort((a,b)=>a-b);
    const intrinsic=Math.max(0,(t.underlyingPrice-q.strike)*(q.cp==='C'?1:-1))*q.ratio;
    table(d,tr(['再經過日數','理論價格','相對立即履約價差','每日 Theta'],['Further days','Model','Less intrinsic','Theta/day']),path.map(v=>{
     const z=warrantValue(q,t.underlyingPrice,remain-v,value(vol),2,0);
     return [v,fmt(z?.theo),fmt(z?z.theo-intrinsic:null),num(z?.theta,5)];
    }));metrics(site,'calc')};
   bind([choice,pass,cost,units,fee,tax,slip],run);run();
  }
  const stats=box(view,tr('發行商報價覆蓋','Issuer observations'),tr('全體已配對樣本，近月 IV 最大變化取中位數。商品組成不同，無法代表可成交機率。','Matched sample. Median monthly IV maximum change. Not fill probability.'));
  table(stats,tr(['發行商','樣本','雙邊量占比','價差中位 %','近月買 IV Δ','近月賣 IV Δ'],['Issuer','Sample','Coverage','Spread %','Bid Δ','Ask Δ']),Object.entries(studio.issuers).map(([k,v])=>[k,v.count,pct(100*v.depth/v.count),num(v.spread[0]),num(v.bid[0]),num(v.ask[0])]));
  const archives=studio.issuerHistory??{};
  if(Object.keys(archives).length){
   const b=box(view,tr('報價品質歷史','Issuer history'),tr('最近 90 個有歸檔的日期。按發行商原始報表統計，與上表配對樣本不同。缺檔不補值。','Up to 90 archived dates, all issuer rows before catalogue matching. Missing days are skipped.'));
   const bar=row(b),picker=select(bar,tr('發行商','Issuer'),Object.keys(archives).sort().map(k=>[k,k])),out=el('div');
   b.append(out);
   const show=()=>{
    out.replaceChildren();
    const rows=archives[picker.value];
    const days=[...new Set(Object.values(archives).flatMap(a=>a.map(r=>r[0])))].sort();
    const gaps=days.filter(d=>!rows.some(r=>r[0]===d));
    warn(out,tr('實際封存 ','Archived ')+days.length+'/90 · '+days[0]+' → '+days.at(-1)+tr('，該商缺檔 ',' · issuer gaps ')+(gaps.join(', ')||'0'));
    const head=tr(['報價日','樣本數','雙邊量占比','有效價差數','價差中位 %'],['Date','Sample','Depth %','Spread count','Median spread %']);
    const body=rows.map(([d,n,depth,count,spread])=>[d,n,pct(100*depth/n),count,num(spread,4)]).reverse();
    graph(out,rows.map(x=>x[4]),tr('各日價差中位數 %','Daily median spread %'));
    table(out,head,body);button(out,tr('匯出發行商歷史','Export issuer history'),()=>csv('issuer-'+date,[[picker.value],head,...body]));
   };
   picker.onchange=show;show();
  }
 }
 button(r,tr('更新比較','Compare'),draw,{class:'rs-primary'});bind([cp,targetK,tolerance,minDays,days,vol,...weights],draw);await draw();
}
async function backtest(p){
 const [index,ctx]=await Promise.all([load('option-history'),optional('research-context')]);
 const a=box(p,tr('自行設定 TXO 歷史回測','TXO backtest'),tr('單一契約，訊號後下一交易日收盤模擬買入。每口 50 元／點，持有指定交易日後收盤賣出。缺價或無量整段排除。未模擬委託深度、到期履約或保證金。','Single contract, buy next close and exit after the holding period. TWD 50 multiplier. Skip missing or zero-volume windows. No order book or exercise.'));
 const r=row(a),months=index.contracts.TXO.filter(m=>/^\d{6}$/.test(m.month)).sort((a,b)=>b.dates.length-a.dates.length);
 const month=select(r,tr('契約月份','Contract'),months.map(x=>[x.month,x.month+' · '+x.dates.length])),leg=select(r,tr('履約價','Strike'),[]);
 const conditions=row(a),trend=select(conditions,tr('訊號','Signal'),[['1',tr('上漲後買','Momentum')],['-1',tr('下跌後買','Reversal')]]),look=input(conditions,tr('回看天數','Lookback'),1,1,30,1),threshold=input(conditions,tr('幅度 %','Move %'),5,0,2000),hold=input(conditions,tr('持有天數','Hold'),2,1,30,1);
 const costs=row(a),fee=input(costs,tr('單邊費','Fee'),20),slip=input(costs,tr('滑價點','Slippage'),1),tax=input(costs,tr('權利金稅率 %','Tax %'),.1,0,10);
 const ivRow=row(a),expiry=field(ivRow,tr('IV 結算日（預設第三個週三，請校正假日）','IV expiry (third Wednesday, adjust holidays)'),'',{type:'date'}),
  rate=input(ivRow,tr('IV 利率 %','IV rate %'),2,-10,50),carry=input(ivRow,tr('IV 股息率 %','IV yield %'),0,-10,50);
 const controls=row(a),out=el('div');a.append(out);
 let data,token=0;
 function draw(){
  out.replaceChildren();if(!data)return;
  const [k,cp]=leg.value.split('/');
  if(!leg.value||![look,threshold,hold,fee,slip,tax].every(x=>Number.isFinite(value(x)))){warn(out,tr('請核對條件','Check inputs'));return}
  const sessions=index.dates.filter(d=>d>=data.start&&d<=data.end);
  const bars=sessions.map(date=>{const b=data.days[date]?.find(x=>x[0]===+k&&x[1]===cp);return {date,price:b?.[2],volume:b?.[3]}});
  const params={lookback:value(look),threshold:value(threshold),hold:value(hold),direction:+trend.value,cost:value(fee),slip:value(slip),tax:value(tax)};
  const cutoff=sessions[Math.floor(sessions.length*.7)],range=[bars,bars.filter(r=>r.date<cutoff),bars.filter(r=>r.date>=cutoff)];
  const results=range.map(x=>simulate(x,params)),base=results[0];
  const more=simulate(bars,{...params,slip:params.slip*2,cost:params.cost*2});
  const titles=tr(['全期','前 70%','後 30%','手續費與滑價加倍'],['Full','Train 70%','Test 30%','Double fees & slippage']);
  table(out,tr(['區間','筆數','費後損益','最大回撤金額','勝率','平均盈虧比','排除視窗'],['Period','Trades','Net','Drawdown','Win %','Payoff','Excluded']),[...results,more].map((x,i)=>[titles[i],x.trades.length,x.trades.length?num(x.profit):'—',x.trades.length?num(x.maxLoss):'—',pct(x.winRate),num(x.payoff),x.excluded]));
  graph(out,base.path,tr('平倉累積損益，回撤僅依平倉點計算','Cumulative realized P/L, close-only drawdown'));
  const head=tr(['訊號','買入','賣出','毛利','成本','費後'],['Signal','Entry','Exit','Gross','Costs','Net']);
  const body=base.trades.map(t=>[t.signal,t.entry,t.exit,num(t.gross),num(t.fees),num(t.net)]);
  table(out,head,body);
  button(out,tr('匯出假設與交易','Export assumptions & trades'),()=>csv('TXO-test',[[month.value,leg.value,cutoff,JSON.stringify(params)],head,...body]));
  const vol=box(out,tr('同一合約的歷史波動率','Volatility history'),tr('IV 使用同日現貨與結算價，HV20 使用指數收盤。缺值留白，未納入回測訊號。','Same-day spot and settlement IV vs. 20-session realized volatility. Gaps are excluded. Separate from signals.'));
  const history=sessions.map((date,i)=>{
   const settlement=data.days[date]?.find(x=>x[0]===+k&&x[1]===cp)?.[5];
   const spot=ctx?.spot?.rows?.[date],n=index.dates.indexOf(date);
   const iv=implied({spot,strike:+k,kind:cp,days:interval(date,expiry.value),rate:value(rate),carry:value(carry)},settlement);
   const realized=hv(index.dates.slice(Math.max(0,n-20),n+1).map(d=>ctx?.spot?.rows?.[d]));
   return {date,settlement,spot,iv,realized};
  });
  const valid=history.filter(h=>h.iv!=null),last=valid.at(-1);
  if(last){
   const bar=row(vol);stat(bar,'IV',pct(last.iv),last.date);stat(bar,'HV20',pct(last.realized),last.date);
   stat(bar,tr('IV 歷史百分位','IV percentile'),pct(100*valid.filter(h=>h.iv<=last.iv).length/valid.length),valid.length+' / '+history.length);
   graph(vol,history.map(h=>h.iv),tr('年化 IV %','Annual IV %'));
  }else warn(vol,tr('無可配對的指數與結算價，請核對到期日或改選近期契約。','No matched closes. Check expiry or select a recent contract.'));
  const headers=tr(['日期','指數','結算價','IV','HV20'],['Date','Spot','Settle','IV','HV20']);
  const rows=history.map(h=>[h.date,num(h.spot),num(h.settlement),pct(h.iv),pct(h.realized)]).reverse();
  table(vol,headers,rows);
  button(vol,tr('匯出波動率','Export volatility'),()=>csv('TXO-IV',[[month.value,leg.value,expiry.value,rate.value,carry.value],headers,...rows]));
  metrics(site,'calc');
 }
 async function refresh(){
  const id=++token;out.replaceChildren();leg.replaceChildren();data=null;
  expiry.value=expiryOf('',month.value).expiry||'';
  const doc=await optional('option-history/TXO/'+month.value);if(id!==token)return;
  if(!doc?.days){warn(out,tr('契約資料待查','Contract unavailable'));return}
  const keys=new Map(),dates=Object.keys(doc.days).sort();
  for(const day of dates)for(const [k,side,price,v] of doc.days[day]){
   const id=k+'/'+side;if(v>0&&price>0)keys.set(id,(keys.get(id)??0)+1);
  }
  for(const [v,n] of [...keys].sort((a,b)=>b[1]-a[1]))leg.add(new Option(v+' · '+n,v));
  data={...doc,start:dates[0],end:dates.at(-1)};draw();
 }
 month.onchange=refresh;bind([leg,expiry,rate,carry],draw);button(controls,tr('重新回測','Run backtest'),draw,{class:'rs-primary'});
 if(index.missingDates?.length){warn(out,tr('交易日有缺漏，暫停跨日回測','Missing sessions. Test paused.'));month.disabled=true;return}
 await refresh();
}
async function events(p){
 const [c,overview]=await Promise.all([optional('research-context'),optional('stock-institutional')]);
 const dates=(overview?.dates||[]).slice(-5).reverse();
 const recent=await Promise.all(dates.map(date=>optional('stock-institutional/'+date)));
 const x=box(p,tr('法人與事件','Events and flows'),tr('公告與盤後行情分列，公告時間可能晚於收盤。','Announcements may be published after close.'));
 const r=row(x),code=field(r,tr('股票代碼','Stock'),new URLSearchParams(location.hash.split('?')[1]).get('underlying')||'2330'),content=el('div');x.append(content);
 const run=()=>{
  content.replaceChildren();if(!/^\d{4}$/.test(code.value))return;
  const bar=row(content);link(bar,'FlowScope ↗','https://flowscope-market.pages.dev/#holders?code='+code.value);
  link(bar,tr('個股權證','Warrants'),'#daily-watch?underlying='+code.value);
  table(content,tr(['交易日','外資股數','投信股數','自營商股數','股價變動'],['Session','Foreign','Trust','Dealer','Change']),
    dates.map((date,i)=>{const matches=recent[i]?.rows?.filter(v=>v.date===date&&v.code===code.value);
     const v=matches?.length===1?matches[0]:null;return [date,num(v?.foreign),num(v?.trust),num(v?.dealer),pct(v?.stockPct)]}));
  content.append(el('small',tr('僅涵蓋已收錄的權證標的與上市公司公告，空白表示無可核實資料。','Tracked underlying flows and TWSE filings only. Blanks indicate missing observations.')));
  table(content,tr(['發言日','主旨'],['Date','Filing']),(c?.events?.rows??[]).filter(v=>v.code===code.value).map(v=>[v.date,v.subject]));
 };
 button(r,tr('查看','View'),run);run();activity(p,site);
}
const open=mount(site,document.querySelector('#content'),tr('衍生視界 · 策略研究','Strategy research'),[
 [tr('策略實驗室','Option chain'),chain],[tr('權證品質','Warrant quality'),warrants],[tr('組合壓力','Portfolio'),stressView],
 [tr('自訂回測','Backtest'),backtest],[tr('期貨基差','Futures'),futures],[tr('跨站事件','Events'),events],...quantViews(),...strategyViews()
]);
