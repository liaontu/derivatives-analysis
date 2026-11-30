import {practiceMarket, openLedger} from './account.mjs';
import {fetchDaily} from './daily.mjs';
import {cancelOrder, summary} from './engine/engine.js';
import {sumMoney} from './engine/money.js';

const $ = id => document.getElementById(id);
const fmt = value => value.toLocaleString('zh-TW', {maximumFractionDigits: 2});
const signed = value => (value > 0 ? '+' : '') + fmt(value);
const names = {overview: '帳戶總覽', trade: '下單', records: '委託紀錄'};
const states = {pending: '待成交', filled: '已成交', cancelled: '已取消', expired: '已到期', rejected: '已拒絕'};
const quantityUnit = inst => inst.class === 'warrants' ? '張' : '口';
const priceUnit = inst => inst.class === 'warrants' ? '元' : '點';
const localReplay = location.protocol === 'file:' || Boolean($('embedded-history')) ||
  (['127.0.0.1','localhost'].includes(location.hostname) && /^\/(index\.html)?$/.test(location.pathname));
const daily = !localReplay && new URLSearchParams(location.search).get('mode') !== 'replay';
let market, ledger, record, rules, busy = false, online = false, refreshing;

function node(tag, text, className) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}
function notify(message, error = false) {
  $('status').textContent = message;
  $('status').className = error ? 'error' : '';
}
function navigate() {
  const key = location.hash.slice(1);
  const view = Object.hasOwn(names, key) ? key : 'overview';
  document.querySelector('h1').textContent = names[view];
  for (const name of Object.keys(names)) $(name).hidden = name !== view;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
function details(id, rows) {
  $(id).replaceChildren(...rows.map(([name, amount]) => {
    const pair = document.createElement('div');
    pair.append(node('dt', name), node('dd', amount));
    return pair;
  }));
}
function entry(name, description, value, extra) {
  const row = node('div', '', 'row'), left = node('div', ''), right = node('div', '', 'numbers');
  left.append(node('strong', name), node('small', description));
  right.append(node('strong', value));
  if (extra) right.append(node('small', extra));
  row.append(left, right);
  return row;
}
function renderQuote() {
  if (!record) return;
  const c = market.contracts.find(item => item.key === $('product').value);
  if (!c) { $('quote').textContent = '暫無可交易商品。'; return; }
  const row = market.snapshot(record.account.lastProcessed).classes[c.class].rows[c.key];
  $('quantity-label').textContent = quantityUnit(c) + '數';
  $('limit-label').textContent = '限價（' + priceUnit(c) + '）';
  if (c.class === 'warrants') {
    $('quote').textContent = '收盤價 NT$' + fmt(row.close) + '　每張 ' + fmt(c.units) + ' 單位　賣出以現有持倉為限';
    return;
  }
  $('quote').textContent = '結算價 ' + fmt(row.settle) + ' 點　每點 NT$' + fmt(c.shares) + '　' +
    (c.initialAmount ? '每口保證金 NT$' + fmt(c.initialAmount) : '買方支付權利金，賣出以現有持倉為限');
}
function render() {
  const a = record.account, s = summary(a);
  const lots = Object.values(a.lots);
  $('day').textContent = a.lastProcessed;
  $('equity').textContent = fmt(s.equity);
  $('pnl').textContent = signed(s.pnl);
  $('pnl').className = s.pnl > 0 ? 'gain' : s.pnl < 0 ? 'loss' : '';
  $('return').textContent = signed(s.pnlPct) + '%';
  $('available').textContent = fmt(s.availableCash);
  details('breakdown', [['已實現損益（費前）', signed(sumMoney(lots.map(l => l.realizedGross)))],
    ['未實現損益', signed(s.unrealized)], ['累計費稅', fmt(sumMoney(lots.map(l => l.fees)))]]);
  details('cash-details', [['帳面現金', fmt(s.cash)], ['持倉保證金', fmt(s.initialMargin)], ['委託預留', fmt(s.pendingCash)]]);
  const positions = Object.values(a.positions).filter(p => p.qty);
  $('positions').replaceChildren(...positions.map(p => entry(p.label, (p.qty > 0 ? '多方 ' : '空方 ') + Math.abs(p.qty) + ' ' + quantityUnit(p.instrument) + '　均價 ' + fmt(p.avgPrice),
    signed(p.unrealized), '未實現損益 · 評價 ' + fmt(p.markPrice))));
  if (!positions.length) $('positions').append(node('p', '目前沒有持倉。可從「下單」開始第一筆交易。', 'muted'));
  $('orders').replaceChildren(...[...a.orders].reverse().map(o => {
    const row = entry(o.label, o.createdAfter + ' 下單 · ' + (o.side === 'buy' ? '買進 ' : '賣出 ') + o.qty + ' ' + quantityUnit(o.instrument) + ' · ' + (o.type === 'limit' ? '限價 ' + fmt(o.limitPrice) : '市價'),
      states[o.status], o.fill ? o.fill.date + ' 成交 ' + fmt(o.fill.price) + ' ' + priceUnit(o.instrument) + ' · 費稅 ' + fmt(o.fill.fees) : o.reason || o.blockedReason);
    if (o.status === 'pending') {
      const button = node('button', '取消委託');
      button.disabled = busy || (daily && (!online || !market.canOrder()));
      button.addEventListener('click', () => tradeAction(a => { cancelOrder(a, o.id); return '已取消委託 ' + o.id; }));
      row.append(button);
    }
    return row;
  }));
  if (!a.orders.length) $('orders').append(node('p', '尚無委託。', 'muted'));
  const ended = !daily && !market.nextDate(a);
  $('fields').disabled = busy || ended || (daily && (!online || !market.canOrder()));
  $('advance').disabled = busy || ended;
  $('advance').textContent = daily ? '同步行情' : ended ? '本期已結束' : '下一交易日 →';
  $('restart').disabled = busy;
  if (daily) $('freshness').textContent = (online ? '最新已核對行情 ' : '離線或來源未能更新，顯示上次行情 ') + market.latest +
    '。' + (!online ? '連線後可同步並送出委託。' : market.canOrder() ? '下個可撮合交易日 ' + market.nextSession + '，台北時間 08:45 前可送單或取消。' : '等待交易所公布後續盤後日線，再開放下一個交易日的委託。');
  renderQuote();
}
async function change(operation, reset = false) {
  if (busy || !record) return;
  busy = true;
  render();
  let message;
  try {
    record = await ledger(record.version, account => {
      if (reset) account = market.newAccount();
      message = operation(account);
      return account;
    });
    notify(message);
  } catch (error) {
    notify(error.message, true);
    const saved = await ledger().catch(() => null);
    if (saved) record = saved;
  } finally {
    busy = false;
    render();
  }
}
function products() {
  const previous = $('product').value;
  $('product').replaceChildren(...market.contracts.map(c => new Option(c.name + ' · ' + (c.month || c.code), c.key)));
  if (market.contracts.some(c => c.key === previous)) $('product').value = previous;
}
async function refreshDaily() {
  if (refreshing) return refreshing;
  if (!rules || !ledger || busy) return false;
  refreshing = (async () => {
    busy = true;
    $('advance').disabled = true;
    if (record) render();
    try {
      const fetched = await fetchDaily(rules);
      let saved = await ledger(undefined, () => fetched.market.newAccount());
      if (saved.account.lastProcessed !== fetched.market.latest) {
        saved = await ledger(saved.version, a => { fetched.market.settle(a); return a; });
      }
      market = fetched.market; online = fetched.online; record = saved;
      products();
      return online;
    } catch (error) {
      online = false;
      notify(error.message, true);
      return false;
    } finally {
      busy = false;
      $('advance').disabled = false;
      if (record) render();
    }
  })();
  try { return await refreshing; } finally { refreshing = null; }
}
async function tradeAction(operation) {
  if (!daily) return change(operation);
  if (!record || busy) return;
  const seen = record.version;
  if (!(await refreshDaily())) return;
  if (seen !== record.version) { notify('行情或帳戶已更新，請確認後重新送出。'); return; }
  if (!market.canOrder()) { notify('已到下一個開盤時間，請等盤後行情發布。'); return; }
  return change(a => {
    if (!market.canOrder()) throw new Error('已到下一個開盤時間。');
    return operation(a);
  });
}
async function start() {
  const embedded = $('embedded-history');
  let data;
  if (embedded) data = JSON.parse(embedded.textContent);
  else {
    const result = await fetch('./history.json');
    if (!result.ok) throw new Error('行情載入失敗，請重新開啟 App。');
    data = await result.json();
  }
  ledger = await openLedger(daily ? 'daily' : 'replay');
  rules = {fees:data.fees, margin:data.margin, fill:{expire_after_days:5}};
  $('mode-label').textContent = daily ? '每日盤後行情' : '歷史行情回放';
  $('daily-rules').hidden = !daily;
  $('replay-rules').hidden = daily;
  $('switch-mode').hidden = localReplay;
  $('restart').hidden = daily;
  if (daily) {
    notify('');
    await refreshDaily();
    const foreground = () => { if (!document.hidden) refreshDaily(); };
    document.addEventListener('visibilitychange', foreground);
    addEventListener('online', foreground);
    addEventListener('offline', () => { online = false; if (record) render(); });
    setInterval(foreground, 60000);
    return;
  }
  $('switch-mode').href = './';
  $('switch-mode').textContent = '返回每日行情帳戶';
  market = practiceMarket(data);
  record = await ledger(undefined, () => market.newAccount());
  products();
  render();
  notify('');
}
$('product').addEventListener('change', renderQuote);
$('type').addEventListener('change', () => {
  const limit = $('type').value === 'limit';
  $('limit-field').hidden = !limit;
  $('limit').required = limit;
  $('limit').disabled = !limit;
});
$('ticket').addEventListener('submit', event => {
  event.preventDefault();
  const key = $('product').value;
  const spec = {side: $('side').value, qty: Number($('qty').value), type: $('type').value, limitPrice: $('limit').value};
  tradeAction(a => {
    const o = market.order(a, key, spec);
    return '已保存委託 ' + o.id + (daily ? '。等待 ' + market.nextSession + ' 的官方盤後資料撮合。' : '。按「下一交易日」檢查成交。');
  });
});
$('advance').addEventListener('click', () => daily ? refreshDaily().then(ok => { if (ok) notify('已核對每日行情至 ' + market.latest + '。'); }) : change(a => {
  const events = market.advance(a);
  const fills = events.filter(e => e.type === 'fill');
  return a.lastProcessed + ' 已結算。' + (fills.length ? fills.map(f => {
    const contract = market.contracts.find(c => c.key === f.key);
    return contract.name + ' ' + (f.side === 'buy' ? '買進 ' : '賣出 ') + f.qty + ' ' + quantityUnit(contract) + ' @ ' + fmt(f.price) + ' ' + priceUnit(contract);
  }).join('、') + '。' : '本日無成交。');
}));
$('restart').addEventListener('click', () => {
  if (confirm('重新開始會清除這個模擬帳戶的委託、持倉與損益，並恢復 100 萬元。確定重新開始？')) change(() => '已重新開始練習。', true);
});
addEventListener('hashchange', navigate);
navigate();
let installPrompt;
addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; $('install').hidden = false; });
$('install').addEventListener('click', async () => {
  if (!installPrompt) return;
  const prompt = installPrompt; installPrompt = null; $('install').hidden = true;
  await prompt.prompt();
});
if (location.protocol === 'file:') $('install-help').textContent = '此檔可直接練習交易。要安裝到主畫面，請開啟網頁版。';
else if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {
  $('install-help').textContent = '目前無法啟用離線安裝，仍可連線使用。';
});
start().catch(error => notify(error.message, true));
