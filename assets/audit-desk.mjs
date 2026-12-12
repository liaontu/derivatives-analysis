import {cotWindow} from './review-model.mjs';
import {esc} from './model.mjs';

const DAY=86400000;
const t=(z,e)=>globalThis.insightLanguage?.lang==='en'?e:z;
const iso=ts=>new Date(ts).toISOString();
const dayOf=ts=>iso(ts).slice(0,10);
// Regular trading sessions, not the extended session. Cboe official calendars:
// https://www.cboe.com/about/hours/us-options/ and https://www.cboe.com/about/hours/us-futures/
const closures=new Set([
 '2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-11-26','2026-12-25',
 '2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24'
]);
const hours=new Map();
function wallClock(day,zone,hour,minute){
 if(!hours.has(zone))hours.set(zone,new Intl.DateTimeFormat('en-US',{hour:'numeric',hourCycle:'h23',timeZone:zone}));
 const noon=Date.parse(day+'T12:00:00Z');
 return noon+((hour-Number(hours.get(zone).format(noon)))*60+minute)*60000;
}
export function sourceWindow(r,days=[],now=Date.now()){
 const weekly=r.id.startsWith('us-cot-'),us=r.id.startsWith('us-');
 const zone=weekly||r.id==='us-options'?'America/New_York':us?'America/Chicago':'Asia/Taipei';
 const base={...r,zone,kind:weekly?'CFTC':us?'Cboe':'TW',state:'unconfirmed'};
 if(!Number.isFinite(now)||!/^\d{4}-\d\d-\d\d$/.test(r.date||'')||!Number.isFinite(Date.parse(r.date)))return base;
 let expected,scheduled;
 if(weekly){
  const next=cotWindow(r.date,now);
  if(next)({expected,scheduled}=next);
 }else if(us){
  for(let i=1;i<=10;i++){
   const ts=Date.parse(r.date)+i*DAY;
   const day=dayOf(ts);
   if(day<'2026-01-01'||day>'2027-12-31')break;
   if([0,6].includes(new Date(ts).getUTCDay())||closures.has(day))continue;
   expected=day;break;
  }
 }else if(r.date>=days[0])expected=days.find(day=>day>r.date);
 if(expected&&!scheduled)scheduled=iso(wallClock(expected,zone,us?(r.id==='us-options'?18:17):16,us?0:30));
 const state=r.status!=='ok'?'failed':!scheduled?'unconfirmed':now<Date.parse(scheduled)?'waiting':'review';
 return {...base,state,expected,scheduled};
}

export function auditClocks(box,ledger,ops,table){
 const now=Date.now();
 const rows=ledger.sources.map(x=>sourceWindow(x,ledger.tradingDays,now));
 const labels={failed:t('上次檢查失敗','Last check failed'),unconfirmed:t('日曆或日期不足','Insufficient calendar data'),
  waiting:t('等待下次核對','Awaiting next check'),review:t('到期，請核對','Check due')};
 const help=document.createElement('p');
 help.className='proof-fact';
 help.textContent=t('依開啟時刻計算。台灣開市日 16:30、美東 18:00 及芝加哥 17:00 為本站核對目標。CFTC 採官方暫定發布時間。到期只表示需核對，未取得實際發布時刻時留空。',
 'Calculated on opening. Local check targets are 16:30 Taipei, 18:00 New York and 17:00 Chicago on regular trading days. CFTC times follow its tentative calendar. A due check does not imply a delayed publication. Unknown release times stay blank.');
 box.append(help);
 table(box,t('資料來源與下次核對','Source and next check'),[
  ['id','來源','Source'],['date','資料日','Observation'],['state','檢查狀態','Check status'],['expected','下期資料日','Next observation'],['scheduled','核對目標 UTC','Target UTC'],['zone','來源時區','Source zone'],
  ['publishedAt','實際發布','Published'],['fetchedAt','本站取得','Fetched']],rows.map(r=>({...r,state:labels[r.state]})),'desk-ledger',{asOf:iso(now)});
 const links=document.createElement('p');
 for(const [name,url] of [['CFTC','https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm'],['CFE','https://www.cboe.com/about/hours/us-futures/'],['Cboe','https://www.cboe.com/about/hours/us-options/']]){
  const a=document.createElement('a');a.textContent=name+' ↗';a.href=url;a.target='_blank';a.rel='noreferrer';links.append(a,'　');
 }
 box.append(links);
 const schedules=[
  ['market','derivatives-daily.yml',[0,3,8,10,12,14],23,30,1,'daily'],
  ['branches','warrant-branches-daily.yml',[12,14,15],13,20,3,'daily'],
  ['liquidity','warrant-liquidity.yml',[10,12,14],43,40,1,'weekday'],
  ['series-reports','derivatives-series-reports.yml',[1,3],10,22,1,'saturday']
 ];
 const jobs=schedules.map(([job,file,hours,min,timeout,batches,cycle])=>{
  let next=null;
  for(let i=0;i<8&&!next;i++){
   const day=Date.parse(dayOf(now+i*DAY)),wd=new Date(day).getUTCDay();
   if((cycle==='saturday'&&wd!==6)||(cycle==='weekday'&&(wd===6||wd===0)))continue;
   next=hours.map(h=>day+(h*60+min)*60000).find(d=>d>now);
  }
  const log=ops.logs.filter(r=>r.job===job);
  return {job,file,checked:log.map(x=>x.checked).filter(Boolean).sort().at(-1),next:iso(next),target:iso(next+timeout*batches*60000),timeout,batches,
   open:log.filter(x=>['failure','failed','open','retained','cancelled','partial','unavailable'].includes(x.state)).length};
 });
 const p=document.createElement('p');
 p.textContent=t('4 個資料工作由公開專案維護者處理。依 GitHub 排程列下次執行和預估截止時間，不含排隊或備援觸發。分點每次至多接續 3 批。開案與恢復各記錄一次。','The public repository maintainers handle these four jobs. Targets exclude queue time and backup triggers. Branch collection can run up to three batches. Each incident records one opening and one recovery.');
 box.append(p);
 table(box,t('排程與處理時限','Schedule and time budgets'),[['job','工作','Job'],['open','待查步驟','Steps to check'],['checked','最近核對','Last check'],['next','下次排程 UTC','Next UTC'],['target','預估截止 UTC','Target end UTC'],['timeout','每批分鐘','Minutes per batch'],['batches','批次上限','Batch limit'],['file','工作檔','Workflow']],jobs,'check-status',{asOf:iso(now)});
}
export function weeklyContext(data,day){
 const en=t(false,true);
 const next=cotWindow(data.date);
 const heading=t('持倉週','Positions as of')+' '+day;
 const publication=t('實際發布','Released')+' '+(day===data.date&&data.publishedAt?data.publishedAt:t('未提供','Unknown'));
 return '<div class="proof-week" role="status"><b>'+esc(heading)+'</b><span>'+esc(publication)+'</span><span>'+t('整份檔案收錄','File fetched')+' '+esc(data.fetchedAt||'—')+'</span>'+
  (next?'<span>'+t('下次預定 UTC','Next scheduled UTC')+' '+esc(next.scheduled)+'</span>':'')+
  '<small>'+(en?'Weekly CFTC series. Daily prices below or above are separate products and dates.':'CFTC 週資料。每日行情另列商品及日期，沒有對應報價時不共用。')+'</small></div>';
}


const lookupRoutes=['daily-watch','warrant-daily','warrants','stock-institutional','warrant-branches'];
export async function mountResearchDay(host,route,load,edition){
 if(!lookupRoutes.includes(route))return;
 const q=new URLSearchParams(location.hash.split('?')[1]);
 const day=q.get('date'),code=q.get('code')||q.get('warrant')||'';
 if(!/^\d{4}-\d\d-\d\d$/.test(day||'')||code&&!/^[0-9A-Z]{6}$/.test(code))return;
 const requested=q.get('underlying')||'';
 const box=document.createElement('section');
 box.className='proof-day';box.setAttribute('aria-label',t('所選日期摘要','Selected date summary'));
 box.setAttribute('aria-busy','true');
 host.prepend(box);
 try{
  const stock=code?(await load('warrant-code-index')).codes[code]:requested;
  if(!/^[0-9A-Z]{4,8}$/.test(stock||'')||requested&&stock!==requested)throw Error('unmatched');
  const [h,stocks,branches]=await Promise.all([load('warrant-history/'+stock).catch(()=>null),load('stock-institutional').catch(()=>null),
   code?load('warrant-branches').catch(()=>null):null]);
  const [flow,ranks]=await Promise.all([
   stocks?.dates.includes(day)?load('stock-institutional/'+day).catch(()=>null):null,
   branches?.items.some(x=>x.code===code&&x.underlying===stock)?load('warrant-branches/'+code).catch(()=>null):null
  ]);
  if(!box.isConnected)return;
  const row=flow?.date===day?flow.rows.find(x=>x.date===day&&x.code===stock):null;
  const v=h?.underlying===stock?h.quotes?.[code]:null;
  const quote=!v?.retainedDates?.includes(day)?v?.rows?.find(x=>x[0]===day):null;
  const branch=ranks?.code===code?ranks.history.find(x=>x.date===day&&x.quoteDate===day):null;
  const spot=h?.underlyingPrices?.find(x=>x[0]===day);
  const heading=document.createElement('h2');
  heading.textContent=t('同日查詢','On this date')+' · '+day+' · '+stock+(code?' / '+code:'');
  box.append(heading);
  const stats=document.createElement('dl');
  function metric(key,value){
   const pair=document.createElement('div'),label=document.createElement('dt'),data=document.createElement('dd');
   label.textContent=key;data.textContent=Number.isFinite(value)?value.toLocaleString('en-US',{maximumFractionDigits:6}):t('未核實','Unverified');
   pair.append(label,data);stats.append(pair);
  }
  metric(t('現股收盤（元）','Stock close (NT$)'),spot?.[1]);
  metric(t('法人合計（股）','Net institutional shares'),row?.total);
  if(code){
   metric(t('權證收盤（元）','Warrant close (NT$)'),quote?.[1]);
   metric(t('成交量（張）','Volume (lots)'),quote?.[2]);
   metric(t('可查分點列數','Ranked branch rows'),branch?.rows?.length);
  }
  box.append(stats);
  const nav=document.createElement('nav');nav.className='proof-links';
  nav.setAttribute('aria-label',t('同日相關頁面','Related pages on this date'));
  for(const [target,title] of [['daily-watch',t('量價','Price history')],['stock-institutional',t('法人','Institutions')],['warrant-branches',t('分點','Branches')],['warrant-daily',t('觀察表','Monitor')],['warrants',t('權證','Warrants')]]){
   if(route===target||(!code&&['daily-watch','warrant-branches'].includes(target)))continue;
   const args=new URLSearchParams({underlying:stock,date:day,edition});
   if(code)args.set(target==='stock-institutional'?'warrant':'code',code);
   const a=document.createElement('a');a.href='#'+target+'?'+args;a.textContent=title;nav.append(a);
  }
  box.append(nav);
  const hint=document.createElement('small');
  hint.textContent=t('資料版本 ','Edition ')+edition+t('。下方各報表以自己的資料日為準。未核實的數值不補零。','. Check the dates on the reports below. Unverified values are never set to zero.');
  box.append(hint);
 }catch{
  box.textContent=t('無法核對指定日期或代碼，請檢查來源。','Unable to verify this date or code. Check the source.');
 }finally{box.setAttribute('aria-busy','false')}
}

export function chartPath(points,x,y){
 return points.map((p,i)=>Number.isFinite(p.value)?
  (i&&Number.isFinite(points[i-1].value)?'L':'M')+x(i).toFixed(1)+','+y(p.value).toFixed(1):'').filter(Boolean).join(' ');
}
export function accessibleData(points,label,unit,digits){
 const show=n=>n.toLocaleString('en-US',{maximumFractionDigits:Math.max(2,digits)});
 return '<details class="chart-data"><summary>'+t('查閱圖表數值與變化','View chart values and changes')+' · '+points.length+'</summary><div class="table-wrap"><table><caption>'+esc(label)+'</caption><thead><tr><th scope="col">'+t('日期','Date')+'</th><th scope="col">'+t('數值','Value')+esc(unit)+'</th><th scope="col">'+t('較前一期','Change')+(unit==='%'?t('（百分點）',' (pp)'):'')+'</th></tr></thead><tbody>'+
 points.map((p,i)=>{
  const ok=Number.isFinite(p.value),prior=points[i-1]?.value,delta=ok&&Number.isFinite(prior)?p.value-prior:null;
  return '<tr><th scope="row">'+esc(p.date)+'</th><td data-value="'+(ok?p.value:'')+'">'+(ok?show(p.value)+unit:t('缺值','Missing'))+'</td><td>'+(delta==null?'—':(delta>0?'+':'')+show(delta))+'</td></tr>';
 }).join('')+'</tbody></table></div><button type="button" class="chart-csv">CSV</button></details>';
}
