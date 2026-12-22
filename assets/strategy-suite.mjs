import {stressAssets,rollStudy,reconcilePaper,reactionDay,displayMoney,positionDiff,auditJournal,auditBatch,riskExceptions,flowStress,resolveFinal} from './execution.mjs';
import {readJSON as load} from './release.mjs';
import {row,el,box,link,field,button,table,select,stat,num,pct,graph,csv,download,read,save,tr as t} from './studio-ui.mjs';
import {controls,runner,sheet,plot} from './quant-desk.mjs';
import {interval,expiryOf,hv,txSession} from './studio-model.mjs';
import {dateOK,seriesCSV,dated,risk,exposures,tail} from './quant.mjs';
import {modelDates,isolateRuns,neighbours,hedgeCosts,exceptionDates,grossFactors,dailySurface,compareRuns,sensitivity,stability,rollingHedge,exceptionMonths,discipline,grossBridge,replayGaps,surfaceChecks} from './strategy-engine.mjs';
import {pooledCapital,quotedRoll,marginPlan,legsFor,setupTape,replay,density,lossMethods,capitalStudy,resamplingGrid,hedgeRatio,optionLine,termQuality,calibrate,finite,sum} from './strategy-engine.mjs';
const fmt=displayMoney,items=a=>a.map(k=>[k,k]),say=(p,s)=>p.append(el('p',s,{class:'rs-note'}));
const plansKey='insight-runs-88';
const strategies=['vertical','straddle','strangle','condor','call','bear'];
function selector(p){
 return select(p,t('策略','Strategy'),strategies.map((v,i)=>[v,t(['多頭買權價差','買進跨式','買進勒式','鐵兀鷹','買進買權','空頭買權價差'],['Bull call','Long straddle','Long strangle','Iron condor','Long call','Bear call'])[i]]));
}
function samples(index){
 return index.contracts.TXO.map(o=>o.month).filter(k=>/^\d{6}$/.test(k)).sort().reverse();
}
const titleDate=dt=>dt.slice(0,7).replace('-','');
async function complexes(p){
 const [index,ctx,refs]=await Promise.all([load('option-history'),load('research-context'),load('market-completion').then(v=>load(v.references.path.replace(/\.json$/,''))).catch(()=>null)]);
 const a=box(p,t('多腿策略回放','Multi-leg historical test'),t('一般盤 TXO，第一天收盤確定履約價，下一個有效收盤日嘗試成交。只按最少可成交整組數撮合。預設買用賣價、賣用買價，缺掛單時可選用有量收盤。請核對到期日。','TXO package orders after the anchor close. Limit to proportional size. Buy at ask, sell at bid, optionally allow traded last. Verify expiry.'));
 const r=row(a),month=select(r,t('月份','Month'),items(samples(index)),titleDate(index.dates.at(-1))),strategy=selector(r);
 const body=el('div');a.append(body);let seq=0;
 async function refresh(){
  const n=++seq;body.replaceChildren();
  const doc=await load('option-history/TXO/'+month.value);if(n!==seq)return;
  const dates=Object.keys(doc.days).sort(),sessions=index.dates.filter(d=>d>=dates[0]&&d<=dates.at(-1));
  const start=dates.find(d=>d>=dates.at(-20)&&ctx.spot?.rows?.[d])||dates.at(-20)||dates[0];
  const g=row(body),from=select(g,t('觀察起日','Anchor'),items(dates),start),to=select(g,t('回放末日','Cutoff'),items(dates.slice().reverse()));
  const matches=(refs?.settlements||[]).filter(r=>r.contract==='TXO'&&String(r.month)===month.value&&dateOK(r.date)&&r.price>0);
  const official=resolveFinal(matches,month.value,to.value);
  const expiry=field(g,official?t('公告到期日','Reported expiry'):t('估計到期日','Expiry estimate'),official?.date||expiryOf('',month.value).expiry,{type:'date'});
  const final=field(g,t('結算指數覆寫（選填）','Settlement override'),'',{type:'number',min:.01});
  const status=el('small');body.append(status);
  function describe(){
   status.textContent=official&&official.date<=to.value&&expiry.value===official.date&&!final.value?t('套用公告結算 ','Reported settlement ')+official.date+' · '+official.price:t('覆寫值為自訂假設。缺同月結算時保留待確認。','Manual overrides are assumptions. Missing settlement stays pending.');
  }
  describe();expiry.onchange=final.oninput=describe;
  to.onchange=()=>{expiry.value=resolveFinal(matches,month.value,to.value)?.date||expiryOf('',month.value).expiry;describe()};
  const fees=select(g,t('費稅模式','Fees'),[['txo','TXO × 50'],['flat',t('自訂比例','Flat rate')]]);
  const offset=select(g,t('組合折抵','Offset'),[['gross',t('逐腿假設','Gross')],['vertical',t('同月等量垂直價差','Vertical')]]);
  say(body,t('TXO 成交按權利金 × 50 × 0.1%，價內履約按結算指數 × 50 × 0.002%，每口先四捨五入至元。手續費自訂。到期依 2026–27 預定休市順延，公告優先。','TXO tax rounded per contract. Custom commissions. Scheduled holidays in 2026–27. Verify notices.'));
  link(body,'TAIFEX · TXO','https://www.taifex.com.tw/cht/9/optionsQA');
  const use=select(g,t('缺邊時','Missing side'),[['strict',t('只用雙邊報價','Require bid & ask')],['fallback',t('容許有量收盤','Allow traded last')]]);
  const strike=select(g,t('基準履約價','Strike'),[]);
  const gap=field(g,t('相鄰腿距','Spacing'),100,{type:'number',step:'any',min:.01});
  function defaults(){
   const data=doc.days[from.value],s=[...new Set(data.map(b=>b[0]))].sort((a,b)=>a-b);
   const spot=ctx.spot?.rows?.[from.value]??data.slice().sort((a,b)=>b[3]-a[3])[0]?.[0];
   const near=s.reduce((a,b)=>Math.abs(a-spot)<Math.abs(b-spot)?a:b);
   strike.replaceChildren(...s.map(v=>new Option(v,v)));strike.value=near;
   gap.value=s[s.indexOf(near)+1]-near||100;
  }
  defaults();from.onchange=defaults;
  const args=controls(body,[['qty',t('組數','Packages'),2,1,1000,1],['days',t('持有日','Hold'),4,1,180,1],['cash',t('本金','Capital'),1000000,1],['participation',t('日量上限 %','Participation %'),3,.01,100],['slip',t('滑價點／腿','Slip / leg'),1,0],['fee',t('費用／口','Fee'),20,0],['settleFee',t('TXO 履約費／口','Settlement fee'),0,0],['tax',t('自訂稅率 %','Custom tax %'),.1,0,10],['mult',t('乘數','Multiplier'),50,.01]]);
  const advanced=el('details');advanced.append(el('summary',t('賣方保證金與動態 Delta 避險','Short margin & dynamic Delta hedging')));body.append(advanced);
  const riskArgs=controls(advanced,[['lot',t('避險單位','Hedge lot'),1,.001],['band',t('殘餘 Δ 門檻','Delta band'),0,0],['initial',t('每賣方原始額','Initial per short'),120000,1],['maint',t('維持額','Maintenance'),90000,1],['stop',t('停損 %（0 關）','Stop % (0 off)'),0,0,100],['hedge',t('避險間隔日（0 關）','Hedge interval (0 off)'),0,0,60,1],['cost',t('避險每 Delta 成本','Cost per Delta unit'),.1,0],['rate',t('利率 %','Rate %'),2,-10,30],['carry',t('股息 %','Yield %'),0,0,30]]);
  say(advanced,t('賣方每口固定保證金假設，不抵減跨腿風險。收盤權益低於維持額，下一可成交日嘗試平倉。避險為連續單位指數曝險，以當日結算 IV 計算。缺指數或 IV 不調整。','Illustrative flat margin per short without offsets. Next tradable exit after a breach. Hedge with index exposure at settlement IV. Skip missing marks.'));
  const run=runner(body,o=>{
   const x={...args(),...riskArgs(),feeMode:fees.value,offset:offset.value==='vertical',from:from.value,to:to.value,expiry:expiry.value,final:final.value===''?(official&&official.date<=to.value&&expiry.value===official.date?+official.price:null):final.valueAsNumber,settlementSource:final.value?'manual':official&&official.date<=to.value&&expiry.value===official.date?'reported':'pending',quotesOnly:use.value==='strict'};
   if(index.missingDates?.some(d=>typeof d!=='string'||d>=x.from&&d<=x.to))throw Error('missing sessions');
   const legs=legsFor(strategy.value,+strike.value,+gap.value),tape=setupTape(doc.days,sessions,legs,ctx.spot?.rows);
   const v=replay(tape,legs,x),line=row(o);
   stat(line,t('已實現淨額','Realized'),fmt(v.net),v.entry??'—');stat(line,t('最大回撤','Drawdown'),fmt(v.maxDD));stat(line,t('費稅','Fees'),fmt(v.totalFees));stat(line,t('含滑價','Slip included'),fmt(v.totalSlip));
   stat(line,t('避險淨額','Hedge net'),fmt(v.hedgePL-v.hedgeFees),v.rebalances+' ×');stat(line,t('未平組數','Open'),v.held,t('部分成交 ','Partial ')+v.partial);
   if(!v.closed||v.missing)say(o,t('未成交、缺報或未平倉時請核對逐日表。到期若未填正式結算指數，持倉留待結算。','Check missing fills or open positions. Without a final index, expiry remains pending.')+' · '+v.missing);
   const keys=legs.map(l=>l.n+' × '+l.k+l.cp);
   say(o,keys.join('   /   '));
   graph(o,v.path.map(q=>q.eq==null?null:q.eq-x.cash),t('含避險損益的權益變動','Equity change with hedge'));
   plot(o,['Date','Action','Qty','Debit','Fees',...keys],v.ledger.map(r=>[...r.slice(0,3),fmt(r[3]),fmt(r[4]),...r.slice(5)]),'fills');
   const margin=marginPlan(legs,x);
   say(o,x.feeMode+' · '+x.settlementSource+' · '+(margin.basis==='vertical'?t('垂直價差保證金／組 ','Vertical per set '):t('逐腿計算，其他組合不折抵／組 ','Gross, other offsets unsupported '))+fmt(margin.marg));
   link(o,'TAIFEX · Margin','https://www.taifex.com.tw/cht/5/margingReqIndexOpt');
   plot(o,['Date','Capacity','Unfilled','Residual Δ','Leg / basis / fill / cost per set [fee / tax]'],v.path.map(q=>[q.date,q.capacity,q.remainder,fmt(q.residual),q.detail.map(r=>r.join(' / ')).join(' · ')]),'execution');
   plot(o,['Date','Open','Fill','Equity','Margin','Call','Δ','Hedge','Status'],v.path.map(q=>[q.date,q.held,q.filled,fmt(q.eq),fmt(q.margin),fmt(q.call),fmt(q.delta),fmt(q.hedgeUnits),q.tag]),'daily');
   const friction=el('details');o.append(friction);friction.append(el('summary',t('費率與參與率交叉測試','Fees and participation')));
   say(friction,t('依盤後成交量估算整組上限，未重建盤中排隊。未平倉時損益留白。','Daily volume cap without queue data. Only closed P/L shown.'));
   const costs=[];
   for(const participation of new Set([1,5,10,x.participation]))for(const fee of new Set([0,x.fee,2*x.fee||1]))for(const slip of new Set([0,x.slip,2*x.slip||1]))for(const days of new Set([1,x.days])){
    const q=replay(tape,legs,{...x,participation,fee,slip,days});
    costs.push([days,participation,fee,slip,q.entry||'—',q.partial,q.held,q.closed?t('結清','Closed'):q.entry?t('未平','Open'):t('未成交','No fill'),q.closed?fmt(q.net):'—']);
   }
   plot(friction,['Days','Vol %','Fee','Slip','Entry','Partial','Open','Status','P/L'],costs,'cost-grid');
   const broader=el('div');friction.append(broader);
   button(friction,t('分析 324 組參數穩定性','Compare 324 parameter sets'),()=>{
    broader.replaceChildren();
    const cases=sensitivity(tape,legs,x),closed=cases.filter(v=>v.status==='closed').length;
    say(broader,t('已結清／未成交／未平倉 ','Closed / empty / open ')+[closed,cases.filter(q=>q.status==='empty').length,cases.filter(q=>q.status==='open').length].join(' / '));
    say(broader,t('費用為每口單邊手續費，滑價為點數。成交率依累計進場組數除以目標，損益範圍僅計結清樣本。','One-way fee per contract. Slippage in points. Entry sets divided by target. P/L range uses closed runs only.'));
    plot(broader,['Field','Level','N','Closed','Empty','Open','Partial','Fill %','Low','Median','High','Range'],stability(cases).map(r=>[...r.slice(0,7),...r.slice(7).map(fmt)]),'stability');
    const pairs=neighbours(cases);
    say(broader,t('每次僅調一項至下一格。轉向／可比組數 ','One adjacent change. Sign flips / comparable ')+pairs.filter(v=>v.at(-1)==='flip').length+' / '+pairs.filter(v=>v.at(-1)!=='excluded').length);
    plot(broader,['Days','Vol %','Fee','Slip','Change','To','A','B','Net A','Net B','Δ','Sign'],pairs,'neighbours');
    plot(broader,['Days','Vol %','Fee','Slip','Entry','Filled','Fill %','Fill','State','Net'],cases.map(v=>[v.days,v.participation,v.fee,v.slip,v.entry||'—',v.filled,fmt(v.rate),v.fill,v.status,v.net??'—']),'grid324');
   });
   const grid=box(o,t('參數敏感度','Sensitivity grid'),t('橫向為滑價倍數，縱向為持有天數。無完整平倉結果保留空白。','Slippage multiples across and holding periods down. Only closed results.'));
   const matrix=[...new Set([1,2,3,x.days,5,10])].sort((a,b)=>a-b).map(days=>[days,...[0,.5,1,2,3].map(f=>replay(tape,legs,{...x,days,slip:x.slip*f}).net)]);
   const drill=el('div');grid.append(drill);
   const tableEl=table(grid,['Days','0×','0.5×','1×','2×','3×'],matrix.map(r=>r.map(fmt)));
   for(const [i,r] of tableEl.querySelectorAll('tbody tr').entries())for(const [j,td] of [...r.cells].entries())if(j){
    const variant={...x,days:matrix[i][0],slip:x.slip*[0,.5,1,2,3][j-1]},z=replay(tape,legs,variant);
    td.replaceChildren();button(td,z.closed?fmt(z.net):z.entry?t('未結清','Open'):t('無成交','Empty'),()=>{
     drill.replaceChildren();say(drill,variant.days+' d · '+variant.slip+' pt');
     plot(drill,['Date','Action','Qty','Debit','Fees',...keys],z.ledger,'variant');
    });if(z.closed)td.style.boxShadow='inset 0 -4px '+(z.net>=0?'#0c907e':'#c76646');
   }
   const bar=row(o),name=field(bar,t('比較名稱','Run name'),month.value+' '+strategy.value,{maxlength:45});
   const capital=field(bar,t('獨立本金代號','Capital ID'),'A',{maxlength:36}),plan=field(bar,t('原計畫','Plan'),'',{maxlength:220}),reason=field(bar,t('偏離原因','Deviation'),'',{maxlength:220});
   const record={version:2,source:'TXO daily',at:new Date().toISOString(),legs,x,month:month.value,strategy:strategy.value,result:v};
   button(bar,t('加入策略組合','Save to portfolio'),()=>{
    const prior=read(plansKey,[]);
    if(!capital.value.trim())return alert('Capital ID');
    Object.assign(record,{allocation:capital.value.trim().toUpperCase(),plan:plan.value,reason:reason.value});
    if(prior.some(r=>r.month===record.month&&JSON.stringify([r.legs,r.x])===JSON.stringify([legs,x])))return alert(t('已存入相同試算，避免重複本金。','Already saved.'));
    if(!name.value.trim()||prior.length>=60)return alert(t('最多 60 組，請輸入名稱。','Name required. Limit 60.'));
    if(save(plansKey,[{...record,name:name.value.trim(),id:crypto.randomUUID()},...prior]))say(o,t('已加入「策略與績效」。','Saved to Performance.'));
   });
   link(bar,t('Python 逐日重算','Python daily audit'),'assets/replay.py.txt');
   say(o,t('下載程式和完整回放後執行 python replay.py.txt complex.json。避險口數依設定單位取整，使用指數近似，未模擬期貨委託簿。','Run python replay.py.txt complex.json. Hedge lots use an index proxy without futures order books.'));
   button(bar,t('匯出完整回放','Export full run'),()=>download('complex.json','application/json',JSON.stringify({...record,tape:tape.filter(r=>r.date>=x.from&&r.date<=x.to)})));
  });
  fees.onchange=offset.onchange=strategy.onchange=run;
 }
 month.onchange=()=>refresh().catch(()=>say(body,t('資料無法載入','Data unavailable')));await refresh();
}
function performance(p){
 replayFile(p);
 const runs=read(plansKey,[]);
 const a=box(p,t('策略與績效','Performance'),t('勾選同期間已結清的研究結果，按投入資金合併。每組使用獨立資本，缺少權益值會中斷加總。','Combine closed tests with identical date ranges and independent capital. Missing equity breaks aggregation.'));
 if(!runs.length)say(a,t('請先在多腿回放儲存試算。','Save a multi-leg run first.'));
 if(runs.length>=2){
  const choices=runs.map((r,i)=>[String(i),r.name+' · '+r.at]);
  const g=row(a),left=select(g,'A',choices),right=select(g,'B',choices,'1'),result=el('div');a.append(result);
  const compare=()=>{result.replaceChildren();const item=i=>{const {legs,x,month}=runs[+i.value];return {month,legs,x}};plot(result,['Field','A','B'],positionDiff(item(left),item(right)),'versions')};
  left.onchange=right.onchange=compare;compare();
 }
 if(runs.length){
  const summary=el('details');a.append(summary);summary.append(el('summary',t('計畫、執行及偏離摘要','Plans, executions and deviations')));
  const rows=runs.map(r=>[r.name,r.plan||'—',r.reason||'—',r.x.qty,r.result.entry||'—',r.result.partial,r.result.forced,fmt(r.result.totalFees),fmt(r.result.totalSlip),fmt(r.result.hedgeFees),r.result.closed?fmt(r.result.net):'—']);
  say(summary,t('有填偏離原因 ','Reported deviations ')+runs.filter(r=>r.reason?.trim()).length+' / '+runs.length+t('，未填計畫 ',' · No plan ')+runs.filter(r=>!r.plan?.trim()).length);
  plot(summary,['Name','Plan','Deviation','Qty','Entry','Partial','Forced','Fees','Slippage','Hedge cost','Net'],rows,'review');
 }
 const pool=field(row(a),t('共用資金上限（留空採獨立本金）','Shared capital limit (blank for separate accounts)'),'',{type:'number',min:1});
 say(a,t('共用模式按每筆原本金整額預留，平倉次日才可重用。若超額或缺當日估值，停止合併。','Reserve each full allocation through its exit date. Reject shortfalls or missing marks.'));
 const pick=[],out=el('div');
 for(const r of runs){
  const bar=row(a),c=field(bar,r.name+' · '+r.x.from+' → '+r.x.to,'',{type:'checkbox'});
  c.checked=!!r.result.closed&&r.x.from===runs[0].x.from&&r.x.to===runs[0].x.to;c.disabled=!r.result.closed;
  if(c.disabled)say(bar,t('尚未結清或無成交，排除','Open or empty, excluded'));
  const note=el('details');bar.append(note);note.append(el('summary',(r.allocation||'legacy')+' · '+t('復盤及成本','Review & costs')));
  say(note,[r.plan||'—',r.reason||'—',r.x.settlementSource,r.result.path.filter(q=>q.tag).map(q=>q.date+' '+q.tag).join(' · ')].join(' / '));
  table(note,['Date','Event','Qty','Debit','Fees'],r.result.ledger.map(a=>a.slice(0,5)));
  say(note,'Slip '+fmt(r.result.totalSlip)+' · Hedge fees '+fmt(r.result.hedgeFees));
  printable(note,r);
  if(!c.checked&&!c.disabled)say(bar,t('期間不符，預設排除','Different period, excluded'));
  pick.push([c,r]);stat(bar,'P/L',fmt(r.result.net),t('回撤 ','DD ')+fmt(r.result.maxDD));
  button(bar,t('刪除','Delete'),()=>{if(confirm(t('刪除此紀錄？','Delete run?'))&&save(plansKey,read(plansKey,[]).filter(s=>s.id!==r.id))){p.replaceChildren();performance(p)}});
 }
 function show(){
  out.replaceChildren();const selected=pick.filter(([c])=>c.checked).map(q=>q[1]);
  if(!selected.length)return;
  if(selected.some(v=>v.x.from!==selected[0].x.from||v.x.to!==selected[0].x.to)){say(out,t('請選相同起訖日。','Match start and end dates.'));return}
  if(pool.value){
   try{
    const v=pooledCapital(selected,pool.valueAsNumber);
    plot(out,['Date','Equity','Reserved','Margin','Free','Added','Released','Shortfall','Strategies'],v.rows.map(r=>[r.date,...[r.equity,r.reserved,r.margin,r.free,r.added,r.released,r.shortfall].map(fmt),r.active.join(' · ')]),'pool');
    say(out,t('釋放日為平倉後第一個可見日期，最後一日後的釋放不提前列入。','Released at the first observed date after close. No early reuse.'));
    plot(out,['Date','Strategy','Added','Reserved','Released','Margin','P/L','Pool deficit'],v.rows.flatMap(r=>r.allocations.map(a=>[r.date,...a,r.shortfall])),'funding');
    if(!v.ok)return say(out,t('額度不足，停止合併。','Capital exceeded.'));
    stat(row(out),t('共用本金報酬','Shared return'),pct((v.rows.at(-1).equity/pool.valueAsNumber-1)*100));
   }catch{say(out,t('缺估值或額度無效，停止合併。','Invalid limit or missing mark.'))}
   return;
  }
  if(selected.length>1&&(!selected.every(v=>v.allocation)||new Set(selected.map(v=>v.allocation)).size!==selected.length))return say(out,t('本金代號重複或舊試算缺代號，停止合併。','Duplicate or unknown capital ID.'));
  const dates=[...new Set(selected.flatMap(v=>v.result.path.map(r=>r.date)))].sort();
  const cash=sum(selected.map(q=>q.x.cash)),net=sum(selected.map(q=>q.result.net));
  const curve=dates.map(d=>{
   const values=selected.map(q=>{const rows=q.result.path;return d>rows.at(-1).date?rows.at(-1).eq:rows.find(b=>b.date===d)?.eq});
   return values.every(finite)?sum(values)-cash:null;
  });
  const bar=row(out);stat(bar,t('投入','Capital'),fmt(cash));stat(bar,'P/L',fmt(net));stat(bar,t('期間報酬','Return'),pct(100*net/cash));
  graph(out,curve,t('合併權益變化','Combined change'));
  plot(out,['Strategy','Allocation','P/L','Hedge','Fees','Slip','Margin call'],selected.map(r=>[r.name,pct(100*r.x.cash/cash),fmt(r.result.net),fmt(r.result.hedgePL-r.result.hedgeFees),fmt(r.result.totalFees),fmt(r.result.totalSlip),r.result.forced?'●':'—']),'allocation');
  const ranked=selected.map((v,i)=>({name:'R'+(i+1),pct:100*v.result.net/v.x.cash,dd:100*v.result.maxDD/v.x.cash})).sort((x,y)=>(y.pct-y.dd)-(x.pct-x.dd));
  table(out,[t('本機匿名比較','Local rank'),'Return %','DD %','Return − DD'],ranked.map(r=>[r.name,fmt(r.pct),fmt(r.dd),fmt(r.pct-r.dd)]));
  button(out,t('匯出匿名比較（無帳號）','Export anonymized results'),()=>csv('local-comparison',[['Run','Return %','DD %'],...ranked.map(r=>[r.name,r.pct,r.dd])]));
 }
 pool.onchange=show;for(const [c] of pick)c.onchange=show;a.append(out);show();
 const b=box(p,t('交易紀律檢查','Trading discipline'),t('匯入逐筆已平倉日誌。pnl 為扣費前損益，exposure 為名目曝險。日期可以重複。','Closed-trade journal. Gross P/L before fees, nominal exposure. Repeated days allowed.'));
 const raw=sheet(b,t('交易 CSV','Journal CSV'),'date,asset,pnl,fees,exposure\n2025-01-02,A,100,20,500\n2025-01-02,A,-70,15,500\n2025-01-03,B,-50,12,200');
 const args=controls(b,[['count',t('單日交易上限','Trades per day'),5,1,10000,1],['losses',t('連虧警示','Loss streak'),2,1,100,1],['weight',t('集中度上限 %','Concentration %'),50,0,100]]);
 runner(b,o=>{
  const x=args(),fields=['date','asset','pnl','fees','exposure'],header=raw.value.split('\n')[0].trim().split(',');
  if(header[5]==='id')fields.push('id');
  if(header.at(-1)==='deviation')fields.push('deviation');
   const {rows:list,duplicates}=auditJournal(seriesCSV(raw.value,fields)),dates=new Map(),assets=new Map();
   say(o,t('可在末欄附加 id 防止重複。重複列 ','Append id for deduplication. Duplicate rows ')+(duplicates.join(', ')||'—'));
   plot(o,['Line','ID','Date','Gross','Fees','Net'],list.map(r=>[r.line,r.id,r.date,r.pnl,r.fees,fmt(r.pnl-r.fees)]),'journal');
  let n=0,longest=0,win=0,net=0;
  for(const [i,r] of list.entries()){
   if(!dateOK(r.date)||i&&r.date<list[i-1].date||![+r.pnl,+r.fees,+r.exposure].every(finite)||+r.fees<0)throw Error('row '+(i+2));
   const value=r.pnl-r.fees;net+=value;win+=Number(value>0);n=value<0?n+1:0;longest=Math.max(longest,n);
   dates.set(r.date,1+(dates.get(r.date)||0));assets.set(r.asset,Math.abs(+r.exposure)+(assets.get(r.asset)||0));
  }
  const grid=row(o);stat(grid,'P/L',fmt(net));stat(grid,t('勝率','Win %'),pct(win*100/list.length));stat(grid,t('最長連虧','Worst streak'),longest,longest>=x.losses?'⚠':'');stat(grid,t('超量日','Over limit'),[...dates.values()].filter(n=>n>x.count).length);
  say(o,t('可在 id 後附加 deviation 欄，填偏離原因。每週自星期一開始。連虧按扣費後損益跨期累計，各期列出期間內達到的最長連虧。','Optional deviation after id. Weeks begin on Monday. Each period shows the longest after-fee losing streak reached, including prior periods.'));
  for(const unit of ['week','month'])plot(o,[unit,'N','Fees','Net','Losing streak','Negative after fees','Deviation','Lines'],discipline(list,unit).map(r=>[...r.slice(0,6),fields.includes('deviation')?r[6]:'—',r[7]]),'discipline-'+unit);
  const bucket=new Map();
  for(const r of list){const v=bucket.get(r.date)||[0,0];v[0]+=+r.fees;v[1]+=r.pnl-r.fees;bucket.set(r.date,v)}
  plot(o,t(['日期','交易筆數','成本','扣費後','超量'],['Date','Trades','Fees','Net','Over limit']),[...dates].map(([d,count])=>[d,count,...bucket.get(d).map(fmt),count>x.count?'⚠':'—']),'discipline');
  say(o,t('排除重複紀錄 ','Duplicates excluded ')+duplicates.length+t(' · 成本使損益轉負 ',' · Turned negative after fees ')+list.filter(r=>r.pnl>=0&&r.pnl-r.fees<0).length);
  const total=sum([...assets.values()]);table(o,['Asset','Exposure','Share','Limit'],[...assets].map(([k,v])=>[k,fmt(v),total?pct(v*100/total):'—',total&&v*100/total>x.weight?'⚠':'—']));
 });
}

async function volatility(p){
 const bench=el('details');p.append(bench);
 bench.append(el('summary',t('Heston 次日誤差與逐日剔除檢驗','Heston next-day errors and leave-one-out')));
 const test=modelDates();
 say(bench,t('固定歷史樣本，依可比日等權。缺中價及訓練不足不計。正數代表 Heston 誤差較大。有效日 ','Frozen benchmark, equal-day mean. Positive = higher Heston RMSE. Comparable dates ')+test.n+' / '+test.rows.length+' · Δ '+fmt(test.delta));
 plot(bench,['Fit','Next','Train N','Matched','Heston','Fixed','Excluded','Δ','Mean Δ excl. day','Sign'],test.rows.map(v=>v.map(q=>finite(q)?fmt(q):q??'—')),'heston-dates');
 const [idx,ctx,options]=await Promise.all([load('option-history'),load('research-context'),load('options')]);
 const s=ctx.spot?.rows||{},a=box(p,t('歷史波動率微笑','Historical volatility smiles'),t('一般盤買權。取雙邊中價，排除價差超過中價一半的履約價。近價平由有效 IV 中選取。到期日可自行校正。','Regular-session calls. Two-sided mid, relative spread ≤ 50%. Nearest valid strike. Verify expiry.'));
 const m=select(row(a),t('月契約','Month'),items(samples(idx)),titleDate(idx.dates.at(-1))),panel=el('div');a.append(panel);let seq=0;
 async function render(){
  const n=++seq;panel.replaceChildren();const doc=await load('option-history/TXO/'+m.value);if(n!==seq)return;
  const dates=Object.keys(doc.days).filter(d=>s[d]>0).sort();
  if(!dates.length)return say(panel,t('此期別無同日現貨。','No matching spot.'));
  const bar=row(panel),exp=field(bar,t('到期','Expiry'),expiryOf('',m.value).expiry,{type:'date'});
  const args=controls(panel,[['rate',t('利率 %','Rate %'),2,-10,50],['carry',t('股息 %','Yield %'),0,0,50],['width',t('價平上下 %','Wing %'),4,.1,100]]);
  const out=el('div');panel.append(out);
  function show(){
   out.replaceChildren();const end=exp.value,{rate,carry,width}=args();
   if(!dateOK(end))return;
   const history=dates.filter(d=>d<end).map(d=>{
    const line=optionLine(doc.days[d],d,end,s[d],rate,carry,'C').filter(r=>r.price&&Math.abs(r.k/s[d]-1)*100<=width);
    const near=k=>line.filter(l=>l.iv).sort((a,b)=>Math.abs(a.k-k)-Math.abs(b.k-k))[0];
    const atm=near(s[d]),left=near(s[d]*.98),right=near(s[d]*1.02);
    const skew=left&&right&&left.k<right.k?left.iv-right.iv:null;
    const pos=idx.dates.indexOf(d),win=idx.dates.slice(pos,pos+21),rv=pos>=0&&win.length===21&&win.every(k=>s[k]>0)&&!idx.missingDates?.some(k=>k>=d&&k<=win.at(-1))?hv(win.map(k=>s[k])):null;
    return {d,line,atm,skew,rv};
   });
   if(!history.length)return say(out,t('沒有到期前的有效日期。','No pre-expiry data.'));
   showSurface(out,doc,history,m.value,end,s,rate,carry);
   const slider=field(row(out),t('拖曳回放','Replay'),history.length-1,{type:'range',min:0,max:history.length-1,step:1});
   const frame=el('div');out.append(frame);
   slider.oninput=()=>{
    const {d,line,atm}=history[+slider.value];frame.replaceChildren();
    const days=interval(d,end),g=row(frame);
    stat(g,d,fmt(s[d]),days+' D');stat(g,'ATM IV',pct(atm?.iv),fmt(atm?.k));stat(g,'IV / K',line.filter(r=>r.iv).length+' / '+line.length);
    say(frame,t('剩餘日數 ','DTE ')+days+t(' · 以下比較只取相同天期。缺現貨、雙邊價或價差過寬均略過。',' · Fixed tenor only. Missing spot or poor quotes excluded.'));
    runner(frame,async o=>{
     const peers=[];
     for(const month of samples(idx).filter(k=>k<=m.value).slice(0,12)){
      const expiry=month===m.value?end:expiryOf('',month).expiry,at=new Date(Date.parse(expiry)-days*86400000).toISOString().slice(0,10);
      if(!(s[at]>0)||at>d)continue;
      const src=month===m.value?doc:await load('option-history/TXO/'+month);
      if(!src.days[at])continue;
      const wing=optionLine(src.days[at],at,expiry,s[at],rate,carry,'C').filter(r=>r.price&&r.iv);
      const iv=f=>wing.filter(l=>Math.abs(l.k/s[at]-f)<.01).sort((a,b)=>Math.abs(a.k/s[at]-f)-Math.abs(b.k/s[at]-f))[0]?.iv;
      if(wing.length)peers.push([at,month,days,...[.98,1,1.02].map(k=>fmt(iv(k)))]);
     }
     table(o,['Date','TXO','DTE','98%','ATM','102%'],peers);
     if(peers.length<2)say(o,t('同天期樣本不足','Insufficient matched samples'));
    },t('比較近十二個月契約','Match up to 12 expiries'),false);
    graph(frame,line.map(r=>r.iv),t('由低至高履約價 · IV %','Strike low to high · IV %'));
    if(line.length>=3){
     const ds=density(line,rate,days/365);
     say(frame,ds.valid?t('區間內風險中立權重合計 ','Interior risk-neutral mass ')+pct(ds.total*100)+t('。不涵蓋尾端，不能當作實際勝率。',' • excludes tails. No real-world forecast.'):t('價格違反單調、價差界限或凸性，僅列原始斜率差，暫停機率估算。','Slope or convexity failure. Raw differences only.'));
     plot(frame,['K','Δ slope','Mass %'],ds.points.map(([k,w,v])=>[k,num(w,6),v==null?'—':num(v*100,4)]),'neutral');
     if(atm&&ds.valid&&line.length>=4)runner(frame,o=>{
      const log=calibrate(line,{spot:s[d],future:s[d],kind:'C',rate,carry,days,vol:atm.iv,kappa:2,borrow:0,dividend:0,exDay:0});
      say(o,t('近價平最多五檔校準，另保留一至四檔驗證，依訓練誤差排序。24 步、800 路徑。','Separate validation strikes. Ranked by training RMSE. 24 steps, 800 paths.'));
      table(o,['ρ','ξ','Long σ','RMSE','N','Holdout RMSE','N'],log.map(r=>[r.rho,r.xi,fmt(r.longVol),fmt(r.rmse),r.observations,fmt(r.validation),r.validationN]));
     },t('以中價校準 Heston','Fit Heston to mids'),false);
    }
    plot(frame,['K','Mid','IV %','Spread %','Volume'],line.map(q=>[q.k,fmt(q.price),fmt(q.iv),fmt(q.spread),q.volume]),'smile');
   };slider.oninput();
   graph(out,history.map(r=>r.skew),t('偏斜 · 接近 98% 與 102% 現貨的 IV 差','Skew • nearest 98% minus 102% spot IV'));
   say(out,t('後 20 日實現波動僅供事後比較，天期可能與選擇權不同。','Forward 20-session realized volatility is retrospective and tenor may differ.'));
   say(out,t('RV +20 僅供事後檢視。未滿 20 個報酬或期間缺報均待觀察。','Forward RV is ex post only. Incomplete windows pending.'));
   plot(out,['Date','ATM','IV %','Skew','RV +20','IV − RV'],history.map(({d,atm,skew,rv})=>[d,atm?.k,fmt(atm?.iv),fmt(skew),fmt(rv),fmt(atm?.iv&&rv!=null?atm.iv-rv:null)]),'iv-rv');
   const filings=box(out,t('公告與指數 IV','Disclosures and index IV'),t('盤後或缺時刻從下個交易日起算。僅列指數 IV，非個股 IV。公司公告與指數變化的時間關係不代表因果。','One session on each side. Index changes do not imply causality.'));
   const keyword=field(row(filings),t('公司或主旨','Company or title'),'',{type:'search'}),b=el('div');filings.append(b);
   keyword.oninput=()=>{
    b.replaceChildren();const iv=d=>history.find(h=>h.d===d)?.atm?.iv;
    const rows=(ctx.events?.rows||[]).filter(r=>r.date>=history[0].d&&r.date<=history.at(-1).d&&[r.code,r.subject].join(' ').toLowerCase().includes(keyword.value.toLowerCase()));
    plot(b,['Date','Reaction','ID',t('公告','Event'),'Prior','TXO IV','Δ'],rows.map(r=>{
     const when=String(r.time||'').match(/^([01]\d|2[0-3]):[0-5]\d/)?.[0]||'23:59',day=reactionDay(idx.dates,r.date,when);
     const prev=day?iv(idx.dates.filter(d=>d<day).at(-1)):null,next=day?iv(day):null;
     return [r.date,day??'—',r.code,r.subject,fmt(prev),fmt(next),fmt(prev&&next?next-prev:null)];
    }),'iv-events');
   };keyword.oninput();
  }
  button(panel,t('套用條件','Apply'),show);panel.addEventListener('input',e=>{if(!out.contains(e.target))out.replaceChildren()},{once:false});show();
 }
 m.onchange=()=>render().catch(()=>say(panel,'—'));await render();
 const b=box(p,t('期限品質檢查','Term diagnostics'),options.date+t(' · 同履約價總變異下降提示，期限使用第三個週三估計，需再核對。',' • falling total variance at fixed strike. Estimated third Wednesday.'));
 const rs=options.rows.filter(r=>r.date===options.date&&r.contract==='TXO'&&r.session==='一般'&&/^\d{6}$/.test(r.month)&&r.cp==='C');
 const curves=[...new Set(rs.map(r=>r.month))].sort().map(month=>{
  const end=expiryOf('',month).expiry;
  return {month,days:interval(options.date,end),line:optionLine(rs.filter(r=>r.month===month).map(r=>[r.strike,r.cp,r.last,r.volume,r.oi,r.price,r.bid,r.ask]),options.date,end,s[options.date],2,0,'C')};
 }).filter(c=>c.days>0);
 table(b,['Near','Far','Pairs','Flags'],termQuality(curves));
 say(b,t('雙邊價差不逾中價五成、IV 可解、另有量的樣本分列。盤後報價不保證成交。末欄列近遠月總變異倒掛履約價。','Valid spread ≤50%, solved IV and solved with volume. No fill guarantee. Last column lists inverted total variance strikes.'));
 table(b,['Month','All','Spread OK','IV','IV + Vol','Flagged K'],surfaceChecks(curves).map(v=>[v.month,v.total,v.quoted,v.solved,v.liquid,v.flagged.join(' · ')||'—']));
 runner(b,o=>{
  const spot=s[options.date],chain=curves.flatMap(c=>c.line.filter(r=>r.iv>0&&r.price>0).sort((a,b)=>Math.abs(a.k-spot)-Math.abs(b.k-spot)).slice(0,3).map(v=>({...v,days:c.days})));
  if(new Set(chain.map(r=>r.days)).size<2)throw Error('至少兩期 / 2 tenors');
  const started=globalThis.performance.now();
  const log=calibrate(chain,{spot,future:spot,kind:'C',rate:2,carry:0,vol:chain[0].iv,kappa:2,borrow:0,dividend:0,exDay:0});
  const best=log[0];
  table(o,['N','Heston RMSE','Fixed σ RMSE','Fixed IV %','Δ RMSE'],[[best.validationN,fmt(best.validation),fmt(best.fixed),fmt(best.vol),finite(best.validation)&&finite(best.fixed)?fmt(best.validation-best.fixed):'—']]);
  say(o,t('兩模型使用相同留出合約和訓練期初始波動率。差值為 Heston 減固定波動率，僅供誤差比較。','Identical held-out contracts and training volatility. Difference = Heston minus fixed.'));
  say(o,t('只依訓練誤差排序。同日最遠月全數留出，尚未檢驗未來日期。訓練天期 ','Ranked on fit only. Same-day longest tenor held out. Training days ')+best.train.join(', ')+' → '+best.holdout+' d · '+log.length+'/12 · '+Math.round(globalThis.performance.now()-started)+' ms');
  say(o,t('有限格點不保證收斂。','A finite grid cannot establish convergence.')+' '+best.errors.join(' / '));
  table(o,['ρ','ξ','Long σ','Fit RMSE','N','Holdout','N'],log.map(r=>[r.rho,r.xi,fmt(r.longVol),fmt(r.rmse),r.observations,fmt(r.validation),r.validationN]));
 },t('跨期 Heston 格點驗證','Multi-tenor Heston grid'),false);
}

function budgets(p){
 const a=box(p,t('現金流避險與風險限額','Hedge and risk limits'),t('請用同幣別、同日期的每日營運損益及一單位避險損益。正數為收益。範例為合成演練資料，所有計算在本機。','Use aligned daily business P/L and one hedge unit P/L in one currency. Gains positive. Synthetic example, processed locally.'));
 const s=sheet(a,t('同日損益','Daily P/L'),'date,cash,hedge\n'+Array.from({length:200},(_,i)=>[new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),Math.round(760*Math.sin(i*.71)+300*Math.cos(i)),Math.round(-600*Math.sin(i*.71)+200*Math.cos(i*.2))].join(',')).join('\n'));
 const sampleText=s.value;
 const book=field(row(a),t('部門／帳簿','Book'),'A',{maxlength:40}),key='insight-budgets-v1';
 const policy=row(a),owner=field(policy,t('制定代號','Owner alias'),'',{maxlength:30}),reviewer=field(policy,t('覆核代號','Reviewer alias'),'',{maxlength:30}),effective=field(policy,t('生效日','Effective'),new Date().toISOString().slice(0,10),{type:'date'});
 say(a,t('僅供本機記錄，不驗證簽核身分。兩個代號需不同，請勿填真名。','Local record only. Use distinct aliases. Identities are unverified.'));
 const limits=read(key,[]),b=box(p,t('已儲存限額','Saved limits'),t('同名帳簿保留最近 50 筆版本。僅存限額、計算假設與結果摘要。','Last 50 revisions across books. Limits, assumptions and summary only.'));
 function display(){
  b.querySelectorAll('.rs-grid,.rs-export').forEach(e=>e.remove());
  table(b,['Revision','Owner','Reviewer','Effective','Book','Time','N','Hedge %','ES','Limit','Status'],limits.map(z=>[z.revision??"—",z.owner||"—",z.reviewer||"—",z.effective||"—",z.name,z.date,z.n,z.x.ratio,fmt(z.es),fmt(z.x.cap),z.status]));
 }
 if(limits.length)display();
 const args=controls(a,[['ratio',t('避險比例 %','Hedge %'),50,-500,500],['cost',t('每單位每日成本','Unit cost/day'),0,0],['cl',t('信賴水準 %','Confidence %'),95,80,99.9],['cap',t('每日 ES 限額','Daily ES cap'),1000,0],['cash',t('可用資金','Capital'),10000,1],['block',t('循環抽樣區塊日數','Block length'),5,1,100,1],['periods',t('模擬日數','Simulated days'),60,1,500,1],['seed',t('亂數種子','Seed'),56,1,1000000,1]]);
 runner(a,o=>{
  const data=dated(s.value,['cash','hedge']),x=args(),c=x.cl/100;
  if(data.length<100||data.length*(1-c)<4.99999999){say(o,t('樣本不足。需至少 100 日且不少於五筆尾端觀測。','Insufficient sample. Need 100 days and 5 tail observations.'));return}
  const pnl=ratio=>data.map(d=>d.cash+ratio/100*d.hedge-Math.abs(ratio/100)*x.cost);
  const arr=pnl(x.ratio),r=lossMethods(arr,c,x.seed),sample=r.history.count>=5&&arr.length>=100;
  const basis=sampleText===s.value?'示例演練 / Demo':'自訂輸入 / Custom';
  say(o,basis);
  if(!sample){say(o,t('至少 100 日且尾端至少五筆才能估計風險及判定限額。','Need 100 days and 5 tail observations.'));return}
  const split=Math.floor(data.length*.7),ratio=hedgeRatio(data.slice(0,split).map(r=>r.cash),data.slice(0,split).map(r=>r.hedge));
  const rms=vs=>Math.sqrt(sum(vs.map(v=>v*v))/vs.length);
  table(o,['Training','Validation','Hedge','OOS RMS','OOS hedged RMS'],[[data[0].date+' → '+data[split-1].date,data[split].date+' → '+data.at(-1).date,fmt(ratio),fmt(rms(pnl(0).slice(split))),ratio!=null?fmt(rms(pnl(100*ratio).slice(split))):'—']]);
  const roll=el('details');o.append(roll);roll.append(el('summary',t('滾動避險比較','Rolling hedges')));
  const horizon=controls(roll,[['train',t('訓練日','Training days'),60,3,4000,1],['span',t('驗證日','Test days'),20,3,4000,1]]);
  runner(roll,slot=>{
   const {train,span}=horizon(),all=[];
   say(slot,t('另按換手計費。相同測試期，每隔指定日數用前窗再估，含建倉與末日平倉。缺估值整組留白。','Turnover costs over common test dates including entry and close. Prior data only. Missing fit invalidates the row.'));
   plot(slot,['Rebalance d','From','To','N','Unit cost','Turnover','Gross','Cost','Net','RMS'],hedgeCosts(data,train,span,x.ratio,x.cost).map(a=>a.map(q=>finite(q)?fmt(q):q??'—')),'hedge-turnover');
   for(const pair of new Set([train+'/'+span,'40/10','60/20','120/30'])){
    const [n,m]=pair.split('/').map(Number),folds=rollingHedge(data,n,m,x.ratio,x.cost);
    if(!folds.length)say(slot,pair+t(' · 無完整驗證窗',' · No complete fold'));
    for(const r of folds)all.push([pair,...r.slice(0,4),...r.slice(4).map(fmt)]);
   }
   if(all.length)plot(slot,['Window','Train','End','Test','End','Fit ×','No hedge','RMS','Fixed','RMS','Fit','RMS'],all,'rolling-hedges');
  });
  const candidates=[['Fixed',x.ratio],['Unhedged',0],['Min variance',ratio==null?null:100*ratio]];
  table(o,['OOS','Hedge %','Cost','Net','RMS','SD'],candidates.map(([label,h])=>{
   if(h==null)return [label,'—','—','—','—','—'];
   const arr=pnl(h).slice(split),mean=sum(arr)/arr.length;
   return [label,fmt(h),fmt(arr.length*Math.abs(h/100)*x.cost),fmt(sum(arr)),fmt(rms(arr)),fmt(Math.sqrt(sum(arr.map(v=>(v-mean)**2))/(arr.length-1)))];
  }));
  const status=!sample?t('樣本不足','Thin tail'):r.history.es>x.cap?t('超額','Breach'):t('限額內','Within');
  const g=row(o),optimal=hedgeRatio(data.map(r=>r.cash),data.map(r=>r.hedge));
  stat(g,t('歷史 ES','Historical ES'),fmt(r.history.es),status);stat(g,t('樣本內最小變異比','In-sample min variance'),optimal==null?'—':pct(optimal*100),t('忽略交易成本','Before costs'));
  stat(g,t('尾端樣本量','Tail size'),fmt(r.history.count),data.length+' d');
  say(o,t('歷史法至少 100 筆且尾端至少 5 筆才判定限額。常態參數法與 8,000 路徑常態模擬採樣本均值和標準差。','Limit status requires 100 observations and 5 tail observations. Normal and 8,000-draw Gaussian simulation use sample moments.'));
  table(o,[t('方法','Method'),'VaR','ES'],[['Historical',r.history],['Gaussian',r.normal],['Monte Carlo',r.mc]].map(([name,v])=>[name,fmt(v.var),fmt(v.es)]));
  table(o,['Hedge %','P/L','VaR','ES','Δ ES'],[...new Set([0,25,50,75,100,x.ratio])].map(k=>{const v=pnl(k),l=tail(v,c);return [k,fmt(sum(v)),fmt(l.var),fmt(l.es),fmt(l.es-tail(pnl(0),c).es)]}));
  let v=0;graph(o,arr.map(q=>v+=q),t('累計損益','Cumulative net'));
  const val=r.validation,sim=capitalStudy(arr,x.cash,x.periods,x.seed,x.block);
  const ex=riskExceptions(val);
  const trail=el('details');o.append(trail);trail.append(el('summary',t('超限日與前 100 筆觀測','Breaches and preceding 100 rows')));
  plot(trail,['Date','From','Through','Loss','VaR','Status','Cluster start'],exceptionDates(data,val).map(v=>v.map(q=>finite(q)?fmt(q):q??'—')),'breaches');
  plot(o,['Month','N','Warm-up','Breaches','%','New clusters','Longest','From prior','Sample'],exceptionMonths(data,val,c).map(r=>[...r.slice(0,4),fmt(r[4]),...r.slice(5)]),'monthly-var');
  say(o,t('連續超限跨月以 ↳ 表示，最長天數限當月。warm-up 為前 100 筆，thin 為預期尾端不足五筆。','↳ continues from prior month. Streaks count this month only. Thin if fewer than five expected tail observations.'));
  const more=el('details');o.append(more);more.append(el('summary',t('重抽樣敏感度','Resampling sensitivity')));
  runner(more,slot=>{
   const samples=resamplingGrid(arr,x).map(q=>[q.block,q.paths,q.seed,q.hits,...[q.prob,q.se,q.p99DD,q.worstDD].map(fmt),q.zeroUpper95==null?'—':num(q.zeroUpper95,3)]);
   plot(slot,['Block','N','Seed','Hits','Ruin %','SE pp','P99 DD %','Worst DD %',t('零次時 95% 上限 %','Zero-hit 95% upper %')],samples,'resample');
   say(slot,t('若未觀察到耗盡，以模擬路徑相互獨立為前提，另列單側 95% 二項上限。未納入模型誤差。','With no hits, a one-sided 95% binomial upper bound assumes independent paths. Model error is excluded.'));
  },t('比較區塊、路徑及種子','Compare simulation settings'),false);
  const iid=x.block===1?sim:capitalStudy(arr,x.cash,x.periods,x.seed,1);
  table(o,['Block','Paths','Ruin %','SE pp','P99 DD %','Worst DD %'],[...new Set([iid,sim])].map(q=>[q.block,q.paths,...[q.prob,q.se,q.p99DD,q.worstDD].map(fmt)]));
  say(o,t('重抽固定金額，若跳空後權益為負，回撤可超過 100%。零次耗盡也有抽樣誤差。','Absolute resampled P/L. Losses can exceed equity. Zero observations do not exclude ruin.'));
  if(val.length*(1-c)<5-1e-8)say(o,t('樣本外預期尾端不足五筆，超越次數僅供檢視。','Fewer than five expected out-of-sample exceptions. Descriptive only.'));
  say(o,t('超越群數 / 最長連續日 ','Clusters / longest ')+ex.clusters+' / '+ex.longest);
  link(o,t('Python 風險驗算程式','Python risk check'),'assets/replay.py.txt');
  button(o,t('下載風險驗算','Download risk audit'),()=>download('limits.json','application/json',JSON.stringify({basis,x,arr,history:r.history,sim,iid,ex,status})));
  stat(row(o),t('模擬資金耗盡比例','Simulated ruin'),pct(sim.prob),'3000 × '+x.block+'d · SE '+pct(sim.se));
  table(o,['Percentile','P/L'],sim.distribution.map(([i,v])=>[i,fmt(v)]));
  say(o,t('前 100 筆估計下一日 VaR，超越次數 ','Trailing 100 VaR exceptions ')+val.filter(v=>v[3]).length+' / '+val.length);
  plot(o,['Date','P/L','VaR (t−1)','Breach'],val.map(([i,a,v,h])=>[data[i].date,fmt(a),fmt(v),h?'⚠':'—']),'exceptions');
  button(o,t('保留限額與結果','Save policy'),()=>{
   const by=owner.value.trim(),check=reviewer.value.trim();
   if(!book.value.trim()||!by||!check||by.toLowerCase()===check.toLowerCase()||!dateOK(effective.value))return say(o,t('請填帳簿、相異代號與生效日。','Book, distinct aliases and date required.'));
   if(limits.length>=50&&!confirm(t('已達 50 版，替換最舊版本？','Replace oldest of 50 revisions?')))return;
   const next=[{revision:crypto.randomUUID(),owner:by,reviewer:check,effective:effective.value,name:basis+' · '+book.value.trim(),date:new Date().toISOString(),n:data.length,x,es:r.history.es,status},...limits].slice(0,50);
   if(save(key,next)){limits.splice(0,limits.length,...next);display()}
  });
 });
 if(limits.length)button(b,t('清除已存限額','Clear saved limits'),()=>{if(confirm(t('刪除限額紀錄？','Delete policies?'))&&save(key,[])){limits.length=0;display()}});
}
async function liquidity(p){
 const book=await load('studio'),a=box(p,t('發行商報價覆蓋率','Issuer coverage'),t('各日有效價差筆數除以樣本數。可比較穩定度，未控制各家商品組成。','Spread observations / sample count. Product mix varies.'));
 say(a,t('時間價值以歐式模型近似。提前履約、上下限、強制收回及契約調整須回查公開說明書，無法由此推算實際贖回金額。','European approximation. Early exercise, caps, recalls and adjustments require issuer terms.'));
 const args=controls(a,[['days',t('最近資料日數','Recent sessions'),90,2,300,1],['validDays',t('最低有效日','Minimum days'),5,1,300,1],['min',t('最低樣本','Min observations'),1,1,500000,1]]);
 runner(a,o=>{
  const {days,min,validDays}=args(),entries=Object.entries(book.issuerHistory||{}),dates=[...new Set(entries.flatMap(([,rs])=>rs.map(r=>r[0])))].sort().slice(-days);
  const result=entries.map(([k,rs])=>{
   const r=rs.filter(a=>dates.includes(a[0])),n=sum(r.map(b=>b[1])),sp=r.map(b=>b[4]).filter(finite);
   const mean=sp.length?sum(sp)/sp.length:null;
   return [k,sp.length,n,n?sum(r.map(b=>b[3]))*100/n:null,mean,sp.length>1?Math.sqrt(sum(sp.map(v=>(v-mean)**2))/(sp.length-1)):null];
  }).filter(r=>r[2]>=min&&r[1]>=validDays).sort((a,b)=>b[3]-a[3]);
  say(o,dates.length+t(' 個封存日。排除有效日不足者，無法推論盤中掛單穩定性。',' archived days. Minimum valid days enforced. Intraday quality unknown.'));
  table(o,t(['發行商','日數','檔次','覆蓋 %','日中位價差均值','標準差'],['Issuer','Days','N','Coverage %','Mean median','SD']),result.map(([k,...v])=>[k,...v.map(fmt)]));
 });
 const f=box(p,t('臺指期換月情境','TX roll scenario'),t('以近月賣出、遠月買入的結算價差試算。價差代表換月價格差異，實際損益另受基差收斂影響。','Sell near, buy next at settlement. Roll differential only. Basis convergence may change P/L.'));
 const bidSheet=sheet(f,t('選填同時點換月報價，近月賣量採買方、遠月買量採賣方。採 2026–27 日盤日曆及推估最後交易日，休市、已到期或日曆未知均不成交。價差不列獲利。','Optional synchronized quotes, sell near and buy far. Use 2026–27 day sessions and estimated last trading dates. Skip closed, expired and unknown dates. Gap is not profit.'),'date,near,far,nearBid,nearAsk,nearQty,farBid,farAsk,farQty');
 const settings=controls(f,[['qty',t('口數','Size'),1,1,1000,1],['mult',t('乘數','Multiplier'),200,1],['fee',t('每邊總成本','Cost per side'),60,0]]);
 runner(f,o=>{
  if(bidSheet.value.trim().includes('\n'))plot(o,['Date','Near','Far','Gap','Half spreads','Fees','Status'],quotedRoll(bidSheet.value,settings()),'quoted-roll');
  const x=settings(),rows=Object.entries(book.futures).sort(([a],[b])=>a.localeCompare(b)).map(([d,r])=>{
   if(txSession(d)===false)return [d,'—','—',null,'—','—','closed'];
   const [near,far]=r.filter(v=>v[1]>0&&/^\d{6}$/.test(v[0])&&expiryOf('',String(v[0])).expiry>=d).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
   if(!far)return [d,near?.[0]??'—','—',null,'—','—','missing'];
   const spread=far[1]-near[1],oi=near[2]+far[2];
   return [d,near[0],far[0],spread,fmt(2*x.fee*x.qty),oi?pct(far[2]*100/oi):'—',fmt(spread*x.qty*x.mult)];
  }).filter(Boolean);
  graph(o,rows.map(r=>r[3]),t('次月減近月','Next − front'));plot(o,['Date','Near','Next','Spread','Fees','Next OI %','Gap (not P/L)'],rows.reverse(),'roll');
 });
}
function replayFile(p){
 const panel=box(p,t('核對回放與帳本','Reconcile a run'),t('選取匯出的 complex.json，在此裝置重算。匯入不變更既有交易。','Open a complex.json to replay locally without changing your accounts.'));
 const file=field(row(panel),'complex.json','',{type:'file',accept:'.json'}),out=el('div');panel.append(out);
 runPreview(panel);
 file.onchange=async()=>{
  out.replaceChildren();
  try{
   const source=file.files[0];if(!source||source.size>4000000)throw Error('4 MB');
   const {version,tape,x,legs,result,month}=JSON.parse(await source.text());
   const issues=replayGaps({version,tape,x,legs,result,month});
   if(issues.length)return say(out,t('版本不相容或缺少必要欄位，請補齊再重播。','Missing fields or unsupported version. ')+issues.join(' · '));
   if(version!==2||!Array.isArray(tape)||!tape.length||tape.length>5000||!result?.ledger||!Array.isArray(legs)||legs.length>8||!/^\d{6}$/.test(month)||!x||tape.some(d=>!Array.isArray(d.bars)||d.bars.length!==legs.length))throw Error('schema / source');
   const rebuilt=replay(tape,legs,x);
   if(JSON.stringify(result)!==JSON.stringify(rebuilt))throw Error('mismatch');
   say(out,t('重算相符 · 本機重播，不代表來源經認證。','Reproduced. Source not authenticated.')+' TXO '+month+' · '+(x.quotesOnly?'bid/ask':'last override'));
   plot(out,['Date','Action','Qty','Debit','Fees',...legs.map(l=>l.cp+l.k)],rebuilt.ledger,'restored');
   plot(out,['Date','Equity','Status'],rebuilt.path.map(r=>[r.date,fmt(r.eq),r.tag]),'restored-path');
  }catch(e){say(out,t('缺來源、版本不合或結果有差異，無法重現。','Missing source or mismatched result.'))}
 };
}
function joint(p){
 const demo=['date,id,type,currency,amount,unit,fx,quote,shock,rate,reset,end,basis',
 '2025-01-01,A,income,USD,50000,sale,32,direct,,,,,',
 '2025-01-01,B,expense,TWD,500000,labor,1,direct,,,,,',
 '2025-01-01,C,raw,USD,5000,copper,32,direct,,,,,',
 '2025-01-01,D,raw,JPY,200000,oil,5,inverse,-4,,,,',
 '2025-01-01,E,floating,TWD,2000000,loan,1,direct,,3,2025-07-01,2026-01-01,365',
 '2025-01-01,F,fixed,TWD,1000000,loan,1,direct,,3,,2026-01-01,360'].join('\n');
 const a=box(p,t('企業聯合壓力測試','Business stress test'),t('本機試算。amount 為原幣金額或本金，direct 為每原幣換多少基準幣，inverse 相反。raw 的 shock 可逐項覆寫漲跌 %，留白使用整體假設。利息採單利，毛利不含融資。','Local only. Amount is positive cash or principal. Direct FX = base per unit. Raw shock overrides the basket. Simple interest outside gross margin.'));
 const area=sheet(a,t('收入、支出、原料與貸款','Cash flows and debt'),demo);
 const g=row(a),day=field(g,t('基準日','As of'),'2025-01-01',{type:'date'}),base=field(g,t('基準幣','Base'),'TWD',{maxlength:3});
 const args=controls(a,[['fx',t('外幣漲跌 %','FX %'),-5,-99,500],['raw',t('原料漲跌 %','Raw %'),10,-99,500],['bp',t('浮息變動 bp','Floating bp'),100,-5000,5000],['hedge',t('避險 %','Hedge %'),50,0,100],['fee',t('名目成本 bp','Cost bp'),5,0,10000]]);
 const assets=sheet(a,t('選填部位，股數或乘數後數量。stock、歐式 C / P。','Optional stock / European C or P. Signed units incl multiplier.'),'date,id,ccy,fx,quote,kind,qty,spot,strike,days,vol,rate,carry');
 const markets=controls(a,[['stock',t('股價 %','Stock %'),-10,-99,500],['vol',t('波動率變動百分點','IV pp'),5,-99,500],['elapsed',t('經過日數','Days'),0,0,3650,1]]);
 const past=sheet(a,t('選填歷史衝擊（自行提供，覆寫個別原料假設）','Optional historical shocks, override raw inputs'),'date,fx,raw,bp,stock,vol');
 const flat=field(row(a),t('零衝擊核對（停用個別漲跌和成本）','Zero shock incl. overrides and fees'),'',{type:'checkbox'});
 runner(a,o=>{
  const x={...args(),...markets(),base:base.value,day:day.value};
  let src=area.value;if(flat.checked){Object.assign(x,{fx:0,raw:0,bp:0,fee:0,vol:0,stock:0,elapsed:0});src=src.split('\n').map((s,i)=>{let r=s.split(',');if(i&&r.length===13)r[8]='';return r.join(',')}).join('\n')}
  const result=flowStress(src,x),{lines,margin,stressedMargin,summary}=result;
  const example=area.value===demo&&!assets.value.trim().includes('\n')&&!past.value.trim().includes('\n');
  const basis=example?'示例演練 / Demo':'自訂情境 / Scenario';
  say(o,basis+' · '+x.day+' · '+x.base+t('。先換匯，再套用原料及利率變動。假設等比例抵銷衝擊，成本按避險名目收取。',' · FX first, then raw material and rates. Proportional offset less notional costs.'));
  const stats=row(o);stat(stats,t('原毛利率','Margin'),pct(margin));stat(stats,t('壓力毛利率','Stressed'),pct(stressedMargin));stat(stats,t('淨變動','Net change'),fmt(summary.net),x.base);
  const portfolio=stressAssets(assets.value,x,lines),delta=sum(portfolio.map(r=>r.net)),combined=summary.net+delta;
  stat(stats,t('含部位合計','Including positions'),fmt(combined),x.base);
  if(portfolio.length)table(o,['ID','Kind','CCY','Value','Market Δ','FX Δ','Total'],portfolio.map(v=>[v.id,v.kind,v.ccy,...[v.initial,v.local,v.exchange,v.net].map(fmt)]));
  const scenarios=[];
  if(!flat.checked&&past.value.trim().includes('\n')){
   const clean=src.split('\n').map((r,i)=>{const p=r.split(',');if(i)p[8]='';return p.join(',')}).join('\n');
   const samples=dated(past.value,['fx','raw','bp','stock','vol']);
   if(samples.length>250||samples.some(v=>v.date>x.day||v.stock<=-100))throw Error('history ≤ 250 · as of '+x.day);
   for(const v of samples){
    const h={...x,...v},z=flowStress(clean,h),pl=sum(stressAssets(assets.value,h,z.lines).map(r=>r.net));
    scenarios.push([v.date,z.summary.net,pl,pl+z.summary.net]);
   }
   plot(o,['Historical input','Business','Assets','Total'],scenarios,'historical-input');
  }
  const grid=[...new Set([0,25,50,75,100,x.hedge])].sort((a,b)=>a-b).map(hedge=>{const z=flowStress(src,{...x,hedge});return [hedge,z.summary.gross,z.summary.offset,z.summary.cost,z.summary.net,z.stressedMargin]});
  table(o,['Hedge %','Gross','Offset','Cost','Net','Margin %'],grid.map(r=>r.map(fmt)));
  table(o,['CCY','Revenue','Costs','New revenue','New costs'],result.by.map(([k,...r])=>[k,...r.map(fmt)]));
  plot(o,['ID','Type','CCY','Unit','FX','Initial','Δ FX','Δ raw','Δ rate','Offset','Cost','Net','Days','Basis'],lines.map(r=>[r.id,r.type,r.ccy,r.unit,...[r.exchange,r.initial,r.fxChange,r.materialChange,r.interest,r.offset,r.cost,r.net].map(fmt),r.reprice,r.basis]),'stress');
  const bridge=grossBridge(lines);
  const costs=el('details');o.append(costs);costs.append(el('summary',t('拆解售價、銷量與採購變化','Price, volume and purchasing bridge')));
  say(costs,t('追加假設僅適用本表，維持原避險金額，融資另列。採購變動套用所有非融資成本。','Additional shocks in this table only. Fixed hedge amount. Purchasing applies to all operating costs.'));
  const changes=controls(costs,[['price',t('售價 %','Price %'),0,-100,1000],['volume',t('銷量 %','Units %'),0,-100,1000],['buy',t('採購 %','Purchases %'),0,-100,1000]]);
  runner(costs,slot=>{
   const {price,volume,buy}=changes(),f=grossFactors(lines,price,volume,buy),totals=f[0]?.slice(1).map((_,i)=>sum(f.map(q=>q[i+1])));
   if(!totals)return;
   plot(slot,['ID','Base','FX','Price','Units','Purchases','Raw','Interaction','Offset','Fees','New'],[...f,['Σ',...totals]].map(([id,...r])=>[id,...r.map(fmt)]),'margin-bridge');
   say(slot,'Σ Δ '+fmt(totals.at(-1)-totals[0])+' · '+t('融資淨變動 ','Financing ')+fmt(bridge.finance));
  });
  const sweep=el('details');o.append(sweep);sweep.append(el('summary',t('810 組聯合衝擊比較','810 joint shocks')));
  say(sweep,t('基於本次輸入，保留個別原料覆寫、時間與波動假設。依絕對損益排序，非機率預測。','Absolute P/L ranking on current inputs. Raw overrides, time and IV held fixed. No probabilities.'));
  button(sweep,t('計算情境與原因','Run scenarios'),()=>{
   const matrix=[];let missing=0;
   for(const fx of [-5,0,5])for(const raw of [-10,0,10])for(const bp of [-100,0,100])for(const hedge of [0,25,50,75,100])for(const fee of [0,5])for(const stock of [-10,0,10]){
    const u={...x,fx,raw,bp,hedge,fee,stock};
    try{
     const z=flowStress(src,u),r=z.summary,asset=sum(stressAssets(assets.value,u,z.lines).map(v=>v.net));
     matrix.push([fx,raw,bp,hedge,fee,stock,r.fxChange,r.materialChange,r.interest,r.offset,-r.cost,asset,r.net+asset]);
    }catch{missing++}
   }
   sweep.querySelector('[data-grid]')?.remove();
   const grid=el('div');grid.dataset.grid='1';sweep.append(grid);
   say(grid,matrix.length+' / 810 · '+t('無效 ','Invalid ')+missing);
   plot(grid,['FX %','Raw %','bp','Hedge %','Fee bp','Stock %','FX','Raw incl FX','Interest','Hedge','Cost','Assets','Total'],matrix.sort((a,b)=>Math.abs(b.at(-1))-Math.abs(a.at(-1))).map(r=>r.map(fmt)),'stress-810');
  });
  say(o,t('毛利金額變動 ','Gross profit change ')+fmt(bridge.gross)+t(' · 融資淨影響 ',' · Financing ')+fmt(bridge.finance)+' = '+fmt(summary.net)+' '+x.base);
  table(o,['Type','Initial','FX','Raw','Interest','Offset','Cost','Net'],bridge.groups.map(([k,...r])=>[k,...r.map(fmt)]));
  if(bridge.offsets.length){
   say(o,t('抵銷臨界點為匯率變動後維持原始採購成本所需的原料漲跌幅。未計避險及費用。','Break-even material change after FX, before hedges and fees.'));
   table(o,['ID','CCY','Unit','Raw %','Break-even %','Gap pp','Net before hedge'],bridge.offsets.map(r=>[...r.slice(0,3),...r.slice(3).map(fmt)]));
  }
  const groups=new Map();
  for(const r of lines){
   const key=JSON.stringify([r.ccy,r.type,r.unit]);
   if(!groups.has(key))groups.set(key,[]);
   groups.get(key).push(r);
  }
  table(o,['CCY','Type','Unit','N','Base','FX','Raw','Rate','Offset','Cost','Net'],[...groups.values()].map(g=>[g[0].ccy,g[0].type,g[0].unit,g.length,...['initial','fxChange','materialChange','interest','offset','cost','net'].map(k=>fmt(sum(g.map(r=>r[k]))))]));
  say(o,t('本表按幣別及採購單位分組，金額已換算為基準幣。固定與浮動利息不計入毛利。','Amounts in base currency by unit. Interest excluded from gross margin.'));
  const small=[...groups.values()].some(g=>g.length<5)||lines.length<5||(portfolio.length>0&&portfolio.length<5)||result.by.some(([k])=>lines.filter(r=>r.ccy===k).length<5);
  const mask=field(row(o),t('匯出只保留情境設定，隱藏金額與筆數','Export assumptions only, suppress amounts and counts'),'',{type:'checkbox'});
  mask.checked=small&&!example;
  if(small)say(o,t('部分群組少於五筆，合計可能反推出個別部位。分享前請遮蔽。','Groups below five may reveal individual positions. Mask before sharing.'));
  const content=()=>JSON.stringify(mask.checked?{version:2,masked:true,assumptions:x}:{version:1,basis,assumptions:x,combined,assetChange:delta,historicalInput:scenarios,sourceCount:lines.length,overrides:src.split('\n').slice(1).filter(s=>s.split(',')[8]).length,summary,margin,stressedMargin,columns:['hedge','gross','offset','cost','net','margin'],grid},null,2);
  const preview=el('details'),body=el('textarea','',{readonly:'',rows:7,'aria-label':t('報告預覽','Report preview')});
  preview.append(el('summary',t('預覽下載內容','Preview export')),body);o.append(preview);
  mask.addEventListener('change',()=>{body.value=content()});body.value=content();
  button(o,t('依上方設定匯出報告','Export with selected privacy settings'),()=>download('report.json','application/json',content()));
 });
 const audit=box(p,t('每日模擬帳本核對','Paper reconciliation'),t('匯入每日模擬帳戶的指令 JSON，填寫固定帳本代號。在本機按可用行情重播，比對現金和持倉，保留最新快照，不改原帳戶。','Local reconstruction from journal commands. Use a stable ID. Original untouched.'));
 const accountKey=field(row(audit),t('帳本代號','Book ID'),'',{maxlength:36}),file=field(row(audit),'Journal JSON','',{type:'file',accept:'.json'});
 runner(audit,async o=>{
  const src=file.files[0],id=accountKey.value.trim();
  if(!src||src.size>4000000||!id)throw Error('JSON ≤ 4 MB / ID');
  const journal=JSON.parse(await src.text()),key='insight-paper-recon-'+id;
  const [{replayJournal},feed,raw]=await Promise.all([import('../paper/daily.mjs'),load('paper-market'),fetch(new URL('../paper/history.json',import.meta.url)).then(r=>r.json())]);
  const book=replayJournal(journal,feed,{fees:raw.fees,margin:raw.margin,fill:{expire_after_days:5}});
  const {snapshot,duplicate}=reconcilePaper(read(key,null),id,journal,book);
  if(src!==file.files[0]||id!==accountKey.value.trim())return;
  if(!duplicate&&!save(key,snapshot))throw Error('local storage');
  say(o,id+' · '+snapshot.day+' · '+(duplicate?t('相同快照，跳過','Already saved'):t('核對完成','Reconciled'))+' · '+t('持倉 ','Positions ')+Object.keys(snapshot.positions).length);
  plot(o,['Date','Cash Δ','Cash','Equity'],snapshot.rows,'paper-check');
 },t('重播核對','Replay journal'),false);
 const b=box(p,t('批次對帳演練','Batch reconciliation'),t('先填帳戶與批次，再貼上唯一分錄 ID 和帶正負號的金額。本機對帳與模擬下單帳本分開。','Unique entry IDs and signed amounts. Local reconciliation, separate from trading.'));
 const id=field(row(b),t('帳戶','Account'),'A',{maxlength:36}),batch=field(row(b),t('批次','Batch'),'01',{maxlength:36}),raw=sheet(b,t('對帳檔','Statement'),'id,amount\nA001,126.20\nA002,-20.10');
 runner(b,o=>{
  const account=id.value.trim(),key='insight-check-'+account;
  const rows=seriesCSV(raw.value,['id','amount']).map(r=>({id:r.id,amount:+r.amount}));
  if(!rows.length||rows.some(r=>!r.id))throw Error('ID');
  const z=auditBatch(read(key,null),account,{id:batch.value.trim(),account,entries:rows});
  if(!save(key,z))throw Error('storage');
  say(o,[account,z.skipped?t('已入帳，跳過','Duplicate skipped'):t('已核對','Reconciled'),z.ids.length,fmt(z.cents/100)].join(' · '));
 },t('核對並保存在本機','Reconcile & save locally'),false);
}

export const strategyViews=()=>[
 [t('多腿回放','Multi-leg replay'),complexes],[t('策略與績效','Performance'),performance],
 [t('波動率回放','Smile replay'),volatility],[t('企業風險限額','Hedge limits'),budgets],[t('報價與換月','Liquidity & roll'),liquidity],[t('聯合壓力與對帳','Stress & reconcile'),joint]
];

function reportRun(run){
 const {name,plan,reason,x,result:r}=run;
 const rows=[['TXO',run.month,run.strategy,run.version],['From',x.from,'Cutoff',x.to,'Created',run.at],['Plan',plan||'—'],['Deviation',reason||'—'],
 ['Legs',JSON.stringify(run.legs)],['Settings',JSON.stringify(x)],['State',r.closed?'closed':r.entry?'open':'empty','Net',r.net??'—','Fees',r.totalFees,'Slippage',r.totalSlip,'Hedge fees',r.hedgeFees,'Hedge P/L',r.hedgePL],
 ['Date','Action','Qty','Debit','Fees','Legs'],...r.ledger,['Date','Filled','Open','Equity','Margin','Call','Tag'],...r.path.map(p=>[p.date,p.filled,p.held,p.eq??'—',p.margin,p.call,p.tag])];
 return [t('策略復盤','Strategy review')+' · '+name,t('模擬結果。淨額已含交易成本。','Simulation. Net includes execution costs.'),...rows.map(a=>a.join('  |  '))].join('\n');
}
function printable(p,run){
 const d=el('details');p.append(d);d.append(el('summary',t('策略復盤報告','Strategy report')));
 const text=reportRun(run);d.append(el('textarea',text,{rows:8,readonly:'','aria-label':t('報告內容','Report')}));
 button(d,t('下載復盤文字','Download review'),()=>download('strategy-review.txt','text/plain;charset=utf-8',text));
 button(d,t('列印復盤','Print review'),()=>{
  const win=window.open('','_blank');
  if(!win)return say(d,t('請允許開啟列印頁面','Enable the print window.'));
  win.opener=null;const doc=win.document;doc.title=t('策略復盤','Strategy review');
  const pre=doc.createElement('pre');pre.style.whiteSpace='pre-wrap';pre.style.overflowWrap='anywhere';pre.textContent=text;doc.body.append(pre);win.print();
 });
}
function runPreview(panel){
 const d=el('details');panel.append(d);d.append(el('summary',t('比較兩份策略檔，不執行回放','Compare two files without replay')));
 const line=row(d),inputs=['A','B'].map(k=>field(line,k+' JSON','',{type:'file',accept:'.json'})),out=el('div');d.append(out);let generation=0;
 const show=async()=>{
  const n=++generation;out.replaceChildren();
  if(!inputs.every(i=>i.files[0]))return;
  try{
   const docs=await Promise.all(inputs.map(async i=>{const f=i.files[0];if(f.size>4000000)throw Error();return JSON.parse(await f.text())}));
   if(n!==generation)return;
   docs.forEach((v,i)=>say(out,['A','B'][i]+' · '+(replayGaps(v).join(', ')||t('必要欄位齊備','Required fields present'))));
   const diffs=compareRuns(...docs);
   const calc=el('div');out.append(calc);
   button(out,t('逐項替換並重播','Replay isolated changes'),()=>{
    calc.replaceChildren();
    try{
     const impact=isolateRuns(...docs);
     say(calc,t('以 A 為基準，每次僅換一類。費用含滑價，交互影響為剩餘差額。','Relative to A, one change at a time. Costs include slippage. Interaction is the remainder.'));
     table(calc,['A','B','Strategy','Quotes','Costs','Interaction','B − A'],[impact.map(fmt)]);
    }catch(e){say(calc,t('停止重播。請核對原始結果、雙邊報價、結清狀態、契約與日期。','Replay stopped. Check results, quotes, closure, contracts and dates.')+' '+e.message)}
   });
   if(!diffs.length)say(out,t('參數與報價沒有差異。','No differences in inputs or quotes.'));
   else plot(out,['Field','A','B'],diffs,'run-differences');
  }catch{if(n===generation)say(out,t('請選用 4 MB 內的有效 JSON。','Valid JSON ≤ 4 MB required.'))}
 };
 inputs.forEach(v=>v.onchange=show);
}
function showSurface(out,doc,history,month,end,s,rate,carry){
 const d=el('details');d.append(el('summary',t('逐日報價與曲面品質','Daily quality and source quotes')));out.append(d);
 d.ontoggle=()=>{
  if(!d.open||d.dataset.done)return;d.dataset.done='1';
  const points=[],issues=[],prior={};
  for(const {d:day} of history)for(const cp of ['C','P']){
   const q=dailySurface(doc.days[day],day,end,s[day],rate,carry,cp);
   const count=k=>q.flags.filter(r=>r[3]===k).length;
   points.push([day,month,cp,q.n,fmt(q.spread),q.solved,fmt(q.rate),finite(prior[cp])&&finite(q.rate)?fmt(q.rate-prior[cp]):'—',q.traded,count('crossed'),count('non-convex')]);
   prior[cp]=q.rate;for(const r of q.flags)issues.push([month,...r]);
  }
  say(d,t('前後日變動為可解率百分點差。凸性依相鄰有效中價的斜率檢查。','Daily change in solved share (pp). Convexity uses adjacent valid midpoint slopes.'));
  plot(d,['Date','Month','C/P','N','Spread %','Solved','IV % valid','Δ pp','IV + Vol','Cross','Convex'],points,'surface-days');
  const choose=select(row(d),t('異常日曆','Quality calendar'),[...new Set(points.map(v=>v[0]))].reverse().map(day=>{
   const group=points.filter(v=>v[0]===day);
   return [day,day+' · '+(group.some(r=>!r[5])?t('資料不足','Insufficient'):issues.filter(v=>v[1]===day).length+' flags')];
  }));
  const trace=el('div');d.append(trace);
  const draw=()=>{
   trace.replaceChildren();
   const dates=Object.keys(doc.days).sort(),index=dates.indexOf(choose.value);
   const view=issues.filter(r=>r[1]===choose.value).map(([m,day,cp,k,why,bid,ask,volume])=>{
    const near=j=>{const bar=doc.days[dates[j]]?.find(v=>v[0]===k&&v[1]===cp);return bar?dates[j]+' · '+bar.slice(6,8).map(q=>q??'—').join('/'):'—'};
    return [cp,k,why,bid??'—',ask??'—',volume??'—',['crossed','wide','missing'].includes(why)?'excluded':'mid',near(index-1),near(index+1)];
   });
   if(view.length)plot(trace,['C/P','K','Flag','Bid','Ask','Vol','Basis','Prior','Next (review)'],view,'surface-trace-'+choose.value);
   else say(trace,t('沒有可列異常，請核對有效筆數。','No flags. Check sample size.'));
  };
  choose.onchange=draw;draw();
  plot(d,['Month','Date','C/P','K','Flag','Bid','Ask','Vol','Left K','Right K'],issues,'surface-issues');
 };
}
