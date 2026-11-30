import {practiceMarket, openLedger} from './account.mjs';
import {cancelOrder, summary} from './engine/engine.js';
import {sumMoney} from './engine/money.js';

const $ = id => document.getElementById(id);
const fmt = value => value.toLocaleString('zh-TW', {maximumFractionDigits: 2});
const signed = value => (value > 0 ? '+' : '') + fmt(value);
const names = {overview: '帳戶總覽', trade: '下單', records: '委託紀錄'};
const states = {pending: '待成交', filled: '已成交', cancelled: '已取消', expired: '已到期', rejected: '已拒絕'};
const quantityUnit = inst => inst.class === 'warrants' ? '張' : '口';
const priceUnit = inst => inst.class === 'warrants' ? '元' : '點';
let market, ledger, record, busy = false;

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
      button.addEventListener('click', () => change(a => { cancelOrder(a, o.id); return '已取消委託 ' + o.id; }));
      row.append(button);
    }
    return row;
  }));
  if (!a.orders.length) $('orders').append(node('p', '尚無委託。', 'muted'));
  const ended = !market.nextDate(a);
  $('fields').disabled = busy || ended;
  $('advance').disabled = busy || ended;
  $('advance').textContent = ended ? '本期已結束' : '下一交易日 →';
  $('restart').disabled = busy;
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
async function start() {
  const embedded = $('embedded-history');
  let data;
  if (embedded) data = JSON.parse(embedded.textContent);
  else {
    const result = await fetch('./history.json');
    if (!result.ok) throw new Error('行情載入失敗，請重新開啟 App。');
    data = await result.json();
  }
  market = practiceMarket(data);
  ledger = await openLedger();
  record = await ledger(undefined, () => market.newAccount());
  for (const c of market.contracts) $('product').add(new Option(c.name + ' · ' + (c.month || c.code), c.key));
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
  change(a => {
    const o = market.order(a, $('product').value, {side: $('side').value, qty: Number($('qty').value), type: $('type').value, limitPrice: $('limit').value});
    return '已保存委託 ' + o.id + '。按「下一交易日」檢查成交。';
  });
});
$('advance').addEventListener('click', () => change(a => {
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
