import {t,el,line,button,field,select,table,mount,day,dateOK,change,fmt} from './study-kit.mjs';
import {quotationMessage,needsReview} from './pipeline-health.mjs';
import {daysUntil,tradePrice,taiwanTradingAge,isStaleSource} from './model.mjs';

const num=Number.isFinite,positive=n=>num(n)&&n>0;
const stock=x=>typeof x==='string'&&/^\d{4,6}[A-Z]?$/.test(x);
const quoteKey=['code','name','underlying','market','cp','expiry','strike','ratio','date'];
export function pair(row,q,today=day(),current=true){
 const matched=q&&quoteKey.every(k=>q[k]===row[k])?q:null;
 const close=tradePrice(row.price,row.volume);
 const days=daysUntil(row.expiry,row.date),last=daysUntil(row.lastTrade,today);
 const spot=positive(row.underlyingPrice)?row.underlyingPrice:null;
 const flags=[];
 if(!current||!dateOK(row.date)||row.date>today)flags.push('old');
 if(row.lastTrade>row.expiry||row.termsDate!==row.date||!positive(row.strike)||!positive(row.ratio)||days===null||last===null)flags.push('terms');
 if((last!==null&&last<0)||(days!==null&&days<=0)||row.expiry<today)flags.push('ended');
 if(!close)flags.push('noTrade');
 if(!matched||!num(matched.spreadPct)||matched.spreadPct<0)flags.push('missing');
 if(matched&&(!positive(matched.bidVolume)||!positive(matched.askVolume)))flags.push('thin');
 if(matched?.spreadPct>=10)flags.push('wide');
 const status=flags[0]||'sample';
 return {code:row.code,name:row.name,underlying:row.underlying,cp:row.cp,market:row.market,date:row.date,
  expiry:row.expiry,lastTrade:row.lastTrade,strike:row.strike,ratio:row.ratio,termsDate:row.termsDate,
  issuer:matched?.issuer??null,spread:matched?.spreadPct??null,bidQty:matched?.bidVolume??null,askQty:matched?.askVolume??null,
  close,spot,days,status,flags};
}
export const contractKey=x=>JSON.stringify(['underlying','market','code','cp','name','strike','ratio','lastTrade','expiry'].map(k=>x?.[k]));
export function comparable(now,old){
 return !!old&&contractKey(now)===contractKey(old)&&dateOK(now.date)&&dateOK(old.date)&&now.date>=old.date&&
  [now,old].every(x=>x.termsDate===x.date&&positive(x.ratio)&&positive(x.strike)&&dateOK(x.expiry)&&dateOK(x.lastTrade)&&x.lastTrade>=x.date&&x.lastTrade<=x.expiry);
}
export function scenario({buy,sell,lots,fee,min,tax,slip,mode='sale',round='display'}){
 if(!['sale','worthless','unfilled','missing'].includes(mode)||!['display','floor','nearest'].includes(round)||
 ![buy,sell,lots,fee,min,tax,slip].every(n=>num(n)&&n>=0&&n<=1000000)||!Number.isInteger(lots)||lots<1||lots>10000||
  buy<=0||(mode==='sale'&&sell<=slip)||fee>10||tax>10)return null;
 if(mode==='unfilled'||mode==='missing')return {mode,net:null,fees:null,levy:null,slippage:null};
 const cash=n=>round==='floor'?Math.floor(n+1e-9):round==='nearest'?Math.round(n+1e-9):n;
 const units=1000*lots,entry=(buy+slip)*units,exit=mode==='sale'?(sell-slip)*units:0;
 const fees=cash(Math.max(min,entry*fee/100))+(exit?cash(Math.max(min,exit*fee/100)):0),levy=cash(exit*tax/100);
 return {mode,fees,levy,slippage:(exit?2:1)*units*slip,net:exit-entry-fees-levy};
}
const reasons=()=>({old:t('日期待核對','Check date'),terms:t('條款待核對','Terms unverified'),ended:t('已過最後交易日或到期','Trading ended'),
 noTrade:t('零量或缺成交價','No trade/price'),missing:t('缺同日價差','Missing spread'),thin:t('缺雙邊量','No two-sided size'),
 wide:t('寬價差 ≥ 10%','Wide ≥ 10%'),sample:t('盤後取樣','EOD sample')});
export function canModelTrade(x){
 return !!x&&!x.settlementOnly&&!x.halted&&!x.suspended&&Number.isSafeInteger(x.volume)&&x.volume>0&&
  [x.open,x.high,x.low,x.close].every(v=>Number.isFinite(v)&&v>0)&&x.low<=Math.min(x.open,x.close)&&x.high>=Math.max(x.open,x.close);
}
export function sessionReview(session){
 const rows=session?.rows||[],seen=new Set();
 return rows.map(x=>{
  const issues=[],present=n=>num(n)&&n>=0;
  if(!x.key||seen.has(x.key))issues.push('duplicate');seen.add(x.key);
  if(x.settlementOnly)issues.push('settlement');
  if(x.tradingHalt||x.nextHalt)issues.push('halt');
  if([x.lastTrade,x.settlementDate].some(d=>d!=null&&!dateOK(d))||x.lastTrade&&x.settlementDate&&x.lastTrade>x.settlementDate)issues.push('calendar');
  if((x.lastTrade&&x.lastTrade<session.date)||(x.settlementDate&&x.settlementDate<=session.date))issues.push('ended');
  if(!x.settlementOnly){
   if(!present(x.volume))issues.push('volume');
   else if(x.volume===0)issues.push('zero');
   if(![x.open,x.high,x.low].every(positive))issues.push('quote');
   else if(x.high<x.low||[x.open,x.close].some(n=>num(n)&&(n>x.high||n<x.low)))issues.push('bounds');
  }
  if(!present(x.settle))issues.push('settle');
  return {key:x.key,issues,close:present(x.close),settle:present(x.settle)};
 })
}
export function costBreakdown(input){
 const result=scenario(input);if(!result||result.net==null)return null;
 const entry=(input.buy+input.slip)*input.lots*1000,exit=(input.mode==='worthless'?0:input.sell-input.slip)*input.lots*1000;
 const fees=n=>input.round==='floor'?Math.floor(n+1e-9):input.round==='nearest'?Math.round(n+1e-9):n;
 const feeIn=fees(Math.max(input.min,entry*input.fee/100));
 return {entry,exit,feeIn,feeOut:result.fees-feeIn,tax:result.levy,net:result.net};
}
// Review uses the fields supplied by each product feed. A closing price is
// never substituted for a settlement or the other way around.
export function quoteAudit(session,prior){
 const rows=Array.isArray(session?.rows)?session.rows:[],counts=new Map(),byKey=new Map();
 for(const x of rows)counts.set(x.key,(counts.get(x.key)||0)+1);
 for(const x of prior?.rows||[])byKey.set(x.key,byKey.has(x.key)?null:x);
 return rows.map((x,i)=>{
  const warrant=x.class==='warrants',options=x.class==='stock_options';
  const labels=new Set(sessionReview({date:session.date,rows:[x]})[0].issues);
  if(counts.get(x.key)>1)labels.add('duplicate');
  if(!dateOK(session.date)||prior&&(!dateOK(prior.date)||prior.date>=session.date))labels.add('calendar');
  if(warrant){
   labels.delete('settle');
   if(!positive(x.close)&&x.volume>0)labels.add('close');
   if(!dateOK(x.lastTrade)||!dateOK(x.expiry)||x.lastTrade>x.expiry)labels.add('calendar');
   if(x.expiry<=session.date)labels.add('ended');
   if(!positive(x.ratio)||!positive(x.units))labels.add('terms');
  }else{
   if(!options&&x.class!=='stock_futures')labels.add('terms');
   if(!dateOK(x.settlementDate))labels.add('calendar');
   if(!positive(x.shares)||!x.contract||!x.month)labels.add('terms');
  }
  if((options||warrant)&&(!['P','C'].includes(x.cp)||!positive(x.strike)))labels.add('terms');
  if(!x.settlementOnly&&(!Number.isSafeInteger(x.volume)||x.volume<0))labels.add('volume');
  const prev=byKey.get(x.key);
  if(byKey.has(x.key)&&(!prev||['class','currency','contract','month','code','lastTrade','expiry','cp','ratio','shares','units','strike','settlementDate'].some(k=>prev[k]!==x[k])))labels.add('changed');
  return {key:x.key,issues:[...labels],price:warrant?'close':'settle',present:warrant?positive(x.close):num(x.settle)&&x.settle>=0,eligible:labels.size===0}
 })
}
export function receiptComparison(leg,charges){
 if(!leg||!Array.isArray(charges)||charges.length!==3||!charges.every(x=>num(x)&&x>=0&&x<=1e9))return null;
 const [entry,exit,tax]=charges;
 const net=leg.exit-leg.entry-entry-exit-tax;
 return {net,delta:net-leg.net,differences:[entry-leg.feeIn,exit-leg.feeOut,tax-leg.tax]};
}
export function clockParts(instant){
 if(!Number.isFinite(instant))return null;
 const parts=zone=>Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instant).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
 const label=v=>v.year+'-'+v.month+'-'+v.day+' '+v.hour+':'+v.minute;
 return ['Asia/Taipei','America/New_York','America/Chicago'].map(zone=>[zone,label(parts(zone))])
}
function receipts(box,legs){
 const bar=line(box),pick=select(bar,t('對照情境','Scenario'),'slip-scenario',[['0','A'],['1','B']],'0');
 const fields=[t('買入手續費','Entry fee'),t('賣出手續費','Exit fee'),t('稅額','Tax')].map((s,i)=>field(bar,s+' (TWD)','slip-'+i,'',{type:'number',step:'any',min:'0'}));
 const result=el('output','',{role:'status'});box.append(result);
 bar.oninput=()=>{
  const x=receiptComparison(legs[Number(pick.value)],fields.map(f=>f.valueAsNumber));
  result.textContent=x?t('輸入費稅後淨額','Net using entered charges')+' '+fmt(x.net,4)+' · '+t('與試算差','Delta vs model')+' '+fmt(x.delta,4)+' · '+t('買費／賣費／稅差','Entry / exit / tax deltas')+' '+x.differences.map(n=>fmt(n,4)).join(' / '):t('請填全三個金額並選擇有成交的情境。','Enter all three amounts for a filled scenario.')
 };
 box.append(el('small',t('只輸入去識別化金額，資料不保存。試算使用相同的成交價與數量。','Amounts only. Nothing is saved. Prices and units are held constant.')))
}
// Use exactly the fee, slippage and rounding rules of the two visible cases.
export function sensitivity(input){
 if(!input||!scenario(input)||(input.mode??'sale')!=='sale')return null;
 return [-20,-10,-5,0,5,10,20].map(percent=>{
  const sell=Number((input.sell*(1+percent/100)).toFixed(10));
  const result=scenario({...input,sell:percent===0?input.sell:sell});
  return {percent,sell,net:result?.net??null};
 });
}
function showSensitivity(cost,raw){
 const series=raw.map(sensitivity);
 if(!series.some(Boolean))return;
 const box=el('details',null,{'data-sensitivity':''});
 box.append(el('summary',t('賣價變動與淨損益','Exit price sensitivity')));
 const price=(s,i)=>s?.[i]?[fmt(s[i].sell,5),fmt(s[i].net,2)]:['—','—'];
 const scale=series.find(Boolean);
 table(box,t('各自假設賣價變動 · 新台幣','Change from each exit assumption · TWD'),
 [t('幅度','Shift'),...['A','B'].flatMap(k=>[k+t(' 賣價',' exit'),k+t(' 淨損益',' net')])],
 scale.map(({percent},i)=>[(percent>0?'+':'')+percent+'%',...series.flatMap(s=>price(s,i))]));
 box.append(el('small',t('固定買價、張數與滑價，逐列重算費稅。未成交、缺價及非賣出情境留空。假設價格未對齊跳動單位，僅供敏感度測試。','Entry, lots and slippage stay fixed. Charges are recalculated. Inapplicable results are blank. Hypothetical prices do not use market tick sizes.')));
 cost.append(box);
}
export function capacityStatus(x,version){
 const size=n=>Number.isSafeInteger(n)&&n>=0;
 const entries=Object.entries(x?.categoryBytes||{}),dated=Object.values(x?.datedFilesOnly||{});
 if(!version?.revision||version.revision!==x?.revision||x.commit!==version.commit||
    ![x.siteBytes,x.remainingBytes,x.limitBytes,x.warningBytes,...dated].every(size)||
    !x.limitBytes||x.siteBytes+x.remainingBytes!==x.limitBytes||x.warningBytes>x.limitBytes||
    !entries.length||!entries.every(([,n])=>size(n))||entries.reduce((s,[,n])=>s+n,0)!==x.siteBytes)return null;
 const buffer=x.remainingBytes-x.warningBytes,peak=Math.max(0,...dated);
 return {used:x.siteBytes/x.limitBytes,free:x.remainingBytes,buffer,peak,warning:buffer<=0,
  largest:entries.sort((a,b)=>b[1]-a[1]).slice(0,4)};
}
export function capacityScenario(stat,added){
 if(!stat||!Number.isSafeInteger(added)||added<0)throw Error('size');
 return {left:stat.free-added,buffer:stat.buffer-added,state:added>=stat.free?'limit':added>=stat.buffer?'warning':'ok'};
}
async function showCapacity(out,version){
 try{
  const res=await fetch('capacity.json',{cache:'no-cache'});
  const stat=res.ok&&capacityStatus(await res.json(),version);
  if(!stat)throw Error();
  const mb=n=>fmt(n/1e6,2)+' MB';
  out.append(el('p',t('網站已用','Site usage')+' '+fmt(stat.used*100,2)+'% · '+t('剩餘','Free')+' '+mb(stat.free)+' · '+
   (stat.warning?t('已到容量警戒線','Capacity warning'):t('距預警','Before warning')+' '+mb(stat.buffer)),{class:stat.warning?'warn':'box','data-capacity':'ok'}));
  table(out,t('占用空間最多的四類檔案','Four largest categories'),[t('類別','Group'),t('容量','Size')],stat.largest.map(([key,value])=>[key,mb(value)]));
  const line=el('label',t('模擬增加 MB ','Simulate MB added ')),add=el('input',null,{type:'number',min:0,step:'any',value:Math.ceil(stat.peak/1e6)}),note=el('p',null,{'aria-live':'polite'});
  line.append(add);out.append(line,note);
  add.oninput=()=>{
   try{
    if(!add.validity.valid)throw Error();
    const v=capacityScenario(stat,Math.round(add.valueAsNumber*1e6));
    note.textContent=({limit:t('達容量上限','Limit reached'),warning:t('達預警','Warning'),ok:t('低於警戒','Below warning')})[v.state]+' · '+t('距預警 ','Buffer ')+mb(v.buffer)+' · '+t('剩餘 ','Free ')+mb(v.left);
   }catch{note.textContent=t('請輸入非負容量','Enter a non-negative amount')}
  };add.oninput();
  if(stat.peak)out.append(el('small',t('近期按檔名日期分組的最大單日量','Largest recent group of files by date')+' '+mb(stat.peak)+' · '+t('無法用此數字推算用完日期。','This does not measure net growth.')));
 }catch{out.append(el('p',t('容量版本未能核對','Capacity version unconfirmed'),{'data-capacity':'unknown'}))}
}
function dataReview(area){
 const box=el('details'),buttonRow=line(box),out=el('div');box.prepend(el('summary',t('交易日與模擬行情核對','Session and simulation data checks')));
 const reload=button(t('讀取此版本','Read this edition'),async()=>{
  reload.disabled=true;out.replaceChildren();out.setAttribute('aria-busy','true');
  try{
   const {readJSON,build}=await import('./release.mjs');
   const [health,paper,receipt]=await Promise.all([readJSON('update-health'),readJSON('paper-market'),readJSON('check-liquidity').catch(()=>null)]);
   const step=receipt?.modules?.warrant_liquidity;
   out.append(el('p',quotationMessage(step,document.documentElement.lang.startsWith('en')),{class:needsReview(step)?'warn':'box'}));
   const last=paper.sessions.at(-1),audit=sessionReview(last),ok=health.groups.find(x=>x.id==='tw-derivatives')?.dataThrough===last.date;
   table(out,t('各來源更新日','Coverage by feed'),[t('來源','Feed'),t('資料日','Through'),t('狀態','State')],health.groups.map(x=>[x.id,x.dataThrough||'—',x.status]));
   out.append(el('p',last.date+' · '+(ok?t('期別一致','Same session'):t('日期不一致，請暫停比較','Dates differ, pause comparisons'))+' · '+t('有收盤欄位','Close present')+' '+audit.filter(x=>x.close).length+'/'+audit.length+' · '+t('有結算欄位','Settlement present')+' '+audit.filter(x=>x.settle).length+'/'+audit.length));
   out.append(el('p',t('零量、僅供結算與缺報價分開顯示。欄位缺少可能源於資料格式，請對照原刊。此處不替代結算驗證。','Zero volume, settlement-only and missing quotes are separate. Absent fields may reflect feed format. Verify with the original release.')));
   const labels={duplicate:t('重複代碼','Duplicate'),settlement:t('僅結算','Settlement only'),halt:t('停牌','Halt'),ended:t('到期','Expired'),calendar:t('日期待查','Check terms'),zero:t('零量','Zero volume'),volume:t('成交量未提供','Volume absent'),quote:t('開高低價不全','O/H/L missing'),bounds:t('價格超出範圍','Price range error'),settle:t('無結算欄位','Settlement absent')};
   const rows=quoteAudit(last,paper.sessions.at(-2)),issues=rows.filter(x=>x.issues.length);
   table(out,t('應有日期與尚待更新來源','Expected sessions and delayed sources'),[t('來源','Feed'),t('應有日期','Due'),t('待補','Missing'),t('檢查異常','Failed')],health.groups.map(x=>[x.id,x.expectedDate||'—',(x.laggingSources||[]).join(' · ')||'—',(x.failedSources||[]).join(' · ')||'—']));
   const checks=last.rows.map((x,i)=>[x.key,x.volume??'—',fmt(x.close,4),fmt(x.settle,4),ok&&rows[i]?.eligible&&canModelTrade(x)?t('有交易紀錄','Trade observed'):t('不可假設成交','Cannot assume execution')]);
   table(out,t('收盤和結算用途分開','Separate close and settlement'),[t('商品','Symbol'),t('量','Volume'),t('收盤','Close'),t('結算','Settlement'),t('交易依據','Trading evidence')],checks);
   Object.assign(labels,{close:t('缺收盤價','Close absent'),terms:t('規格待查','Check contract terms'),changed:t('契約條件異動','Contract changed')});
   out.append(el('p',t('可用於模擬核對的樣本','Simulation audit sample')+' '+(ok?rows.filter(r=>r.eligible).length:0)+' / '+rows.length+' · '+t('權證檢查收盤，期貨與選擇權檢查結算，兩者不互補。','Warrants use close. Futures and options use settlement. No substitution.')));
   table(out,t('商品欄位完整性','Coverage by price type'),[t('欄位','Field'),t('已提供','Present'),t('適用筆數','Applicable')],['close','settle'].map(key=>[key,rows.filter(r=>r.price===key&&r.present).length,rows.filter(r=>r.price===key).length]));
   table(out,t('目前各地時間，交易日依來源公告','Local clocks · use the published trading date'),[t('時區','Zone'),t('當地時間','Local time')],clockParts(Date.now()));
   if(issues.length)table(out,t('需分開判讀','Review separately'),[t('契約','Contract'),t('說明','Flags')],issues.map(x=>[x.key,x.issues.map(k=>labels[k]).join(' · ')]));
   await showCapacity(out,build);
  }catch{out.append(el('p',t('版本不一致或讀取失敗，請重新整理。','Version unavailable. Refresh and retry.')))}
  finally{reload.disabled=false;out.removeAttribute('aria-busy')}
 },{id:'session-review'});
 buttonRow.append(reload);out.setAttribute('role','status');box.append(out);area.append(box);
}
export function validScenario(r){
 return (r.model==='sale-v1'||r.model==='sale-v2'&&Array.isArray(r.items)&&r.items.some(x=>x.code===r.target&&contractKey(x)===r.binding)&&typeof r.source==='string'&&r.source.length<=100)&&stock(r.stock)&&['C','P'].includes(r.cp)&&Array.isArray(r.items)&&r.items.length>=1&&r.items.length<=3&&
  new Set(r.items.map(x=>x.code)).size===r.items.length&&r.items.every(x=>x.underlying===r.stock&&x.cp===r.cp&&dateOK(x.date)&&
  typeof x.code==='string'&&/^\d{5}[0-9A-Z]$/.test(x.code)&&typeof x.name==='string'&&(typeof x.issuer==='string'||x.issuer===null)&&
  ['old','terms','ended','noTrade','missing','thin','wide','sample'].includes(x.status)&&
  ['days','close','spot','spread','strike','ratio','bidQty','askQty'].every(k=>x[k]==null||num(x[k])))&&
  Array.isArray(r.cases)&&r.cases.length===2&&r.cases.every(s=>s&&scenario(s));
}
function draw({area,record,notify,count,active,markDirty}){
 const nav=line(area);
 const guide=el('details');guide.append(el('summary',t('如何讀取成本與報價','Reading costs and quotes')),
  el('p',t('認購與認售的價內方向相反。價差反映報價寬度，未平倉量是尚未結清的契約數，兩者都不保證成交。隱含波動率由價格反推，槓桿不等於保證報酬。','Call and put moneyness run in opposite directions. A spread measures quote width. Open interest counts outstanding contracts. Neither ensures a fill. Implied volatility is inferred from price. Leverage cannot guarantee a return.')),
  el('p',t('手算範例：每張 1,000 單位，買入 1 元、賣出 1.25 元，雙邊費率各 0.16%，最低費與滑價均為零，假設賣出稅率 0.1%。逐筆無條件捨去時，淨額為 250 − 1 − 2 − 1 ＝ 246 元。四捨五入為 245 元。此為假設，結算與實際費率請核對契約及帳單。','Example with hypothetical rates. 1,000 units bought at 1 and sold at 1.25, fee 0.16% per side, sell tax 0.1%, no minimum or slippage. Flooring yields 250 − 1 − 2 − 1 = TWD 246. Nearest rounding yields TWD 245. Check actual terms and invoices.')));
 area.append(guide);dataReview(area);
 const lab=el('details',null,{id:'risk-lab'});
 lab.append(el('summary',t('歐式選擇權 · 多腿損益、Greeks 與波動率熱圖','European options · Multi-leg P/L, Greeks and volatility map')));
 let rendered=false;
 lab.ontoggle=async()=>{
  if(!lab.open||rendered)return;
  rendered=true;lab.setAttribute('aria-busy','true');
  const body=el('div');lab.append(body);
  try{(await import('./risk-lab.mjs')).renderLab(body)}
  catch{rendered=false;body.remove();notify(t('工具載入失敗，請重新展開。','Close and reopen to reload this tool.'))}
  finally{lab.removeAttribute('aria-busy')}
 };
 area.append(lab);
 for(const [path,label] of [['warrants',t('查標的','Find warrants')],['options',t('期權部位','Options')],['sources',t('查驗資料','Verify data')]])nav.append(el('a',label,{href:'#'+path}));
 nav.append(el('a',t('來源封存索引','Source archive'),{href:'data/derivatives/source-archive.json',target:'_blank',rel:'noopener'}));
 const archive=el('details'),archiveTitle=el('summary',t('歷史報價原檔與驗證碼','Historical quote files & checksums'));
 archive.append(archiveTitle);area.append(archive);
 archive.ontoggle=async()=>{
  if(!archive.open||archive.dataset.loaded)return;
  archive.dataset.loaded='yes';
  try{
   const {readJSON}=await import('./release.mjs');
   const doc=await readJSON('source-archive');
   if(!/^[a-f0-9]{40}$/.test(doc.commit)||doc.base!=='https://raw.githubusercontent.com/liaontu/derivatives-analysis/'+doc.commit+'/')throw Error('source');
   const groups={};
   for(const [path,r] of Object.entries(doc.files)){
    if(!/^data\/derivatives\/warrant-liquidity\/raw\/[a-f0-9]{64}\.csv\.gz$/.test(path)||!dateOK(r.date)||!/^[A-Z0-9]{4}$/.test(r.issuer))continue;
    (groups[r.date]??=[]).push({path,...r});
   }
   const dates=Object.keys(groups).sort().reverse();
   archive.append(el('p',t('封存來源保留在原始版本，近三個資料夾仍由站內提供。點代碼取得壓縮 CSV，核對解壓後 SHA-256。','Historical CSVs remain in the source revision. Latest three folders stay on the site. Check SHA-256 after decompression.')));
   if(!dates.length)return;
   const list=el('div'),choice=el('select',null,{'aria-label':t('原檔日期','Archive date')});
   for(const d of dates)choice.append(new Option(d,d));
   archive.append(choice,list);
   choice.onchange=()=>{
    list.replaceChildren();
    for(const r of groups[choice.value]){
     const p=el('p'),a=el('a',r.issuer+' · '+String(r.rows??'—')+' CSV.gz',{href:doc.base+r.path,target:'_blank',rel:'noopener noreferrer'});
     p.append(a,el('code',' '+r.csvSha256,{style:'overflow-wrap:anywhere'}));list.append(p);
    }
   };choice.onchange();
  }catch{delete archive.dataset.loaded;archive.append(el('p',t('封存來源待核對。','Archive verification pending.')))}
 };
 nav.append(el('a',t('網站容量紀錄','Site capacity'),{href:'capacity.json',target:'_blank',rel:'noopener'}));
 const form=line(area);
 const route=new URLSearchParams(location.hash.split('?')[1]).get('underlying');
 const underlying=field(form,t('標的代碼','Underlying'),'stock',record?.stock||(stock(route)?route:'2330'),{maxlength:7}),
 cp=select(form,t('方向','Direction'),'cp',[['C',t('認購','Call')],['P',t('認售','Put')]],record?.cp||(['C','P'].includes(new URLSearchParams(location.hash.split('?')[1]).get('cp'))?new URLSearchParams(location.hash.split('?')[1]).get('cp'):'C'));
 const routeLink=el('a',t('分享公開標的與方向','Public underlying and side'),{hidden:true});
 form.append(routeLink);
 const box=line(area,'work'),summary=line(area,'work'),sources=el('details');
 const head=el('h3',t('兩組成本假設','Compare costs'));
 const identity=line(area,'line'),target=select(identity,t('試算對象','Cost target'),'cost-target',[]);
 const warning=line(area,'work');warning.setAttribute('role','status');
 const prior=record?.items.find(x=>x.code===record.target)||record?.items[0];
 let bound=prior?contractKey(prior):'',source='',pending=false,lastTarget=prior?.code||'';
 const current=()=>picks.find(x=>x.code===target.value);
 area.append(head,el('p',t('以下為選定權證的手填假設，與報價分開。每張 1,000 單位。每邊費用取最低費與按成交金額計算結果的較高者，賣出另計稅。滑價每邊各加一次成本，費稅可逐項取整。費率僅供示例，請依實際帳單填寫。','Manual example for the selected warrant, independent of quotes. 1,000 units per lot. Each fee is the higher of minimum and value × rate. Tax on sale. Slippage applies on both sides. Rounding applies to each fee and tax. Use rates from your own statement.')));
 const fields=[['buy',t('買入元','Buy TWD'),1],['sell',t('賣出元','Sell TWD'),1.2],['lots',t('張數','Lots'),1],['fee',t('費率 %','Fee %'),0.1425],['min',t('最低費','Min TWD'),20],['tax',t('稅率 %','Tax %'),0.1],['slip',t('滑價元','Slip TWD'),0.01]];
 let picks=[],all=[],serial=0,loaded=false;
 const cases=[0,1].map(i=>{
  const group=line(area,'box');group.append(el('b',i?'B':'A'));const inputs=line(group);
  const groupInputs=Object.fromEntries(fields.map(([k,label,v])=>[k,field(inputs,label,k+i,record?.cases[i][k]??(k==='slip'&&i?2*v:v),{type:'number',min:0,step:k==='lots'?1:'any'})]));
  groupInputs.mode=select(inputs,t('出場情境','Outcome'),'mode'+i,[['sale',t('賣出','Sale')],['worthless',t('到期無價值','Expires worthless')],['unfilled',t('未成交','Unfilled')],['missing',t('缺價','No quote')]],record?.cases[i].mode);
  groupInputs.round=select(inputs,t('逐筆費稅','Fee rounding'),'round'+i,[['display',t('僅顯示取整','Display only')],['floor',t('捨去元以下','Floor TWD')],['nearest',t('四捨五入至元','Nearest TWD')]],record?.cases[i].round);
  return groupInputs;
 });
 const cost=line(area,'work');cost.setAttribute('aria-live','polite');
 const read=()=>cases.map(group=>Object.fromEntries(Object.entries(group).map(([k,x])=>[k,x.tagName==='SELECT'?x.value:x.disabled?0:x.valueAsNumber])));
 function calc(){
  cost.replaceChildren();
  for(const g of cases)g.sell.disabled=g.mode.value!=='sale';
  if(!current()||pending||bound!==contractKey(current())){cost.append(t('請確認試算對象','Confirm a cost target'));return}
  const raw=read(),[a,b]=raw.map(scenario);
  if(!a||!b){cost.append(t('請輸入有效金額、正整數張數、0–10% 費稅率，賣價須高於滑價。','Enter valid amounts, whole lots, rates from 0–10%, and a sale price above slippage.'));return}
  if([a,b].some(v=>v.net===null))cost.append(el('p',t('未成交與缺價不計損益。到期無價值只扣入場成本。','Unfilled or missing prices have no P/L. Worthless expiry costs only the entry.')));
  table(cost,current().code+' · TWD · sale-v2',['','A','B','B − A'],[['fees',t('手續費','Fees')],['levy',t('稅','Tax')],['slippage',t('滑價','Slippage')],['net',t('淨損益','Net P/L')]].map(([k,label])=>[label,fmt(a[k]),fmt(b[k]),change(b[k],a[k])]));
  const legs=raw.map(costBreakdown),details=el('details');details.append(el('summary',t('逐筆對帳與取整差異','Legs and rounding audit')));
  table(details,current().code+' · TWD',['','A','B'],[['entry',t('買入含滑價','Entry after slip')],['exit',t('賣出扣滑價','Exit after slip')],['feeIn',t('買入費','Entry fee')],['feeOut',t('賣出費','Exit fee')],['tax',t('稅','Tax')],['net',t('淨額','Net')]].map(([k,label])=>[label,...legs.map(x=>fmt(x?.[k],5))]));
  table(details,t('淨額敏感度，其他條件固定','Net proceeds with identical inputs'),['','A','B'],[['display',t('保留小數','Unrounded')],['floor',t('逐筆捨去','Floor each leg')],['nearest',t('逐筆四捨五入','Round each leg')]].map(([round,name])=>[name,...raw.map(x=>fmt(scenario({...x,round})?.net,5))]));
  receipts(details,legs);
  cost.append(details);showSensitivity(cost,raw);
 }
 function bind(changed=false){
  const x=current();warning.replaceChildren();
  if(!x){pending=false;calc();return}
  const identity=contractKey(x);
  if(!bound&&!changed)bound=identity;
  pending=bound!==identity;
  warning.append(el('p',x.code+' · '+x.name+' · '+x.date+' · '+t('手填假設','Manual assumptions'),{class:pending?'warn':'box'}));
  if(pending){
   const choose=reset=>{
    if(reset)cases.forEach((g,i)=>{for(const [k,,v] of fields)g[k].value=k==='slip'&&i?2*v:v;g.mode.value='sale';g.round.value='display'});
    bound=identity;markDirty();bind()
   };
   warning.append(el('p',t('對象或條款已更改，先確認是否沿用輸入。','Contract changed. Review inputs before continuing.')),
    button(t('沿用輸入','Keep inputs'),()=>choose(false),{id:'keep-cost'}),button(t('重設範例','Reset examples'),()=>choose(true),{id:'reset-cost'}))
  }
  lastTarget=x.code;calc()
 }
 target.onchange=()=>{markDirty();bind(true)};
 function targets(){
  const initial=lastTarget||target.value;target.replaceChildren();
  for(const x of picks)target.append(el('option',x.code+' · '+x.date,{value:x.code}));
  if(picks.some(x=>x.code===initial))target.value=initial;
  target.disabled=!picks.length;bind();
 }
 for(const group of cases)for(const input of Object.values(group))input.oninput=calc;
 area.append(button(t('複製 A 到 B','Copy A to B'),()=>{markDirty();for(const k in cases[0])cases[1][k].value=cases[0][k].value;calc()}),sources);calc();
 sources.append(el('summary',t('市場時鐘與資料範圍','Market clocks and coverage')));
 function compare(rows,dest,old=false,full=false){
  dest.replaceChildren();
  if(!old&&record)for(const x of record.items)if(!all.some(r=>r.code===x.code))dest.append(el('p',x.code+' · '+t('本期未找到，保留原始紀錄','Unavailable in this edition. Original retained.')));
  if(!rows.length)return;
  if(!old&&new Set(rows.map(x=>x.date)).size>1)dest.append(el('p',t('行情日不一致，僅供分別查閱。','Different quote dates. Inspect separately.'),{class:'warn'}));
  if(!old&&new Set(rows.map(x=>x.ratio)).size>1)dest.append(el('p',t('行使比例不同，單位價格不可直接相比。','Different exercise ratios. Unit prices are not equivalent.'),{class:'warn'}));
  if(!old&&new Set(rows.map(x=>x.strike)).size>1)dest.append(el('small',t('履約價不同，請同時核對價內外。','Different strikes. Check moneyness.')));
  if(!old&&new Set(rows.map(x=>x.expiry)).size>1)dest.append(el('small',t('到期日不同，剩餘時間會影響比較。','Different expiries. Compare time remaining.')));
  const props=[
   [t('狀態','Status'),x=>(Array.isArray(x.flags)&&x.flags.length?x.flags:[x.status]).map(k=>reasons()[k]||'—').join(' / ')],[t('方向','Side'),x=>x.cp==='C'?t('認購','Call'):t('認售','Put')],
   [t('收盤元','Close TWD'),x=>fmt(x.close,4)],[t('價差 %','Spread %'),x=>fmt(x.spread)],
   [t('資料日期','As of'),x=>x.date],[t('至到期日曆天','Calendar days to expiry'),x=>fmt(x.days)],
   [t('發行商','Issuer'),x=>x.issuer],[t('履約價','Strike'),x=>fmt(x.strike,4)],[t('行使比例','Ratio'),x=>fmt(x.ratio,6)],
   [t('價內外 %','Moneyness %'),x=>positive(x.spot)&&positive(x.strike)&&x.date===x.termsDate?fmt((x.spot/x.strike-1)*(x.cp==='C'?100:-100)):'—'],
   [t('最後交易','Last trading day'),x=>x.lastTrade],[t('到期日','Expiry'),x=>x.expiry]];
  if(full)props.push([t('同步買價 / 賣價 / 中間價','Bid / ask / midpoint'),()=>t('來源未提供','Not published')],[t('名稱','Name'),x=>x.name],[t('市場','Venue'),x=>x.market],[t('標的價','Underlying price'),x=>fmt(x.spot)],
   [t('條款日','Terms date'),x=>x.termsDate],[t('委買量','Bid size'),x=>fmt(x.bidQty)],[t('委賣量','Ask size'),x=>fmt(x.askQty)]);
  if(!old&&record){
   const earlier=x=>record.items.find(y=>y.code===x.code);
   const prev=x=>comparable(x,earlier(x))?earlier(x):null;
   props.push([t('比較基準','Basis'),x=>!earlier(x)?t('新選','New'):!prev(x)?t('條款或日期不符，停算差異','Terms or date mismatch. Deltas withheld.'):prev(x).date]);
   props.push([t('資料變化','What changed'),x=>{
    const y=prev(x);if(!y)return '—';
    return [[x.date!==y.date,t('交易日','Date')],[x.date===y.date&&x.close!==y.close,t('同日收盤修訂','Same-day close correction')],[x.spot!==y.spot,t('標的價','Underlying')],[x.spread!==y.spread,t('價差','Spread')],[x.bidQty!==y.bidQty||x.askQty!==y.askQty,t('委託量','Order size')],[x.status!==y.status,t('狀態','Status')]].filter(v=>v[0]).map(v=>v[1]).join(' / ')||'—'
   }]);
   props.push([t('收盤變化','Close Δ'),x=>change(x.close,prev(x)?.close)],[t('到期天數變化','Days Δ'),x=>change(x.days,prev(x)?.days)],[t('價差變化百分點','Spread Δ pp'),x=>change(x.spread,prev(x)?.spread)]);
  }
  table(dest,old?t('原始快照','Saved snapshot'):t('同標的比較，不排名','Comparison without ranking'),['',...rows.map(x=>el('a',x.code,{href:'#daily-watch?code='+x.code}))],props.map(([label,fn])=>[label,...rows.map(fn)]));
 }
 if(record){const saved=el('details');saved.append(el('summary',t('查看已存報價','View original quotes')));saved.append(el('p',new Date(record.time).toISOString()+' · '+prior.code+' · '+record.model+' · '+(record.source||'—')));
  compare(record.items,line(saved,'work'),true,true);
  table(saved,t('原始假設','Original assumptions'),['','A','B'],[...fields.map(([k,label])=>[label,...record.cases.map(x=>fmt(x[k],6))]),[t('出場情境','Outcome'),...record.cases.map(x=>x.mode||'sale')],[t('逐筆費稅','Fee rounding'),...record.cases.map(x=>x.round||'display')],[t('淨損益','Net P/L'),...record.cases.map(x=>fmt(scenario(x).net))]]);area.insertBefore(saved,box)}
 summary.after(el('p',t('盤後樣本，無同步買價、賣價、中間價及逐筆時間，不能視為可成交價。價內外以履約價為分母，認售反向。寬價差是本站提示門檻。','EOD samples only. No synchronized bid, ask, midpoint or tick time. Not executable quotes. Moneyness uses strike as denominator and reverses for puts. Wide spread is a site flag.')));
 function invalidate(){routeLink.hidden=true;++serial;picks=[];all=[];loaded=false;box.replaceChildren();summary.replaceChildren();targets()}
 underlying.oninput=cp.onchange=invalidate;
 async function load(){
  invalidate();const id=serial,u=underlying.value.trim().toUpperCase(),side=cp.value;
  if(!stock(u)){notify(t('請輸入標的代碼','Enter an underlying'));return}
  notify(t('載入中','Loading'));
  try{
   const {readJSON,build}=await import('./release.mjs');
   const [catalog,liq,manifest,receipt]=await Promise.all([readJSON('warrants-by-underlying/'+u),readJSON('warrant-liquidity/stocks/'+u).catch(()=>null),readJSON('manifest'),readJSON('check-liquidity').catch(()=>null)]);
   if(!active()||id!==serial)return;
   routeLink.href='#warrants?underlying='+encodeURIComponent(u)+'&cp='+side;routeLink.hidden=false;
   source=String(build?.revision||manifest.updatedAt||'');
   const step=receipt?.modules?.warrant_liquidity;
   const map=new Map(),duplicates=new Set();
   for(const r of liq?.rows||[]){
    if(map.has(r.code))duplicates.add(r.code);
    map.set(r.code,r);
   }
   for(const code of duplicates)map.delete(code);
   const verified=!!liq?.date&&step?.dataDate===liq.date&&!needsReview(step)&&!duplicates.size;
   if(!verified)box.append(el('p',needsReview(step)?quotationMessage(step,document.documentElement.lang.startsWith('en')):t('報價版本不一致、缺檔或重複，暫停比較價差。','Quotation mismatch, missing file or duplicate. Spread comparison paused.'),{class:'warn'}));
   all=catalog.rows.filter(x=>x.cp===side&&x.underlying===u).map(x=>{
    const source=manifest.sources.find(s=>s.id===x.market.toLowerCase()+'-warrants'),age=taiwanTradingAge(x.date,day());
    return pair(x,verified&&liq.date===x.date?map.get(x.code):null,day(),source?.status==='ok'&&source.date===x.date&&age!==null&&age>=0&&age<=1);
   });
   sources.querySelector('div')?.remove();
   table(sources,t('依各來源日期，跨日不排名','Source dates, no cross-day ranks'),[t('來源','Source'),t('資料日','Date'),t('頻率','Frequency'),t('狀態','Status')],manifest.sources.map(s=>[s.id,s.date,s.frequency,s.status!=='ok'?s.status:s.region==='TW'&&taiwanTradingAge(s.date,day())===null?'?':isStaleSource(s)?t('待更新','Stale'):'OK']));
   if(!all.length){compare([],summary);throw Error()}
   if(!liq)box.append(el('p',t('本期無流動性樣本，只列成交及條款資料。','No liquidity sample. Trade and terms data only.'),{class:'warn'}));
   const search=line(box),query=field(search,t('搜尋代碼、名稱或發行商','Code, name or issuer'),'search-warrant','',{type:'search','data-view-only':''});
   const term=select(search,t('剩餘日曆天','Days to expiry'),'term',[['all',t('全部','All')],['short','0–30'],['medium','31–90'],['long','91+']]);
   term.setAttribute('data-view-only','');
   const found=el('small',null,{role:'status'});box.append(found);
   const options=[['','—'],...all.map(x=>[x.code,x.code+' '+x.name+' · '+reasons()[x.status]])];
   const choices=line(box),reuse=record?.stock===u&&record.cp===side;
   const slots=[0,1,2].map(i=>select(choices,t('權證 ','Warrant ')+String(i+1),'pick'+i,options,reuse?record.items[i]?.code??'':i===0?all[0].code:''));
   const visiblePair=select(choices,t('並排顯示','Show columns'),'visible-pair',[
    ['all',t('全部','All')],['01','1 + 2'],['02','1 + 3'],['12','2 + 3']
   ],matchMedia('(max-width:550px)').matches?'01':'all');
   visiblePair.setAttribute('data-view-only','');
   const extra=select(choices,t('欄位','Columns'),'columns',[['basic',t('摘要','Summary')],['full',t('詳細','Details')]]);
   extra.setAttribute('data-view-only','');
   function filter(){
    const find=query.value.trim().toLowerCase();
    const visible=all.filter(x=>(!find||[x.code,x.name,x.issuer].join(' ').toLowerCase().includes(find))&&
     (term.value==='all'||num(x.days)&&(term.value==='short'?x.days>=0&&x.days<=30:term.value==='medium'?x.days>30&&x.days<=90:x.days>90)));
    const allowed=new Set(visible.map(x=>x.code));
    for(const slot of slots){
     const value=slot.value;
     slot.replaceChildren(...options.filter(([code])=>!code||code===value||allowed.has(code)).map(([code,label])=>el('option',label,{value:code})));
     slot.value=value;
    }
    found.textContent=visible.length+' / '+all.length+' · '+t('保留已選項目','Selections retained');
   }
   query.oninput=term.onchange=filter;
   found.textContent=all.length+' / '+all.length;
   function paint(action){
    notify('');const codes=slots.map(s=>s.value).filter(Boolean);
    picks=codes.map(c=>all.find(x=>x.code===c)).filter(Boolean);
    if(codes.length!==new Set(codes).size){picks=[];notify(t('請選不同權證','Select distinct warrants'))}
    const slice=visiblePair.value;
    const selected=picks.length===3&&slice!=='all'?picks.filter((_,i)=>slice.includes(String(i))):picks;
    visiblePair.disabled=picks.length<3;
    compare(selected,summary,false,extra.value==='full');targets();
    if(selected.length!==picks.length)summary.prepend(el('small',t('只切換顯示，儲存仍含三檔。','View only. All three are saved.')));
    if(!action||action.target===extra||action.target===visiblePair)return;
    const key=picks.map(x=>[x.code,x.date]).sort();
    if(new Set(picks.map(x=>x.issuer).filter(Boolean)).size>=2)count('issuerComparison',key);
    if(reuse&&picks.some(x=>record.items.some(y=>comparable(x,y)&&y.date<x.date)))count('laterEdition',[record.id,source]);
   }
   loaded=true;for(const s of [...slots,extra,visiblePair])s.onchange=paint;paint();
  }catch{if(active()&&serial===id)notify(t('無法載入，請確認標的與方向後重試。原快照仍可開啟。','Cannot load. Check code and side, then retry. Saved quotes remain available.'))}
 }
 form.append(button(t('載入比較','Load comparison'),load,{id:'load',class:'primary'}));
 load();
 return ()=>{
  if(!current()||pending||contractKey(current())!==bound){notify(t('請確認試算對象','Confirm a cost target'));return}
  const values=read();
  if(!loaded||!picks.length||!values.every(scenario)){notify(t('請載入權證並完成兩組成本','Select warrants and complete both scenarios'));return}
  return {stock:picks[0].underlying,cp:picks[0].cp,items:picks,cases:values,model:'sale-v2',target:current().code,binding:bound,source};
 };
}
if(typeof document!=='undefined')mount({site:'insight',title:()=>t('比較權證與試算成本','Warrant comparison and costs'),lead:()=>t('最多三檔，保留兩組假設','Up to 3 warrants and 2 scenarios'),validate:validScenario,draw});

