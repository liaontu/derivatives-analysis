import {taiwanTradingAge} from './trading-calendar.mjs';
export {taiwanTradingAge, taiwanFreshnessMessage, setTradingCalendar} from './trading-calendar.mjs';
export const finite = x => typeof x === 'number' && Number.isFinite(x);
export const tradePrice = (price, volume) => finite(price) && price > 0 && finite(volume) && volume > 0 ? price : null;
export const priceStatus = (price, volume) => tradePrice(price, volume) !== null ? '有成交價' : volume === 0 ? '當日無成交價' : !finite(volume) ? '成交量缺漏，價格未確認' : '成交價缺漏';
export const taipeiTime = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '尚無紀錄';
export const fmt = (x, digits = 0) => finite(x) ? x.toLocaleString('zh-TW', { maximumFractionDigits: digits, signDisplay:'negative' }) : '—';
export const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const cpLabel = x => ({ C: '買權 Call', P: '賣權 Put' }[x] || '—');
export const warrantCp = x => ({ C: '認購', P: '認售' }[x] || '其他');
export const warrantStyle = value => ({ E: '歐式', EUROPEAN: '歐式', '歐式': '歐式', A: '美式', AMERICAN: '美式', '美式': '美式' }[String(value || '').trim().toUpperCase()] || '未提供／未識別');
export const warrantSortLabels = { volume: '成交量高至低', value: '成交金額高至低', expiry: '到期日近至遠', 'expiry-desc': '到期日遠至近', strike: '履約價低至高', 'strike-desc': '履約價高至低', price: '價格低至高' };
export function warrantUnderlyings(rows) {
  const choices = new Map();
  for (const r of rows) {
    if (!r.underlying) continue;
    const code = String(r.underlying).trim();
    if (!choices.has(code)) choices.set(code, { code, name: r.underlyingName || code });
  }
  return [...choices.values()].sort((a, b) => a.code.localeCompare(b.code)).map(r => ({ ...r, label: `${r.code} · ${r.name}` }));
}
export function resolveWarrantUnderlying(choices, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return null;
  const matches = choices.filter(r => [r.code, r.name, r.label, globalThis.insightLanguage?.alias(r.name)||'', globalThis.insightLanguage?.text(r.label)||''].some(v => v.toLowerCase() === q));
  return matches.length === 1 ? matches[0].code : null;
}
export function filterUSMarkets(rows, query = '') {
  const q = query.trim().toLowerCase();
  return rows.filter(r => !q || `${r.contract} ${r.name}`.toLowerCase().includes(q)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
export function cotTrend(history, contract, category) {
  return history.map(d => ({ date: d.date, value: d.rows.find(r => r.contract === contract)?.categories.find(r => r.category === category)?.net }));
}
export function isStaleSource(source, today = taipeiToday()) {
  if (source.region === 'TW' && source.frequency !== 'weekly') {
    const age = taiwanTradingAge(source.date, today);
    return age !== null && (age < 0 || age > (source.staleAfterTradingDays ?? 4));
  }
  return !!source.date && daysUntil(source.date, today) < -(source.staleAfterDays ?? (source.frequency === 'weekly' ? 14 : 4));
}
export function taipeiToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function daysUntil(day, today = taipeiToday()) {
  if (![day,today].every(d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d)))return null;
  return Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
}
export function filterWarrants(rows, filters, today = taipeiToday()) {
  const query = (filters.search || '').trim().toLowerCase();
  return rows.map(r => ({...r, price: tradePrice(r.price, r.volume)})).filter(r => {
    const days = daysUntil(r.expiry, today), last = daysUntil(r.lastTrade, today);
    if (filters.active !== false && ((days !== null && days < 0) || (last !== null && last < 0))) return false;
    if (filters.underlying && String(r.underlying) !== filters.underlying) return false;
    if (query && ![r.code, r.name, r.underlying, r.underlyingName, globalThis.insightLanguage?.alias(r.name), globalThis.insightLanguage?.alias(r.underlyingName)].join(' ').toLowerCase().includes(query)) return false;
    if (filters.market && r.market !== filters.market || filters.cp && r.cp !== filters.cp) return false;
    if (filters.style && warrantStyle(r.style) !== (filters.style === 'unknown' ? '未提供／未識別' : filters.style)) return false;
    if (Number(filters.minVolume) > 0 && (!finite(r.volume) || r.volume < Number(filters.minVolume))) return false;
    if (Number(filters.minDays) > 0 && (days === null || days < Number(filters.minDays))) return false;
    if (filters.maxPrice !== '' && filters.maxPrice != null && Number(filters.maxPrice) >= 0 && (!finite(r.price) || r.price > Number(filters.maxPrice))) return false;
    return true;
  }).sort((a, b) => {
    const requested = Object.hasOwn(warrantSortLabels, filters.sort) ? filters.sort : 'volume';
    const key = requested.replace(/-desc$/, ''), asc = ['expiry', 'strike', 'price'].includes(requested);
    const av = key === 'expiry' ? daysUntil(a.expiry, today) : a[key];
    const bv = key === 'expiry' ? daysUntil(b.expiry, today) : b[key];
    const tie = String(a.code).localeCompare(String(b.code));
    if (!finite(av)) return !finite(bv) ? tie : 1;
    if (!finite(bv)) return -1;
    return (av - bv) * (asc ? 1 : -1) || tie;
  });
}
export function oiDistribution(rows, contract, month, session = '一般') {
  const groups = new Map();
  for (const r of rows) {
    if (r.contract !== contract || r.month !== month || r.session !== session || !finite(r.strike) || !['C', 'P'].includes(r.cp)) continue;
    const group = groups.get(r.strike) || { strike: r.strike, C: null, P: null };
    group[r.cp] = finite(r.oi) ? r.oi : null;
    groups.set(r.strike, group);
  }
  return [...groups.values()].sort((a, b) => a.strike - b.strike);
}
export function previousOi(history, current, row) {
  const prev = [...history].filter(d => d.date < current).sort((a, b) => b.date.localeCompare(a.date))[0];
  const item = prev?.rows.find(r => r.contract === row.contract && r.investor === row.investor && r.cp === row.cp);
  return { date: prev?.date, change: finite(row.netOi) && finite(item?.netOi) ? row.netOi - item.netOi : null };
}
export function toCSV(rows, fields) {
  const cell = v => '"' + String(globalThis.insightLanguage?.text(v) ?? v ?? '').replace(/^[=+@\t\r]/, c => "'" + c).replace(/"/g, '""') + '"';
  return '\uFEFF' + [fields.map(f => cell(f[1])).join(','), ...rows.map(r => fields.map(f => cell(r[f[0]])).join(','))].join('\r\n');
}
// Each chart is drawn at three widths and the stylesheet shows whichever fits its container, so axis labels stay readable on phones and in two-column layouts.
export const chartSizes = [{ cls: 'chart-l', width: 700, font: 11 }, { cls: 'chart-m', width: 520, font: 12.5 }, { cls: 'chart-s', width: 340, font: 12.5 }];
// Room for right-aligned axis labels: about 0.6em per character plus padding.
export const chartGutter = (labels, font, floor = 30) => Math.max(floor, Math.ceil(Math.max(0, ...labels.map(s => String(s).length)) * font * .6 + 10));
export const chartFrames = draw => `<div class="chart">${chartSizes.map(draw).join('')}</div>`;

// Preserve the original identifiers in data and orders while accepting the displayed name.
export function matchesName(value,query,exact=false) {
  const needle=String(query??'').trim().toLowerCase();
  if(!needle)return !exact;
  const includes=word=>exact?word.toLowerCase()===needle:word.toLowerCase().includes(needle);
  return includes(String(value??'')) || includes(globalThis.insightLanguage?.alias(value)||'');
}
