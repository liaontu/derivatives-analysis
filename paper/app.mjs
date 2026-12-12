const confirmAction = message => window.confirm(globalThis.insightLanguage?.text(message) ?? message);
import {practiceMarket, openLedger} from './account.mjs';
import {fetchDaily,replayJournal} from './daily.mjs';
import {cloudRequest, exportJournal} from './cloud.mjs';
import {archiveFile} from './warrants.mjs';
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
const cloud = daily && Boolean(document.querySelector('meta[name="paper-cloud"]'));
const independentAccount = cloud && document.querySelector('meta[name="paper-cloud"]')?.content === 'standalone';
let market, ledger, record, rules, busy = false, online = false, refreshing;
let cloudReady = false, polling = false;
let selectedWarrant = '', catalogDay = '', warrantItems = [], pageIndex = 0;

function syncState(ok) {
  cloudReady = ok;
  $('account-state').textContent = ok ? '私人雲端帳戶 · 已同步 ' + new Date().toLocaleTimeString('zh-TW', {hour12:false}) : '私人雲端帳戶 · 等待連線同步';
  if (independentAccount) {
    $('cloud-link').textContent = ok ? '登出' : '重新登入';
    $('cloud-link').href = ok ? '/logout' : '/login';
  }
}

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
function previewTicket(){
  const target=$('cost-preview');
  if (!target || !record || !market) return;
  if ($('fields').disabled) {target.textContent='目前暫停委託。';return;}
  const account=structuredClone(record.account);
  try {
    const order=market.order(account,$('product').value,{side:$('side').value,qty:Number($('qty').value),type:$('type').value,limitPrice:$('limit').value});
    const preview=order.preview;
    target.textContent=preview?'依 '+preview.date+' 行情試算 · 費稅 NT$'+fmt(preview.fees)+' · 預留 NT$'+fmt(order.reservation.cash)+' · 預留後可用 NT$'+fmt(summary(account).availableCash)+'。實際以撮合價重算。':'尚無試算資料';
  }catch(error){target.textContent=error.message;}
}
$('ticket').addEventListener('input',previewTicket);
function renderQuote() {
  previewTicket();
  if (!record || !market) return;
  const c = market.contracts.find(item => item.key === $('product').value);
  if (!c) { $('quote').textContent = '暫無可交易商品。'; return; }
  const row = daily ? c : market.snapshot(record.account.lastProcessed).classes[c.class].rows[c.key];
  $('quantity-label').textContent = quantityUnit(c) + '數';
  $('limit-label').textContent = '限價（' + priceUnit(c) + '）';
  if (c.class === 'warrants') {
    const price = row.close > 0 ? '收盤價 NT$' + fmt(row.close) : row.referencePrice > 0 ? '當日無收盤價 · 參考價 NT$' + fmt(row.referencePrice) :
      row.markPrice > 0 ? '當日無收盤價 · 評價 NT$' + fmt(row.markPrice) : '當日無收盤價，可指定限價';
    $('quote').textContent = price + '　每張 ' + fmt(c.units) + ' 單位　賣出以現有持倉為限';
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
    signed(p.unrealized), (lots.some(l => l.qty && l.instrument.key === p.instrument.key && l.settlementPending) ? '待官方給付 · 暫估 ' : '未實現損益 · 評價 ') + fmt(p.markPrice))));
  if (!positions.length) $('positions').append(node('p', '目前沒有持倉。可從「下單」開始第一筆交易。', 'muted'));
  $('orders').replaceChildren(...[...a.orders].reverse().map(o => {
    const row = entry(o.label+' · '+o.id, o.createdAfter + ' 下單 · ' + (o.side === 'buy' ? '買進 ' : '賣出 ') + o.qty + ' ' + quantityUnit(o.instrument) + ' · ' + (o.type === 'limit' ? '限價 ' + fmt(o.limitPrice) : '市價'),
      states[o.status], o.fill ? o.fill.date + ' 成交 ' + fmt(o.fill.price) + ' ' + priceUnit(o.instrument) + ' · 費稅 ' + fmt(o.fill.fees) : o.reason || o.blockedReason);
    if(o.status==='pending')row.append(node('p','已等待 '+(o.daysPending||0)+' 期 · 預留 NT$'+fmt(o.reservation?.cash||0),'muted'));
    if (o.status === 'pending') {
      const button = node('button', '取消委託');
      button.disabled = busy || (cloud && !cloudReady) || (daily && (!online || !market.canOrder()));
      button.addEventListener('click', () => tradeAction(a => { cancelOrder(a, o.id); return '已取消委託 ' + o.id; }, {action:'cancel', id:o.id}));
      row.append(button);
    }
    return row;
  }));
  if (!a.orders.length) $('orders').append(node('p', '尚無委託。', 'muted'));
  const ended = !daily && !market.nextDate(a);
  $('fields').disabled = busy || ended || (cloud && !cloudReady) || (daily && (!online || !market.canOrder()));
  $('import-account').hidden = !daily || (cloud ? !cloudReady : !online) || a.commands.length > 0;
  if ($('migration-help')) $('migration-help').hidden = $('import-account').hidden;
  $('advance').disabled = busy || ended;
  $('advance').textContent = daily ? '同步行情' : ended ? '本期已結束' : '下一交易日 →';
  $('restart').disabled = busy;
  if (daily && !market) $('freshness').textContent = '帳戶已結算至 ' + a.lastProcessed + '，正在核對最新行情。';
  if (daily && market) $('freshness').textContent = (online ? '最新已核對行情 ' : '離線或來源未能更新，顯示上次行情 ') + market.latest +
    '。' + market.calendarLabel + '。' + (!market.calendarOK ? '' : !online ? '連線後可同步並送出委託。' : market.canOrder() ? '下個可撮合交易日 ' + market.nextSession + '，台北時間 08:45 前可送單或取消。' : '等待交易所公布後續盤後日線，再開放下一個交易日的委託。');
  renderQuote();
}
async function change(operation, reset = false, command) {
  if (busy || !record) return;
  busy = true;
  render();
  let message;
  try {
    if (cloud) {
      record = await cloudRequest({...command, version:record.version, date:market.latest});
      syncState(true);
      message = record.message;
    } else record = await ledger(record.version, account => {
      if (reset) account = market.newAccount();
      message = operation(account);
      return account;
    });
    notify(message);
  } catch (error) {
    notify(error.message, true);
    if (cloud) syncState(false);
    else {
      const saved = await ledger().catch(() => null);
      if (saved) record = saved;
    }
  } finally {
    busy = false;
    render();
    if (cloud && !cloudReady && navigator.onLine) void refreshDaily();
  }
}
function products() {
  const previous = $('product').value;
  $('product').replaceChildren(...market.contracts.map(c => new Option(c.name + ' · ' + (c.month || c.code), c.key)));
  const selection = $('selection-date');
  if (selection && daily) {
    const options = market.contracts.filter(r=>r.contract==='TXO');
    selection.hidden = !options.length;
    selection.textContent = market.latest+' 一般盤選樣，共 '+new Set(options.map(r=>r.month)).size+' 個月份、'+options.length+' 份臺指選擇權。每月買、賣權各最多四檔，保留原履約價，新檔依微臺近月結算價就近選取。以月份、履約價與權別區分，無成交不撮合。';
  }
  if (market.contracts.some(c => c.key === previous)) $('product').value = previous;
  const book = market.warrantBook;
  $('warrant-browser').hidden = !daily || !book;
  if (book) {
    $('warrant-summary').textContent = '查找上市、上櫃權證（' + fmt(book.count) + ' 檔）';
    if ($('warrant-browser').open && catalogDay !== market.latest) loadCatalog();
  }
}
function showWarrants() {
  const term = $('warrant-query').value.trim().toUpperCase(), venue = $('warrant-venue').value;
  const matches = warrantItems.filter(([code,name,market,underlying,label]) => (!venue || market === venue) &&
    (!term || [code,name,underlying,label,globalThis.insightLanguage?.alias(name),globalThis.insightLanguage?.alias(label)].some(v => String(v || '').toUpperCase().includes(term))));
  const size = 12, offset = pageIndex * size;
  $('warrant-count').textContent = matches.length ? '共 ' + fmt(matches.length) + ' 檔，顯示第 ' + (offset + 1) + ' 至 ' + Math.min(matches.length,offset + size) + ' 檔' : '找不到符合的權證。';
  $('warrant-prev').disabled = pageIndex === 0;
  $('warrant-next').disabled = offset + size >= matches.length;
  $('warrant-results').replaceChildren(...matches.slice(offset,offset + size).map(([code,name,venue]) => {
    const button = node('button',code + ' ' + name + ' · ' + (venue === 'TWSE' ? '上市' : '上櫃'));
    button.type = 'button';
    button.onclick = async () => {
      if (busy) { notify('正在同步，請稍後再選。'); return; }
      selectedWarrant = code;
      if (await refreshDaily() && market.contracts.some(c => c.key === code)) {
        $('product').value = code; $('warrant-browser').open = false; renderQuote(); notify('已選擇 ' + code + ' ' + name);
      } else notify('目前無法取得這檔權證的可交易行情。',true);
    };
    return button;
  }));
}
async function loadCatalog() {
  if (!$('warrant-browser').open || !market?.warrantBook) return;
  const day = market.latest;
  try {
    if (catalogDay !== day) {
      $('warrant-count').textContent = '正在讀取權證名冊…';
      $('warrant-results').replaceChildren();
      const doc = await archiveFile(new URL('../data/derivatives/',document.baseURI),day,'catalog');
      if (day !== market.latest) return;
      if (doc.items.length !== market.warrantBook.count) throw Error('名冊與行情版本不同，請重新同步。');
      catalogDay = day; warrantItems = doc.items; pageIndex = 0;
    }
    showWarrants();
  } catch (e) { $('warrant-count').textContent = e.message; }
}
$('warrant-browser').addEventListener('toggle',loadCatalog);
for (const id of ['warrant-query','warrant-venue']) $(id).addEventListener('input',()=>{pageIndex=0;if(catalogDay === market?.latest) showWarrants();});
$('warrant-query').addEventListener('keydown',e=>{if(e.key === 'Enter') e.preventDefault();});
$('warrant-prev').onclick = () => { pageIndex--; showWarrants(); };
$('warrant-next').onclick = () => { pageIndex++; showWarrants(); };
async function refreshDaily() {
  if (refreshing) return refreshing;
  if (!rules || (!ledger && !cloud) || busy) return false;
  refreshing = (async () => {
    busy = true;
    $('advance').disabled = true;
    if (record) render();
    try {
      const before = cloud ? record : await ledger();
      const fetched = await fetchDaily(rules,{account:cloud ? undefined : before?.account,selected:selectedWarrant});
      if (cloud && !fetched.online) throw new Error('行情連線中斷。請連線後重新同步雲端帳戶。');
      let saved = cloud ? await cloudRequest({action:'sync', date:fetched.market.latest}) : await ledger(undefined, () => fetched.market.newAccount());
      if (!cloud && fetched.online && saved.account.lastProcessed !== fetched.market.latest) {
        saved = await ledger(saved.version, a => { fetched.market.settle(a); return a; });
      }
      market = fetched.market; online = fetched.online; record = saved;
      if (cloud) syncState(true);
      products();
      return online;
    } catch (error) {
      online = false;
      if (cloud) syncState(false);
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
async function pollCloud() {
  if (busy || polling || document.hidden || !record || !online || !cloudReady) return;
  const seen = record.version;
  polling = true;
  try {
    const saved = await cloudRequest(null, seen);
    if (busy || record.version !== seen) return;
    if (saved && saved.account.lastProcessed !== market.latest) { await refreshDaily(); return; }
    if (saved) { record = saved; render(); }
    syncState(true);
  } catch (error) {
    if (!busy && record.version === seen) { syncState(false); notify(error.message, true); render(); }
  } finally { polling = false; }
}
async function tradeAction(operation, command) {
  if (!daily) return change(operation);
  if (!record || busy) return;
  const seen = record.version;
  if (!(await refreshDaily())) return;
  if (seen !== record.version) { notify('行情或帳戶已更新，請確認後重新送出。'); return; }
  if (!market.canOrder()) { notify('已到下一個開盤時間，請等盤後行情發布。'); return; }
  return change(a => {
    if (!market.canOrder()) throw new Error('已到下一個開盤時間。');
    return operation(a);
  }, false, command);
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
  if (!cloud) ledger = await openLedger(daily ? 'daily' : 'replay');
  rules = {fees:data.fees, margin:data.margin, fill:{expire_after_days:5}};
  $('mode-label').textContent = daily ? '每日盤後行情' : '歷史行情回放';
  $('daily-rules').hidden = !daily;
  $('replay-rules').hidden = daily;
  $('switch-mode').hidden = localReplay;
  $('restart').hidden = daily;
  if (daily) {
    $('account-line').hidden = false;
    if (cloud) {
      syncState(false);
      $('account-help').textContent = independentAccount ? '手機和電腦請使用同一組帳戶登入碼。盤後會依官方行情自動結算，第一次交易前可匯入舊帳戶的交易紀錄。' : '雲端帳戶會在盤後排程依官方行情結算，手機和電腦關閉時也會更新。兩台裝置請用同一個 ChatGPT 帳號登入。第一次交易前可匯入本機紀錄。';
      $('cloud-link').textContent = '登出';
      $('cloud-link').href = independentAccount ? '/logout' : '/signout-with-chatgpt?return_to=%2Fpaper%2F';
      if (independentAccount) {
        $('export-account').hidden = false;
        $('export-account').textContent = '匯出交易紀錄';
      }
      $('switch-mode').textContent = '返回衍生視界本機帳戶';
      $('switch-mode').href = 'https://liaontu.github.io/derivatives-analysis/paper/';
      setInterval(pollCloud, 5000);
      addEventListener('focus', pollCloud);
      addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
    } else {
      $('account-state').textContent = '本機帳戶 · 僅存於此瀏覽器';
      $('export-account').hidden = false;
    }
    notify('');
    if (cloud) {
      const saved = await cloudRequest().catch(() => null);
      if (saved) { record = saved; render(); }
    }
    await refreshDaily();
    const foreground = () => { if (!document.hidden) refreshDaily(); };
    document.addEventListener('visibilitychange', foreground);
    addEventListener('online', foreground);
    addEventListener('offline', () => { online = false; if (cloud) syncState(false); if (record) render(); });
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
  }, {action:'order', key, ...spec});
});
$('export-account').addEventListener('click', () => {
  if (!daily || (cloud && !independentAccount) || !record) return;
  try {
    const url = URL.createObjectURL(new Blob([JSON.stringify(exportJournal(record.account))], {type:'application/json'}));
    const link = document.createElement('a'); link.href = url; link.download = '衍生視界-本機交易紀錄.json';
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (error) { notify(error.message, true); }
});
$('import-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || !daily || busy || !record || record.account.commands.length) return;
  try {
    if (file.size > (independentAccount ? 32000000 : 1000000)) throw new Error('交易紀錄檔過大。');
    const saved = JSON.parse(await file.text());
    const journal = independentAccount && saved?.account ? exportJournal(saved.account) : saved;
    if (journal.format !== 'derivatives-paper-journal-v1' || !Array.isArray(journal.commands)) throw new Error('請選擇衍生視界匯出的每日交易紀錄。');
    if(!cloud){
      if(!journal.commands.length || journal.commands.length>5000)throw Error('請選擇含 1 至 5,000 筆操作的紀錄。');
      busy=true;
      const version=record.version;
      try {
        render();
        notify('正在逐日重算紀錄，完成後才會寫入。');
        const next=await fetchDaily(rules,{journal});
        if(!next.online || !next.market.calendarOK)throw Error('行情或日曆未核實，無法還原。');
        const restored=replayJournal(journal,next.feed,rules);
        if(!confirmAction('已重算 '+journal.commands.length+' 筆操作至 '+restored.lastProcessed+'，淨值 NT$'+fmt(summary(restored).equity)+'。要還原至空白本機帳戶嗎？')){
          notify('已取消還原。');return;
        }
        record=await ledger(version,()=>restored);
        market=next.market;
        products();
        notify('已還原本機交易紀錄。');
      }finally{busy=false;render();}
      return;
    }
    if (confirmAction('將 ' + journal.commands.length + ' 筆操作匯入目前的私人雲端帳戶？')) await change(null, false, {action:'import', journal});
  } catch (error) { notify(error.message, true); }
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
  if (confirmAction('重新開始會清除這個模擬帳戶的委託、持倉與損益，並恢復 100 萬元。確定重新開始？')) change(() => '已重新開始練習。', true);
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
else if ('serviceWorker' in navigator) navigator.serviceWorker.register(independentAccount ? './sw.js?account=standalone' : './sw.js').catch(() => {
  $('install-help').textContent = '目前無法啟用離線安裝，仍可連線使用。';
});
start().catch(error => notify(error.message, true));
