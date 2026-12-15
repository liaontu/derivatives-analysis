import {matchesName,taipeiToday,daysUntil,taiwanTradingAge} from './model.mjs';
import { taiwanFreshnessMessage, esc, fmt, finite, priceStatus, tradePrice, resolveWarrantUnderlying, warrantCp, warrantStyle, toCSV, chartFrames, chartGutter } from './model.mjs';
import {loadWarrants} from './catalog.mjs';

export function change(current, previous) {
  const delta = finite(current) && finite(previous) ? current - previous : null;
  return { delta, pct: finite(delta) && previous > 0 ? delta / previous * 100 : null };
}
export function quoteComparison(rows, day, warrant = true) {
  const sorted = rows.map(r => warrant ? [r[0], tradePrice(r[1], r[2]), r[2]] : r).sort((a, b) => a[0].localeCompare(b[0]));
  const index = sorted.findIndex(r => r[0] === day);
  const current = sorted[index], volumePrevious = index > 0 ? sorted[index - 1] : null;
  const previous = current ? sorted.slice(0, index).reverse().find(r => finite(r[1]) && r[1] > 0) : null;
  return { current, previous, volumePrevious, ...change(current?.[1], previous?.[1]), volume: change(current?.[2], volumePrevious?.[2]) };
}
export function compareBranches(current, previous) {
  const a = new Map((current?.rows || []).map(r => [r.branchCode, r]));
  const b = new Map((previous?.rows || []).map(r => [r.branchCode, r]));
  return [...new Set([...a.keys(), ...b.keys()])].map(code => {
    const now = a.get(code), before = b.get(code), both = !!now && !!before;
    return { code, name: (now || before).branchName, now, before,
      delta: both ? change(now.net, before.net).delta : null,
      rankChange: both && now.side === before.side ? before.rank - now.rank : null,
      status: !previous ? '尚無前筆' : !before ? '前期未列入排行' : !now ? '本期未列入排行' : now.side !== before.side ? '排行方向轉換' : '兩期皆上榜' };
  });
}
const deltaText = (n, suffix = '', digits = 3) => finite(n) ? `${n > 0 ? '+' : ''}${fmt(n, digits)}${suffix}` : '—';
const colored = (n, suffix = '', digits = 3) => `<span class="${n > 0 ? 'positive' : n < 0 ? 'negative' : ''}">${deltaText(n, suffix, digits)}</span>`;
const link = code => `#daily-watch?code=${encodeURIComponent(code)}`;

export function trendChart(rows, column, title, unit, limit) {
  const points = rows.slice(-limit), valid = points.filter(r => finite(r[column]));
  if (valid.length < 2) return `<div class="empty">目前有 ${valid.length} 個有效資料日；累積滿兩日後顯示趨勢。<br>只保留真實來源資料，不回填示範走勢。</div>`;
  const low = Math.min(...valid.map(r => r[column])), high = Math.max(...valid.map(r => r[column]));
  const span = high - low || Math.max(1, Math.abs(low) * .02);
  const ticks = [low, low + span / 2, low + span].map(v => [v, fmt(v, 3)]);
  return chartFrames(({ cls, width, font }) => {
    const wide = cls === 'chart-l', height = wide ? 220 : cls === 'chart-m' ? 210 : 200;
    const left = chartGutter(ticks.map(t => t[1]), font, wide ? 65 : 30), right = width - (wide ? 45 : 10), bottom = height - 50, top = wide ? 40 : 22;
    const x = i => left + i / Math.max(1, points.length - 1) * (right - left), y = n => bottom - (n - low) / span * (bottom - top);
    let connected = false;
    const path = points.map((r, i) => {
      if (!finite(r[column])) { connected = false; return ''; }
      const command = connected ? 'L' : 'M'; connected = true;
      return `${command}${x(i)},${y(r[column])}`;
    }).join(' ');
    return `<svg class="${cls}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}"><title>${esc(title)}（${esc(unit)}），缺值中斷連線</title>${ticks.map(([v, text]) => `<line x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${left - 7}" y="${y(v) + 4}" text-anchor="end">${text}</text>`).join('')}<path d="${path}" class="series" stroke-width="${wide ? 2.5 : 2}" fill="none"/>${points.map((r, i) => finite(r[column]) ? `<circle cx="${x(i)}" cy="${y(r[column])}" r="${wide ? 3 : cls === 'chart-m' ? 2.4 : 1.9}" class="dot"><title>${esc(r[0])}：${fmt(r[column], 3)} ${esc(unit)}</title></circle>` : '').join('')}<text x="${left}" y="${height - 15}">${esc(points[0][0])}</text><text x="${right}" y="${height - 15}" text-anchor="end">${esc(points.at(-1)[0])}</text></svg>`;
  });
}

const say=(zh,en)=>globalThis.insightLanguage?.lang==='en'?en:zh;
const dayOK=d=>typeof d==='string'&&/^20\d\d-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d);
export function rankingDates(items,through){
 return dayOK(through)?items.filter(x=>dayOK(x?.date)&&x.date<=through).sort((a,b)=>b.date.localeCompare(a.date)):[];
}
export function expiryInfo(row,today=taipeiToday()){
 const end=row?.lastTrade??row?.lastTradingDate,days=daysUntil(row?.expiry,today);
 const sessions=dayOK(end)&&dayOK(row?.expiry)&&end<=row.expiry&&end>=today?taiwanTradingAge(today,end):null;
 return {days,end:dayOK(end)&&end<=row.expiry?end:null,sessions};
}
export async function watchQueue(pins,load,valid,onItem){
 const memo=new Map(),tasks=[...new Set(pins)].slice(0,20);
 const cached=key=>{if(!memo.has(key))memo.set(key,load(key));return memo.get(key)};
 async function run(){
  while(valid()&&tasks.length){
   const pin=tasks.shift();let item,failed=false;
   try{item=(await loadWarrants(cached,{code:pin})).rows.find(x=>x.code===pin)}
   catch{failed=true}
   if(valid())onItem({pin,item,failed});
  }
 }
 await Promise.all([run(),run(),run()]);
}
export function createDailyWatch({ load, table, tr, select, metric, dateTag, empty }) {
  const state = { day: '', branchDay: '', code: '', limit: '20', branch: '', message: '' };
  let catalog = [], choices = [], code = '', csv = [];
  function saved() {
    try { const value = JSON.parse(localStorage.getItem('derivatives-daily-watch') || '[]'); return Array.isArray(value) ? [...new Set(value.filter(c => /^\d{5}[0-9A-Z]$/.test(c)))].slice(0, 20) : []; } catch { return []; }
  }
  let generation=0;
  async function page() {
    generation++;csv=[];
    const query = new URLSearchParams(location.hash.split('?')[1] || '');
    const [all, index] = await Promise.all([loadWarrants(load, {underlying: query.get('underlying') || '', code: query.get('code') || ''}), load('warrant-history')]);
    let rankingIndex = null;
    try { rankingIndex = await load('warrant-branches'); } catch { /* Price observations still work. */ }
    catalog = all.rows; choices = all.choices;
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const requested = params.get('code');
    const target = params.get('underlying');
    const requestedDate=params.get('date');
    const historical=dayOK(requestedDate);
    const selected = requested ? catalog.find(r => r.code === requested) : [...catalog].filter(r => !target || r.underlying === target).sort((a, b) => (b.volume || 0) - (a.volume || 0))[0];
    code = selected?.code || '';
    if (state.code !== code) { state.code = code; state.day = ''; state.branchDay = ''; state.branch = ''; state.message = ''; }
    const pins = saved();
    const controls = `<section class="panel"><span class="eyebrow">DAILY OBSERVATION</span><h2>選擇標的與權證</h2><div class="filters watch-controls"><label>標的代碼或完整名稱<input id="dw-underlying" list="dw-underlyings" value="${esc(selected?.underlying || target || '')}" placeholder="2330 或 台積電"><datalist id="dw-underlyings">${choices.map(c => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join('')}</datalist></label><button id="dw-by-underlying">查看標的權證</button><label>權證代碼或完整名稱<input id="dw-code" list="dw-codes" value="${esc(selected?.code || requested || '')}" placeholder="輸入權證代碼"><datalist id="dw-codes">${catalog.filter(r => r.underlying === selected?.underlying).map(r => `<option value="${esc(r.code)}">${esc(r.name)}</option>`).join('')}</datalist></label><button id="dw-go">查看每日變動</button></div><p id="dw-message" role="status" class="status-bad">${esc(state.message)}</p><div class="watch-pins">${pins.map(c => `<a class="tag ${c === code ? 'selected' : ''}" href="${link(c)}">${esc(c)} ${esc(catalog.find(r => r.code === c)?.name || '點選載入')}</a>`).join('') || '<span class="muted">尚未加入自選。選擇權證後可加入觀察。</span>'}</div><p class="note">自選清單儲存在目前瀏覽器，最多 20 檔。可匯出代碼，在其他裝置合併。所有權證行情自動累積；加入自選不會擴大伺服器的分點抓取清單。</p><button id="dw-backup">匯出自選</button> <label>合併自選檔案 <input id="dw-restore" type="file" accept=".json"></label></section>`;
    if(historical&&target&&!requested){
     const matching=catalog.filter(x=>x.underlying===target&&(!x.expiry||x.expiry>=requestedDate)&&(!x.listingDate||x.listingDate<=requestedDate));
     const fromRecord=await load('warrant-history/'+target).catch(()=>null);
     const eligible=matching.filter(x=>fromRecord?.quotes?.[x.code]?.rows?.some(row=>row[0]===requestedDate));
     const candidates=eligible.sort((a,b)=>a.code.localeCompare(b.code));
     code='';
     return controls+'<section class="panel"><h2>'+esc(requestedDate)+' · '+say('有同日紀錄的權證','Warrants observed that day')+' ('+candidates.length+')</h2><p>'+say('僅列目前名錄中有當日行情的代碼，可能不含已下市權證。請選一檔，不按今日成交量預選。','Choose a code with a matching observation. The current directory may omit expired instruments. No ranking by current volume.')+'</p><div class="watch-pins">'+candidates.map(x=>'<a class="tag" href="'+link(x.code)+'&amp;date='+requestedDate+'">'+esc(x.code)+' '+esc(x.name)+'</a>').join('')+'</div></section>';
    }
    if (!selected) return controls + empty('找不到此權證。請從標的清單選擇，或輸入完整權證代碼。');
    let history = null, rankings = null, rankingError = false;
    const tracked = rankingIndex?.items.find(i => i.code === code);
    await Promise.all([
      (async () => { if (index.items.some(i => i.code === selected.underlying)) { try { history = await load(`warrant-history/${selected.underlying}`); } catch { /* Show explicit no-history state. */ } } })(),
      (async () => { if (tracked) { try { rankings = await load(`warrant-branches/${code}`); } catch { rankingError = true; } } })(),
    ]);
    const rows = (history?.quotes?.[code]?.rows || []).map(([d, p, v]) => [d, tradePrice(p, v), v]);
    const dates = rows.map(r => r[0]).sort().reverse();
    if(state.route!==location.hash){
      state.route=location.hash;
      if(params.get('date'))state.day=params.get('date');
    }
    if(historical&&state.day===requestedDate&&!dates.includes(requestedDate)){
      return controls+'<p class="notice warning">'+esc(requestedDate)+' · '+say('找不到同日行情，已暫停比較。','No matching quote. Comparison paused.')+' <a href="'+link(code)+'">'+say('查看最新紀錄','Open latest record')+'</a></p>';
    }
    state.day = dates.includes(state.day) ? state.day : dates[0] || '';
    const q = quoteComparison(rows, state.day);
    const prices = history?.underlyingPrices || [];
    const priceRow = prices.filter(r => r[0] <= state.day).at(-1);
    const u = quoteComparison(prices, priceRow?.[0], false);
    const branchDays=rankingDates(rankings?.history||[],state.day);
    if(state.asOf!==state.day)state.branchDay='';
    state.asOf=state.day;
    state.branchDay = branchDays.some(d => d.date === state.branchDay) ? state.branchDay : branchDays[0]?.date || '';
    const dayIndex = branchDays.findIndex(d => d.date === state.branchDay);
    const day = branchDays[dayIndex], prev = dayIndex >= 0 ? branchDays[dayIndex + 1] : null;
    const pairs=compareBranches(day,prev);
    const common=pairs.filter(r=>r.before&&r.now);
    const comparisons = (state.paired?common:pairs).filter(r => !state.branch || matchesName(r.name,state.branch) || `${r.code} ${r.name}`.toLowerCase().includes(state.branch.toLowerCase()));
    const limit = Number(state.limit);
    csv = rows.filter(r => r[0] <= state.day).slice(-limit).map(r => {
      const movement = quoteComparison(rows, r[0]);
      const d = branchDays.find(d => d.date === r[0]);
      return { code, date: r[0], price: r[1], volume: r[2], previousDate: movement.previous?.[0], status: priceStatus(r[1], r[2]), priceChange: movement.delta, pricePct: movement.pct,
        underlying: selected.underlying, underlyingPrice: prices.find(p => p[0] === r[0])?.[1], branchDate: d?.date,
        branchCount: d?.rows.length, coverage: '買超／賣超各最多15名，非全部分點' };
    });
    const comparisonNote = q.previous ? `前次成交 ${q.previous[0]}${finite(q.delta) ? `：${deltaText(q.delta)} 元` : '；本日無法計算漲跌'}` : '尚無前次成交價可比較';
    const selectedTitle = `<section class="panel"><div class="panel-head"><div><span class="eyebrow">${esc(code)} · ${warrantCp(selected.cp)} · ${warrantStyle(selected.style)}</span><h2>${esc(selected.name)}</h2><p class="muted">標的 ${esc(selected.underlying)} · ${esc(selected.underlyingName)}　履約價 ${fmt(selected.strike, 3)}　到期 ${esc(selected.expiry || '—')}</p></div><button id="dw-pin">${pins.includes(code) ? '移除自選觀察' : '＋ 加入自選觀察'}</button></div><div class="filters compact">${select('dw-day', '行情資料日', dates, state.day)}${select('dw-limit', '趨勢與明細範圍', ['5', '20', '60'], state.limit, v => `最近 ${v} 個資料日`)}<button id="dw-export" ${rows.length ? '' : 'disabled'}>匯出每日明細 CSV</button></div><a class="text-link" href="#warrants?underlying=${encodeURIComponent(selected.underlying)}">查看此標的全部權證 →</a> · <a class="text-link" href="#warrant-daily?underlying=${encodeURIComponent(selected.underlying)}">個股權證每日觀察表 →</a> · <a class="text-link" href="#warrant-branches?code=${code}">查看分點原始排行 →</a> · <a class="text-link" href="#warrant-spreads?underlying=${encodeURIComponent(selected.underlying)}">同標的權證價差異常 →</a><p class="note">行情按來源資料日累積，上市資料包含已驗證的歷史補抓，最多 60 個資料日；歷史以來源交易日期記錄，休市或抓取失敗不新增假資料。價格為未還原收盤價；價格比較上一個已保存的有成交價日期；無成交或無法確認時不計漲跌，圖線中斷。成交量比較前一筆行情。${taiwanFreshnessMessage(state.day) ? `<span class="status-bad">${esc(taiwanFreshnessMessage(state.day))}</span>` : ''}</p></section>`;
    const metrics = `<div class="metrics">${metric('權證收盤價', fmt(q.current?.[1], 3), `${state.day || '尚無資料'} · ${priceStatus(q.current?.[1], q.current?.[2])}`)}${metric('權證漲跌幅', colored(q.pct, '%', 2), comparisonNote)}${metric('標的收盤價／指數', fmt(u.current?.[1], 3), `${u.current?.[0] || '尚無資料'} · 較 ${u.previous?.[0] || '—'} ${deltaText(u.pct, '%', 2)}`)}${metric('權證成交量', fmt(q.current?.[2], 3), `${state.day || '—'} · 張；較 ${q.volumePrevious?.[0] || '—'} ${deltaText(q.volume.delta)} 張`)}</div>`;
    const chartRows = rows.filter(r => r[0] <= state.day), underlyingRows = prices.filter(r => r[0] <= state.day);
    const charts = `<div class="split watch-charts"><section class="panel"><h2>權證價格趨勢</h2><p class="muted">元 · 選定日期以前</p>${trendChart(chartRows, 1, '權證收盤價趨勢', '元', limit)}</section><section class="panel"><h2>標的價格趨勢</h2><p class="muted">股票／ETF 為元，指數為點 · 日期獨立標示</p>${trendChart(underlyingRows, 1, '標的收盤價或指數趨勢', '元／點', limit)}</section></div><section class="panel"><h2>權證成交量趨勢</h2>${trendChart(chartRows, 2, '權證成交量趨勢', '張', limit)}</section>`;
    let branchPanel = '';
    if (!day) branchPanel = `<section class="panel"><h2>權證分點每日變化</h2>${empty(!rankingIndex || rankingError ? '分點資料暫時無法載入，請重載資料。' : tracked ? '此權證已在追蹤清單，尚無成功取得的分點資料。' : '此權證未在本次成交量前 300 檔＋固定追蹤清單中，沒有每日分點資料。')}<p class="note">價格觀察可使用全部權證；分點仍僅收錄排行，並非全部分點。</p></section>`;
    else branchPanel = `<section class="panel"><div class="panel-head"><div><span class="eyebrow">BROKER RANKING CHANGES</span><h2>權證分點每日變化</h2><p class="muted">${esc(day.date)} 對照 ${esc(prev?.date || '尚無前筆')} · 張 · 非全部分點</p></div>${dateTag(day.date, '分點')}</div><div class="filters compact"><label><input type="checkbox" id="dw-paired" ${state.paired?'checked':''}>兩期皆有 · ${common.length} / ${pairs.length}</label>${select('dw-branch-day', '分點資料日', branchDays.map(d => d.date), state.branchDay)}<label>分點名稱或代碼<input id="dw-branch" value="${esc(state.branch)}" placeholder="例如 元大"></label><button id="dw-branch-apply">篩選分點變化</button></div>${day.date !== state.day ? `<div class="notice warning">行情 ${esc(state.day || '尚無資料')} 與分點 ${esc(day.date)} 日期不同，分開呈現，不視為同日訊號。</div>` : ''}${rankings.status !== 'ok' || taiwanFreshnessMessage(day.date) ? '<div class="notice warning">分點更新異常或資料較舊；以下保留最後成功資料，請確認日期。</div>' : ''}${table(['分點', '本期買賣超', '前期買賣超', '買賣超增減', '本期排行', '前期排行', '排行變化 / 狀態'], comparisons.map(r => tr([`${esc(r.name)}<small>${esc(r.code)}</small>`, colored(r.now?.net), colored(r.before?.net), colored(r.delta), r.now ? `${r.now.side === 'buy' ? '買超' : '賣超'} #${r.now.rank}` : '未列入', r.before ? `${r.before.side === 'buy' ? '買超' : '賣超'} #${r.before.rank}` : prev ? '未列入' : '—', `${finite(r.rankChange) ? r.rankChange > 0 ? `上升 ${r.rankChange} 名` : r.rankChange < 0 ? `下降 ${-r.rankChange} 名` : '名次不變' : '—'}<small>${esc(r.status)}</small>`])))}<p class="note">每檔買超／賣超各最多 15 名；只有兩期都出現在排行的分點才計算買賣超增減，同方向才比較名次。未上榜不等於零，也不代表新進或退出；買賣超是當日交易流量，不是庫存或單一投資人持倉。</p></section>`;
    const daily = `<section class="panel"><div class="panel-head"><h2>每日價格與籌碼資料對照</h2><span class="tag">最近 ${limit} 個資料日</span></div>${table(['資料日', '權證收盤', '價格變動', '漲跌幅', '成交量（張）', '同日標的價格', '同日分點資料'], csv.slice().reverse().map(r => tr([esc(r.date), `${fmt(r.price, 3)}<small>${esc(r.status)}</small>`, `${colored(r.priceChange)}<small>較 ${esc(r.previousDate || '—')}</small>`, colored(r.pricePct, '%', 2), fmt(r.volume, 3), fmt(r.underlyingPrice, 3), r.branchDate ? `${r.branchCount} 個排行分點` : '未取得／未收錄'])))}<p class="note">同日對照只匹配完全相同的來源日期；缺值保留「—」，不帶入其他日期的價格或籌碼。</p></section>`;
    const dateNote=day&&day.date!==state.day?'<p class="notice warning">'+say('所選行情日與分點日不同，以下分點僅供歷史閱讀。','The selected quote and ranking differ. Historical ranking only.')+' '+esc(state.day)+' / '+esc(day.date)+'</p>':'';
    const selectionNote=!requested&&selected?'<p class="note">'+say('依名錄成交量預選，可自行切換。名錄日期','Initially sorted by directory volume. Directory date')+' '+esc(selected.date||'—')+'</p>':'';
    const origin=params.get('date');
    const context=origin&&origin!==state.day?'<p class="notice warning">指定日期 '+esc(origin)+' 缺少同日資料，畫面為 '+esc(state.day||'—')+'，請勿合併比較。</p>':'';
    const jump=/^\d{4}$/.test(selected.underlying)?'<a rel="noreferrer noopener" class="text-link" target="_blank" href="https://flowscope-market.pages.dev/?lang='+(globalThis.insightLanguage?.lang==='en'?'en':'zh-Hant')+'&amp;asof='+esc(state.day)+'#holders?code='+selected.underlying+'&amp;date='+esc(state.day)+'">FlowScope · '+esc(selected.underlying)+' · '+esc(state.day)+' ↗</a>':'';
    const alerts=pins.length?'<details class="panel"><summary>自選到期與報價核對 · '+pins.length+'</summary><button id="watch-check">讀取自選合約</button><button type="button" id="watch-stop" hidden>'+say('取消讀取','Cancel')+'</button><p role="status" id="watch-progress"></p><div id="watch-dates"></div></details>':'';
    return selectionNote+dateNote+context+jump+alerts+'<div class="mobile-secondary" data-mobile-label="切換標的、權證與自選清單">'+controls+'</div>' + selectedTitle + metrics + daily + (rows.length ? charts : empty('歷史行情尚未建立或暫時無法載入，請稍後重載資料。')) + branchPanel;
  }
  function bind(render) {
    const $ = id => document.getElementById(id);
    const message = text => { state.message = text; $('dw-message').textContent = text; };
    $('dw-paired')?.addEventListener('change',e=>{state.paired=e.target.checked;render()});
    let retry=[],results=new Map();
    $('watch-check')?.addEventListener('click',async e=>{
      const ticket=++generation,area=$('watch-dates'),button=e.currentTarget,stop=$('watch-stop'),progress=$('watch-progress');
      const valid=()=>ticket===generation&&area.isConnected;
      const pins=retry.length?retry:saved();if(!retry.length)results.clear();retry=[];
      button.disabled=true;stop.hidden=false;let done=0;
      const paint=()=>{
       area.replaceChildren();
       for(const v of [...results.values()].sort((a,b)=>(a.days??Infinity)-(b.days??Infinity))){
        const p=document.createElement('p'),a=document.createElement('a');a.href=link(v.pin);a.textContent=v.pin;p.append(a,' · '+v.status);area.append(p);
       }
       progress.textContent=say('已核對 ','Checked ')+done+' / '+pins.length;
      };
      stop.onclick=()=>{generation++;stop.hidden=true;button.disabled=false;button.textContent=say('重新核對','Check again');retry=[];progress.textContent=say('已取消，保留完成項目。','Cancelled. Completed rows kept.');button.focus()};
      paint();
      await watchQueue(pins,load,valid,({pin,item,failed})=>{
       const {end,sessions,days}=expiryInfo(item);
       if(failed)retry.push(pin);
       const status=failed?say('讀取失敗','Unavailable'):!item?say('名錄查無此代碼','Not in directory'):days==null?say('到期待查','Unknown expiry'):days<0?say('已到期','Expired'):end&&end<taipeiToday()?say('已停止交易','Trading ended'):days+say(' 曆日',' calendar days');
       const trading=end?say('最後交易 ','Last trade ')+end+(sessions==null?'':' · '+sessions+say(' 交易日',' sessions')):say('最後交易日待查','Last trade unverified');
       results.set(pin,{pin,days,status:status+' · '+trading+' · '+(item?.date||'—')+' · '+(item?priceStatus(item.price,item.volume):'—')});done++;paint();
      });
      if(valid()){stop.hidden=true;button.disabled=false;button.textContent=retry.length?say('重試失敗項目','Retry failed'):say('重新核對','Check again')}
    });
    const navigate = hash => { if (location.hash === hash) render(); else location.hash = hash; };
    const suffix=()=>{const d=new URLSearchParams(location.hash.split('?')[1]).get('date');return dayOK(d)?'&date='+d:''};
    const go = () => {
      const q = $('dw-code').value.trim().toLowerCase();
      if (/^\d{5}[0-9a-z]$/.test(q)) return navigate(link(q.toUpperCase())+suffix());
      const matches = catalog.filter(r => r.code.toLowerCase() === q || r.name.toLowerCase() === q);
      if (matches.length !== 1) return message('請輸入完整權證代碼或唯一名稱。');
      navigate(link(matches[0].code)+suffix());
    };
    const underlying = () => {
      const u = resolveWarrantUnderlying(choices, $('dw-underlying').value);
      if (!u) return message('請輸入完整標的代碼／名稱，或從建議清單選擇。');
      navigate(`#daily-watch?underlying=${encodeURIComponent(u)}`+suffix());
    };
    $('dw-go').addEventListener('click', go); $('dw-code').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    $('dw-by-underlying').addEventListener('click', underlying); $('dw-underlying').addEventListener('keydown', e => { if (e.key === 'Enter') underlying(); });
    for (const [id, key] of [['dw-day', 'day'], ['dw-limit', 'limit'], ['dw-branch-day', 'branchDay']]) {
      $(id)?.addEventListener('change', () => { state[key] = $(id).value; render(); });
    }
    const filter = () => { state.branch = $('dw-branch').value.trim(); render(); };
    $('dw-branch-apply')?.addEventListener('click', filter);
    $('dw-branch')?.addEventListener('keydown', e => { if (e.key === 'Enter') filter(); });
    $('dw-backup')?.addEventListener('click',()=>{
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,codes:saved()})],{type:'application/json'}));
      a.download='warrant-watch.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
    });
    $('dw-restore')?.addEventListener('change',async e=>{
      const file=e.target.files[0];
      if(!file)return;
      try{
        if(file.size>4096)throw Error('檔案過大');
        const data=JSON.parse(await file.text());
        if(data.version!==1||!Array.isArray(data.codes)||data.codes.some(c=>typeof c!=='string'||!/^\d{5}[0-9A-Z]$/.test(c)))throw Error('檔案格式有誤');
        const merged=[...new Set([...saved(),...data.codes])];
        if(merged.length>20)throw Error('合併後超過 20 檔');
        localStorage.setItem('derivatives-daily-watch',JSON.stringify(merged));
        render();
      }catch(err){message('未變更自選。'+err.message);}
    });
    $('dw-pin')?.addEventListener('click', () => {
      const list = saved();
      if (!list.includes(code) && list.length >= 20) {
        message('已達 20 檔，請先移除一檔自選。');
        for(const id of list){
          const remove=document.createElement('button');remove.type='button';remove.textContent=(globalThis.insightLanguage?.lang==='en'?'Remove ':'移除 ')+id;
          remove.onclick=()=>{try{localStorage.setItem('derivatives-daily-watch',JSON.stringify(saved().filter(x=>x!==id)));state.message='';render()}catch{message('此瀏覽器無法儲存自選，請允許網站儲存空間後重試。')}};
          $('dw-message').append(' ',remove);
        }
        $('dw-message').querySelector('button')?.focus();return;
      }
      try { localStorage.setItem('derivatives-daily-watch', JSON.stringify(list.includes(code) ? list.filter(c => c !== code) : [...list, code])); state.message = ''; render(); }
      catch { message('此瀏覽器無法儲存自選，請允許網站儲存空間後重試。'); }
    });
    $('dw-export')?.addEventListener('click', () => {
      const fields = [['code', '權證代碼'], ['date', '行情資料日'], ['price', '權證收盤價'], ['status', '價格狀態'], ['previousDate', '前次有成交價日'], ['priceChange', '較前次成交價變動'], ['pricePct', '較前次成交價漲跌幅%'], ['volume', '成交量（張）'], ['underlying', '標的代碼'], ['underlyingPrice', '同日標的收盤價或指數'], ['branchDate', '同日分點資料日'], ['branchCount', '同日排行分點數'], ['coverage', '分點範圍']];
      const url = URL.createObjectURL(new Blob([toCSV(csv, fields)], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = `warrant-daily-${code}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }
  return { page, bind };
}
