import {mountResearchDay,chartPath,accessibleData} from './audit-desk.mjs';
import {addReview} from './review.mjs';
import {rightsPanel,reportMenu,catalogReview,ratioPanel,installSearch,healthSummary,coverageStats,coverageBox,comparePanel,syncNavigation} from './workspace.mjs';
import {readJSON,wireDownloads,build} from './release.mjs';
import {createMarketHistory} from './market-history.mjs';
import { finite, fmt, esc, priceStatus, taipeiTime, cpLabel, warrantCp, warrantStyle, warrantSortLabels, warrantUnderlyings, resolveWarrantUnderlying, taipeiToday, daysUntil, filterWarrants, oiDistribution, previousOi, toCSV, isStaleSource, setTradingCalendar, taiwanTradingAge, chartFrames, chartGutter } from './model.mjs';
import { createDirectory } from './directory.mjs';
import {pipelineHealth,freshnessPanel} from './pipeline-health.mjs';
import {compactMobile} from './mobile-layout.mjs';
import {createStockInstitutional} from './stock-institutional.mjs';
import { createMarketCompletion } from './market-completion.mjs';
import { createStockOptions } from './stock-options.mjs';
import { createOptionHistory } from './option-history.mjs';
import { createReports } from './daily-reports.mjs';
import { createDerivativeReports } from './derivative-reports.mjs';
import { createSeriesReports } from './series-reports.mjs';
import { createWarrantJournal } from './warrant-journal.mjs';
import { createWarrantRelationship } from './warrant-relationship.mjs';
import { createSignalBacktest } from './signal-backtest.mjs';
import { createUSPages } from './us.mjs';
import { loadWarrants } from './catalog.mjs';
import { createWarrantBranches } from './branches.mjs';
import { createDailyWatch } from './watch.mjs';
import { createWarrantDaily } from './daily-table.mjs';
import { createFocusWatch } from './focus.mjs';
import { createWarrantLab } from './lab.mjs';
import { createSpreadWatch } from './spreads.mjs';
import { governancePage } from './governance.mjs';

const $ = selector => document.querySelector(selector);
const cache = new Map();
let compareRows=[], manifest, generation = 0, exportRows = [], warrantChoices = [];
const state = { page: 0, warrant: { active: true, minVolume: '', sort: 'volume' } };
const pages = {
  'market-history': ['期權歷史與完整度', '全商品逐日資料、日夜盤、來源證據與缺漏清單；免費歷史補抓與每日累積。'],
  'derivative-report': ['期貨與選擇權報告中心', '台美日／週／月報與 10 月起現股、期貨、選擇權交叉判讀；按實際日期保存，缺漏、樣本與修訂可追溯。'],
  'stock-institutional': ['現股法人與權證觀察', '上市櫃法人買賣超、現股漲跌與權證放量，分市場核對同日資料。'],
  overview: ['市場總覽', '台灣盤後行情、法人部位與美國市場週報。'],
  'warrant-report': ['權證每日追蹤報告', '整合價量、分點持續買賣、發行條件與訊號後續觀察，逐日保存。'],
  'warrant-signal-backtest': ['分點線索回測', '固定規則追蹤連續買超、疑似換倉與雙邊買超的後續現股及權證漲跌。'],
  'warrant-relationship': ['近月現股與權證關聯', '逐日比較現股、權證成交量、履約條件與分點交易線索，區分事實與可能策略。'],
  futures: ['期貨籌碼追蹤', '法人多空部位、大額交易人與期貨商成交熱度。'],
  options: ['選擇權籌碼追蹤', '從買賣權部位、履約價與 Put/Call 比，觀察市場結構。'],
  'option-history': ['選擇權每日變化與回測', '免費官方歷史行情：價格、成交量、未平倉的每日變化，以及固定規則事件回測。'],
  'market-completion': ['三市場補資料與成本', '逐檔核對現股、法人、個股期貨、到期結算與資料缺漏。'],
  'stock-options': ['個股選擇權與現股價差', '比較同日現股、買權與賣權，追蹤價差變化及盤末報價涵蓋。'],
  'warrant-volume-report': ['個股權證量價日報', '以入榜檔數和入榜率比較個股，查看認購、認售放量與標的價格方向。'],
  'position-report': ['台灣期貨與選擇權籌碼日報', '逐日比較法人、大額交易人、臺指履約價與成交量及未平倉 P/C 比。'],
  'series-report': ['權證與現股日報、週報、月報', '每天篩選重點、每週整理變化、每月檢查研究結果。逐份保留資料日期、缺漏、有效樣本與修訂版本。'],
  warrants: ['權證行情篩選', '按個股查看權證，依到期日與履約價排序，分辨歐式及美式履約方式。'],
  'warrant-directory': ['個股權證發行與分點', '按個股查找權證發行條款，區分實際收錄的分點排行與尚缺的資料。'],
  'warrant-branches': ['權證分點排行', '富邦買超／賣超分點排行，每日更新；非全部分點。'],
  'daily-watch': ['每日變動觀察', '權證價格、標的股價與分點排行，逐日對照變化。'],
  'warrant-daily': ['個股權證每日觀察表', '同一標的的權證漲跌、量變、價差與資料完整度，一次對照。'],
  'warrant-lab': ['權證自動試驗', '每天執行虛擬交易，並行比較固定規則，保留改版依據與資料限制。'],
  'warrant-focus': ['權證每日重點觀察', '自動篩出價差異常與明顯量增，逐項列出依據與資料限制。'],
  'warrant-spreads': ['權證價差異常觀察', '同條件權證的相對價差、歷史偏離與訊號事件回測。'],
  'us-futures': ['美國期貨', 'CFTC 每週持倉與 CFE 每日結算價，各自標示資料日期。'],
  'us-options': ['美國選擇權', 'Cboe 每日交易統計、P/C 比，以及 CFTC 每週期權合併籌碼。'],
  sources: ['資料與更新', '每項數據的來源、資料日期與更新狀態，都可以追溯。'],
  quality: ['資料品質與驗證', '核對來源、追蹤修訂，分清研究回測與正式績效。'],
};
const commonNames = { TX: '臺股期貨', TXF: '臺股期貨', MTX: '小型臺指', MXF: '小型臺指', TMF: '微型臺指', TXO: '臺指選擇權', TE: '電子期貨', TEF: '電子期貨', TF: '金融期貨', TFF: '金融期貨', TFO: '金融選擇權', TEO: '電子選擇權' };
const contractName = c => commonNames[c] ? `${c} · ${commonNames[c]}` : c;
const monthName = m => ({ '999912': '所有契約', '666666': '週契約合計' }[m] || m);
const signed = x => finite(x) ? `<span class="${x > 0 ? 'positive' : x < 0 ? 'negative' : ''}">${x > 0 ? '+' : ''}${fmt(x)}</span>` : '—';
const dateTag = (d, label = '資料日') => `<span class="tag">${label} ${esc(d || '尚無資料')}</span>`;
const empty = text => `<div class="empty">${esc(text)}</div>`;
const table = (headers, rows) => `<div class="table-wrap"><table><thead><tr>${headers.map((h, i) => `<th scope="col"${i ? ' class="num"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.join('') : `<tr><td colspan="${headers.length}">${empty('此篩選條件沒有資料')}</td></tr>`}</tbody></table></div>`;
const tr = cells => `<tr>${cells.map((c, i) => `<td${i ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`;
const select = (id, label, values, chosen, labels = v => v) => `<label>${esc(label)}<select id="${id}">${values.map(v => `<option value="${esc(v)}" ${v === chosen ? 'selected' : ''}>${esc(labels(v))}</option>`).join('')}</select></label>`;
const unique = (rows, key) => [...new Set(rows.map(r => r[key]).filter(Boolean))].sort();
const choose = (values, desired) => values.includes(desired) ? desired : values[0];
const us = createUSPages({ load, state, select, choose, unique, table, tr, dateTag, signed, metric, lineChart, empty });

const directory = createDirectory({load,table,tr,empty});
const branches = createWarrantBranches({ load, table, tr, select, dateTag, signed, metric, empty });
const dailyWatch = createDailyWatch({ load, table, tr, select, metric, dateTag, empty });
const warrantDaily = createWarrantDaily({ load, table, tr, select, metric, empty });
const focusWatch = createFocusWatch({ load, table, tr, select, metric, empty });
const warrantLab = createWarrantLab({ load, table, tr, select, metric, empty });
const spreadWatch = createSpreadWatch({ load, table, tr, select, metric, dateTag, empty });
const marketCompletion = createMarketCompletion({load,table,tr,select,metric});
const stockOptions = createStockOptions({ load, table, tr, select, metric });
const stockInstitutional = createStockInstitutional({load,table,tr,select,metric});
const optionHistory = createOptionHistory({ load, table, tr, select, metric });
const dailyReports = createReports({ load, table, tr, select, metric });
const marketHistory = createMarketHistory({load,table,tr,select});
const derivativeReports = createDerivativeReports({load,table,tr,select,metric});
const seriesReports = createSeriesReports({ load, table, tr, select, metric, empty });
const warrantJournal = createWarrantJournal({ load, table, tr, select, metric });
const warrantRelationship = createWarrantRelationship({ load, table, tr, select, metric });
const signalBacktest = createSignalBacktest({ load, table, tr, select, metric });

async function load(name) {
  if (!cache.has(name)) {
    const request = readJSON(name).catch(error=>{
      if(cache.get(name)===request)cache.delete(name);
      throw error;
    });
    cache.set(name,request);
  }
  return cache.get(name);
}

function lineChart(points, label, percent = false, digits = percent ? 1 : 0) {
  const valid = points.filter(p => finite(p.value));
  if (valid.length < 2) return empty(`已累積 ${valid.length} 個資料日；滿兩日後顯示趨勢。每日自動累積，最多保留 60 個資料日。`);
  const low = Math.min(...valid.map(p => p.value)), high = Math.max(...valid.map(p => p.value));
  const range = high - low || Math.max(1, Math.abs(high) * .02), unit = percent ? '%' : '';
  const ticks = [low, low + range / 2, low + range].map(v => [v, fmt(v, digits) + unit]);
  return chartFrames(({ cls, width, font }) => {
    const wide = cls === 'chart-l', height = wide ? 230 : cls === 'chart-m' ? 215 : 205;
    const left = chartGutter(ticks.map(t => t[1]), font, wide ? 55 : 30), right = width - (wide ? 20 : 8), bottom = height - 52, top = wide ? 33 : 22;
    const x = i => left + i / (points.length - 1) * (right - left - 5), y = v => bottom - (v - low) / range * (bottom - top);
    const path = chartPath(points,x,y);
    const area=points.every(p=>finite(p.value))&&label==='臺指選擇權未平倉 Put/Call 比'
      ? `<defs><linearGradient id="pc-${cls}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#6366ed" stop-opacity=".20"/><stop offset="1" stop-color="#6366ed" stop-opacity=".015"/></linearGradient></defs><path aria-hidden="true" fill="url(#pc-${cls})" d="${path} L ${x(points.length-1)} ${bottom} L ${left} ${bottom} Z"/>`:'';

    return `<svg class="${cls}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title>${ticks.map(([v, text]) => `<line x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${left - 7}" y="${y(v) + 4}" text-anchor="end">${text}</text>`).join('')}${area}<path d="${path}" class="series" stroke-width="${wide ? 2.4 : 2}" fill="none"/>${points.map((p, i) => !finite(p.value)?'':`<circle cx="${x(i)}" cy="${y(p.value)}" r="${wide ? 2.7 : cls === 'chart-m' ? 2.3 : 1.9}" class="dot"><title>${esc(p.date)}：${fmt(p.value, Math.max(2, digits))}${unit}</title></circle>`).join('')}<text x="${left}" y="${height - 21}">${esc(points[0].date)}</text><text x="${right}" y="${height - 21}" text-anchor="end">${esc(points.at(-1).date)}</text></svg>`;
  }) + accessibleData(points,label,unit,digits);
}

function metric(label, value, note, cls = '') {
  return `<div class="metric"><div class="label">${esc(label)}</div><div class="value ${cls}">${value}</div><small>${esc(note)}</small></div>`;
}

function checkLabel(check) {
  if (!check?.checkedAt) return '尚無已發布的檢查紀錄';
  return taipeiTime(check.checkedAt) + (check.outcome === 'failure' ? ' · 有異常，請查來源狀態' : ' · 已完成');
}
function checkLink(check) {
  return check?.runId && /^\d+$/.test(check.runId) ? `<a class="text-link" href="https://github.com/liaontu/derivatives-analysis/actions/runs/${check.runId}" target="_blank" rel="noopener noreferrer">${esc(checkLabel(check))} ↗</a>` : esc(checkLabel(check));
}
async function coveragePanel() {
  const [coverage, market, branches] = await Promise.all(['stock-warrant-coverage', 'check-market', 'check-branches'].map(key => load(key).catch(() => null)));
  const rows = [
    ['台灣期貨','futures','行情筆數，含不同契約、月份與時段'], ['台灣選擇權','options','行情筆數，含履約價及買賣權'],
    ['上市權證','twse-warrants','權證行情檔數，含無成交及非個股標的'], ['上櫃權證','tpex-warrants','權證行情檔數，含無成交及非個股標的'],
    ['美國期貨','us-futures','CFE 每日結算，非所有美國期貨'], ['美國選擇權','us-options','Cboe 統計分類，非逐檔選擇權鏈'],
    ...manifest.sources.filter(s => s.id.startsWith('us-cot-')).map(s => [s.label,s.id,'CFTC 每週持倉，非每日部位'])
  ].map(([label,id,note]) => {
    const s = manifest.sources.find(s => s.id === id);
    return tr([esc(label), esc(s?.date || '—'), fmt(s?.count), esc(note) + (s?.status !== 'ok' ? '<small>來源未確認／保留舊值</small>' : '')]);
  });
  const coverageRows = coverage?.status === 'ok' ? coverage.current || [] : [];
  for (const r of coverageRows) rows.push(tr([r.market === 'TWSE' ? '上市個股權證分點' : '上櫃個股權證分點', esc(r.date), fmt(r.ranked || 0) + ' / ' + fmt(r.total), '同日有排行 / 名錄檔數；每檔買賣各最多 15 名']));
  if (!coverageRows.length) rows.push(tr(['個股權證分點','—','—','最新分點涵蓋尚未確認']));
  return `<section class="panel"><div class="panel-head"><div><span class="eyebrow">DATA COVERAGE</span><h2>各市場更新到哪一天？</h2><p class="muted">行情與發行最後檢查（台北）：${esc(checkLabel(market))}<br>權證分點最後檢查（台北）：${esc(checkLabel(branches))}</p></div><a class="text-link" href="#sources">逐項核對來源 →</a></div>${table(['資料','來源資料日','筆數或涵蓋檔數','範圍與限制'], rows)}<p class="note">檢查時間是工作實際完成檢查的時間。休市、來源未發布或抓取失敗時，資料日不會因此往前推。</p></section>`;
}
function expiryText(row){
 const en=globalThis.insightLanguage?.lang==='en';
 const today=taipeiToday();
 const text=(day,label)=>{
  const n=daysUntil(row.expiry,day);
  if(n===null)return '—';
  if(n<0)return en?'Expired':'已到期';
  return en?label+' · '+n+' calendar day'+(n===1?'':'s'):label+' · '+n+' 日曆天';
 };
 return '<small>'+text(today,en?'Today':'今天')+'</small>'+(row.date&&row.date!==today?'<small>'+text(row.date,(en?'Quote ':'行情日 ')+esc(row.date))+'</small>':'');
}
async function overview() {
  const [market,pcr,coverage] = await Promise.all([
    build ? load('overview-data') : Promise.all([load('futures'),load('futures-institutional')]).then(([futures,institutional])=>({futures,institutional})),
    load('pcr'),coveragePanel()
  ]);
  const {futures,institutional:inst}=market;
  const front = futures.rows.filter(r => ['TX', 'TXF'].includes(r.contract) && r.session === '一般' && !r.month.includes('/')).sort((a, b) => a.month.localeCompare(b.month))[0];
  const foreign = inst.rows.find(r => r.contract === '臺股期貨' && r.investor?.startsWith('外資'));
  const ratio = pcr.rows[0];
  const points = pcr.history.map(d => ({ date: d.date, value: d.rows[0]?.oiRatio }));
  const watch = futures.rows.filter(r => ['TX', 'TXF', 'MTX', 'MXF', 'TMF', 'TE', 'TEF', 'TF', 'TFF'].includes(r.contract) && r.session === '一般' && !r.month.includes('/')).sort((a, b) => b.volume - a.volume).slice(0, 6);
  return `<div class="metrics">${metric('臺股期貨・近月結算', fmt(front?.price, 2), `${front?.month || '—'} · ${futures.date || '尚無資料'}`)}${metric('外資臺股期貨淨未平倉', signed(foreign?.netOi), `口 · ${inst.date || '尚無資料'}`)}${metric('臺指選擇權 P/C 未平倉比', finite(ratio?.oiRatio) ? fmt(ratio.oiRatio, 2) + '%' : '—', `${pcr.date || '尚無資料'} · 全契約`, 'teal')}${metric('上市櫃權證資料', fmt(manifest.warrantCount), '檔 · 可按個股查看，包含無成交權證')}</div>
  <div class="split"><section class="panel"><div class="panel-head"><div><span class="eyebrow">POSITIONING TREND</span><h2>臺指選擇權 P/C 比趨勢</h2></div>${dateTag(pcr.date)}</div>${lineChart(points, '臺指選擇權未平倉 Put/Call 比', true)}<p class="note">P/C 比＝賣權未平倉量 ÷ 買權未平倉量 × 100%。每個選擇權部位都有買賣雙方，比例本身不等於市場方向。</p></section><section class="panel"><span class="eyebrow">INSTITUTIONAL POSITION</span><h2>臺股期貨法人淨未平倉</h2><p class="muted">${esc(inst.date || '尚無資料')} · 單位：口</p>${inst.rows.filter(r => r.contract === '臺股期貨').map(r => `<div class="bar-row"><span>${esc(r.investor)}</span><div class="bar-track"><span class="${r.netOi < 0 ? 'down' : 'up'}" style="width:${Math.min(100, Math.abs(r.netOi || 0) / Math.max(...inst.rows.filter(i => i.contract === '臺股期貨').map(i => Math.abs(i.netOi || 0)), 1) * 100)}%"></span></div><strong>${signed(r.netOi)}</strong></div>`).join('')}<p class="note">三類法人分別呈現。淨額是類別內部位互抵的結果，不能代表每一家機構的策略。</p><a href="#futures" class="text-link">查看法人與大額交易人 →</a></section></div>
  <div class="cards"><a href="#futures" class="link-card"><h3>⌁ 期貨籌碼</h3><p>法人多空、前五／十大部位、期貨商成交量</p></a><a href="#options" class="link-card"><h3>◇ 選擇權籌碼</h3><p>買賣權分計、履約價未平倉分布、P/C 比</p></a><a href="#warrants" class="link-card"><h3>▤ 權證篩選</h3><p>上市與上櫃權證、條件交叉篩選、CSV 匯出</p></a></div>
  <section class="panel"><p><a class="text-link" href="#warrant-lab">權證自動試驗 → 虛擬交易、策略比較與改版紀錄</a></p><p><a class="text-link" href="#warrant-focus">每日重點觀察 → 自動掃描價差異常與明顯量增</a></p><p><a class="text-link" href="#warrant-daily">個股權證每日觀察表 → 漲跌、量變、同條件價差與完整度</a></p><a class="text-link" href="#daily-watch">每日變動觀察 → 權證價格、標的股價與分點排行變化</a><p><a class="text-link" href="#warrant-spreads">權證價差異常觀察 → 同條件比較與訊號回測</a></p></section><div class="cards us-entry"><a href="#us-futures" class="link-card"><h3>US · 美國期貨</h3><p>CFTC 每週持倉 · CFE 每日結算價</p></a><a href="#us-options" class="link-card"><h3>US · 美國選擇權</h3><p>Cboe 每日 P/C 比 · 期權合併持倉</p></a></div><section class="panel"><div class="panel-head"><h2>重點期貨行情</h2>${dateTag(futures.date)}</div>${table(['契約', '月份', '結算價', '最後成交價', '成交量（口）', '未平倉（口）'], watch.map(r => tr([esc(contractName(r.contract)), esc(r.month), fmt(r.price, 2), fmt(r.last, 2), fmt(r.volume), fmt(r.oi)])))}<p class="note">一般交易時段；結算價與最後成交價分別標示。價格單位依各商品契約規格。</p></section><details><summary>展開各市場資料日與分點涵蓋</summary>${coverage}</details>`;
}

async function positioning(kind) {
  const [inst, large, fcm, quotes, pcr] = await Promise.all([`${kind}-institutional`, `${kind}-large`, `${kind}-fcm`, kind, 'pcr'].map(load));
  const isOption = kind === 'options';
  const instContracts = unique(inst.rows, 'contract');
  state[kind + 'Inst'] = choose(instContracts, state[kind + 'Inst'] || (isOption ? '臺指選擇權' : '臺股期貨'));
  const selected = inst.rows.filter(r => r.contract === state[kind + 'Inst']);
  const dates = (inst.history || []).map(d => d.date);
  state[kind + 'Date'] = choose(dates, state[kind + 'Date'] || inst.date);
  const historical = inst.history.find(d => d.date === state[kind + 'Date'])?.rows || inst.rows;
  const shown = historical.filter(r => r.contract === state[kind + 'Inst']);
  const currentDate = state[kind + 'Date'] || inst.date;
  const largeContracts = unique(large.rows, 'contract');
  state[kind + 'Large'] = choose(largeContracts, state[kind + 'Large'] || (isOption ? 'TXO' : largeContracts.includes('TX') ? 'TX' : 'TXF'));
  const largeMonths = unique(large.rows.filter(r => r.contract === state[kind + 'Large']), 'month');
  state[kind + 'Month'] = choose(largeMonths, state[kind + 'Month'] || '999912');
  const largeRows = large.rows.filter(r => r.contract === state[kind + 'Large'] && r.month === state[kind + 'Month']);
  const fcmContracts = unique(fcm.rows, 'contract');
  state[kind + 'Fcm'] = choose(fcmContracts, state[kind + 'Fcm'] || (isOption ? 'TXO' : 'TXF'));
  const fcmRows = fcm.rows.filter(r => r.contract === state[kind + 'Fcm']).sort((a, b) => (b.volume || 0) - (a.volume || 0));
  const points = inst.history.map(d => ({ date: d.date, value: d.rows.find(r => r.contract === state[kind + 'Inst'] && r.investor?.startsWith('外資') && (!isOption || r.cp === 'C'))?.netOi }));
  let html = `<section class="panel"><div class="panel-head"><div><span class="eyebrow">INSTITUTIONAL FLOW</span><h2>${isOption ? '法人買權／賣權部位' : '三大法人多空部位'}</h2></div>${dateTag(currentDate)}</div><div class="filters compact">${select('inst-contract', '商品', instContracts, state[kind + 'Inst'])}${select('inst-date', '資料日', [...dates].reverse(), currentDate)}</div>${table([isOption ? '法人 / 權別' : '法人', isOption ? '買方成交' : '多方成交', isOption ? '賣方成交' : '空方成交', '當日淨成交（口）', isOption ? '買方未平倉' : '多方未平倉', isOption ? '賣方未平倉' : '空方未平倉', '淨未平倉', '淨未平倉變化（口）'], shown.map(r => { const prev = previousOi(inst.history, currentDate, r); return tr([`${esc(r.investor)}${isOption ? `<small>${cpLabel(r.cp)}</small>` : ''}`, fmt(r.buy), fmt(r.sell), signed(r.net), fmt(r.longOi), fmt(r.shortOi), signed(r.netOi), `${signed(prev.change)}${prev.date ? `<small>比較 ${esc(prev.date)}</small>` : ''}`]); }))}<p class="note">單位：口。${isOption ? '買權、賣權分開統計；賣權買方淨部位不能直接當成看多部位。' : '多空淨額＝多方減空方；外資、投信、自營商各自列示。'} 歷史從啟用日起每日累積，保留最近 60 個資料日；缺少前筆時不計算增減。</p></section>
  <section class="panel"><div class="panel-head"><h2>${esc(state[kind + 'Inst'])}・外資${isOption ? '買權' : ''}淨未平倉趨勢</h2>${dateTag(inst.date)}</div>${lineChart(points, '外資淨未平倉口數趨勢')}</section>
  <section class="panel"><div class="panel-head"><div><span class="eyebrow">LARGE TRADERS</span><h2>前五大／前十大交易人部位</h2></div>${dateTag(large.date)}</div><div class="filters compact">${select('large-contract', '契約', largeContracts, state[kind + 'Large'], c => `${c} · ${large.rows.find(r => r.contract === c)?.name || ''}`)}${select('large-month', '月份 / 統計範圍', largeMonths, state[kind + 'Month'], monthName)}</div>${table(['類別' + (isOption ? ' / 權別' : ''), '前五大買方', '前五大賣方', '前十大買方', '前十大賣方', '全市場未平倉'], largeRows.map(r => tr([`${r.traderType === '0' ? '全部大額交易人' : r.traderType === '1' ? '其中：特定法人' : esc(r.traderType)}${isOption ? `<small>${cpLabel(r.cp)}</small>` : ''}`, fmt(r.top5Buy), fmt(r.top5Sell), fmt(r.top10Buy), fmt(r.top10Sell), fmt(r.oi)])))}<p class="note">單位：口。特定法人是大額交易人中的子集合，不能相加。不同月份的排行也不能相加推算所有契約排行。${isOption ? '' : '臺股期貨合計口徑包含依規模折算的小型、微型契約，依期交所說明。'}</p></section>`;
  if(!isOption) {
    const names=['臺股期貨','小型臺指期貨','微型臺指期貨'];
    const rows=unique(historical.filter(r=>names.includes(r.contract)),'investor').map(investor=>{
      const legs=names.map(contract=>historical.find(r=>r.contract===contract&&r.investor===investor)?.netOi);
      const value=legs.every(finite)?legs[0]+legs[1]/4+legs[2]/20:null;
      return tr([esc(investor),...legs.map(v=>signed(v)),fmt(value,2)]);
    });
    html+='<section class="panel"><h2>法人淨未平倉 · 大台等值</h2><p>'+esc(currentDate)+' · 各商品全到期別合計。大台＋小台 ÷ 4＋微台 ÷ 20，任一項缺值就不換算。<a href="https://activity.taifex.com.tw/file/taifex/event/cht/TMF_future/file/%E5%BE%AE%E8%87%BA%E6%9C%9FQA_%E4%B8%AD%E6%96%87%E7%89%88.pdf">期交所契約乘數說明</a></p>'+table(['法人','TX（口）','MTX（口）','TMF（口）','大台等值（口）'],rows)+'</section>';
  }
  if (isOption) {
    html = '<p><a class="text-link" href="#option-history">查看選擇權歷史價量、未平倉變化與回測 →</a></p>' + html;
    html = '<p><a class="text-link" href="#stock-options">查看個股選擇權與現股每日價差 →</a></p>' + html;
    const ratio = pcr.rows[0];
    html += `<div class="metrics">${metric('P/C 未平倉比', finite(ratio?.oiRatio) ? fmt(ratio.oiRatio, 2) + '%' : '—', `${pcr.date || '—'} · 臺指全契約`, 'teal')}${metric('P/C 成交量比', finite(ratio?.volumeRatio) ? fmt(ratio.volumeRatio, 2) + '%' : '—', `${pcr.date || '—'} · 臺指全契約`)}${metric('買權未平倉', fmt(ratio?.callOi), '口 · 臺指全契約')}${metric('賣權未平倉', fmt(ratio?.putOi), '口 · 臺指全契約')}</div>`;
  }
  html = '<p><a class="text-link" href="#position-report">閱讀台灣期貨與選擇權籌碼日報 →</a> · <a class="text-link" href="#derivative-report">期權日／週／月報 →</a></p>' + html;
  html += quotePanel(quotes, kind);
  html += `<section class="panel"><div class="panel-head"><div><span class="eyebrow">BROKER ACTIVITY</span><h2>期貨商成交量排行</h2></div>${dateTag(fcm.date)}</div><div class="filters compact">${select('fcm-contract', '商品', fcmContracts, state[kind + 'Fcm'], contractName)}</div>${table(['期貨商', '代號', '成交量（口）'], fcmRows.map(r => tr([esc(r.name), esc(r.code), fmt(r.volume)])))}<p class="note">期貨商公司層級的交易量，涵蓋買賣成交；不提供營業分點、買賣淨額或期貨商自己的持倉方向。</p></section>`;
  return html;
}

function quotePanel(payload, kind) {
  const opt = kind === 'options', contracts = unique(payload.rows, 'contract');
  state[kind + 'Quote'] = choose(contracts, state[kind + 'Quote'] || (opt ? 'TXO' : contracts.includes('TX') ? 'TX' : 'TXF'));
  const contract = state[kind + 'Quote'], rows = payload.rows.filter(r => r.contract === contract && r.session === '一般');
  const months = unique(rows, 'month');
  state.optionExpiry = choose(months, state.optionExpiry);
  const chosen = opt ? rows.filter(r => r.month === state.optionExpiry) : rows;
  const page = Math.min(state.quotePage || 0, Math.max(0, Math.ceil(chosen.length / 40) - 1));
  state.quotePage = page;
  const sorted = chosen.slice().sort((a, b) => opt ? a.strike - b.strike || a.cp.localeCompare(b.cp) : a.month.localeCompare(b.month));
  let chart = '';
  if (opt) {
    const distribution = oiDistribution(payload.rows, contract, state.optionExpiry);
    const peak = distribution.reduce((best, r, i) => (r.C || 0) + (r.P || 0) > (distribution[best]?.C || 0) + (distribution[best]?.P || 0) ? i : best, 0);
    const start = Math.max(0, Math.min(distribution.length - 21, peak - 10));
    const windowRows = distribution.slice(start, start + 21);
    const max = Math.max(...windowRows.flatMap(r => [r.C || 0, r.P || 0]), 1);
    const levels = [0, .5, 1].map(p => [p, fmt(max * p)]);
    chart = `<div class="chart-legend"><span>買權 Call</span><span>賣權 Put</span></div>${chartFrames(({ cls, width: size, font }) => {
      // The wide drawing is 800 units across, so its labels use the larger size (.chart-bars in the stylesheet).
      const wide = cls === 'chart-l', width = wide ? 800 : size, height = wide ? 250 : cls === 'chart-m' ? 235 : 220;
      const left = chartGutter(levels.map(l => l[1]), Math.max(font, 12.5), wide ? 50 : 30), right = width - (wide ? 15 : 8), base = height - 55, tall = base - (wide ? 25 : 20);
      // Narrow drawings label fewer strikes and leave room for the last label.
      const step = (right - left - (wide ? 15 : 22)) / Math.max(1, windowRows.length), every = wide ? 2 : cls === 'chart-m' ? 3 : 5, w = Math.max(wide ? 2 : 1.5, step * .34);
      return `<svg class="${cls} chart-bars" viewBox="0 0 ${width} ${height}" role="img" aria-label="履約價未平倉分布"><title>履約價未平倉分布</title>${levels.map(([p, text]) => `<line x1="${left}" x2="${right}" y1="${base - tall * p}" y2="${base - tall * p}" class="grid"/><text x="${left - 7}" y="${base + 4 - tall * p}" text-anchor="end">${text}</text>`).join('')}${windowRows.map((r, i) => { const x = left + 5 + i * step; return `<rect x="${x}" y="${base - (r.C || 0) / max * tall}" width="${w}" height="${(r.C || 0) / max * tall}" class="call"><title>${r.strike} 買權：${fmt(r.C)} 口</title></rect><rect x="${x + w + 1}" y="${base - (r.P || 0) / max * tall}" width="${w}" height="${(r.P || 0) / max * tall}" class="put"><title>${r.strike} 賣權：${fmt(r.P)} 口</title></rect>${i % every === 0 ? `<text x="${x + w}" y="${base + 25}" text-anchor="middle">${fmt(r.strike)}</text>` : ''}`; }).join('')}</svg>`;
    })}<p class="muted">顯示未平倉量最大履約價附近最多 21 檔；完整履約價見下表。缺值在表中顯示「—」。</p>`;
  }
  return `<section class="panel"><div class="panel-head"><div><span class="eyebrow">${opt ? 'OPEN INTEREST BY STRIKE' : 'CONTRACT QUOTES'}</span><h2>${opt ? '履約價未平倉分布與行情' : '期貨契約行情'}</h2></div>${dateTag(payload.date)}</div><div class="filters compact">${select('quote-contract', '商品', contracts, contract, contractName)}${opt ? select('option-expiry', '到期月份 / 週別', months, state.optionExpiry) : ''}</div>${chart}${table(opt ? ['履約價 / 權別', '結算價', '最後成交價', '成交量（口）', '未平倉（口）', '最後買價', '最後賣價'] : ['月份', '結算價', '最後成交價', '成交量（口）', '未平倉（口）', '最後買價', '最後賣價'], sorted.slice(page * 40, (page + 1) * 40).map(r => tr([opt ? `${fmt(r.strike, 2)}<small>${cpLabel(r.cp)}</small>` : esc(r.month), fmt(r.price, 3), fmt(r.last, 3), fmt(r.volume), fmt(r.oi), fmt(r.bid, 3), fmt(r.ask, 3)])))}<div class="pagination"><span>${fmt(chosen.length)} 筆 · 第 ${page + 1} / ${Math.max(1, Math.ceil(chosen.length / 40))} 頁</span><div><button data-quote-page="-1" ${page === 0 ? 'disabled' : ''}>上一頁</button><button data-quote-page="1" ${(page + 1) * 40 >= chosen.length ? 'disabled' : ''}>下一頁</button></div></div><p class="note">一般交易時段，日夜盤未平倉不重複加總。結算價可在沒有成交時存在；最後成交價、買賣價缺值不補成零。</p></section>`;
}

let lastWarrantRoute='warrants';
const viewStates=new Map();
async function warrants() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const target = params.get('underlying'), full = !params.has('underlying') && params.get('all') === 'full';
  const requestGeneration=generation;
  const data = await loadWarrants(load, {underlying: target || '', all: full, preview: target === null && !full,
    current:()=>requestGeneration===generation,
    onProgress:(done,total)=>{if(requestGeneration!==generation)return;
      const stop=document.createElement('button');
      stop.textContent=globalThis.insightLanguage?.lang==='en'?'Cancel loading':'取消載入';
      stop.onclick=()=>{if(requestGeneration===generation){generation++;location.hash=lastWarrantRoute||'warrants'}};
      $('#content').textContent=`載入全市場權證：${done}／${total} 個標的（${Math.round(done/Math.max(1,total)*100)}%）。完成後可搜尋、排序與匯出。`;$('#content').append(' ',stop);}});
  if(requestGeneration!==generation)return "";
  if (target !== null && !data.choices.some(r => r.code === target)) {
    exportRows = [];
    return empty('找不到此標的：' + (target || '（空白）')) + '<p>請確認標的代碼，或<a class="text-link" href="#warrants">返回權證篩選</a>。</p>';
  }
  const underlying = data.underlying;
  if (state.warrantUnderlying !== underlying) {
    state.warrant = { underlying, active: !underlying, minVolume: '', sort: underlying ? 'expiry' : 'volume' };
    state.warrantUnderlying = underlying;
    state.page = 0;
  }
  warrantChoices = data.choices;
  const selected = warrantChoices.find(r => r.code === underlying);
  if (requestGeneration!==generation) return '';
  const code=params.get('code');
  if(state.warrantCode!==code){
    state.warrantCode=code;
    state.warrant.search=code||'';
    state.page=0;
  }
  const view=location.hash.slice(1);
  if(!full)lastWarrantRoute=view;
  if(state.lastWarrantView!==view&&viewStates.has(view)){
    const saved=viewStates.get(view);state.warrant={...saved.filters};state.page=saved.page;
  }
  state.lastWarrantView=view;
  if(viewStates.size>50)viewStates.delete(viewStates.keys().next().value);
  viewStates.set(view,{filters:{...state.warrant},page:state.page});
  compareRows=underlying?data.rows:[];
  const f = state.warrant, rows = filterWarrants(data.rows, f);
  exportRows = rows.map(r => ({ ...r, priceStatus: priceStatus(r.price,r.volume), exerciseStyle: warrantStyle(r.style), scope:underlying || (data.preview?'成交量排行':'全市場'), filters:JSON.stringify(f), reportDays:daysUntil(r.expiry,r.date) }));
  state.page = Math.min(state.page, Math.max(0, Math.ceil(rows.length / 50) - 1));
  const page = state.page;
  const fallback=!rows.length&&data.preview?'<p class="notice">目前只搜尋排行。<a href="#warrants?all=full">保留條件，改查全市場 →</a></p>':'';
  const title = underlying ? `${selected?.label || underlying} 的權證` : data.preview ? `成交量前 ${fmt(data.rows.length)} 檔的篩選結果` : '全市場權證篩選結果';
  return `<section class="panel">
    <div class="panel-head"><div><span class="eyebrow">WARRANTS BY UNDERLYING</span><h2>依個股查看全部權證</h2><p class="muted">以標的代碼精確分組，包含認購、認售與無成交權證；只顯示權證。</p></div></div>
    <div class="filters compact"><label class="search">標的個股代碼或名稱<input id="w-underlying" type="search" list="w-underlying-list" value="${esc(selected?.label || underlying)}" placeholder="例如 2330、台積電，或從建議清單選取" aria-describedby="w-underlying-error"></label><datalist id="w-underlying-list">${warrantChoices.map(r => `<option value="${esc(r.label)}"></option>`).join('')}</datalist><button id="w-underlying-apply">查看此標的全部權證</button><button id="w-all-market">查看市場成交量排行</button></div>
    <div class="coverage">${data.preview ? `目前僅載入成交量前 ${fmt(data.rows.length)} 檔，全市場共 ${fmt(data.total)} 檔。搜尋、排序與匯出限於目前範圍。<a class="text-link" href="#warrants?all=full">載入全部 ${fmt(data.total)} 檔 →</a>` : `目前範圍：${underlying ? esc(selected.label) : '全市場'}，共 ${fmt(data.rows.length)} 檔。${underlying ? '<a class="text-link" href="#warrants?all=full">載入全市場權證 →</a>' : ''}`}</div><p><a class="text-link" href="#warrant-directory${underlying ? `?underlying=${encodeURIComponent(underlying)}` : ''}">個股權證發行詳情與分點覆蓋 →</a></p><p id="w-underlying-error" class="status-bad" role="status"></p><p class="note">「全部權證」會清除其他篩選，包含來源所列已到期或停止交易的權證；可再勾選下方排除條件。行情清單不受分點排行前 300 檔限制。</p>
  </section>
  <section class="panel"><div class="filters"><label class="search">搜尋代碼、名稱或標的<input id="w-search" type="search" value="${esc(f.search || '')}" placeholder="例如 元大、認購權證代碼"></label>${select('w-market', '市場', ['', 'TWSE', 'TPEX'], f.market || '', v => ({ '': '上市＋上櫃', TWSE: '上市', TPEX: '上櫃' }[v]))}${select('w-cp', '權別', ['', 'C', 'P'], f.cp || '', v => v ? warrantCp(v) : '全部')}${select('w-style', '履約方式', ['', '歐式', '美式', 'unknown'], f.style || '', v => ({ '': '全部履約方式', unknown: '未提供／未識別' }[v] || v))}<label>最低成交量（張）<input id="w-volume" type="number" min="0" step="any" value="${esc(f.minVolume || '')}" placeholder="不限，含無成交"></label><label>至少剩餘天數<input id="w-days" type="number" min="0" step="1" value="${esc(f.minDays || '')}" placeholder="不限"></label><label>最高收盤價（元）<input id="w-price" type="number" min="0" step="0.01" value="${esc(f.maxPrice || '')}" placeholder="不限"></label>${select('w-sort', '排序', Object.keys(warrantSortLabels), f.sort, v => warrantSortLabels[v])}<label class="check"><input id="w-active" type="checkbox" ${f.active ? 'checked' : ''}> 排除已到期／已過最後交易日</label><button id="w-apply">套用篩選</button><button id="w-reset">重設篩選</button></div><p class="muted">${underlying ? `目前限定標的：${esc(selected?.label || underlying)}。` : ''}成交量預設不限，包含零成交及成交量缺值；「—」表示缺值。1 張＝1,000 單位。</p></section>
  <section class="panel"><p><a class="text-link" href="#warrant-daily${underlying ? `?underlying=${encodeURIComponent(underlying)}` : ''}">查看個股權證每日觀察表 →</a></p><a class="text-link" href="#warrant-spreads${underlying ? `?underlying=${encodeURIComponent(underlying)}` : ''}">查看同標的權證價差異常與訊號回測 →</a></section><section class="panel source-list warrant-rules"><h2>歐式／美式履約規則</h2><p><strong>歐式</strong>：僅到期日可申請履約。<strong>美式</strong>：可在權證約定的履約期間內申請履約。這是申請履約時點的區別；市場買賣與最後交易日另依條款。</p><p class="note">到期日排序採官方的履約截止日（上市）或到期日（上櫃），與最後交易日分開顯示；實際申請時間、結算方式依發行條款及券商規定。<a href="https://www.twse.com.tw/zh/products/securities/warrant/educate/qa.html" target="_blank" rel="noopener noreferrer">證交所履約說明 ↗</a></p></section>
  ${underlying&&/^\d{4}$/.test(underlying)?'<nav class="panel"><a class="text-link" href="https://flowscope-market.pages.dev/?lang='+(globalThis.insightLanguage?.lang==='en'?'en':'zh-Hant')+'#holders?code='+underlying+'" target="_blank" rel="noopener noreferrer">FlowScope · '+underlying+' · '+(globalThis.insightLanguage?.lang==='en'?'Institutional flows and ownership':'法人資金與大戶持股')+' ↗</a></nav>':''}
  ${fallback}<section id="compare" class="panel"></section>
  <section class="panel"><div class="panel-head"><div><h2>${esc(title)}</h2><p class="muted">${fmt(rows.length)} 檔符合目前條件 · ${esc(warrantSortLabels[f.sort])} · ${f.active ? '排除已到期／停止交易' : '含來源所列已到期／停止交易'}</p><p class="muted">${manifest.sources.filter(s => ['twse-warrants', 'tpex-warrants'].includes(s.id)).map(s => `${s.id.startsWith('twse') ? '上市' : '上櫃'} ${esc(s.date || '無資料')}`).join(' · ')} · 剩餘天數以台北今日 ${taipeiToday()} 計算</p></div><button id="w-export" ${rows.length ? '' : 'disabled'}>匯出篩選結果 CSV</button></div>${table(['權證 / 代碼', '到期日 / 剩餘日曆天', '履約價', '履約方式', '市場 / 權別', '標的', '收盤價（元）', '成交量（張）', '成交金額（元）', '行使比例', '最後交易日', '行情資料日'], rows.slice(page * 50, (page + 1) * 50).map(r => tr([`<a class="text-link" href="#warrant-branches?code=${esc(r.code)}">${esc(r.name)}<small>${esc(r.code)} · 查看分點排行 →</small></a><small><a class="text-link" href="#daily-watch?code=${esc(r.code)}">每日價格與籌碼變化 →</a></small>${underlying?`<button data-compare="${esc(r.code)}" aria-label="比較 ${esc(r.code)}">＋ 比較</button>`:''}${(daysUntil(r.expiry) !== null && daysUntil(r.expiry) < 0) || (daysUntil(r.lastTrade) !== null && daysUntil(r.lastTrade) < 0) ? '<small class="status-bad">已到期／停止交易</small>' : ''}`, `${esc(r.expiry || '—')}${expiryText(r)}`, fmt(r.strike, 3), esc(warrantStyle(r.style)), `${r.market === 'TWSE' ? '上市' : '上櫃'} / ${warrantCp(r.cp)}`, `${esc(r.underlyingName || '—')}<small>${esc(r.underlying || '')}</small>`, `${fmt(r.price, 3)}${r.price === null ? `<small>${esc(priceStatus(r.price,r.volume))}</small>` : ''}`, fmt(r.volume, 3), fmt(r.value), fmt(r.ratio, 6), esc(r.lastTrade || (globalThis.insightLanguage?.lang==='en'?'Unverified':'尚未核實')), `${esc(r.date)}${r.termsDate && r.termsDate !== r.date ? `<small>條款 ${esc(r.termsDate)}</small>` : ''}`])))}<div class="pagination"><span>${fmt(rows.length)} / ${fmt(data.rows.length)} 檔 · 第 ${page + 1} / ${Math.max(1, Math.ceil(rows.length / 50))} 頁</span><div><button data-w-page="-1" ${page === 0 ? 'disabled' : ''}>上一頁</button><button data-w-page="1" ${(page + 1) * 50 >= rows.length ? 'disabled' : ''}>下一頁</button></div></div><p class="note">日期與履約價缺值一律排在最後。所有權證行情依官方來源清單呈現；分點排行仍僅限每日追蹤清單，每檔買超／賣超各最多 15 名，非全部分點。</p></section>`;
}

async function sources() {
  const [official, ranking] = await Promise.all(['check-market', 'check-branches'].map(key => load(key).catch(() => null)));
  return `<section class="panel"><a class="text-link" href="#quality">資料品質與驗證 → 來源校驗碼、品質警示及回測使用資格</a></section><section class="panel source-list"><span class="eyebrow">FREE DAILY UPDATES</span><h2>每天自動更新，開啟網站就能查</h2><p>行情與發行實際最後檢查（台北）：${checkLink(official)}。<br>分點實際最後檢查（台北）：${checkLink(ranking)}。<br>雲端每日執行，另有免費雲端排程檢查漏跑，不需要個人電腦開機；兩者都可能受 GitHub 排程延遲影響。CFTC 籌碼為每週公布，日排程不會把週報變成日資料。休市日保留官方最近資料；排程可能延遲。上方按鈕只重載最近發布的資料，不會觸發額外抓取。</p><p>官方資料無需帳號或金鑰。網站使用免費 GitHub Pages 與公開儲存庫標準執行器，不使用付費行情、付費伺服器或自訂網域。</p><a href="https://github.com/liaontu/derivatives-analysis/actions/workflows/derivatives-daily.yml" target="_blank" rel="noopener noreferrer">查看每日更新執行紀錄 ↗</a><div class="coverage">涵蓋台灣期貨與選擇權官方每日行情、三大法人、大額交易人、各期貨商成交量，以及上市櫃權證；美國加入 CFTC 金融／商品期貨與期權合併週報、Cboe 每日選擇權統計、CFE 每日結算價。未提供 CME 全商品行情或美股完整選擇權鏈，每日觀察另包含權證標的股票／ETF 收盤價及指數；不抓現股分點。另提供富邦權證分點排行，非全部分點。</div></section>
  ${await branches.summary()}<section class="panel"><div class="panel-head"><h2>各來源狀態</h2><span class="muted">最近內容更新 ${esc(new Date(manifest.updatedAt || manifest.checkedAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }))}（台北）</span></div>${table(['來源', '原始頻率', '資料日', '此版內容首次取得（台北）', '筆數', '狀態'], manifest.sources.map(s => tr([`<a class="text-link" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>${s.error ? '<small>來源暫時異常，等待下一次排程重試</small>' : ''}`, s.frequency === 'weekly' ? '每週 · 日排程檢查' : '每日盤後', esc(s.date || '—'), esc(taipeiTime(s.fetchedAt)), fmt(s.count), `<span class="${s.status === 'ok' ? 'status-ok' : 'status-bad'}">${{ ok: '取得成功', retained: '更新失敗・保留舊值', unavailable: '暫無資料' }[s.status] || esc(s.status)}</span>`])))}<p class="note">資料日期取自來源；更新時間不會代替資料日期。每日預定多次檢查官方來源（可能延遲或漏跑），行情內容未變時保留原資料日與首次取得時間；實際檢查另外留下紀錄。來源失敗會保留最後成功資料並在網站與工作流程標示。台灣日資料超過 4 個交易日才提醒，依證交所年度日曆與已核實臨時休市公告排除週末、例假及停市；美國日資料仍採 4 個日曆天、CFTC 週報採 14 個日曆天，不套用台灣假日。</p></section>
  <section class="panel source-list"><h2>資料口徑與使用說明</h2><p>期貨、選擇權來源：<a href="https://openapi.taifex.com.tw/" target="_blank" rel="noopener noreferrer">臺灣期貨交易所</a>。權證來源：<a href="https://openapi.twse.com.tw/" target="_blank" rel="noopener noreferrer">臺灣證券交易所</a>、<a href="https://www.tpex.org.tw/openapi/" target="_blank" rel="noopener noreferrer">證券櫃檯買賣中心</a>。美國來源：<a href="https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm" target="_blank" rel="noopener noreferrer">CFTC COT</a>、<a href="https://www.cboe.com/markets/us/options/market-statistics/daily" target="_blank" rel="noopener noreferrer">Cboe 每日統計</a>、<a href="https://www.cboe.com/markets/us/futures/market-statistics/settlement/futures/daily" target="_blank" rel="noopener noreferrer">CFE 結算價</a>。本站為資料整理與計算結果。</p><p>法人歷史從本站啟用後累積最近 60 個資料日，P/C 比另含官方本次提供的歷史。一般交易時段的未平倉不與夜盤加總；前十大、前五大與特定法人數字也不可相加。</p><p>期貨商交易量反映交易通路的活躍度，無法據此推定多空方向。選擇權買權、賣權均有買賣雙方；本站不把賣權買方淨部位標成多單。</p><p>CFTC 通常美東週五 15:30 公布截至週二的部位，假期可能延後。金融 TFF 與商品 Disaggregated 分類不同；期權合併採期貨等值口數，不是選擇權單獨持倉。Cboe P/C 比以倍數呈現，台灣 P/C 比以百分比呈現；各自保留口徑。</p><p>行情與籌碼均非即時。權證可能無成交或提前停止交易，篩選結果不構成交易建議。</p></section>`;
}

function bind(kind) {
  const rerender = () => render();
  if (kind === 'option-history') { optionHistory.bind(rerender); return; }
  if (kind === 'warrant-report') { warrantJournal.bind(rerender); return; }
  if (kind === 'warrant-signal-backtest') { signalBacktest.bind(rerender); return; }
  if (kind === 'warrant-relationship') { warrantRelationship.bind(rerender); return; }
  if (['warrant-volume-report','position-report'].includes(kind)) { dailyReports.bind(kind,rerender); return; }
  if (kind === 'market-history') { marketHistory.bind(rerender); return; }
  if (kind === 'derivative-report') { derivativeReports.bind(rerender); return; }
  if (kind === 'series-report') { seriesReports.bind(rerender); return; }
  if (kind === 'stock-institutional') { stockInstitutional.bind(rerender); return; }
  if (kind === 'market-completion') { marketCompletion.bind(rerender); return; }
  if (kind === 'stock-options') { stockOptions.bind(rerender); return; }
  if (kind === 'warrant-directory') { directory.bind(rerender); return; }
  if (kind === 'daily-watch') { dailyWatch.bind(rerender); return; }
  if (kind === 'warrant-daily') { warrantDaily.bind(rerender); return; }
  if (kind === 'warrant-lab') { warrantLab.bind(rerender); return; }
  if (kind === 'warrant-focus') { focusWatch.bind(rerender); return; }
  if (kind === 'warrant-spreads') { spreadWatch.bind(rerender); return; }
  if (kind === 'warrant-branches') { branches.bind(rerender); return; }
  if (kind.startsWith('us-')) { us.bind(rerender, kind === 'us-options'); return; }
  for (const [id, key] of [['inst-contract', kind + 'Inst'], ['inst-date', kind + 'Date'], ['large-contract', kind + 'Large'], ['large-month', kind + 'Month'], ['fcm-contract', kind + 'Fcm'], ['quote-contract', kind + 'Quote'], ['option-expiry', 'optionExpiry']]) {
    const el = $('#' + id);
    if (el) el.addEventListener('change', () => { state[key] = el.value; state.quotePage = 0; rerender(); });
  }
  document.querySelectorAll('[data-quote-page]').forEach(el => el.addEventListener('click', () => { state.quotePage += Number(el.dataset.quotePage); rerender(); }));
  if (kind !== 'warrants' || !$('#w-apply')) return;
  if(compareRows.length){
    const currentRows=compareRows;
    const u=currentRows[0].underlying;
    comparePanel(currentRows,table,tr);
    load('warrant-liquidity').then(index=>{
      if(index.items?.some(x=>x.code===u))return load('warrant-liquidity/stocks/'+u);
    }).then(doc=>{
      if(doc&&compareRows===currentRows&&$('#compare'))comparePanel(currentRows,table,tr,doc.rows);
    }).catch(()=>{ /* Leave missing quotes blank. */ });
  }
  const apply = () => {
    state.warrant = { underlying: state.warrant.underlying, style: $('#w-style').value, search: $('#w-search').value, market: $('#w-market').value, cp: $('#w-cp').value, minVolume: $('#w-volume').value,
      minDays: $('#w-days').value, maxPrice: $('#w-price').value, sort: $('#w-sort').value, active: $('#w-active').checked };
    state.page = 0; rerender();
  };
  const selectUnderlying = () => {
    const code = resolveWarrantUnderlying(warrantChoices, $('#w-underlying').value);
    if (!code) {
      $('#w-underlying-error').textContent = '在官方權證清單中找不到唯一標的，請輸入完整代碼／名稱，或從建議清單選擇。';
      $('#w-underlying').setAttribute('aria-invalid', 'true'); return;
    }
    state.warrant = { underlying: code, active: false, minVolume: '', sort: 'expiry' }; state.page = 0;
    const next = `#warrants?underlying=${encodeURIComponent(code)}`;
    if (location.hash !== next) location.hash = next; else rerender();
  };
  $('#w-underlying-apply').addEventListener('click', selectUnderlying);
  $('#w-underlying').addEventListener('keydown', e => { if (e.key === 'Enter') selectUnderlying(); });
  $('#w-all-market').addEventListener('click', () => {
    state.warrant = { active: true, minVolume: '', sort: 'volume' }; state.page = 0;
    if (location.hash !== '#warrants?all=1') location.hash = '#warrants?all=1'; else rerender();
  });
  $('#w-apply').addEventListener('click', apply);
  $('#w-search').addEventListener('keydown', event => { if (event.key === 'Enter') apply(); });
  for (const id of ['w-market', 'w-cp', 'w-style', 'w-sort', 'w-active']) $('#' + id).addEventListener('change', apply);
  $('#w-reset').addEventListener('click', () => { state.warrant = { underlying: state.warrant.underlying, active: !state.warrant.underlying, minVolume: '', sort: state.warrant.underlying ? 'expiry' : 'volume' }; state.page = 0; rerender(); });
  document.querySelectorAll('[data-w-page]').forEach(el => el.addEventListener('click', () => { state.page += Number(el.dataset.wPage); rerender(); }));
  $('#w-export').addEventListener('click', () => {
    const fields = [['code', '權證代號'], ['name', '名稱'], ['market', '市場'], ['cp', '權別'], ['underlying', '標的代號'], ['underlyingName', '標的名稱'], ['price', '收盤價'], ['priceStatus', '價格狀態'], ['volume', '成交量（張）'], ['value', '成交金額（元）'], ['strike', '履約價'], ['ratio', '行使比例'], ['exerciseStyle', '履約方式'], ['expiry', '到期日／履約截止日'], ['lastTrade', '最後交易日'], ['date', '行情資料日'], ['termsDate', '條款資料日']];
    fields.push(['scope','範圍'],['filters','篩選條件'],['reportDays','行情日至到期（日曆天）']);
    const url = URL.createObjectURL(new Blob([toCSV(exportRows, fields)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `warrants-${exportRows[0]?.scope || "all"}-${exportRows[0]?.date || taipeiToday()}-${exportRows.length}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

async function render() {
  const token = ++generation;
  $('#content').setAttribute('aria-busy','true');
  let route = location.hash.slice(1).split('?')[0];
  if (!Object.hasOwn(pages, route)) route = 'overview';
  // Render navigation before the first data request. Preserve focus and open settings on refresh.
  $('#main').dataset.pageReady='true';
  const deck=document.querySelector('#market-deck');
  if(route!=='overview'&&deck)deck.remove();
  if(route==='overview'){
    if(!document.querySelector('.reading-start'))mountStart();
    if(!deck){
      const pending=document.createElement('div');
      pending.id='market-deck';pending.className='market-deck pending-deck';
      pending.setAttribute('aria-hidden','true');
      const row=document.createElement('div');row.className='metrics';
      for(let i=0;i<4;i++)row.append(document.createElement('div'));
      pending.append(row);
      ($('#main .reading-start')||$('#main .page-heading')).after(pending);
    }
  }else document.querySelector('.reading-start')?.remove();
  const [title, description] = pages[route];
  const focusId=document.activeElement?.id;
  document.title=title+'｜衍生視界';
  if(($('#content').dataset.route||'').split('?')[0]!==route)$('#content').innerHTML=empty('載入'+title+'…');
  $('#page-title').innerHTML = `${title}<span>.</span>`;
  $('#page-description').textContent = description;
  $('#breadcrumb').textContent = title;
  document.querySelector('.topbar .tag').textContent = '檢查紀錄';
  document.querySelectorAll('[data-nav]').forEach(a => { a.classList.toggle('active', a.dataset.nav === route); if (a.dataset.nav === route) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  try {
    if (!manifest) {
      const first=load('manifest');
      // These immutable files are also awaited by overview(). Share the same verified requests.
      if(route==='overview'&&build){
        for(const name of ['trading-calendar','overview-data','pcr','stock-warrant-coverage','check-market','check-branches']){
          void load(name).catch(()=>null);
        }
      }
      const snapshot=await first;
      if(token!==generation)return;
      manifest=snapshot;
    }
    try { setTradingCalendar(await load('trading-calendar')); }
    catch {
      try { const response = await fetch('automation/derivatives/taiwan-calendar.json', {cache:'no-cache'}); if (!response.ok) throw Error('CALENDAR_UNAVAILABLE'); setTradingCalendar(await response.json()); }
      catch { setTradingCalendar(null); }
    }
    if(token!==generation)return;
    const scope = route.startsWith('us-') ? manifest.sources.filter(s => s.region === 'US') : ['futures', 'options', 'option-history', 'stock-options', 'market-completion', 'warrant-report', 'warrant-relationship', 'warrant-signal-backtest', 'warrant-volume-report', 'position-report', 'series-report', 'warrants', 'warrant-directory', 'warrant-branches', 'daily-watch', 'warrant-daily', 'warrant-focus', 'warrant-spreads', 'warrant-lab'].includes(route) ? manifest.sources.filter(s => s.region !== 'US') : manifest.sources;
    const old = scope.filter(s => isStaleSource(s));
    const calendarUnknown = scope.some(s => s.region === 'TW' && s.date && taiwanTradingAge(s.date) === null);
    const calendarNotice = calendarUnknown ? '交易日曆未驗證或年份未涵蓋，無法判斷台灣資料新鮮度。' : manifest.calendarStatus?.status === 'retained' ? '交易日曆更新失敗，使用上次核實版本。' : '';
    const failed = scope.filter(s => s.status !== 'ok');
    $('#notice').classList.toggle('warning', !!(failed.length || old.length || calendarNotice));
    $('#notice').innerHTML = failed.length || old.length || calendarNotice ? `${calendarNotice}${failed.length ? `${failed.length} 個來源更新異常。` : ''}${old.length ? `${old.length} 個來源資料較舊（台灣資料超過 4 個交易日／美國日資料超過 4 個日曆天／週報超過 14 個日曆天）。` : ''} 已保留最近成功值。<a href="#sources">查看資料狀態</a>` : `官方資料已載入。日資料與 CFTC 週報依原始頻率呈現；各表分別標示資料日期。`;
    if (route === 'warrant-branches') { const check = await load('check-branches').catch(() => null); if (token !== generation) return; $('#notice').textContent = `${calendarNotice}富邦證券公開排行／嘉實資訊 · 非全部分點 · 最近檢查（台北）：${checkLabel(check)}`; $('#notice').classList.toggle('warning', !!calendarNotice); }
    $('#page-region').textContent = route.startsWith('us-') ? 'UNITED STATES DERIVATIVES' : ['futures', 'options', 'option-history', 'stock-options', 'market-completion', 'warrant-report', 'warrant-relationship', 'warrant-signal-backtest', 'warrant-volume-report', 'position-report', 'series-report', 'warrants', 'warrant-directory', 'warrant-branches', 'daily-watch', 'warrant-daily', 'warrant-focus', 'warrant-spreads', 'warrant-lab'].includes(route) ? 'TAIWAN DERIVATIVES' : 'TAIWAN + UNITED STATES';
    const html = route === 'market-completion' ? await marketCompletion.page() : route === 'market-history' ? await marketHistory.page() : route === 'derivative-report' ? await derivativeReports.page() : route === 'stock-institutional' ? await stockInstitutional.page() : route === 'option-history' ? await optionHistory.page() : route === 'warrant-signal-backtest' ? await signalBacktest.page() : route === 'warrant-relationship' ? await warrantRelationship.page() : route === 'warrant-report' ? await warrantJournal.page() : route === 'quality' ? governancePage(...await Promise.all([load('data-quality').catch(() => null), load('warrant-spreads').catch(() => null)]), manifest.updatedAt || manifest.checkedAt) : ['warrant-volume-report','position-report'].includes(route) ? await dailyReports.page(route) : route === 'series-report' ? await seriesReports.page() : route === 'stock-options' ? await stockOptions.page() : route === 'overview' ? await overview() : ['futures', 'options'].includes(route) ? await positioning(route) : route === 'us-futures' ? await us.futures() : route === 'us-options' ? await us.options() : route === 'warrants' ? await warrants() : route === 'warrant-directory' ? await directory.page() : route === 'warrant-branches' ? await branches.page() : route === 'warrant-lab' ? await warrantLab.page() : route === 'warrant-focus' ? await focusWatch.page() : route === 'warrant-daily' ? await warrantDaily.page() : route === 'daily-watch' ? await dailyWatch.page() : route === 'warrant-spreads' ? await spreadWatch.page() : await sources();
    const showHealth=['overview','sources','quality'].includes(route);
    const showScope=['warrant-branches','warrant-directory','warrant-report','sources'].includes(route);
    const homeLoad=(name)=>route==='overview'&&build&&name==='check-series-reports'?load('overview-data').then(o=>o.receipt):load(name);
    const [health,summary,stats]=await Promise.all([
      showHealth ? pipelineHealth({load:homeLoad,table,tr}) : '',
      showHealth ? load(build?'overview-data':'market-history').then(v=>healthSummary(homeLoad,manifest,v.historyStatus||v.status,v)).catch(()=>healthSummary(homeLoad,manifest)) : '',
      showScope ? Promise.all(['warrant-branches','stock-warrant-coverage'].map(k=>load(k).catch(()=>null))).then(r=>coverageStats(...r)) : null
    ]);
    if (token !== generation) return;
    const freshness=['overview','sources'].includes(route)?await freshnessPanel({load,table,tr}):'';
    if(token!==generation)return;
    const scopeInfo=showScope?coverageBox(stats):'';
    const details=freshness+health;
    const extra=route==='overview'?'<details><summary>檢查紀錄與排程明細</summary>'+details+'</details>':details;
    const catalog=route==='warrants'&&build?await load('catalog-review'):null;
    if(token!==generation)return;
    const rights=route==='sources'&&build?rightsPanel(await load('source-register'),table,tr):'';
    if(token!==generation)return;
    const review=catalog?catalogReview(catalog,table,tr):'';
    let study='';
    if(route==='quality'&&build){
      const reg=await load('study-register');
      if(token!==generation)return;
      const aligned=reg.dates.filter(row=>row.asOf).length;
      study='<section class="panel"><h2>歷史樣本與試驗參數</h2><p>法人研究的 '+fmt(reg.dates.length)+' 個交易日中，'+fmt(aligned)+' 日有同日標的名錄雜湊。未核實日期可能含存活偏差，不能據此還原當日全部上市、下市與停牌狀態。</p>'+
        '<details><summary>逐日核對名錄日期及來源</summary>'+table(['交易日','名錄日','已收錄列','同日證據','名錄雜湊'],reg.dates.map(r=>tr([esc(r.date),esc((r.archiveMatches?r.archivedDate:r.sourceDate)||'—'),fmt(r.rows),r.asOf?'日期一致':'當日名錄未核實',esc(r.hash||'—')])))+'</details>'+
        '<h3>公開試驗候選 · '+esc(reg.version)+'</h3><p>啟用 '+esc(reg.activated||'尚未記錄')+' · 候選 '+fmt(reg.rules.strategies.length)+' 組 · 已記錄評審 '+fmt(reg.reviewCount)+' 次。這份清冊僅涵蓋現有版本，無法證明過往試驗均已登錄或保留未查看測試期。</p>'+
        table(['候選','規則代號','使用狀態'],reg.rules.strategies.map(s=>tr([esc(s.name),esc(s.id),s.id===reg.current?'目前採用':'平行觀察'])))+
        '<p><a href="data/derivatives/study-register.json" download>下載規則、雜湊、評審紀錄及名錄日期</a></p></section>';
    }
    $('#content').innerHTML=summary+rights+reportMenu(route)+scopeInfo+html+study+review+extra;
    if(route==='options'||route==='us-options') {
      const values=await load(route==='options'?'pcr':'us-options');
      if(token!==generation)return;
      const item=route==='options'?values.rows[0]:values.rows.find(r=>r.contract===state.usOption);
      if(item)$('#content').insertAdjacentHTML('afterbegin',ratioPanel(values,item,table,tr));
    }
    if(route==='overview'&&!old.length&&!failed.length&&!calendarUnknown)$('#notice').textContent='';
    if(route==='overview'){
      const recent=$('#content .split');
      if(recent){
        let saved=[];
        try {saved=JSON.parse(localStorage.getItem('derivatives-daily-watch')||'[]');}catch{}
        if(Array.isArray(saved)){
          const pins=saved.filter(v=>typeof v==='string'&&/^\d{5}[A-Z0-9]$/.test(v)).slice(0,20);
          if(pins.length)recent.insertAdjacentHTML('beforebegin','<div class="watch-pins home-watch">我的自選　'+pins.map(v=>'<a class="tag" href="#daily-watch?code='+v+'">'+v+'</a>').join('')+'</div>');
        }
      }
    }
    if(route==='overview'){
      // Keep the primary indicators ahead of optional study controls on every screen.
      const front=document.querySelector('#market-deck')||document.createElement('div');
      front.id='market-deck';front.className='market-deck';
      const cards=$('#content .metrics'),split=$('#content .split');
      if(cards&&split){
        const pins=$('#content .home-watch');
        front.removeAttribute('aria-hidden');
        const warning=$('#notice.warning');
        const alert=warning?.textContent.trim()?document.createElement('p'):null;
        if(alert){alert.className='notice warning';alert.textContent=warning.textContent}
        front.replaceChildren(...(alert?[alert]:[]),cards,...(pins?[pins]:[]),split);
        const anchor=$('#main .reading-start')||$('#main .page-heading');
        anchor.after(front);
      }else front.remove();
    }
    if(route==='sources'){
      const cal=manifest.calendarStatus;
      if(cal)$('#notice').append(' 日曆版本 '+(cal.version||'舊版未附版本碼')+' · '+(cal.stage||'')+' '+(cal.detail||cal.failureType||''));
    }
    if(route==='sources'&&build)$('#notice').append(' · 資料版本 '+build.revision);
    wireDownloads($('#content'));
    syncNavigation(route);
    if(stats)$('#content').dataset.scope=JSON.stringify({date:stats.date,all:stats.all,stocks:stats.stocks,market:stats.market,volume:stats.volume});
    else delete $('#content').dataset.scope;
    bind(route);
    const dateInput=document.querySelector('#dw-day,#si-day,#wb-day');
    const query=new URLSearchParams(location.hash.split('?')[1]);
    const asked=query.get('date');
    const actual=dateInput?.value||(route==='warrant-daily'||route==='warrants'?manifest.sources.find(x=>x.id==='twse-warrants')?.date:null);
    if(asked&&/^\d{4}-\d\d-\d\d$/.test(asked)&&((actual&&asked!==actual)||(query.has('edition')&&query.get('edition')!==build?.revision))){
      const note=document.createElement('p');note.className='notice warning';note.setAttribute('role','status');
      note.textContent=globalThis.insightLanguage?.lang==='en'?
        'Check date and edition. Requested '+asked+' · available '+(actual||'—')+' · '+(build?.revision||'—'):
        '請核對日期與版本。查詢 '+asked+' · 可用 '+(actual||'—')+' · '+(build?.revision||'—');
      (document.querySelector('#market-deck')||$('#content')).prepend(note);
    }
    addReview(route,load);
    void mountResearchDay($('#content'),route,load,build?.revision||'local');
    compactMobile($('#content'),route);
    if(focusId)document.getElementById(focusId)?.focus({preventScroll:true});
    $('#content').dataset.route=location.hash.slice(1)||'overview';
    $('#content').dataset.render=String(token);
    $('#content').setAttribute('aria-busy','false');
  } catch (error) {
    if (token !== generation) return;
    $('#content').innerHTML = empty('資料暫時無法載入，請點選「重新載入已發布資料」重試。');
    document.querySelector('#market-deck')?.remove();
    $('#notice').textContent = '連線或資料檔暫時異常；沒有以示範行情替代。';
    $('#notice').classList.add('warning');
    document.getElementById('review-desk')?.remove();
    const diagnostic=document.createElement('button');
    diagnostic.textContent='複製問題資訊';
    const report=JSON.stringify({page:route,version:build?.revision||manifest?.updatedAt||'未知',category:error.name,time:new Date().toISOString()});
    diagnostic.onclick=async()=>{
      try{await navigator.clipboard.writeText(report);diagnostic.textContent='已複製，不含帳戶及查詢內容';}
      catch{diagnostic.replaceWith(document.createTextNode(report));}
    };
    const review=document.createElement('details');
    const summary=document.createElement('summary');
    summary.textContent=globalThis.insightLanguage?.lang==='en'?'Review public diagnostic':'檢視公開診斷資訊';
    const details=document.createElement('pre');details.textContent=report;
    const link=document.createElement('a');
    link.href='https://github.com/liaontu/derivatives-analysis/issues/new?body='+encodeURIComponent(report);
    link.textContent=globalThis.insightLanguage?.lang==='en'?'Review issue on GitHub':'到 GitHub 檢視回報草稿';
    link.target='_blank';link.rel='noreferrer';
    review.append(summary,details,link);$('#content').append(diagnostic,review);
    console.error(error);
    $('#content').setAttribute('aria-busy','false');
  }
}
// Persist only a public observation date. Never serialize account or form data.
document.addEventListener('change',event=>{
 if(!['dw-day','si-day','wb-day'].includes(event.target.id)||!/^\d{4}-\d\d-\d\d$/.test(event.target.value))return;
 const [route,raw]=location.hash.split('?');
 const query=new URLSearchParams(raw);
 query.set('date',event.target.value);
 if(build)query.set('edition',build.revision);
 history.replaceState(history.state,'',route+'?'+query);
},true);
installSearch(load);
$('.skip').addEventListener('click', event => { event.preventDefault(); $('#main').focus(); $('#main').scrollIntoView(); });
window.addEventListener('hashchange', () => { state.quotePage = 0; window.scrollTo(0, 0); render(); document.getElementById("main")?.focus({preventScroll:true}); });
$('#refresh').addEventListener('click', async () => { if(build){location.reload();return;} $('#refresh').disabled = true; cache.clear(); manifest = null; state.futuresDate = undefined; state.optionsDate = undefined; delete state['cot-futuresDate']; delete state['cot-combinedDate']; await render(); $('#refresh').disabled = false; });
render();

function mountStart(){
 const root=document.querySelector('#main'),heading=root?.querySelector('.page-heading');
 if(heading&&(!location.hash||location.hash.split('?')[0]==='#overview'))readingGuide(root,'insight',globalThis.insightLanguage?.lang||document.documentElement.lang,heading);
}
window.addEventListener('insight-language',mountStart);

// The return path stores a task name only. No searches, ticker symbols or notes.
function shortcutIcon(id){
 const shortcutIcons={
 heat:'M4 19V9m8 10V4m8 15v-7M2 21h20',reports:'M5 3h10l4 4v14H5z M9 11h6M9 15h5M14 3v5h5',mine:'m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
 watch:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6',options:'M3 3v18h18M6 15l5-5 3 3 7-8',trial:'M5 2h14v20H5zM8 6h8M9 11h.1m3 0h.1m3 0h.1M9 15h.1m3 0h.1m3 0v3M9 18h.1m3 0h.1'
};
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','rs-icon');
 const path=document.createElementNS(svg.namespaceURI,'path');
 path.setAttribute('d',shortcutIcons[id]);svg.append(path);return svg;
}
function readingGuide(host,site,locale,anchor){
 const f=site==='flow',local=f?'flowscope-workspace-v2-reading':'insight-lab-v2-reading',t=(zh,en)=>locale==='en'?en:zh;
 host.querySelector('.reading-start')?.remove();
 const el=(s,v)=>{const b=document.createElement(s);if(v!=null)b.textContent=v;return b};
 const box=el('section');box.className='reading-start';box.setAttribute('aria-label',t('研究捷徑','Research shortcuts'));box.setAttribute('translate','no');
 const row=el('div'),copy=el('div'),tools=el('div');row.className='rs-line';tools.className='rs-links';
 const title=el('strong'),status=el('small');status.setAttribute('role','status');
 const entries=f?[
 ['heat',t('比較產業','Compare sectors'),'[data-sector-history]'],
 ['reports',t('讀日報','Daily report'),'#reports'],
 ['mine',t('看自選','Watchlist'),'.close-more']
 ]:[
 ['watch',t('查權證','Warrants'),'#daily-watch'],
 ['options',t('看選擇權','Options'),'#options'],
 ['trial',t('試算損益','P/L simulator'),'study']
 ];
 let prefs={};
 try{const stored=JSON.parse(localStorage.getItem(local));if(stored&&typeof stored==='object')prefs=stored}catch{}
 const update=()=>{try{localStorage.setItem(local,JSON.stringify({last:prefs.last,large:prefs.large===true,contrast:prefs.contrast===true,remember:prefs.remember===true}));return true}catch{status.textContent=t('此瀏覽器未儲存偏好。','Preferences could not be saved.');return false}};
 const choose=entries.find(([id])=>prefs.remember===true&&id===prefs.last);
 const label=()=>{title.textContent=t('研究捷徑','Research shortcuts');status.textContent=f?t('先看資料日，再比較資金流向。','Check dates before comparing flows.'):t('盤後資料，不同市場更新時間不同。','End-of-day figures. Markets update separately.')};
 label();
 const option=el('details'),summary=el('summary',t('閱讀設定','Reading settings'));
 const desc=el('p',f?t('負數代表賣超。賣超從 100 變成 20 仍是賣超。比較產業時，請確認兩期都有相同的股票。','A fall in net selling from 100 to 20 is still net selling. Compare the same stocks in both periods.'):t('先比對報價日、排行日與到期日。結算價不保證可以成交。試算使用虛構條件，輸入成本後再看損益。','Check quote, ranking and expiry dates. A settlement value is not an executable price. Try the illustrative model with costs.'));
 option.append(summary,desc);
 const settings=el('div');settings.className='rs-settings';
 const remember=el('input');remember.type='checkbox';remember.checked=prefs.remember===true;
 const rememberLabel=el('label',t('在這台裝置記住上次功能','Remember my last tool on this device'));rememberLabel.prepend(remember);
 remember.onchange=()=>{prefs.remember=remember.checked;if(!remember.checked){delete prefs.last;label();tools.querySelectorAll('[data-resume]').forEach(a=>a.removeAttribute('data-resume'))}update()};
 const setFlags=()=>{for(const name of ['large','contrast'])document.documentElement.classList.toggle('rs-'+name,prefs[name]===true)};
 setFlags();
 for(const [name,caption] of [['large',t('放大文字','Larger text')],['contrast',t('加強對比','Higher contrast')]]){
  const label=el('label',caption),check=el('input');check.type='checkbox';check.checked=prefs[name]===true;label.prepend(check);settings.append(label);
  check.onchange=()=>{prefs[name]=check.checked;setFlags();update()};
 }
 const clear=el('button',t('清除偏好','Reset settings'));clear.type='button';
 clear.onclick=()=>{try{localStorage.removeItem(local)}catch{}prefs={};setFlags();settings.querySelectorAll('input').forEach(n=>n.checked=false);tools.querySelectorAll('[data-resume]').forEach(a=>a.removeAttribute('data-resume'));label();status.textContent=t('已清除閱讀設定。','Reading preferences cleared.')};
 settings.append(rememberLabel,clear);
 option.append(settings);
 const note=el('p',f?t('本版新增樣本對照、兩日自選與離線書籤。日期待查時請只作歷史閱讀。','New cohort comparison, date pairs and an offline bookmark. Treat unverified dates as history.'):t('本版新增歷史日期保護與試算還原檢查。資料待補時不作同日比較。','New historical date checks and safer scenario recovery. Incomplete feeds cannot support same-day comparisons.'));
 option.append(note);
 if(choose){title.textContent=t('接續上次研究','Continue your research');status.textContent=t('上次使用 ','Last tool · ')+choose[1]}
 for(const [id,name,target] of [...entries].sort((a,b)=>Number(b===choose)-Number(a===choose))){
  const a=el(target[0]==='#'?'a':'button',name);
  if(target[0]==='#')a.href=target;else a.type='button';
  if(choose?.[0]===id)a.dataset.resume='';
  a.onclick=()=>{
   if(remember.checked){prefs.last=id;update()}
   if(target[0]==='#')return;
   const section=target==='study'?document.querySelector('[data-study]')?.shadowRoot?.querySelector('details'):host.querySelector(target);
   if(!section){status.textContent=t('工具仍在準備，請稍後再試。','Still loading. Please retry shortly.');return}
   section.open=true;const head=section.querySelector('summary');head?.focus();head?.scrollIntoView({block:'center'});
   if(target==='study'){
    let tries=0;const interval=setInterval(()=>{
     if(!section.isConnected||!section.open||++tries>50){clearInterval(interval);return}
     const lab=section.querySelector('#risk-lab');if(lab){clearInterval(interval);lab.open=true;lab.querySelector('summary')?.focus();lab.scrollIntoView({block:'start'})}
    },80);
   }
  };
  a.prepend(shortcutIcon(id));tools.append(a);
 }
 copy.append(title,status);row.append(copy,tools);box.append(row,option);
 (host.querySelector('[data-reader-guide]')||anchor).after(box);
}
