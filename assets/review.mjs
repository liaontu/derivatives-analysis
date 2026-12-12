import {fmt,esc,daysUntil,taipeiToday} from './model.mjs';
import {coverage,cotWindow,volumeSeries,institutionalRows,positions,txTotal,optionPairs,gate,testRule,diffReports,alertQueue,safeCSV,costLedger,windowDates,percent} from './review-model.mjs';
import {build} from './release.mjs';

const english=()=>globalThis.insightLanguage?.lang==='en';
const t=(zh,en)=>english()?en:zh;
const descriptions=new Map(Object.entries({
 Waiting:'等待發布',Overdue:'預定時間已過，請核對',
 'No stock close':'缺現股收盤價','No stock return':'缺現股漲跌幅','No volume baseline':'缺成交量基準','No eligible warrants':'無合格權證',
 Matched:'可比對',Missing:'未觀測',Changed:'已變更',Same:'相同',Baseline:'基準',Added:'新增',Removed:'移除',
 'Volume limit':'超出成交量限制','No price':'缺價','Missing data':'資料不足',Expired:'已到期','No volume':'無成交',
 'Trading ended':'已停止交易','Check saved action':'請查當日決策紀錄'
}));
const show=x=>english()?(globalThis.insightLanguage?.text(x)??x):(descriptions.get(x)??x);
const get=(name,otherwise)=>{try{return JSON.parse(localStorage.getItem(name))??otherwise}catch{return otherwise}};
const save=(name,x)=>{try{localStorage.setItem(name,JSON.stringify(x));return true}catch{return false}};
const val=(x)=>x==null?'—':typeof x==='number'?fmt(x,4):typeof x==='boolean'?(x?'✓':'–'):esc(show(String(x)));
const revision=()=>build?.revision||'local';
const today=()=>taipeiToday();
const current=()=>new URLSearchParams(location.hash.split('?')[1]);
const safe=s=>/^[0-9A-Z]{4,8}$/.test(s||'');
const first=(selector)=>document.querySelector(selector)?.value;
const field=(z,e,id,v,min='0',type='number')=>`<label>${t(z,e)}<input name="${id}" type="${type}" value="${esc(v)}" ${type==='number'?`min="${min}" step="any" required`:''}></label>`;
const pick=(z,e,id,choices,selected)=>`<label>${t(z,e)}<select name="${id}">${choices.map(([v,l])=>`<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(l)}</option>`).join('')}</select></label>`;
const action=(z,e)=>`<button type="submit">${t(z,e)}</button>`;
const note=(z,e)=>`<p class="note">${t(z,e)}</p>`;
function file(name,body,type='application/json'){
 const a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([body],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
function append(parent,html){
 const el=document.createElement('div');el.innerHTML=html;parent.append(el);return el;
}
function table(parent,title,fields,rows,source,info={}){
 const columns=fields.map(([key,zh,en])=>[key,t(zh,en)]);
 const metadata={source,revision:revision(),timeZone:'Asia/Taipei',missing:'null / empty',...info};
 const stamp=source.replace(/[^\w-]/g,'-')+'-'+revision();
 const box=append(parent,`<section class="proof-table"><header><h3>${esc(title)} <small>${fmt(rows.length)}</small></h3>
 <div><button type="button">CSV</button> <button type="button">JSON</button></div></header><div class="proof-body"></div>
 <small>${esc(source)} · ${revision()} · Asia/Taipei · ${t('空值為缺資料','Blank means missing')}</small></section>`);
 const [csv,json]=box.querySelectorAll('button');
 const page=box.querySelector('.proof-body');
 let pos=0;
 const draw=()=>{
  const subset=rows.slice(pos,pos+20);
  page.innerHTML=!rows.length?note('沒有符合條件的紀錄，請調整篩選。','No matching records. Try changing the filters.'):
    `<div class="table-wrap" tabindex="0" role="region" aria-label="${esc(title)}"><table><thead><tr>${columns.map(c=>'<th scope="col">'+esc(c[1])+'</th>').join('')}</tr></thead>
    <tbody>${subset.map(r=>'<tr>'+columns.map(([k])=>'<td>'+val(r[k])+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`+
    (rows.length<=20?'':`<div class="proof-pager"><button ${pos===0?'disabled':''}>${t('上一頁','Previous')}</button><span aria-live="polite">${pos+1}–${pos+subset.length} / ${rows.length}</span><button ${pos+20>=rows.length?'disabled':''}>${t('下一頁','Next')}</button></div>`);
  page.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{pos+=(i?20:-20);draw();page.querySelector('.table-wrap')?.focus()});
 };
 csv.disabled=json.disabled=!rows.length;
 csv.onclick=()=>file(stamp+'.csv',safeCSV([...columns,...Object.keys(metadata).map(k=>['_'+k,k])],
  rows.map(r=>({...r,...Object.fromEntries(Object.entries(metadata).map(([k,v])=>['_'+k,v]))})),show),'text/csv;charset=utf-8');
 json.onclick=()=>file(stamp+'.json',JSON.stringify({metadata,columns,rows},(_,v)=>v===undefined?null:v,2));
 draw();
}
const date=['date','資料日','Date'],code=['code','代碼','Code'],price=['price','收盤（元）','Close (NT$)'],volume=['volume','成交量（張）','Volume (lots)'];
function tools(parent,html,fn){
 const form=append(parent,'<form class="filters proof-filters">'+html+'</form>').firstChild;
 form.onsubmit=e=>{e.preventDefault();fn(Object.fromEntries(new FormData(form)))};
 return form;
}
const draft=(p,msg)=>append(p,'<p role="status">'+esc(msg)+'</p>');
const proofTitles={
 overview:['自選摘要、條件試算與研究草稿','Watchlist digest, screens and drafts'],
 'warrant-focus':['儲存篩選實驗與來源摘要','Save a screening experiment and source notes'],
 'daily-watch':['成交日、前期量與五日均量','Trade dates and volume baselines'],
 warrants:['權證量價與到期日試算','Warrant volume and expiry dates'],
 'warrant-daily':['股證同期間比較與量增算式','Matched stock and warrant periods'],
 'warrant-directory':['分點範圍與納入依據','Branch coverage and selection'],
 'warrant-branches':['追蹤清單與最近核對日','Tracking list and latest verified dates'],
 'warrant-relationship':['逐日涵蓋率與發行商排除','Daily coverage and issuer exclusions'],
 'warrant-spreads':['配對方向、樣本與報價限制','Pair direction, samples and quote limits'],
 'stock-institutional':['樣本排除與研究分組','Sample exclusions and study groups'],
 futures:['淨成交、未平倉與結算價拆解','Net trades, open interest and settlements'],
 'stock-options':['全市場成交與報價交集','Trades and closing quote overlap'],
 options:['台美賣買權比與單位切換','Taiwan and US put/call ratios'],
 'us-options':['統計來源與賣買權比','Sources and put/call ratios'],
 'us-futures':['資料日期與持倉口徑','Observation dates and COT series'],
 'warrant-lab':['逐日退出追蹤與評審依據','Exit attempts and evaluation history'],
 'warrant-signal-backtest':['事件時間軸與樣本門檻','Event calendar and evidence thresholds'],
 'derivative-report':['報告修訂比較與分享','Compare revisions and share'],
 'series-report':['報告修訂與共同期間','Report revisions and matched periods'],
 'option-history':['逐口成本調節','Contract cost reconciliation'],
 'market-completion':['逐口成本情境','Contract cost scenarios'],
 'quality':['已發布快照與資料依賴','Published snapshots and dependencies'],
 'sources':['已發布快照與資料依賴','Published snapshots and dependencies']
};
function selectedStock(q){
 const s=q.get('underlying')||first('#wd-underlying')||first('#dw-underlying')||first('#sp-underlying')||first('#relationship-search input');
 return safe(s)?s:'2330';
}
async function warrants(p,load,route){
 const q=current(),raw=q.get('code')||first('#w-search')||first('#dw-code');
 const map=(await load('warrant-code-index')).codes;
 const stock=selectedStock(q);
 const selected=safe(raw)&&map[raw]?raw:stock==='2330'?'077378':Object.entries(map).find(([,u])=>u===stock)?.[0];
 const form=tools(p,field('權證代碼','Warrant code','id',selected,0,'search')+'<label><input type="checkbox" name="same">'+t('僅股證同期間','Matched periods only')+'</label>'+action('核對','Review'),refresh);
 const box=append(p,'');
 let count=0;
 async function refresh({id,same}){
  const token=++count;id=id?.trim().toUpperCase();
  box.replaceChildren();
  if(!safe(id)||!map[id])return draft(box,t('名錄中找不到此代碼。','Code not found in the directory.'));
  const u=map[id];
  try{
   const [h,book]=await Promise.all([load('warrant-history/'+u),load('warrants-by-underlying/'+u)]);
   if(token!==count)return;
   const item=book.rows.find(r=>r.code===id);
   if(!item||!h.quotes[id])return draft(box,t('無此檔歷史。','No history for this warrant.'));
   const rows=volumeSeries(h,id).reverse(),d=rows[0];
   append(box,`<h3>${id} · ${esc(item.name)} · ${esc(item.underlying)}</h3>`+
    note('成交價比上一個有效成交日，成交量比上一個行情日。五期均量不含當日。','Prices use the last trade. Volume uses the previous quote date. The five-session mean excludes today.')+
    `<p class="proof-fact">${esc(d?.date)}　${fmt(d?.volume)} ÷ ${fmt(d?.previousVolume)} − 1 = ${fmt(d?.dailyPct,1)}%　 · 　${fmt(d?.volume)} ÷ ${fmt(d?.average,2)} = ${fmt(d?.multiple,2)}×</p>`);
   table(box,t('到期與最後交易日（日曆天）','Expiry and last trade (calendar days)'),[code,date,['terms','條款日','Terms date'],['expiry','到期日','Expiry'],['toExpiry','距到期','To expiry'],['last','最後交易日','Last trade'],['toLast','距最後交易','To last trade']],
    [...new Set([item.date,today()])].map(dt=>({code:id,date:dt,terms:item.termsDate,expiry:item.expiry,toExpiry:daysUntil(item.expiry,dt),last:item.lastTrade,toLast:daysUntil(item.lastTrade,dt)})),'warrants-by-underlying/'+u);
   const link=append(box,'<button type="button">'+t('回查每日條款與報價','Review daily terms and quotes')+'</button>');
   link.firstChild.onclick=async e=>{
    const button=e.currentTarget;button.disabled=true;
    try{
      const days=(await load('release-index')).paper,entries=[];
      let previous;
      for(const {date:day,scheme,hashes} of days){
       if(token!==count||!link.isConnected)return;
       const bucket=scheme==='hex16'?(parseInt(id.slice(-2),36)%16).toString(16).padStart(2,'0').toUpperCase():id.slice(-2);
       const row={date:day,code:id,status:'Missing'};
       if(hashes[bucket]){
        const response=await fetch('data/derivatives/paper-warrants/'+day+'/'+bucket+'.json.gz');
        if(!response.ok)throw Error('Unverified');
        const bytes=await response.arrayBuffer();
        const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
        if(digest!==hashes[bucket])throw Error('Version mismatch');
        const snapshot=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
        if(snapshot.date!==day)throw Error('Date mismatch');
        const r=snapshot.rows.find(x=>x.code===id&&x.underlying===u);
        if(r){
         const terms=[r.strike,r.ratio,r.expiry,r.lastTrade].join('/');
         Object.assign(row,{strike:r.strike,ratio:r.ratio,expiry:r.expiry,last:r.lastTrade,bid:r.bid,ask:r.ask,
           status:previous?(previous===terms?'Same':'Changed'):'Baseline'});
         previous=terms;
        }else previous=null;
       }else previous=null;
       entries.push(row);
      }
      table(link,t('每日模擬行情快照，僅比相鄰可核對交易日','Paper feed snapshots. Adjacent verified sessions only.'),[code,date,['strike','履約價','Strike'],['ratio','比例','Ratio'],['expiry','到期日','Expiry'],['last','最後交易日','Last trade'],['status','條款','Terms'],['bid','買價','Bid'],['ask','賣價','Ask']],entries,'paper-warrants',{code:id});
      button.remove();
    }catch{button.disabled=false;button.textContent=t('無法核對，請重試','Unable to verify. Retry')}
   };
   if(/^\d{4}$/.test(u)){
    const other='https://flowscope-market.pages.dev/?lang='+(english()?'en':'zh-Hant')+'&asof='+encodeURIComponent(item.date)+'#holders?code='+u;
    append(box,'<p><a rel="noreferrer" target="_blank" class="text-link" href="'+esc(other)+'">FlowScope · '+esc(u)+' · '+esc(item.date)+' ↗</a> '+t('另開週資料，請比對兩站日期。','Compare dates with the weekly data in the new tab.')+'</p>');
   }
   table(box,t('價量計算明細','Price and volume calculations'),[code,date,price,['previousTrade','前成交日','Prior trade'],['pricePct','權證變動 %','Warrant %'],['stockPct','股票變動 %','Stock %'],volume,['previousQuote','前行情日','Prior quote'],['previousVolume','前量（張）','Prior lots'],['dailyPct','量日增 %','Volume change %'],['average','五期均量（張）','Mean lots'],['multiple','量比','Multiple'],['baseline','均量日期','Baseline dates'],['aligned','共同起訖','Matched']],rows.filter(r=>!same||r.aligned),'warrant-history/'+u,{period:same?'matched':'all',code:id});
  }catch{if(token===count)draft(box,t('暫時無法核對，請按核對重試。','Unable to load. Select Review to retry.'))}
 }
 await refresh({id:form.elements.id.value});
}
async function branches(p,load){
 const [track,index]=await Promise.all([load('warrant-branches'),load('warrant-relationship/index')]);
 const currentRows=track.items.map(r=>({code:r.code,stock:r.underlying,pool:r.fixed?t('固定追蹤','Fixed'):t('成交量排行','Volume ranking'),date:r.quoteDate,ranked:r.date,checked:r.fetchedAt,usable:r.status==='ok'&&r.date===r.quoteDate,volume:r.volume}));
 const pending=currentRows.filter(r=>!r.usable);
 append(p,note('固定名單與成交量榜重疊時只列一次。未追蹤、未入榜、未核對均不等於零成交。','A fixed warrant also on the volume list is counted once. Missing ranks, gaps and untracked warrants do not imply zero volume.'));
 table(p,t('現行清單及待核對','Current list and pending checks')+' · '+pending.length,[code,['stock','標的','Underlying'],['pool','納入依據','Selection'],date,['ranked','最近排行','Last ranking'],['usable','同日有效','Same day'],volume,['checked','核對時間','Checked at']],currentRows.sort((a,b)=>Number(a.usable)-Number(b.usable)),'warrant-branches');
 const u=safe(current().get('reviewStock'))?current().get('reviewStock'):selectedStock(current());
 const form=tools(p,field('股票代碼','Stock code','stock',u,0,'search')+'<label><input type="checkbox" name="exclude" checked>'+t('排除推定發行商總公司','Exclude inferred issuer head offices')+'</label>'+action('更新比較','Compare'),refresh);
 const box=append(p,'');let stamp=0;
 async function refresh({stock,exclude}){
  const n=++stamp;
  box.replaceChildren();
  if(!safe(stock)||!index.items.some(r=>r.code===stock))return draft(box,t('此標的沒有分點期間資料。','No branch history for this stock.'));
  try{
   const data=await load('warrant-relationship/stocks/'+stock);if(n!==stamp)return;
   const stats=coverage(data.days),src='warrant-relationship/stocks/'+stock;
   append(box,`<p class="proof-fact">${stock} · ${stats.days} ${t('日可比成交量涵蓋','days of volume coverage')}　${fmt(stats.share,1)}%</p>`+note('期間占比用成交量合計相除。分點為券商通路，無法確認個人或造市身分。','Period coverage divides total observed volume by total known volume. Branch names cannot identify traders or establish market-making activity.'));
   table(box,t('每日涵蓋率','Daily coverage'),[date,['count','權證數','Warrants'],['ranked','有排行','Ranked'],volume,['observed','有排行量（張）','Ranked lots'],['coverage','量占比 %','Volume %'],['missing','缺量筆數','Missing volume']],[...stats.rows].reverse(),src);
   const rows=[...data.days].reverse().flatMap(d=>['C','P'].map(side=>{
    const x=d.marketMaking?.[side];return {date:d.date,side,issuer:x?.issuerNet,removed:exclude?x?.rows:0,total:d.branchRows,kept:d.branchRows-(exclude?(d.relationRows?.issuer||0):0),sample:exclude?'customerLeaders':'leaders',
    names:[...new Set((exclude?d.customerLeaders:d.leaders).filter(l=>l.cp===side).map(l=>show(l.branchName)))].join(', ')};
   }));
   table(box,t('發行商推定前後','Issuer inference'),[date,['side','權別','Type'],['issuer','推定發行商淨張','Issuer net lots'],['removed','此側排除列','Side exclusions'],['total','全體列數','Total rows'],['kept','全體保留列','Rows retained'],['names','主要分點','Leading branches']],rows,src,{excludeIssuer:!!exclude});
   const info=await load('release-index');
   const allCodes=new Set([...Object.keys(info.branchDates),...currentRows.map(x=>x.code)]);
   const currentByCode=new Map(currentRows.map(r=>[r.code,r]));
   const mapping=(await load('warrant-code-index')).codes;
   const selected=[...allCodes].filter(id=>mapping[id]===stock).map(code=>{
    const dates=info.branchDates[code]||[];
    return {code,first:dates[0],last:dates.at(-1),confirmed:dates.length,active:currentByCode.has(code),status:currentByCode.get(code)?.pool||t('未追蹤','Untracked')};
   });
   table(box,t('收錄期間與現行狀態','Observed period and current status'),[code,['first','首筆同日排行','First verified ranking'],['last','最近同日排行','Last verified ranking'],['confirmed','收錄日數','Days recorded'],['status','現況','Current pool']],selected,'daily-reports/warrant-journal',{stock});
   const day=data.days.at(-1)?.date;
   if(day&&info.journal[day]){
    const doc=await load('daily-reports/warrant-journal/'+day);
    if(n!==stamp)return;
    const subset=(doc.issuerFlows||[]).filter(x=>x.underlying===stock).map(x=>({...x,date:day,excluded:!!exclude}));
    table(box,t('依發行商名稱推定的總公司分點','Inferred issuer head offices'),[date,code,['branchName','名稱','Branch'],['branchCode','分點代碼','Branch code'],['net','淨張數','Net lots'],['excluded','排除','Excluded']],subset,'daily-reports/warrant-journal/'+day,{stock,excludeIssuer:!!exclude,rule:doc.rules.issuerPolicy});
   }
   const permalink=new URL(location.href);
   const [route,parameters]=permalink.hash.split('?');
   const query=new URLSearchParams(parameters);
   query.set('reviewStock',stock);query.set('issuer',exclude?'exclude':'include');
   permalink.hash=route+'?'+query;
   append(box,'<a class="text-link" href="'+esc(permalink.href)+'">'+t('保留此排除條件的連結','Link to this exclusion setting')+'</a>');
  }catch{if(n===stamp)draft(box,t('讀取失敗，請重試。','Unable to load. Retry.'))}
 }
 form.elements.exclude.checked=current().get('issuer')!=='include';
 await refresh({stock:u,exclude:form.elements.exclude.checked});
}

async function futures(p,load){
 const [hist,quotes]=await Promise.all([load('futures-institutional'),load('futures')]);
 const days=hist.history.slice();
 if(!days.some(d=>d.date===hist.date))days.push(hist);
 const investors=[...new Set(hist.rows.map(r=>r.investor))];
 const form=tools(p,pick('法人','Investor','who',investors.map(v=>[v,show(v)]),'外資及陸資'),()=>{});
 const box=append(p,'');
 function update(){
  const who=form.elements.who.value;
  const rows=positions(days,who).reverse();
  box.replaceChildren();
  append(box,`<p class="proof-fact">TX + MTX ÷ 4 + TMF ÷ 20 = ${fmt(txTotal(rows.slice(0,3)),2)}　·　${t('各商品全部月份淨未平倉，單位為口。','Net open interest across all contract months, in contracts.')}</p>`);
  table(box,t('法人逐日多空部位（口）','Daily positions (contracts)'),[date,['symbol','商品','Symbol'],['netTrade','當日淨成交','Net trades'],['net','淨未平倉','Net OI'],['change','淨部位變動','Change in net OI'],['long','多方','Long'],['short','空方','Short'],['prior','前期','Prior date'],['priorLong','前多','Prior long'],['priorShort','前空','Prior short'],['equivalent','大台等值','TX equivalent'],['divisor','除數','Divisor'],['months','到期別','Months']],rows,'futures-institutional',{investor:who,formula:'TX + MTX/4 + TMF/20'});
 }
 form.onchange=update;update();
 const rows=quotes.rows.filter(r=>['TX','MTX','TMF'].includes(r.contract)).map(r=>({...r,gap:Number.isFinite(r.price)&&Number.isFinite(r.last)?r.last-r.price:null}));
 table(p,t('交易所歸屬日與採價','Exchange trading date and prices'),[date,['contract','商品','Contract'],['month','到期別','Month'],['session','盤別','Session'],['price','結算（點）','Settlement (pts)'],['last','最後成交（點）','Last trade (pts)'],['gap','最後成交減結算','Last minus settlement'],['volume','成交量（口）','Volume (contracts)']],rows,'futures',{unit:'points',rawTime:'not supplied in daily file'});
}
async function stocks(p,load){
 const ix=await load('stock-institutional');
 const day=[first('#si-date'),first('#si-day'),current().get('date')].find(x=>ix.dates.includes(x))||ix.latest;
 const rows=institutionalRows((await load('stock-institutional/'+day)).rows);
 const form=tools(p,pick('市場','Market','market',[['TWSE','TWSE'],['TPEX','TPEx']],first('#si-market')||'TWSE')+
  '<label><input type="checkbox" name="failed" checked>'+t('只列排除','Only exclusions')+'</label> ',()=>{});
 const box=append(p,'');
 function update(){
  const market=form.elements.market.value,all=rows.filter(r=>r.market===market);
  const excluded=all.filter(r=>r.reason!=='Matched');
  box.replaceChildren();
  append(box,`<p class="proof-fact">${day} · ${t('法人有列','Institutional rows')} ${all.length}　${t('可比較','Matched')} ${all.length-excluded.length}　${t('排除','Excluded')} ${excluded.length}</p>`);
  table(box,t('樣本與排除原因','Sample and exclusions'),[code,['name','名稱','Name'],date,['base','股票基準日','Stock baseline'],['spot','股價（元）','Stock (NT$)'],['stockPct','變動 %','Change %'],['eligible','權證有基準','Eligible warrants'],['reason','結果','Result']],form.elements.failed.checked?excluded:all,'stock-institutional/'+day,{market});
 }
 form.onchange=update;update();
 const more=append(p,'<button>'+t('載入來源修訂與時間切分','Load revisions and time splits')+'</button>');
 more.firstChild.onclick=async e=>{
  const b=e.currentTarget;b.disabled=true;
  try{
   const study=await load('stock-institutional-research/outcomes');
   const samples=study.items.map(x=>({date:x.date,id:x.id,code:x.code,rule:x.rule,first:x.firstRecordedAt,changed:!!x.inputRevised,hash:x.inputSha256,phase:x.outcomes?.[5]?.phase,start:x.outcomes?.[5]?.entryDate,end:x.outcomes?.[5]?.exitDate,mode:x.mode})).sort((a,b)=>Number(b.changed)-Number(a.changed));
   table(more,t('來源修訂','Source changes')+' '+samples.filter(x=>x.changed).length+' · '+study.splitDate,[date,code,['rule','規則','Rule'],['changed','來源已變','Revised'],['phase','切分組','Split'],['mode','類型','Mode'],['start','基準日','Baseline'],['end','觀察日','Target'],['first','首次記錄','First recorded'],['id','事件','Event'],['hash','原始雜湊','Input hash']],samples,'stock-institutional-research/outcomes',{split:study.splitDate,horizon:5});
   b.remove();
  }catch{b.disabled=false;b.textContent=t('重試','Retry')}
 };
}
async function options(p,load){
 const ix=await load('stock-option-watch'),day=first('#so-day')||ix.latest;
 const rows=optionPairs(await load('stock-option-watch/'+day));
 const num=k=>rows.filter(r=>r[k]).length;
 append(p,`<p class="proof-fact">${day} · ${t('收盤雙邊成交','Both traded')} ${num('traded')}/${rows.length}　${t('盤末三邊報價','Closing quotes')} ${num('quoted')}/${rows.length}　${t('交集','Both')} ${num('both')}</p>`+
  note('只檢查可用欄位。時間、深度及成本尚未核實，不能視為可交易利潤。','These counts check data availability. Quote times, depth and costs remain unverified. They cannot establish tradable profit.'));
 const form=tools(p,pick('樣本','Sample','kind',[['both',t('交集','Both')],['traded',t('有成交','Traded')],['quoted',t('有報價','Quoted')],['all',t('全部','All')]],'both'),()=>{});
 const box=append(p,'');
 function draw(){
  box.replaceChildren();const k=form.elements.kind.value;
  table(box,t('各履約價（元／股）','By strike (NT$ per share)'),[code,date,['symbol','商品','Symbol'],['month','到期別','Month'],['strike','履約價','Strike'],['traded','有成交','Traded'],['quoted','有報價','Quoted'],['close','收盤差','Close gap'],['bidEdge','合成賣出差','Synthetic sell gap'],['askEdge','合成買進差','Synthetic buy gap']],rows.filter(r=>k==='all'||r[k]),'stock-option-watch/'+day,{sample:k,unit:'NTD/share',assumptions:'zero carry, unsynchronized, depth unavailable'});
 }
 form.onchange=draw;draw();
}
async function ratios(p,load,route){
 if(route.startsWith('us-')){
  const ids=['us-cot-financial','us-cot-commodity','us-cot-financial-combined','us-cot-commodity-combined','us-futures','us-options'];
  const rows=await Promise.all(ids.map(async id=>{
   const d=await load(id).catch(()=>null);
   const window=id.includes('cot')?cotWindow(d?.date):null;
   return {...window,id,date:d?.date,release:d?.publishedAt||null,received:d?.fetchedAt,series:id.includes('combined')?'CFTC · Futures + options':id.includes('cot')?'CFTC · Futures only':id.endsWith('options')?'Cboe · Options':'CFE · Futures'};
  }));
  append(p,note('收錄時間不代表實際發布時間。合併持倉已含期貨，不與期貨單獨加總。','Ingestion time is distinct from publication. Combined positions include futures. Never sum overlapping series.'));
  append(p,note('CFTC 依 2026 暫定時程估算下一個週二資料日。預定時間以 UTC 顯示，逾時請核對假期或改期。時程之外留空。','CFTC estimates use the 2026 tentative calendar and Tuesday observations. Times are in UTC. Check late reports for holidays or rescheduling. No dates are projected beyond the calendar.')+
   '<a href="https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm" target="_blank" rel="noreferrer">CFTC · '+t('官方發布時程','Release schedule')+' ↗</a>');
  table(p,t('美國資料時間','US reporting dates'),[['series','統計範圍','Scope'],date,['release','實際發布（未提供留空）','Actual publication if known'],['received','收錄時間','Collected'],['expected','下期資料日（估）','Expected as of'],['scheduled','預定發布 UTC','Scheduled UTC'],['state','下期進度','Schedule status'],['id','來源','Source']],rows,'US-sources');
  if(route==='us-futures')return;
 }
 const docs=await Promise.all(['pcr','us-options'].map(id=>load(id)));
 const form=tools(p,pick('顯示單位','Units','unit',[['%','%'],['×','×']],'%'),()=>{});
 const box=append(p,'');
 function draw(){
  box.replaceChildren();
  const unit=form.elements.unit.value;
  const rows=docs.flatMap((d,i)=>d.rows.flatMap(r=>['Volume','Oi'].map(k=>{
   const put=r['put'+k],call=r['call'+k],ratio=percent(put,call);
   return {date:d.date,series:i?'Cboe':'TAIFEX',name:r.contract||'TXO',kind:k==='Oi'?'OI':'Volume',call,put,ratio:ratio==null?null:unit==='%'?ratio:ratio/100,original:i?'×':'%'};
  })));
  table(box,t('各類別分列，禁止跨類加總','Overlapping categories shown separately'),[date,['series','來源','Source'],['name','分類','Category'],['kind','項目','Measure'],['put','賣權（口）','Puts'],['call','買權（口）','Calls'],['ratio','比率 '+unit,'Ratio '+unit],['original','原單位','Original unit']],rows,'pcr-us-options',{unit});
 }
 form.onchange=draw;draw();
}
async function lab(p,load){
 const doc=await load('warrant-lab');
 const accounts=Object.keys(doc.accounts);
 const f=tools(p,pick('啟用後模擬帳戶','Forward simulation account','id',accounts.map(a=>[a,a]),'adaptive'),()=>{});
 const box=append(p,'');let turn=0;
 async function refresh(){
  const generation=++turn,id=f.elements.id.value,account=doc.accounts[id];
  box.replaceChildren();
  const orders=account.orders.filter(o=>o.side==='sell'&&o.status==='pending');
  const valid=account.curve.filter(c=>c.complete&&Number.isFinite(c.equity)).length;
  const common=account.curve.filter(c=>accounts.every(a=>doc.accounts[a].curve.some(r=>r.date===c.date&&r.complete&&Number.isFinite(r.equity)))).length;
  append(box,`<p class="proof-fact">${esc(doc.rules.version)} · ${t('公開試驗本金','Public simulation capital')} NT$${fmt(doc.rules.initialCash)} · ${t('行情日','Sessions')} ${account.curve.length} · ${t('有效淨值','Valid valuations')} ${valid} · ${t('全帳戶共同有效','Complete across accounts')} ${common}/${doc.rules.reviewPeriods+1} · ${t('完成交易','Closed trades')} ${account.trades.length}/${doc.rules.minClosed}</p>`+
   note('上述全帳戶交集為額外檢查。正式評審仍依候選與現行規則的共同日期及成本壓力測試。','This cross-account intersection is an extra check. Reviews still require matched dates and stress tests for each candidate and the current rule.'));
  const rows=[];
  for(const o of orders){
   const h=await load('warrant-history/'+o.underlying).catch(()=>null);
   if(generation!==turn)return;
   const pos=account.positions.find(r=>r.code===o.code);
   const prices=new Map((h?.quotes?.[o.code]?.rows||[]).map(r=>[r[0],r]));
   for(const j of doc.journal.filter(j=>j.marketDate>o.decisionDate)){
    const [,close,volume]=prices.get(j.marketDate)||[];
    const a=j.actions.find(x=>x.account===id&&x.code===o.code);
    const reason=j.marketDate>o.expiry?'Expired':j.marketDate>pos?.lastTrade?'Trading ended':!finiteNumber(volume)?'Missing data':volume===0?'No volume':!(close>0)?'No price':Math.floor(volume*doc.rules.participation)<(pos?.lots||1)?'Volume limit':'Check saved action';
    rows.push({date:j.marketDate,code:o.code,decision:o.decisionDate,entry:pos?.entryDate,days:pos?.periods,price:close,volume,limit:finiteNumber(volume)?Math.floor(volume*doc.rules.participation):null,reason,action:a?.type,hash:j.inputSha256});
   }
  }
  table(box,t('待退出部位逐日檢查','Daily checks for pending exits'),[code,date,['entry','進場日','Entry'],['decision','排定日','Scheduled'],['days','目前持有期','Current periods'],price,volume,['limit','量限（張）','Lot limit'],['reason','歷史行情回查','Reconstructed check'],['action','原始動作','Recorded action'],['hash','當日快照','Input hash']],rows.reverse(),'warrant-lab',{account:id,rule:doc.rules.version});
 }
 f.onchange=refresh;await refresh();
}
const finiteNumber=Number.isFinite;
async function events(p,load){
 const d=await load('warrant-signal-backtest/outcomes');
 const f=tools(p,pick('訊號','Signal','group',[...new Set(d.items.map(r=>r.group))].map(v=>[v,v]))+pick('來源','Cohort','mode',[...new Set(d.items.map(r=>r.mode))].map(v=>[v,v]))+pick('基準後交易日','Sessions after baseline','n',['1','3','5','10'].map(v=>[v,v]),'5'),()=>{});
 const box=append(p,'');
 function draw(){
  const values=Object.fromEntries(new FormData(f));
  const rows=d.items.filter(x=>x.group===values.group&&x.mode===values.mode).map(x=>{
   const r=x.results.find(q=>q.horizon===+values.n);
   return {id:x.id,code:x.underlying,signal:x.signalDate,base:x.baselineDate,end:r?.date,pct:r?.stock?.pct,reason:r?.stock?.status,first:x.recordedAt,version:x.hintHash};
  });
  const valid=rows.filter(r=>finiteNumber(r.pct));
  const g=gate(valid.length,rows.length,new Set(valid.map(r=>r.signal)).size);
  box.replaceChildren();
  append(box,`<p class="proof-fact">${t('現股有效','Valid stocks')} ${valid.length}/${rows.length} · ${fmt(g.completeness,1)}% · ${t('尚缺筆數','Records needed')} ${g.remaining} · ${t('尚缺訊號日','Days needed')} ${g.daysLeft} · ${t('達 70% 尚缺','To reach 70%')} ${g.shortage}</p>`+
   note('此為現股欄位完整性檢查，不會改動原始研究分組。基準為訊號後首個交易日，缺價不挪日。','This completeness check applies only to stock observations. It preserves the original cohorts. The next session is the baseline. Missing prices never move the date.'));
  table(box,'t → t+1 → t+'+(1+Number(values.n)),[['signal','訊號日','Signal'],['base','基準日','Baseline'],['end','觀察日','Target'],code,['pct','現股 %','Stock %'],['reason','狀態','Status'],['first','首次記錄','First recorded'],['version','事件雜湊','Event hash'],['id','事件','Event']],rows,'warrant-signal-backtest/outcomes',values);
 }
 f.onchange=draw;draw();
}

async function spreadPanel(p,load){
 const u=selectedStock(current()),doc=await load('warrant-spreads/'+u);
 const rows=doc.pairs.map(r=>{
   const [day,a,b]=r.points.at(-1)||[];
   const obs=r.observations?.find(x=>x.date===day);
   return {date:day,code:r.a.code,peer:r.b.code,a:r.a.ratio>0&&a>0?a/r.a.ratio:null,b:r.b.ratio>0&&b>0?b/r.b.ratio:null,
    spread:obs?.spread,prior:obs?.priorCount,z:obs?.z,depth:null,executable:null};
 });
 append(p,note('僅列各組最近有效配對日，未必是今日。以固定代碼順序換算。沒有同步委託深度，不估計可交易利潤。','Each row uses the last matched date for that pair. It may be stale. Prices use a fixed code order. Synchronized depth and executable profits are unavailable.'));
 table(p,t('標的','Underlying')+' '+u+' · '+new Set(rows.flatMap(r=>[r.code,r.peer])).size+' '+t('檔','warrants')+' / '+rows.length+' '+t('組','pairs'),[date,code,['peer','對照','Peer'],['a','換算 A','Adjusted A'],['b','換算 B','Adjusted B'],['spread','收盤差 %','Close spread %'],['prior','先前有效日','Prior days'],['z','Z 值','Z-score'],['depth','同步深度','Depth'],['executable','可執行價差','Executable spread']],rows,'warrant-spreads/'+u,{basis:'closing prices only'});
}
async function reports(p,load,route){
 const series=route==='series-report',name=series?'warrant-series-reports':'derivative-reports';
 const index=await load(name);
 const id=first(series?'#series-report-id':'#dr-report')||current().get('report');
 const selected=index.items.find(r=>r.id===id);
 if(!selected)return draft(p,t('請先選取一份報告。','Choose a report first.'));
 const options=index.items.filter(r=>r.kind===selected.kind&&r.periodEnd===selected.periodEnd).sort((a,b)=>b.generatedAt.localeCompare(a.generatedAt));
 const report=await load(name+'/'+id);
 const info=await load('release-index');
 const daily=info.journal[selected.dataThrough];
 if(daily){
   append(p,note('追蹤日報依訊號排序，最多 50 檔。股證日報另依量增與訊號挑選 20 檔，每標的最多 2 檔。原始清單各有用途。','The daily tracker ranks up to 50 signals. The stock and warrant report selects up to 20 by signal and volume growth, capped at two per underlying.'));
   append(p,'<p>'+esc(selected.dataThrough)+' · '+t('候選','Candidates')+' '+fmt(daily.candidates)+' · '+t('追蹤','Shortlist')+' '+fmt(daily.shortlist)+' · '+t('分點涵蓋','Rankings')+' '+daily.branchCovered+' / '+daily.branchRequested+'　<a href="#warrant-report">'+t('查閱追蹤報告','Open tracker')+'</a></p>');
 }
 const url=location.origin+location.pathname+'?lang='+(english()?'en':'zh-Hant')+'#'+route+'?kind='+selected.kind+'&report='+encodeURIComponent(id);
 const preview=new URL('share/'+name+'/'+encodeURIComponent(id)+(english()?'.en.html':'.html'),location.href).href;
 const card=append(p,`<h3>${esc(id)}</h3><p>${esc(selected.generatedAt)} · ${esc(selected.status)}</p>
 <a href="${esc(preview)}" class="text-link">${t('分享預覽','Share preview')}</a> · <a href="${esc(url)}" class="text-link">${t('此版固定連結','Permalink to this edition')}</a>　<button>${t('複製分享連結','Copy share link')}</button>`);
 card.querySelector('button').onclick=async e=>{const b=e.currentTarget;try{await navigator.clipboard.writeText(preview);b.textContent=t('已複製','Copied')}catch{b.replaceWith(document.createTextNode(preview))}};
 if(series&&report.underlyings?.length){
   const rows=report.underlyings.map(x=>({code:x.code,start:x.baseDate,end:x.endDate,pct:x.underlyingReturnPct,c:x.call?.returns,p:x.put?.returns,cp:x.call?.medianReturnPct,pp:x.put?.medianReturnPct}));
   const both=rows.filter(r=>r.start&&r.end&&finiteNumber(r.pct)&&r.c>0&&r.p>0);
   append(p,note('共同標的是同時有股票、認購、認售統計的標的。各組有效商品及期間可能不同，中位數之差不代表可交易報酬。','These stocks have returns in all three groups. Eligible securities and windows can differ. Median differences do not establish tradable returns.'));
   table(p,t('共同標的','Common stocks')+' · '+both.length+'/'+rows.length,[code,['start','股票基準日','Stock baseline'],['end','結束日','End date'],['pct','股票 %','Stock %'],['c','認購樣本','Calls'],['cp','認購中位 %','Call median %'],['p','認售樣本','Puts'],['pp','認售中位 %','Put median %']],both,name+'/'+id,{generated:selected.generatedAt});
 }
 const revisions=options.filter(r=>r.id!==id);
 if(!revisions.length)return draft(p,t('同期間目前僅有此版。','This period has one edition.'));
 const form=tools(p,pick('比較基準版','Compare against','against',revisions.map(x=>[x.id,x.id]))+action('逐欄比較','Compare fields'),async ({against})=>{
  if(!revisions.some(r=>r.id===against))return;
  const btn=form.querySelector('button');btn.disabled=true;box.replaceChildren();
  try{
   const left=await load(name+'/'+against);
   const delta=diffReports(left,report);
   table(box,t('版本差異','Revision changes'),[['field','欄位路徑','Field'],['action','變化','Change'],['before','比較基準','Before'],['after','目前版本','Selected']],delta,name+'/'+id,{against,generated:selected.generatedAt,previousTime:left.generatedAt});
  }catch{draft(box,t('無法讀取基準版，請重試。','Unable to read that edition. Retry.'))}finally{btn.disabled=false}
 });
 const box=append(p,'');
}
function costs(p){
 const f=tools(p,field('毛損益（元）','Gross P&L (NT$)','gross',0,'-1000000000')+field('口數','Contracts','contracts',1,1)+field('乘數（元／點）','Multiplier (NT$/point)','multiplier',1,0.01)+field('每口來回手續費（元）','Commission per round trip','commission',0)+field('每口稅額（元）','Tax per contract','tax',0)+field('每口滑價（點）','Slippage (points)','slippage',0)+field('每口履約費（元）','Exercise per contract','exercise',0)+field('整筆資金成本（元）','Total funding cost','funding',0)+action('計算費後損益','Calculate net P&L'),run);
 const box=append(p,note('自行輸入新台幣試算值。預設零為假設，非券商費率。','Use your own NT dollar assumptions. Zero defaults are illustrative.'));
 function run(vals){
   const x=Object.fromEntries(Object.entries(vals).map(([k,v])=>[k,Number(v)])),a=costLedger(x);
   box.replaceChildren();
   if(!a)return draft(box,t('請核對口數與乘數。','Check contract count and multiplier.'));
   table(box,t('成本敏感度（元）','Cost sensitivity (NT$)'),[['scale','成本倍數','Cost multiple'],['gross','毛損益','Gross'],['fees','總成本','Costs'],['net','費後損益','Net']],[0,1,2].map(scale=>({scale,gross:x.gross,fees:a.fees*scale,net:x.gross-a.fees*scale})),a.version,{...x,date:today(),basis:'user assumptions'});
 }
 run(Object.fromEntries(new FormData(f)));
}
async function experiments(p,load){
 const d=await load('warrant-focus');
 const good=d.status==='ok'&&d.sources?.length&&d.sources.every(s=>s.status==='ok')&&d.items.length>0;
 const version=d.items[0]?.date;
 const stored=get('insight-experiments',[]);
 const label=r=>r.at+' · '+r.rows.length+' · '+r.rule.side;
 const records=Array.isArray(stored)?stored.filter(r=>Array.isArray(r?.rows)&&r.rule):[];
 append(p,note('試算只篩選本期每日重點，成本以新台幣每張輸入。條件及結果保存在此瀏覽器，不會下單或修改公開研究。','Experiments screen this edition of daily highlights. Costs are NT$ per lot. Results stay in this browser and never place orders or alter published studies.'));
 const form=tools(p,pick('權別','Type','side',[['all',t('全部','All')],['C',t('認購','Call')],['P',t('認售','Put')]])+field('最低五日量比','Minimum volume ratio','multiple',2)+field('最低張數','Minimum lots','lots',100)+field('每張成本（元）','Cost per lot (NT$)','cost',0)+action('另存試算','Save new run'),values=>{
   if(!good)return draft(p,t('來源尚未核對，暫停試算。','Sources pending. Screening paused.'));
   const rule={side:values.side,multiple:+values.multiple,lots:+values.lots,cost:+values.cost};
   try{
    const rows=testRule(d.items,rule);
    const snapshot={at:new Date().toISOString(),version:revision(),date:version,rule,rows};
    if(!save('insight-experiments',[snapshot,...records]))return draft(p,t('瀏覽器儲存空間不足，請清理舊試算。','Browser storage unavailable. Remove older runs first.'));
    records.unshift(snapshot);render(0);
   }catch{draft(p,t('參數須介於零與一千萬。','Parameters must be between zero and ten million.'))}
 });
 const area=append(p,'');
 const columns=[date,code,['underlying','標的','Stock'],['side','權別','Type'],price,volume,['multiple','量比','Ratio'],['costPerLot','每張成本','Lot cost'],['unitCost','含成本每張金額','All-in amount']];
 function render(i){
  area.replaceChildren();if(!records.length)return;
  const r=records[i];
  const chooser=append(area,pick('本機試算','Local runs','record',records.map((x,k)=>[String(k),label(x)]),String(i))+' <button>'+t('刪除此筆','Remove run')+'</button>');
  chooser.querySelector('select').onchange=e=>render(+e.target.value);
  chooser.querySelector('button').onclick=()=>{if(save('insight-experiments',records.filter((_,k)=>k!==i))){records.splice(i,1);render(0)}};
  for(const [k,v] of Object.entries(r.rule))if(form.elements[k])form.elements[k].value=v;
  table(area,t('試算明細','Screen results'),columns,r.rows,'warrant-focus',{...r.rule,run:r.at,revision:r.version,date:r.date});
  if(!r.rows.length||r.version!==revision()||!good)return;
  const chosen=r.rows[0],source=d.items.find(x=>x.code===chosen.code&&x.date===chosen.date);
  if(!source||chosen.volume!==source.volume||source.price!==chosen.price||source.volumeEvidence?.multiple!==chosen.multiple)return;
  const text=t('核對草稿','Review draft')+' · '+source.date+' · '+source.code+' · '+t('成交量','Volume')+' '+fmt(source.volume)+' '+t('張','lots')+' · '+t('前五期均量','Five-session mean')+' '+fmt(source.volumeEvidence.average,2)+' · '+fmt(source.volumeEvidence.multiple,2)+'×';
  const link='#daily-watch?underlying='+source.underlying+'&code='+source.code;
  const card=append(area,`<aside class="proof-draft"><strong>${esc(text)}</strong><p>${esc(source.volumeEvidence.baselineDates.join(' / '))}</p><a href="${esc(link)}">${t('核對原始欄位，草稿不自動發布','Verify source fields. Drafts are never auto-published.')}</a></aside>`);
  const dates=source.volumeEvidence.baselineDates;
  if(dates.length!==5||!dates.every(v=>v<source.date)||!(source.volumeEvidence.average>0)||!safe(source.code))return;
  const saveCard=append(card.firstChild,`<button type="button">${t('下載草稿圖卡 SVG','Download draft SVG')}</button>`);
  saveCard.firstChild.onclick=()=>{
   const xml=s=>esc(String(s)).replaceAll('&nbsp;',' ');
   const parts=[t('本期成交量（張）','Session volume (lots)'),t('前五期平均（張）','Prior five sessions (lots)'),t('成交量倍數','Volume ratio')];
   const figures=[fmt(source.volume),fmt(source.volumeEvidence.average,2),fmt(source.volumeEvidence.multiple,2)+'×'];
   const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630" role="img" aria-labelledby="title desc">
    <title id="title">${xml(text)}</title><desc id="desc">${xml(dates.join(' / '))}</desc>
    <rect width="1200" height="630" fill="#0c2834"/><path d="M64 120H1136M64 435H1136" stroke="#486571" stroke-width="2"/>
    <g font-family="system-ui,sans-serif" fill="#fff"><text x="64" y="82" font-size="29" fill="#8ee1cb">DERIVATIVES  /  ${xml(t('核對草稿','REVIEW DRAFT'))}</text>
    <text x="1136" y="82" font-size="29" text-anchor="end">${xml(source.date)}</text>
    <text x="64" y="230" font-size="78" font-weight="700">${xml(source.code)}</text>
    ${parts.map((part,i)=>`<g transform="translate(${64+i*371},0)"><text y="309" font-size="25" fill="#b4cad2">${xml(part)}</text><text y="384" font-size="56" font-weight="600">${xml(figures[i])}</text></g>`).join('')}
    <text x="64" y="501" font-size="24">${xml(dates.join('   /   '))}</text>
    <text x="64" y="563" font-size="22" fill="#8ee1cb">warrant-focus  /  ${xml(revision())}  /  ${xml(link)}</text></g></svg>`;
   file('draft-'+source.code+'-'+source.date+'.svg',svg,'image/svg+xml;charset=utf-8');
  };
 }
 render(0);
 const settings=get('insight-digest',{enabled:false,quietStart:22,quietEnd:7,interval:1440,events:['volume-surge','wide-spread']});
 const watch=get('derivatives-daily-watch',[]);
 const pins=Array.isArray(watch)?watch.filter(s=>/^\d{5}[0-9A-Z]$/.test(s)).slice(0,20):[];
 append(p,'<h3>'+t('本機自選摘要','Local watchlist digest')+' · '+pins.length+'/20</h3>'+
 note('只在開啟本頁時核對。依台北時間靜音，不推播到站外。修訂會標明量價或訊號變動。','Checked when this panel opens. Quiet hours use Taipei time. No external notifications. Revisions flag changed prices, volume or signals.')+
 '<a href="#daily-watch">'+t('管理自選','Manage watchlist')+'</a>');
 const control=tools(p,'<label><input type="checkbox" name="enabled" '+(settings.enabled?'checked':'')+'>'+t('啟用','Enable')+'</label>'+
 pick('事件','Events','events',[['all',t('量增和價差','Volume and spreads')],['volume-surge',t('量增','Volume')],['wide-spread',t('價差','Spreads')]],settings.events.length===2?'all':settings.events[0])+
 pick('最短間隔','Interval','interval',[['60',t('每小時','Hourly')],['1440',t('每天','Daily')]],String(settings.interval))+
 field('靜音開始（時）','Quiet from (hour)','start',settings.quietStart)+field('靜音結束（時）','Quiet until (hour)','end',settings.quietEnd)+action('儲存與檢查','Save and check'),v=>{
  if(![v.start,v.end].every(h=>Number.isInteger(+h)&&+h<=23))return;
  const updated={enabled:!!v.enabled,interval:+v.interval,quietStart:+v.start,quietEnd:+v.end,events:v.events==='all'?['volume-surge','wide-spread']:[v.events]};
  if(save('insight-digest',updated))digest(updated);
 });
 for(const name of ['start','end']){control.elements[name].max=23;control.elements[name].step=1}
 const inbox=append(p,'');
 function digest(s){
  inbox.replaceChildren();
  if(!s.enabled)return;
  if(!good)return draft(inbox,t('資料不完整，本次暫停。','Incomplete data. Digest paused.'));
  const history=get('insight-alerts',{seen:{},messages:[]}),now=Date.now();
  const matches=alertQueue(d.items.filter(r=>pins.includes(r.code)),s,history,now,new Date(now+28800000).getUTCHours()*60);
  if(matches.length){
   for(const a of matches)history.seen[a.key]=a.version;
   if(Object.keys(history.seen).length>600)history.seen=Object.fromEntries(Object.entries(history.seen).slice(-600));
   history.last=now;history.messages=[...matches,...history.messages].slice(0,100);
   save('insight-alerts',history);
  }
  draft(inbox,t('新增','New')+' '+matches.length);
  const changes={price:'價格',volume:'成交量',signals:'訊號',multiple:'量比',z:'Z 值',version:'版號'};
  const messages=history.messages.map(a=>({...a,changes:(a.changes||'').split(', ').map(k=>english()?k:changes[k]||k).join(', '),
    reason:english()?a.reason:a.reason.replace('volume-surge','量增').replace('wide-spread','價差')}));
  table(inbox,t('最近摘要','Recent notifications'),[date,code,price,volume,['reason','事件','Event'],['revision','修訂','Revision'],['changes','變動欄位','Changed fields']],messages,'warrant-focus');
  const links=[...new Set(messages.map(a=>a.code).filter(safe))].slice(0,20);
  if(links.length)append(inbox,'<p>'+t('回查每日行情','Check session history')+' · '+links.map(id=>'<a href="#daily-watch?code='+id+'">'+id+'</a>').join(' · ')+'</p>');
 }
 digest(settings);
}
async function quality(p,load){
 const info=await load('release-index');
 append(p,note('每次建置先驗證索引與資料，再發布。來源修訂保留既有報告及其雜湊。','Published releases pass integrity checks before deployment. Revisions retain earlier report hashes.'));
 table(p,t('各月份報告封存','Report archive by month'),[['month','月份','Month'],['files','檔案數','Files'],['bytes','原始位元組','Source bytes'],['versions','不同版本','Distinct editions']],info.months,'release-index');
 table(p,t('摘要依賴與限制','Summary dependencies'),[['page','報告','Report'],['required','必要來源','Required'],['optional','選用來源','Optional'],['result','限制','Limitation']],info.dependencies,'release-index');
}
const actions={overview:experiments,'warrant-focus':experiments,'daily-watch':warrants,warrants,'warrant-daily':warrants,'warrant-directory':branches,'warrant-branches':branches,'warrant-relationship':branches,'warrant-spreads':spreadPanel,'stock-institutional':stocks,futures,'stock-options':options,options:ratios,'us-options':ratios,'us-futures':ratios,'warrant-lab':lab,'warrant-signal-backtest':events,'derivative-report':reports,'series-report':reports,'option-history':costs,'market-completion':costs,quality,sources:quality};
export function addReview(route,load){
 const container=document.getElementById('content');
 const previous=document.getElementById('review-desk');
 const reopen=previous?.open&&previous.dataset.route===route;
 previous?.remove();
 if(!Object.hasOwn(actions,route))return;
 const shell=document.createElement('details');
 shell.id='review-desk';shell.dataset.route=route;shell.className='panel';
 container.before(shell);
 const title=document.createElement('summary');shell.append(title);
 const target=append(shell,'');
 function draw(){
  title.textContent=t(...proofTitles[route]);
  if(!shell.open)return;
  target.replaceChildren();
  const body=append(target,'');
  const waiting=draft(body,t('核對中…','Checking…'));
  Promise.resolve().then(()=>actions[route](body,load,route)).catch(()=>{
    const b=append(body,'<button>'+t('載入失敗，請重試','Load failed. Retry')+'</button>').firstChild;b.onclick=draw;
  }).finally(()=>waiting.remove());
 }
 shell.ontoggle=()=>{if(shell.open)draw()};
 shell.refreshLocale=draw;
 draw();if(reopen||current().has('reviewStock'))shell.open=true;
}
if(typeof window!=='undefined')window.addEventListener('insight-language',()=>document.getElementById('review-desk')?.refreshLocale?.());
