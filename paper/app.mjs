const confirmAction = message => window.confirm(globalThis.insightLanguage?.text(message) ?? message);
import {practiceMarket, openLedger} from './account.mjs';
import {installBooks,reviewAccount} from './reflection.mjs';
let suffix='';
import {fetchDaily,replayJournal} from './daily.mjs';
import {cloudRequest, exportJournal} from './cloud.mjs';
import {archiveFile} from './warrants.mjs';
import {cancelOrder, summary} from './engine/engine.js';
import {sumMoney} from './engine/money.js';
import {estimateTicket, quantityForBudget} from './engine/ticket.js';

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
const ticketText = (zh,en) => globalThis.insightLanguage?.lang==='en' ? en : zh;
const twd = amount => 'NT$' + fmt(amount);
function ticketSpec() {
  return {side:$('side').value, qty:Number($('qty').value), type:$('type').value, limitPrice:$('limit').value};
}
function lockedForTrade() {
  return busy || !market || !record || (cloud && !cloudReady) ||
    (daily ? (!online || !market.canOrder()) : !market.nextDate(record.account));
}
function budgetPreview(t, row) {
  const tr = ticketText, button=$('apply-budget'), input=$('budget'), output=$('budget-result');
  $('budget-title').textContent=tr('用預算反算數量','Size by budget');
  $('budget-label').textContent=tr('本筆預算（NT$）','Order budget (NT$)');
  button.textContent=tr('帶入數量','Use quantity');
  button.disabled=true;
  delete button.dataset.qty;
  if (!t || t.closing) {
    output.textContent=tr('只適用於單純新開倉，請先確認委託條件。','Available for opening trades only. Check your order inputs.');
    return;
  }
  const amount=input.value.trim().normalize('NFKC');
  if (!amount || !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(amount) || !(Number(amount.replaceAll(',',''))>0)) {
    output.textContent=amount?tr('請輸入大於零的預算，最多兩位小數。','Enter a positive budget with up to two decimal places.'):
      tr('含本次費稅，以可用資金為上限。帶入數量後仍須自行送出。','Includes entry costs, capped at available cash. Review the order before submitting.');
    return;
  }
  const n=quantityForBudget(t, Number(amount.replaceAll(',','')), row, rules);
  const unit=t.kind==='warrants'?tr(' 張',' lots'):tr(' 口',' contracts');
  output.textContent=n?tr('含費稅最多可下 ','Maximum incl. fees and tax: ')+fmt(n)+unit+tr('，不超過可用資金。',' within available cash.'):
    tr('預算或可用資金不足以交易一個單位。','Budget or available cash is too low for one unit.');
  if(n){ button.dataset.qty=String(n); button.disabled=false; }
}
function displayEstimate(t, spec) {
  const tr=ticketText, buy=t.side==='buy', warrant=t.kind==='warrants';
  const unit=warrant?tr(' 元',' TWD'):tr(' 點',' pts');
  const price=n=>fmt(n)+unit;
  const target=(value,long)=>value==null?tr('無可用報價','No valid price'):(long?'≥ ':'≤ ')+price(value);
  const summaryBox=$('estimate-summary');
  summaryBox.replaceChildren();
  const metric=(title,value,hint)=>{
    const block=node('div','','estimate-metric');
    block.append(node('span',title),node('strong',value),node('small',hint));
    summaryBox.append(block);
  };
  $('estimate-title').textContent=tr('下單試算','Order estimate');
  $('cost-preview').setAttribute('aria-label',$('estimate-title').textContent);
  $('estimate-basis').textContent=t.date+' · '+(spec.type==='limit'?tr('限價 ','Limit '):tr('參考價 ','Reference '))+price(t.price);
  const rows=[[t.margin?tr('契約名目價值','Notional value'):warrant?tr('權證成交金額','Warrant value'):tr('權利金總額','Premium value'),twd(t.gross)]];
  if(t.margin && t.opening) rows.push([tr('新倉保證金','Initial margin on new lots'),twd(t.initialMargin)]);
  if(t.margin && t.closing) rows.push([tr('保證金變動','Margin change'),signed(t.marginChange)+' TWD']);
  rows.push([tr('本次手續費','Commission'),twd(t.commission)],[tr('本次交易稅','Transaction tax'),twd(t.tax)]);
  const unitCount=fmt(t.qty)+(warrant?tr(' 張',' lots'):tr(' 口',' contracts'));
  let hint=unitCount+' · '+tr('含費稅 ','incl. fees and tax ')+twd(t.fees);
  if(t.margin&&t.opening&&t.closing)hint=tr('先平倉 ','Close ')+t.closing+tr(' 口，再反向開倉 ',' then reverse ')+t.opening+tr(' 口',' contracts');
  if(!t.margin && !buy){
    metric(t.cashChange>=0?tr('預估實收','Estimated proceeds'):tr('預估需補付','Estimated debit'),twd(Math.abs(t.cashChange)),hint);
  }else if(t.margin&&t.closing&&!t.opening){
    metric(tr('平倉後可用資金','Available after close'),twd(t.afterFill),hint);
  }else{
    metric(t.margin?tr('預估需預留','Cash to reserve'):tr('預估需支付','Estimated debit'),twd(t.reserved),hint);
  }
  if(t.open){
    const x=t.open, long=x.direction>0;
    const change=x.target==null?tr('費用高於可回收金額','Costs exceed potential proceeds'):
      tr('較試算價 ','From estimate ')+signed(x.change)+unit+' ('+signed(x.percent)+'%)';
    metric(long?tr('本筆回本賣價','Break-even sell price'):tr('本筆回本買回價','Break-even buyback'),target(x.target,long),change);
    if(t.combined){
      const size=fmt(t.combined.qty)+(warrant?tr(' 張',' lots'):tr(' 口',' contracts'));
      metric(tr('加碼後整體回本價','Combined break-even'),target(t.combined.target,long),
        tr('含原持倉共 ','Total including current holdings: ')+size+tr('，假設一筆平倉，不含其他掛單。',' in one exit, excluding other orders.'));
    }
    if(x.exitFee!=null)rows.push([tr('新倉回本時的出場費稅','Exit charges at break-even'),twd(x.exitFee)]);
  }
  if(t.closing){
    const long=!buy;
    const outcome=t.close?tr('預估淨損益 ','Estimated net P&L ')+signed(t.close.pnl)+' TWD':tr('缺少原始開倉費用','Entry costs unavailable');
    metric(long?tr('平倉回本賣價','Break-even sell price'):tr('平倉回本買回價','Break-even buyback'),t.close?target(t.close.target,long):'—',outcome);
    if(t.close)rows.push([tr('平倉部位原始費稅','Allocated entry charges'),twd(t.close.entryFee)]);
  }
  rows.push([tr('送單預留','Order reserve'),twd(t.reserved)],[tr('預留後可用','Available after reserve'),twd(t.afterReserve)],
    [tr('成交後可用','Available after fill'),twd(t.afterFill)]);
  $('estimate-more').textContent=tr('費稅與資金明細','Fees and funds');
  details('estimate-lines',rows);
  $('estimate-warning').hidden=!t.shortage;
  $('estimate-warning').textContent=t.shortage?tr('可用資金尚差 ','Cash shortfall ')+twd(t.shortage)+tr('，請調整數量。','. Adjust quantity.'):'';
  const basis=t.opening?tr('本筆回本價按新倉一次平倉估計。','Order break-even assumes a single exit for new lots. '):tr('依本次平倉批次的原始成本計算。','Based on the lots being closed. ');
  const what=t.margin?tr('保證金不計入損益。','Margin is excluded from profit and loss. '):
    tr('回本價指商品本身到期前的交易價格。','Break-even uses the instrument’s traded price before expiry. ');
  $('estimate-note').textContent=basis+what+tr('含雙邊費稅，依報價單位取整。實際以撮合價重算。','Includes both sides’ costs, rounded to a valid tick. Actual fills may differ.');
}
function previewTicket(){
  const panel=$('cost-preview'), error=$('estimate-error'), submit=$('submit-order');
  if(!panel || !record || !market) return;
  const locked=lockedForTrade();
  submit.disabled=true;
  $('estimate-locked').hidden=!locked || busy;
  $('estimate-locked').textContent=ticketText('目前僅供試算，暫停送出委託。','Estimates only. Order entry is closed.');
  error.hidden=true; error.textContent='';
  try{
    const key=$('product').value, spec=ticketSpec();
    const instrument=market.orderInstrument?.(key) ?? market.contracts.find(c=>c.key===key);
    if(!instrument)throw new Error(ticketText('請選擇商品。','Select a product.'));
    if(!Number.isSafeInteger(spec.qty)||spec.qty<1)throw new Error(ticketText('請輸入正整數數量。','Enter a positive whole quantity.'));
    if(spec.type==='limit'&&(!Number.isFinite(Number(spec.limitPrice))||Number(spec.limitPrice)<0.01))
      throw new Error(ticketText('請輸入有效的限價。','Enter a valid limit price.'));
    const snap=market.snapshot(record.account.lastProcessed);
    const t=estimateTicket(record.account,{...spec,instrument,label:instrument.name},snap,rules);
    displayEstimate(t,spec);
    budgetPreview(t,instrument);
    panel.hidden=false;
    submit.disabled=locked || t.shortage>0;
  }catch(e){
    panel.hidden=true;
    $('estimate-summary').replaceChildren();
    $('estimate-lines').replaceChildren();
    budgetPreview(null);
    error.hidden=false; error.textContent=e.message;
  }
}
$('ticket').addEventListener('input',previewTicket);
$('ticket').addEventListener('change',previewTicket);
$('apply-budget').addEventListener('click',()=>{
  previewTicket();
  if($('apply-budget').disabled)return;
  $('qty').value=$('apply-budget').dataset.qty;
  previewTicket();
  $('qty').focus();
});
$('budget').addEventListener('keydown',e=>{
  if(e.key==='Enter'){e.preventDefault();$('apply-budget').click();}
});
function renderQuote() {
  previewTicket();
  if (!record || !market) return;
  const c = market.contracts.find(item => item.key === $('product').value);
  $('selection-date').hidden = !daily || c?.contract!=='TXO';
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
  practiceReview(a,s);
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
  // The calculator remains usable on a closed market. Only submission needs a live session.
  $('fields').disabled = busy || !market;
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
    if(!cloud&&message?.startsWith('已保存委託')){
      $('plan-target').value='';$('plan-reason').value='';$('plan-tag').value='';
    }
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
    selection.hidden = true;
    selection.textContent = market.latest+' 一般盤選樣，共 '+new Set(options.map(r=>r.month)).size+' 個月份、'+options.length+' 份臺指選擇權。每月買、賣權各最多四檔，保留原履約價，新檔依微臺近月結算價就近選取。以月份、履約價與權別區分，無成交不撮合。';
  }
  if (market.contracts.some(c => c.key === previous)) $('product').value = previous;
  const book = market.warrantBook;
  $('warrant-browser').hidden = !daily || !book;
  if (book) {
    $('warrant-summary').textContent = '查找上市、上櫃權證（' + fmt(book.count) + ' 檔）';
    if (book.unavailableQuotes?.length) $('warrant-summary').textContent += ticketText(' · 缺價暫停委託 ',' · Orders disabled, quote missing: ') + book.unavailableQuotes.join(', ');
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
  if (!cloud) {
    suffix=installBooks(ticketText,()=>busy||!!refreshing,notify);
    ledger=await openLedger((daily?'daily':'replay')+suffix);
  }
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
  previewTicket();
  if ($('submit-order').disabled || lockedForTrade()) return;
  const key = $('product').value;
  const spec = ticketSpec();
  tradeAction(a => {
    const instrument=market.orderInstrument?.(key)??market.contracts.find(x=>x.key===key);
    const estimate=estimateTicket(a,{...spec,instrument},market.snapshot(a.lastProcessed),rules);
    const o = market.order(a, key, spec);
    o.review={strategy:$('plan-tag').value.trim(),target:$('plan-target').value===''?null:$('plan-target').valueAsNumber,
      reason:$('plan-reason').value.trim(),date:a.lastProcessed,price:estimate.price,fees:estimate.fees,
      required:estimate.reserved,breakeven:estimate.open?.target??estimate.close?.target??null,available:estimate.available};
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


// These views derive from settled account entries. They never write to the engine.
function practiceReview(a,s) {
  const text=(zh,en)=>globalThis.insightLanguage?.lang==='en'?en:zh;
  const el=(tag,label)=>{const n=document.createElement(tag);n.textContent=label??'';return n};
  const amount=x=>Number.isFinite(x)?fmt(x):'—';
  const mode=$('practice-mode'),host=$('practice-log');
  if(!mode||!host)return;
  const key=(daily?(cloud?'cloud':'browser'):'replay')+suffix;
  const owner=cloud?text('私人雲端','Private cloud'):daily?text('本機帳戶','Local account'):text('歷史練習','Historical replay');
  mode.textContent=owner+' · '+a.lastProcessed+' · '+text('起始資金','Starting cash')+' NT$'+amount(a.initialCash)+' · '+
   (cloud?(cloudReady?text('已同步','Synced'):text('等待同步','Awaiting sync')):text('資料只留在此瀏覽器','Saved only in this browser'));
  mode.setAttribute('translate','no');
  host.querySelector('summary').textContent=text('帳務核對與練習日誌','Reconciliation and practice journal');
  const box=host.lastElementChild;
  const old=box.dataset.day===a.lastProcessed?box.querySelector('textarea')?.value:null;box.dataset.day=a.lastProcessed;
  box.replaceChildren();
  function section(label){box.append(el('h3',label))}
  function table(title,labels,rows){
    section(title);
    if(!rows.length){box.append(el('p',text('尚無紀錄','No entries yet')));return}
    const wrap=el('div');wrap.className='account-table';wrap.tabIndex=0;
    wrap.setAttribute('role','region');wrap.setAttribute('aria-label',title);
    const tab=el('table'),headers=tab.createTHead().insertRow(),body=tab.createTBody();
    for(const l of labels){const h=el('th',l);h.scope='col';headers.append(h)}
    for(const row of rows){
      const tr=body.insertRow();
      for(const value of row)tr.insertCell().textContent=globalThis.insightLanguage?.text(value)??value??'—';
    }
    wrap.append(tab);box.append(wrap);
  }
  const lots=Object.values(a.lots);
  const fees=sumMoney(lots.map(x=>x.fees||0)),realized=sumMoney(lots.map(x=>x.realizedGross||0));
  const balance=sumMoney([s.cash,s.marketValue,-s.equity]);
  const pending=sumMoney([s.cash,-s.pendingCash,-s.initialMargin,-s.availableCash]);
  const residual=sumMoney([s.pnl,-realized,-s.unrealized,fees]);
  table(text('以新台幣核對','Reconciliation in NT dollars'),[text('項目','Item'),'NT$'],[
   [text('帳面現金','Cash'),amount(s.cash)],[text('部位市值','Market value'),amount(s.marketValue)],
   [text('權益','Equity'),amount(s.equity)],[text('現金加市值減權益','Cash + market value − equity'),amount(balance)],
   [text('原始保證金占用','Initial margin held'),amount(s.initialMargin)],[text('維持需求','Maintenance requirement'),amount(s.maintenance)],
   [text('委託預留','Reserved'),amount(s.pendingCash)],[text('可用現金','Available cash'),amount(s.availableCash)],
   [text('可用金額調節差額','Available cash discrepancy'),amount(pending)],
   [text('已實現（費前）','Realized before costs'),amount(realized)],[text('未實現','Unrealized'),amount(s.unrealized)],
   [text('費稅','Fees and taxes'),amount(fees)],[text('費後損益','Net P&L'),amount(s.pnl)],[text('其他調整與差額','Other adjustments and remainder'),amount(residual)]
  ]);
  box.append(el('p',text('保證金占用不列為損失。低於維持需求時由模擬引擎檢查追繳與待處理狀態。費稅取原入帳數，畫面最多顯示小數兩位。','Margin held is separate from losses. The simulation checks for margin calls below maintenance. Fees come from the posted ledger and display up to two decimals.')));
  const hist=(a.history||[]).filter(x=>x.date<=a.lastProcessed).map(x=>({...x,equity:x.complete===false||x.stale?null:x.equity}));
  const valid=hist.filter(x=>Number.isFinite(x.equity));
  reviewAccount({a,lots,valid,table,text,amount,el,box,section,sumMoney});
  if(valid.length>1){
    const min=Math.min(...valid.map(x=>x.equity)),max=Math.max(...valid.map(x=>x.equity));
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 540 125');svg.setAttribute('role','img');
    svg.setAttribute('aria-label',text('權益曲線，逐日資料列於下表','Equity curve. Daily values follow in the table.'));
    let path='',move=true;
    hist.forEach((d,i)=>{
      if(!Number.isFinite(d.equity)){move=true;return}
      path+=(move?'M':'L')+(8+524*i/(hist.length-1))+' '+(max===min?62:114-105*(d.equity-min)/(max-min))+' ';move=false;
    });
    const line=document.createElementNS(svg.namespaceURI,'path');line.setAttribute('d',path);line.setAttribute('stroke','#006a62');line.setAttribute('stroke-width','3');line.setAttribute('fill','none');
    svg.append(line);section(text('每日權益','Daily equity')+' · NT$'+amount(min)+' – '+amount(max));box.append(svg);
  }
  const day=text('資料日','Date');
  table(text('每日帳務','Daily balances'),[day,text('現金','Cash'),text('權益','Equity')],[...hist].reverse().map(x=>[x.date,amount(x.cash),amount(x.equity)]));
  const executions=a.orders.flatMap(o=>(o.fill?.legs||[]).map(leg=>{
    const c=leg.costs;
    return [o.id,o.fill.date,o.fill.snapshotRevision||'—',leg.key,leg.side==='buy'?text('買','Buy'):text('賣','Sell'),
      amount(leg.qty),amount(leg.price),amount(c?.multiplier),amount(c?.commission),amount(c?.tax),
      c?String(c.taxRate*100)+'%':'—',amount(leg.fees),amount(leg.realized)];
  }));
  if(executions.length){
    table(text('逐筆成交與入帳費率','Execution prices and posted fees'),[text('委託','Order'),day,text('行情版本','Market revision'),
      text('商品','Instrument'),text('方向','Side'),text('數量','Quantity'),text('成交價','Price'),text('乘數','Multiplier'),
      text('手續費','Commission'),text('稅額','Tax'),text('稅率','Tax rate'),text('總費稅','Costs'),text('實現毛損益','Gross realized')],executions);
    box.append(el('p',text('歷史成交若只保存總費稅，拆分欄留空。新成交的費率、折扣及最低費用隨明細下載。','Legacy fills may only include total costs. New fills retain applicable rates, discounts and minimums in the download.')));
  }
  table(text('持有期與批次費後損益','Holding periods and net P&L by lot'),
    [text('來源委託','Opening order'),text('商品','Instrument'),text('開倉日','Opened'),text('平倉日','Closed'),text('曆日','Calendar days'),text('乘數','Multiplier'),text('費稅','Costs'),text('淨額','Net')],
    lots.map(x=>[x.lotId?.split('/')[0],x.label,x.openedAt,x.closedAt||'—',Math.round((Date.parse(x.closedAt||a.lastProcessed)-Date.parse(x.openedAt))/86400000),x.multiplier,amount(x.fees),amount(sumMoney([x.realizedGross||0,x.unrealized||0,x.adjustment||0,-(x.fees||0)]))]));
  const events=(a.ledger||[]).map(x=>[x.date,x.orderId||x.lotId?.split('/')[0],x.lotId,x.type,amount(x.amount),amount(x.cashAfter),x.note]);
  table(text('入帳時間線','Posting history'),[day,text('委託','Order'),text('批次','Lot'),text('事件','Event'),text('異動','Amount'),text('餘額','Balance'),text('原因','Reason')],events.reverse());
  if(!cloud){
    const area=el('textarea'),label=el('label',text('練習筆記（只留在本機，不隨帳戶同步）','Practice notes (local only, excluded from sync)'));
    const id='insight-note-'+key+'-'+a.lastProcessed;
    area.rows=3;area.maxLength=1500;area.setAttribute('translate','no');
    try{area.value=old??localStorage.getItem(id)??''}catch{}
    const status=el('span');status.setAttribute('role','status');
    area.oninput=()=>{try{if(area.value)localStorage.setItem(id,area.value);else localStorage.removeItem(id);status.textContent=text('已存於本機','Saved locally')}catch{status.textContent=text('未能儲存','Unable to save')}};
    label.append(area,status);box.append(label);
  }
  const download=el('button',text('下載調節明細 JSON','Download reconciliation JSON'));
  download.type='button';download.onclick=()=>{
    const payload={mode:key,day:a.lastProcessed,revision:record.version,timeZone:'Asia/Taipei',currency:'NTD',summary:s,discrepancies:{balance,pending,residual},history:hist,orders:a.orders,lots,postings:a.ledger};
    const link=el('a');link.href=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    link.download='practice-'+key+'-'+a.lastProcessed+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000);
  };
  box.append(download);
}
window.addEventListener('insight-language',()=>{if(record?.account){practiceReview(record.account,summary(record.account));previewTicket()}});
