import {t,el,line,button,field,select,table,mount,day,dateOK,change,fmt} from './study-kit.mjs';
import {daysUntil,tradePrice,taiwanTradingAge,isStaleSource} from './model.mjs';

const num=Number.isFinite,positive=n=>num(n)&&n>0;
const stock=x=>typeof x==='string'&&/^\d{4,6}[A-Z]?$/.test(x);
const quoteKey=['code','name','underlying','market','cp','expiry','strike','ratio','date'];
export function pair(row,q,today=day(),current=true){
 const matched=q&&quoteKey.every(k=>q[k]===row[k])?q:null;
 const close=tradePrice(row.price,row.volume);
 const days=daysUntil(row.expiry,row.date),last=daysUntil(row.lastTrade,today);
 const spot=positive(row.underlyingPrice)?row.underlyingPrice:null;
 const status=!current||!dateOK(row.date)||row.date>today?'old':
  row.termsDate!==row.date||!positive(row.strike)||!positive(row.ratio)||days===null||last===null?'terms':
  last<0||days<=0?'ended':!close?'noTrade':!matched||!num(matched.spreadPct)||matched.spreadPct<0?'missing':
  !positive(matched.bidVolume)||!positive(matched.askVolume)?'thin':matched.spreadPct>=10?'wide':'sample';
 return {code:row.code,name:row.name,underlying:row.underlying,cp:row.cp,market:row.market,date:row.date,
  expiry:row.expiry,lastTrade:row.lastTrade,strike:row.strike,ratio:row.ratio,termsDate:row.termsDate,
  issuer:matched?.issuer??null,spread:matched?.spreadPct??null,bidQty:matched?.bidVolume??null,askQty:matched?.askVolume??null,
  close,spot,days,status};
}
export function scenario({buy,sell,lots,fee,min,tax,slip}){
 if(![buy,sell,lots,fee,min,tax,slip].every(n=>num(n)&&n>=0&&n<=1000000)||!Number.isInteger(lots)||lots<1||lots>10000||
  buy<=0||sell<=slip||fee>10||tax>10)return null;
 const units=1000*lots,entry=(buy+slip)*units,exit=(sell-slip)*units;
 const fees=Math.max(min,entry*fee/100)+Math.max(min,exit*fee/100),levy=exit*tax/100;
 return {fees,levy,slippage:2*units*slip,net:exit-entry-fees-levy};
}
const reasons=()=>({old:t('日期待核對','Check date'),terms:t('條款待核對','Terms unverified'),ended:t('已過最後交易日或到期','Trading ended'),
 noTrade:t('零量或缺成交價','No trade/price'),missing:t('缺同日價差','Missing spread'),thin:t('缺雙邊量','No two-sided size'),
 wide:t('寬價差 ≥ 10%','Wide ≥ 10%'),sample:t('盤後取樣','EOD sample')});
export function validScenario(r){
 return r.model==='sale-v1'&&stock(r.stock)&&['C','P'].includes(r.cp)&&Array.isArray(r.items)&&r.items.length>=1&&r.items.length<=3&&
  new Set(r.items.map(x=>x.code)).size===r.items.length&&r.items.every(x=>x.underlying===r.stock&&x.cp===r.cp&&dateOK(x.date)&&
  typeof x.code==='string'&&/^\d{5}[0-9A-Z]$/.test(x.code)&&typeof x.name==='string'&&(typeof x.issuer==='string'||x.issuer===null)&&
  ['old','terms','ended','noTrade','missing','thin','wide','sample'].includes(x.status)&&
  ['days','close','spot','spread','strike','ratio','bidQty','askQty'].every(k=>x[k]==null||num(x[k])))&&
  Array.isArray(r.cases)&&r.cases.length===2&&r.cases.every(s=>s&&scenario(s));
}
function draw({area,record,notify,count,active}){
 const nav=line(area);
 for(const [path,label] of [['warrants',t('查標的','Find warrants')],['options',t('期權部位','Options')],['sources',t('查驗資料','Verify data')]])nav.append(el('a',label,{href:'#'+path}));
 nav.append(el('a',t('來源封存索引','Source archive'),{href:'data/derivatives/source-archive.json',target:'_blank',rel:'noopener'}));
 const form=line(area);
 const route=new URLSearchParams(location.hash.split('?')[1]).get('underlying');
 const underlying=field(form,t('標的代碼','Underlying'),'stock',record?.stock||(stock(route)?route:'2330'),{maxlength:7}),
 cp=select(form,t('方向','Direction'),'cp',[['C',t('認購','Call')],['P',t('認售','Put')]],record?.cp);
 const box=line(area,'work'),summary=line(area,'work'),sources=el('details');
 const head=el('h3',t('兩組賣出成本假設','Compare sale costs'));
 area.append(head,el('p',t('以下為首檔權證的手填範例，與報價分開。每張 1,000 單位。每邊費用取最低費與按成交金額計算結果的較高者，賣出另計稅。滑價每邊各加一次成本，僅顯示時四捨五入。','Manual example for the first warrant, independent of quotes. 1,000 units per lot. Each fee is the higher of minimum and value × rate. Tax on sale. Slippage applies on both sides. Round only for display.')));
 const fields=[['buy',t('買入元','Buy TWD'),1],['sell',t('賣出元','Sell TWD'),1.2],['lots',t('張數','Lots'),1],['fee',t('費率 %','Fee %'),0.1425],['min',t('最低費','Min TWD'),20],['tax',t('稅率 %','Tax %'),0.1],['slip',t('滑價元','Slip TWD'),0.01]];
 let picks=[],all=[],serial=0,loaded=false;
 const cases=[0,1].map(i=>{
  const group=line(area,'box');group.append(el('b',i?'B':'A'));const inputs=line(group);
  return Object.fromEntries(fields.map(([k,label,v])=>[k,field(inputs,label,k+i,record?.cases[i][k]??(k==='slip'&&i?2*v:v),{type:'number',min:0,step:k==='lots'?1:'any'})]));
 });
 const cost=line(area,'work');cost.setAttribute('aria-live','polite');
 const read=()=>cases.map(group=>Object.fromEntries(Object.entries(group).map(([k,x])=>[k,x.valueAsNumber])));
 function calc(){
  const [a,b]=read().map(scenario);cost.replaceChildren();
  if(!a||!b){cost.append(t('請輸入有效金額、正整數張數、0–10% 費稅率，賣價須高於滑價。','Enter valid amounts, whole lots, rates from 0–10%, and a sale price above slippage.'));return}
  table(cost,'TWD · sale-v1',['','A','B','B − A'],[['fees',t('手續費','Fees')],['levy',t('稅','Tax')],['slippage',t('滑價','Slippage')],['net',t('淨損益','Net P/L')]].map(([k,label])=>[label,fmt(a[k]),fmt(b[k]),change(b[k],a[k])]));
 }
 for(const group of cases)for(const input of Object.values(group))input.oninput=calc;
 area.append(button(t('複製 A 到 B','Copy A to B'),()=>{for(const k in cases[0])cases[1][k].value=cases[0][k].value;calc()}),sources);calc();
 sources.append(el('summary',t('市場時鐘與資料範圍','Market clocks and coverage')));
 function compare(rows,dest,old=false,full=false){
  dest.replaceChildren();if(!rows.length)return;
  const props=[
   [t('狀態','Status'),x=>reasons()[x.status]],[t('方向','Side'),x=>x.cp==='C'?t('認購','Call'):t('認售','Put')],
   [t('收盤元','Close TWD'),x=>fmt(x.close,4)],[t('價差 %','Spread %'),x=>fmt(x.spread)],
   [t('資料日期','As of'),x=>x.date],[t('至到期日曆天','Calendar days to expiry'),x=>fmt(x.days)],
   [t('發行商','Issuer'),x=>x.issuer],[t('履約價','Strike'),x=>fmt(x.strike,4)],[t('行使比例','Ratio'),x=>fmt(x.ratio,6)],
   [t('價內外 %','Moneyness %'),x=>positive(x.spot)&&positive(x.strike)&&x.date===x.termsDate?fmt((x.spot/x.strike-1)*(x.cp==='C'?100:-100)):'—'],
   [t('最後交易','Last trading day'),x=>x.lastTrade],[t('到期日','Expiry'),x=>x.expiry]];
  if(full)props.push([t('同步買價 / 賣價 / 中間價','Bid / ask / midpoint'),()=>t('來源未提供','Not published')],[t('名稱','Name'),x=>x.name],[t('市場','Venue'),x=>x.market],[t('標的價','Underlying price'),x=>fmt(x.spot)],
   [t('條款日','Terms date'),x=>x.termsDate],[t('委買量','Bid size'),x=>fmt(x.bidQty)],[t('委賣量','Ask size'),x=>fmt(x.askQty)]);
  if(!old&&record){
   const prev=x=>record.items.find(y=>x.code===y.code&&x.market===y.market&&x.name===y.name&&x.underlying===y.underlying&&x.cp===y.cp&&x.ratio===y.ratio&&x.strike===y.strike&&x.expiry===y.expiry&&x.date>=y.date);
   props.push([t('收盤變化','Close Δ'),x=>change(x.close,prev(x)?.close)],[t('到期天數變化','Days Δ'),x=>change(x.days,prev(x)?.days)],[t('價差變化百分點','Spread Δ pp'),x=>change(x.spread,prev(x)?.spread)]);
  }
  table(dest,old?t('原始快照','Saved snapshot'):t('同標的比較，不排名','Comparison without ranking'),['',...rows.map(x=>el('a',x.code,{href:'#daily-watch?code='+x.code}))],props.map(([label,fn])=>[label,...rows.map(fn)]));
  if(!old&&record)for(const x of record.items)if(!all.some(r=>r.code===x.code))dest.append(el('p',x.code+' · '+t('本期未找到，保留原始紀錄','Unavailable in this edition. Original retained.')));
 }
 if(record){const saved=el('details');saved.append(el('summary',t('查看已存報價','View original quotes')));compare(record.items,line(saved,'work'),true,true);area.insertBefore(saved,box)}
 summary.after(el('p',t('盤後樣本，無同步買價、賣價、中間價及逐筆時間，不能視為可成交價。價內外以履約價為分母，認售反向。寬價差是本站提示門檻。','EOD samples only. No synchronized bid, ask, midpoint or tick time. Not executable quotes. Moneyness uses strike as denominator and reverses for puts. Wide spread is a site flag.')));
 function invalidate(){++serial;picks=[];all=[];loaded=false;box.replaceChildren();summary.replaceChildren()}
 underlying.oninput=cp.onchange=invalidate;
 async function load(){
  invalidate();const id=serial,u=underlying.value.trim().toUpperCase(),side=cp.value;
  if(!stock(u)){notify(t('請輸入標的代碼','Enter an underlying'));return}
  notify(t('載入中','Loading'));
  try{
   const {readJSON}=await import('./release.mjs');
   const [catalog,liq,manifest]=await Promise.all([readJSON('warrants-by-underlying/'+u),readJSON('warrant-liquidity/stocks/'+u).catch(()=>null),readJSON('manifest')]);
   if(!active()||id!==serial)return;
   const map=new Map(liq?.rows.map(r=>[r.code,r]));
   all=catalog.rows.filter(x=>x.cp===side&&x.underlying===u).map(x=>{
    const source=manifest.sources.find(s=>s.id===x.market.toLowerCase()+'-warrants'),age=taiwanTradingAge(x.date,day());
    return pair(x,liq?.date===x.date?map.get(x.code):null,day(),source?.status==='ok'&&source.date===x.date&&age!==null&&age>=0&&age<=1);
   });
   sources.querySelector('div')?.remove();
   table(sources,t('依各來源日期，跨日不排名','Source dates, no cross-day ranks'),[t('來源','Source'),t('資料日','Date'),t('頻率','Frequency'),t('狀態','Status')],manifest.sources.map(s=>[s.id,s.date,s.frequency,s.status!=='ok'?s.status:s.region==='TW'&&taiwanTradingAge(s.date,day())===null?'?':isStaleSource(s)?t('待更新','Stale'):'OK']));
   if(!all.length)throw Error();
   if(!liq)box.append(el('p',t('本期無流動性樣本，只列成交及條款資料。','No liquidity sample. Trade and terms data only.'),{class:'warn'}));
   const options=[['','—'],...all.map(x=>[x.code,x.code+' '+x.name+' · '+reasons()[x.status]])];
   const choices=line(box),reuse=record?.stock===u&&record.cp===side;
   const slots=[0,1,2].map(i=>select(choices,t('權證 ','Warrant ')+String(i+1),'pick'+i,options,reuse?record.items[i]?.code??'':i===0?all[0].code:''));
   const extra=select(choices,t('欄位','Columns'),'columns',[['basic',t('摘要','Summary')],['full',t('詳細','Details')]]);
   function paint(){
    notify('');const codes=slots.map(s=>s.value).filter(Boolean);
    picks=codes.map(c=>all.find(x=>x.code===c)).filter(Boolean);
    if(codes.length!==new Set(codes).size){picks=[];notify(t('請選不同權證','Select distinct warrants'))}
    compare(picks,summary,false,extra.value==='full');
    if(new Set(picks.map(x=>x.issuer).filter(Boolean)).size>=2)count('issuerComparison');
    if(reuse&&picks.some(x=>record.items.some(y=>y.code===x.code&&y.date<x.date)))count('laterEdition');
   }
   loaded=true;for(const s of [...slots,extra])s.onchange=paint;paint();
  }catch{if(active()&&serial===id)notify(t('無法載入，請確認標的與方向後重試。原快照仍可開啟。','Cannot load. Check code and side, then retry. Saved quotes remain available.'))}
 }
 form.append(button(t('載入比較','Load comparison'),load,{id:'load',class:'primary'}));
 load();
 return ()=>{
  const values=read();
  if(!loaded||!picks.length||!values.every(scenario)){notify(t('請載入權證並完成兩組成本','Select warrants and complete both scenarios'));return}
  return {stock:picks[0].underlying,cp:picks[0].cp,items:picks,cases:values,model:'sale-v1'};
 };
}
if(typeof document!=='undefined')mount({site:'insight',title:()=>t('比較權證與試算成本','Warrant comparison and costs'),lead:()=>t('最多三檔，保留兩組假設','Up to 3 warrants and 2 scenarios'),validate:validScenario,draw});

