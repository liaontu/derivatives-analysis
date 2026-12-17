// Multi-leg simulator. Orders are planned against an account copy and commit all legs together.
import { RULES, n } from './rules.js';
import { money, sumMoney, splitMoney } from './money.js';
import { instrument, instrumentId, activeLots, rebuildPositions, comboSummary, accountSummary, reconcileAccount } from './positions.js';
import { multiplier, feesFor, feeDetails, post, updateMargin, markLot, openLot, closeLot } from './accounting.js';

export { comboSummary as summarizeCombination, reconcileAccount, accountSummary } from './positions.js';
const clone = (value) => structuredClone(value);
const positiveInteger = (value, label) => {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result <= 0) throw new Error(`${label}必須是正整數`);
  return result;
};
const rowOf = (snapshot, inst) => snapshot?.classes?.[inst.class]?.rows?.[inst.key];
const complete = (snapshot, kind) => snapshot.classes?.[kind] && (snapshot.schemaVersion >= 2 ? snapshot.classes[kind].complete === true : snapshot.classes[kind].complete !== false);
const core = (account) => { const value = clone(account); delete value.replayBase; delete value.commands; delete value.receipts; delete value.legacyArchive; return value; };
const record = (account, command) => { account.commands.push({...clone(command), after:account.lastProcessed}); account.commandCursor = account.commands.length; account.revision++; };
const sign = (side) => side === 'buy' ? 1 : -1;
const otherReservations = (account, orderId) => sumMoney(account.orders.filter(o => o.status === 'pending' && o.id !== orderId).map(o => o.reservation?.cash || 0));

function definition(id, name, strategy, legs, mode = 'combo', budget = null) {
  return {id, name, strategy, mode, definitionVersion:1, cycleId:1, budget,
    legs:legs.map(l => ({legId:l.legId, instrument:l.instrument, label:l.label, side:l.side, ratio:l.ratio})), history:[]};
}

/** Explicit migration freezes old history and starts a verifiable attribution baseline. */
export function upgradeAccount(account, snapshot, cfg) {
  if (account.schemaVersion === 3) return account;
  if (account.schemaVersion > 3) throw new Error('不支援較新的帳戶版本');
  const candidate = clone(account), archived = clone(account);
  candidate.schemaVersion = 3; candidate.engineVersion = 3; candidate.revision = 0;
  candidate.lots = {}; candidate.combinations = {}; candidate.eventSeq = candidate.ledger.length;
  candidate.cash = money(candidate.cash); candidate.initialCash = money(candidate.initialCash);
  candidate.cashBaseline = candidate.cash; candidate.ledgerBaseline = candidate.ledger.length;
  candidate.commands = []; candidate.commandCursor = 0; candidate.receipts = {}; candidate.replayBase = null;
  candidate.netExternal ||= 0; candidate.risk = {status:'normal'};
  let marketValue = 0, seq = 0;
  for (const pos of Object.values(candidate.positions)) {
    if (!pos.qty) continue;
    const inst = instrument(pos.instrument), margin = RULES[inst.class].cashFlow === 'margin';
    const mult = multiplier(pos.meta, inst.class);
    const basis = margin ? n(pos.lastSettle) : n(pos.markPrice);
    if (basis === null || basis < 0 || !Number.isSafeInteger(pos.qty) || (!margin && pos.qty < 0)) throw new Error('舊持倉缺少有效評價基準；請先同步舊帳戶再升級');
    const comboId = `legacy-${++seq}`, legId = 'leg-1', value = money(basis, mult, Math.abs(pos.qty));
    const leg = {legId, instrument:inst, label:pos.label || inst.key, side:pos.qty > 0 ? 'buy' : 'sell', ratio:1};
    candidate.combinations[comboId] = definition(comboId, `升級前 ${leg.label}`, 'legacy', [leg], 'single');
    const lotId = `${comboId}/baseline`;
    candidate.lots[lotId] = {...clone(pos), lotId, comboId, cycleId:1, legId, instrument:inst, multiplier:mult,
      openedQty:Math.abs(pos.qty), pnlBasisPrice:basis, remainingBasis:value, lastSettleValue:value,
      markPrice:basis, fees:0, realizedGross:0, adjustment:0, unrealized:0,
      marketValue:margin ? 0 : value, initialMargin:money(pos.initialMargin || 0), maintenance:money(pos.maintenance || 0)};
    marketValue = sumMoney([marketValue, margin ? 0 : value]);
  }
  candidate.legacyAdjustment = sumMoney([candidate.cash, marketValue, -candidate.initialCash, -candidate.netExternal]);
  for (const order of candidate.orders) {
    if (order.status !== 'pending') continue;
    const inst = instrument(order.instrument);
    const combo = singleCombination(candidate, inst, order.label);
    order.kind = 'single'; order.comboId = combo.id; order.cycleId = combo.cycleId;
    order.legs = [{legId:combo.legs[0].legId, instrument:inst, label:order.label, side:order.side, qty:order.qty, ratio:1, positionEffect:'auto'}];
    order.units = order.qty; order.action = 'auto'; order.executionModel = 'legacy_single_v2';
    order.reservation = {cash:0, allocations:[]}; order.legacy = true;
  }
  for(const order of candidate.orders.filter(o=>o.status==='pending')){
    order.reservationRequired=true;
    try{
      for(const leg of order.legs)order.reservation.allocations.push(...allocationsFor(candidate,order.comboId,leg,order.id));
      if(snapshot){const plan=planComboFill(candidate,order,snapshot,cfg,{preview:true});if(plan.wait||plan.rejection)throw new Error(plan.wait||plan.rejection);order.reservation.cash=plan.cashRequired;order.reservationRequired=false;}
      else order.blockedReason='舊掛單尚未重新估算預留；新倉暫停，待同步成交或取消舊單';
    }catch(error){order.blockedReason=error.message;}
  }
  candidate.migrationNote = archived.lastProcessed ? `已升級組合帳務；${archived.lastProcessed} 以前的損益 ${candidate.legacyAdjustment} 元保留為歷史基準，原帳戶已備份。` : '';
  candidate.legacyArchive = archived;
  rebuildPositions(candidate); reconcileAccount(candidate);
  if (candidate.lastProcessed) candidate.replayBase = core(candidate);
  Object.assign(account, candidate);
  return account;
}

function singleCombination(account, inst, label) {
  const existing = Object.values(account.combinations).find(c => c.mode === 'single' && c.legs.length === 1 && instrumentId(c.legs[0].instrument) === instrumentId(inst));
  if (existing) return existing;
  const id = `single-${inst.class}-${inst.key}`;
  const leg = {legId:'leg-1', instrument:inst, label:label || inst.key, side:'buy', ratio:1};
  return account.combinations[id] = definition(id, label || inst.key, 'single', [leg], 'single');
}

function normalizeLegs(input, units, kind) {
  if (!Array.isArray(input) || input.length < (kind === 'combo' ? 2 : 1) || input.length > 8) throw new Error('新組合必須有 2 至 8 腿');
  const seen = new Set(), ids = new Set();
  return input.map((source, index) => {
    const inst = instrument(source.instrument);
    const legId = source.legId || `leg-${index + 1}`;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(legId) || ids.has(legId)) throw new Error('腿識別碼無效或重複');
    if (seen.has(instrumentId(inst))) throw new Error('同一契約不能重複成為兩腿');
    seen.add(instrumentId(inst)); ids.add(legId);
    if (!['buy', 'sell'].includes(source.side)) throw new Error('方向必須為買進或賣出');
    const ratio = positiveInteger(source.ratio ?? 1, '比例'), qty = positiveInteger(ratio * units, '數量');
    if (RULES[inst.class].cashFlow === 'cash' && source.side === 'sell') throw new Error('目前僅支援選擇權及權證買方新倉');
    return {legId, instrument:inst, label:String(source.label || inst.key).slice(0,160), side:source.side, ratio, qty, positionEffect:'open'};
  });
}

function templateCheck(strategy, legs) {
  if (!['custom', 'futures_calendar', 'long_straddle', 'long_strangle'].includes(strategy)) throw new Error('不支援的策略模板');
  if (strategy === 'custom') return;
  if (legs.length !== 2) throw new Error('此模板需要兩腿');
  const [a,b] = legs, x = a.instrument, y = b.instrument;
  if (strategy === 'futures_calendar') {
    if (x.class !== 'stock_futures' || y.class !== x.class || x.contract !== y.contract || x.month === y.month || a.side === b.side || a.ratio !== 1 || b.ratio !== 1) throw new Error('跨月模板須同商品、不同月份、多空各一腿且比例 1:1');
  } else if (x.class !== 'stock_options' || y.class !== x.class || x.contract !== y.contract || x.month !== y.month || x.cp === y.cp || a.side !== 'buy' || b.side !== 'buy' || a.ratio !== b.ratio || (strategy === 'long_straddle' ? Number(x.strike) !== Number(y.strike) : Number(x.strike) === Number(y.strike))) {
    throw new Error('買方跨式／勒式的標的、月份、履約價、權別或比例不符');
  }
}

function constraint(value, legs) {
  if (!value || value.kind === 'market') return {kind:'market'};
  const limit = n(value.limit);
  if (limit === null) throw new Error('價格條件需要有效數值');
  if (value.kind === 'futures_calendar_spread') {
    templateCheck('futures_calendar', legs);
    const sorted = legs.slice().sort((a,b) => a.instrument.month.localeCompare(b.instrument.month));
    return {kind:value.kind, direction:sorted[1].side, limit};
  }
  if (!['max_debit','min_credit'].includes(value.kind) || legs.some(l => RULES[l.instrument.class].cashFlow !== 'cash') || limit < 0) throw new Error('淨支出／收入限制僅適用全部為價金商品的組合');
  return {kind:value.kind, limit};
}

function allocationsFor(account, comboId, leg, orderId) {
  const locked = new Map();
  for (const order of account.orders) if (order.id !== orderId && order.status === 'pending') {
    for (const item of order.reservation?.allocations || []) locked.set(item.lotId, (locked.get(item.lotId) || 0) + item.qty);
  }
  let remaining = leg.qty;
  const result = [];
  const lots = activeLots(account, comboId).filter(l => l.legId === leg.legId && instrumentId(l.instrument) === instrumentId(leg.instrument) && Math.sign(l.qty) !== sign(leg.side));
  for (const lot of lots) {
    const qty = Math.min(remaining, Math.max(0, Math.abs(lot.qty) - (locked.get(lot.lotId) || 0)));
    if (qty) {result.push({lotId:lot.lotId, legId:leg.legId, qty}); remaining -= qty;}
    if (!remaining) break;
  }
  if (remaining && leg.positionEffect === 'close') throw new Error('指定組合的可平倉數量不足，或已被其他委託鎖定');
  return result;
}

function ensureNoOpposition(account, order, leg, opening) {
  if (!opening) return;
  for (const lot of activeLots(account)) if (lot.comboId !== order.comboId && instrumentId(lot.instrument) === instrumentId(leg.instrument) && Math.sign(lot.qty) !== sign(leg.side)) throw new Error(`同契約與組合「${account.combinations[lot.comboId].name}」方向衝突`);
  for (const other of account.orders) if (other.id !== order.id && other.comboId !== order.comboId && other.status === 'pending') {
    if (other.legs?.some(l => l.positionEffect !== 'close' && instrumentId(l.instrument) === instrumentId(leg.instrument) && l.side !== leg.side)) throw new Error('同契約已有相反方向的新倉掛單');
  }
}

function makeOrder(account, spec) {
  if (account.schemaVersion !== 3) throw new Error('請先升級組合帳務');
  if (!account.lastProcessed) throw new Error('請先同步帳戶到最新行情');
  const units = positiveInteger(spec.units ?? 1, '組數');
  const legs = normalizeLegs(spec.legs, units, 'combo');
  const strategy = spec.strategy || 'custom'; templateCheck(strategy, legs);
  const budget = spec.budget === null || spec.budget === undefined || spec.budget === '' ? null : Number(spec.budget);
  if (budget !== null && (!Number.isFinite(budget) || budget <= 0)) throw new Error('模擬預算必須大於零');
  const id = `o${account.seq + 1}`, comboId = spec.comboId || `combo-${account.seq + 1}`;
  let combo = account.combinations[comboId];
  if (spec.comboId && !combo) throw new Error('組合不存在');
  if (combo) {
    if (comboSummary(account, comboId).structureStatus !== 'intact') throw new Error('結構已破壞，請先平倉或建立新組合');
    if (JSON.stringify(combo.legs.map(l => [l.legId,instrumentId(l.instrument),l.side,l.ratio])) !== JSON.stringify(legs.map(l => [l.legId,instrumentId(l.instrument),l.side,l.ratio]))) throw new Error('加碼必須保留原來的腿與比例');
    combo = clone(combo);
    if (!activeLots(account, comboId).length && !account.orders.some(o => o.comboId === comboId && o.status === 'pending')) combo.cycleId++;
  } else combo = definition(comboId, String(spec.name || '自訂組合').slice(0,100), strategy, legs, 'combo', budget);
  const eligibleDays = positiveInteger(spec.validEligibleDays ?? 5, '有效交易日數');
  if (eligibleDays > 365) throw new Error('有效交易日數不得超過 365');
  if (spec.expiresOn && (!/^\d{4}-\d{2}-\d{2}$/.test(spec.expiresOn) || spec.expiresOn <= account.lastProcessed)) throw new Error('委託到期日須晚於已同步日期');
  return {id, kind:'combo', comboId, comboDefinition:combo, cycleId:combo.cycleId,
    label:combo.name, action:'open', units, legs, priceConstraint:constraint(spec.priceConstraint, legs),
    createdAfter:account.lastProcessed, createdAt:new Date().toISOString(), clientRequestId:spec.clientRequestId || null,
    validEligibleDays:eligibleDays, expiresOn:spec.expiresOn || null, executionModel:'daily_open_all_or_none_v1',
    daysPending:0, status:'pending', fill:null, reservation:{cash:0, allocations:[]}};
}

function quoteCheck(snapshot, leg, row, date, opening, preview) {
  if (!complete(snapshot, leg.instrument.class) || !row) return '行情或商品資料不足';
  if (row.currency && row.currency !== 'TWD') throw new Error('目前帳戶僅支援新臺幣，不能以臺幣帳戶買賣外幣契約');
  multiplier(row, leg.instrument.class);
  if (row.quoteMeta && (row.quoteMeta.tradeDate !== date || row.quoteMeta.session !== 'regular')) return '需要同日一般交易時段行情';
  if (row.adjusted || row.capabilities?.adjusted === true) throw new Error('調整型契約尚未支援');
  if (row.settlementOnly) return '此列僅供到期結算';
  if (row.paperBook && preview ? row.nextHalt : row.tradingHalt) return '交易所公告暫停交易';
  if (opening && !/^\d{4}-\d{2}-\d{2}$/.test(row.settlementDate || row.expiry || '')) return '缺少到期日期';
  if (row.lastTrade && date > row.lastTrade) throw new Error('已超過最後交易日');
  if (opening && row.capabilities?.canOpen === false) throw new Error(row.capabilities.reasons?.join('；') || '契約停止接受新倉');
  if (opening && (row.settlementDate || row.expiry) <= date) throw new Error('到期契約不能新倉');
  return null;
}

export function planComboFill(account, order, snapshot, cfg, {preview = false, inspectFunds = false} = {}) {
  const candidate = clone(account), fills = [];
  const date = snapshot.date;
  if (preview && date !== account.lastProcessed) throw new Error('請先同步帳戶再取得同日預估');
  let increasing = false;
  for (const leg of order.legs) {
    const row = rowOf(snapshot, leg.instrument);
    const allocations = (order.reservation?.allocations || []).filter(a => a.legId === leg.legId);
    let closed = allocations.reduce((n,a) => n + a.qty, 0);
    if (leg.positionEffect === 'auto' && !allocations.length) {
      allocations.push(...allocationsFor(candidate, order.comboId, leg, order.id));
      closed = allocations.reduce((n,a) => n + a.qty, 0);
    }
    const opening = leg.positionEffect === 'open' ? leg.qty : leg.positionEffect === 'auto' ? leg.qty - closed : 0;
    if (leg.positionEffect === 'close' && closed !== leg.qty) throw new Error('平倉鎖定數量不符');
    if (opening && RULES[leg.instrument.class].cashFlow === 'cash' && leg.side === 'sell') throw new Error('價金商品不能裸賣');
    ensureNoOpposition(candidate, order, leg, opening);
    const wait = quoteCheck(snapshot, leg, row, date, opening > 0, preview);
    if (wait) return {wait:`${leg.label}：${wait}`};
    let price;
    if (preview && order.type==='limit' && order.kind==='single') {
      price=n(order.limitPrice);
    } else if (preview && row.paperBook) {
      price = order.type === 'limit' ? n(order.limitPrice) :
        [row.close,leg.side === 'buy' ? row.ask : row.bid,row.referencePrice,row.markPrice].map(n).find(value => value > 0);
    } else if (preview) price = [row.settle,row.close,row.last,row.open,leg.side==='buy'?row.ask:row.bid].map(n).find(value=>value>0);
    else if (order.executionModel === 'legacy_single_v2') price = RULES[leg.instrument.class].tryFill({...order, ...leg}, row, cfg)?.price;
    else price = n(row.open);
    if (!(price > 0)) return {wait:`${leg.label}：缺少有效${preview ? '預估' : '成交'}價格或未達限價`, eligible:!preview && order.executionModel === 'legacy_single_v2' && [row.open,row.high,row.low,row.bid,row.ask].some(value=>n(value)>0)};
    if (opening && RULES[leg.instrument.class].cashFlow === 'margin' && !(n(row.initialAmount)>0 && n(row.maintenanceAmount)>0) && (!(n(row.initialRate) > 0) || !(n(row.maintenanceRate) > 0))) return {wait:`${leg.label}：保證金參數不足`};
    const costs = feeDetails(leg.instrument.class, leg.qty, leg.side, price, row, cfg);
    fills.push({leg, row, price, costs, fees:costs.total, allocations, opening}); increasing ||= opening > 0;
  }
  const limit = order.priceConstraint || {kind:'market'};
  let quote = null;
  if (limit.kind === 'futures_calendar_spread') {
    const sorted = fills.slice().sort((a,b) => a.leg.instrument.month.localeCompare(b.leg.instrument.month));
    if (multiplier(sorted[0].row,'stock_futures') !== multiplier(sorted[1].row,'stock_futures')) throw new Error('跨月價差需相同乘數');
    quote = money(sorted[1].price - sorted[0].price);
    if (!preview && (limit.direction === 'buy' ? quote > limit.limit : quote < limit.limit)) return {wait:'開盤跨月價差未達限價', eligible:true, quote};
  } else if (['max_debit','min_credit'].includes(limit.kind)) {
    quote = sumMoney(fills.map(f => money(sign(f.leg.side), f.price, multiplier(f.row,f.leg.instrument.class), f.leg.ratio)));
    if (!preview && quote > (limit.kind === 'max_debit' ? limit.limit : -limit.limit)) return {wait:'開盤淨額未達價格條件', eligible:true, quote};
  }
  if (increasing && candidate.risk?.status !== 'normal') return {wait:'帳戶風險處置中，暫停新增風險', eligible:false};
  for (const fill of fills) {
    const parts = [...fill.allocations.map(a => a.qty), ...(fill.opening ? [fill.opening] : [])];
    const feeParts = splitMoney(fill.fees, parts);
    fill.realized = 0;
    fill.allocations.forEach((allocation,index) => {
      const lot = candidate.lots[allocation.lotId];
      if (!lot || lot.comboId !== order.comboId || lot.legId !== fill.leg.legId || instrumentId(lot.instrument) !== instrumentId(fill.leg.instrument) || Math.sign(lot.qty) === sign(fill.leg.side) || multiplier(fill.row, fill.leg.instrument.class) !== lot.multiplier) throw new Error('指定平倉批次已失效');
      fill.realized = sumMoney([fill.realized, closeLot(candidate, lot, allocation.qty, fill.price, date, feeParts[index], order.id)]);
      updateMargin(lot, fill.price, fill.row);
    });
    if (fill.opening) fill.openMargin = openLot(candidate, order, {...fill.leg, qty:fill.opening}, fill.row, fill.price, date, feeParts.at(-1)).initialMargin;
  }
  rebuildPositions(candidate);
  const before = accountSummary(account), after = accountSummary(candidate);
  const cashRequired = Math.max(0, sumMoney([account.cash, -candidate.cash, after.initialMargin, -before.initialMargin]));
  const availableAfter = sumMoney([candidate.cash, -after.initialMargin, -otherReservations(account,order.id)]);
  if (increasing && availableAfter < 0 && !(preview && inspectFunds)) return {rejection:'可用資金不足（含全部腿價金、費稅、原始保證金與其他掛單預留）', cashRequired, availableAfter};
  const budget = account.combinations[order.comboId]?.budget ?? order.comboDefinition?.budget;
  const comboMargin = sumMoney(activeLots(candidate,order.comboId).map(l => l.initialMargin));
  const comboCost = sumMoney(activeLots(candidate,order.comboId).filter(l => RULES[l.instrument.class].cashFlow === 'cash').map(l => l.remainingBasis));
  if (increasing && budget && sumMoney([comboMargin,comboCost]) > budget) return {rejection:'成交後資金占用超過組合模擬預算'};
  return {candidate, fills, quote, cashRequired, availableAfter, increasing,
    cashChange:sumMoney([candidate.cash,-account.cash]), fees:sumMoney(fills.map(f => f.fees)),
    marginAfter:after.initialMargin, snapshotRevision:snapshot.revision || null, accountRevision:account.revision};
}

function commitOrder(account, order, snapshot, cfg, {allowUnreserved = false} = {}) {
  const candidate = clone(account);
  if(order.legs.some(l=>l.positionEffect!=='close')&&candidate.orders.some(o=>o.status==='pending'&&o.reservationRequired))throw new Error('舊掛單尚未完成資金預留，請先同步或取消該單');
  candidate.combinations[order.comboId] = clone(order.comboDefinition || candidate.combinations[order.comboId]);
  for (const leg of order.legs) if (leg.positionEffect !== 'open') order.reservation.allocations.push(...allocationsFor(candidate,order.comboId,leg,order.id));
  for (const leg of order.legs) ensureNoOpposition(candidate,order,leg,leg.positionEffect === 'open');
  if (snapshot) {
    const preview = planComboFill(candidate,order,snapshot,cfg,{preview:true});
    if (preview.wait || preview.rejection) throw new Error(preview.wait || preview.rejection);
    order.reservation.cash = preview.cashRequired;
    order.preview = {date:snapshot.date, fees:preview.fees, cashChange:preview.cashChange, marginAfter:preview.marginAfter, quote:preview.quote};
  } else if (!allowUnreserved) throw new Error('下單需要最新快照與資金預估');
  candidate.orders.push(clone(order)); candidate.seq++;
  record(candidate,{kind:'place_combo', order});
  Object.assign(account,candidate);
  return account.orders.at(-1);
}

export function previewComboOrder(account, spec, snapshot, cfg) {
  const order = makeOrder(account,spec);
  return {...planComboFill(account,order,snapshot,cfg,{preview:true}), order};
}
export function placeComboOrder(account, spec, snapshot, cfg) {
  if (spec.clientRequestId) {const old = account.orders.find(o => o.clientRequestId === spec.clientRequestId); if (old) return old;}
  if (cfg?.combination?.enabled === false) throw new Error('組合新倉目前已關閉');
  const order = makeOrder(account,spec);
  return commitOrder(account,order,snapshot,cfg);
}
function singleDraft(candidate, spec, cfg) {
  const inst = instrument(spec.instrument), qty = positiveInteger(spec.qty,'數量');
  if (!['buy','sell'].includes(spec.side) || !['market','limit'].includes(spec.type || 'market')) throw new Error('委託方向或類型無效');
  if (spec.type === 'limit' && !(n(spec.limitPrice) > 0)) throw new Error('限價必須大於零');
  const combo = singleCombination(candidate,inst,spec.label);
  const order = {id:`o${candidate.seq+1}`, kind:'single', comboId:combo.id, comboDefinition:clone(combo), cycleId:combo.cycleId,
    instrument:inst, side:spec.side, qty, type:spec.type || 'market', limitPrice:spec.type === 'limit' ? Number(spec.limitPrice) : null,
    label:spec.label || inst.key, units:qty, action:'auto', status:'pending', createdAfter:candidate.lastProcessed,
    createdAt:new Date().toISOString(), daysPending:0, fill:null, validEligibleDays:cfg?.fill?.expire_after_days || 5,
    executionModel:'legacy_single_v2', reservation:{cash:0,allocations:[]},
    legs:[{legId:combo.legs[0].legId, instrument:inst, label:spec.label || inst.key, side:spec.side, ratio:1, qty, positionEffect:'auto'}]};
  return order;
}
export function inspectSingleOrder(account, spec, snapshot, cfg) {
  // singleCombination may register a new definition. Never register it on the live account.
  const candidate = {...account, combinations:{...account.combinations}};
  const order = singleDraft(candidate, spec, cfg);
  const plan = planComboFill(candidate, order, snapshot, cfg, {preview:true, inspectFunds:true});
  if (plan.wait || plan.rejection) throw new Error(plan.wait || plan.rejection);
  return plan;
}
export function placeSingleOrder(account, spec, snapshot, cfg) {
  const candidate = clone(account), order = singleDraft(candidate, spec, cfg);
  if (!snapshot) throw new Error('新版單筆委託需要最新快照');
  commitOrder(candidate,order,snapshot,cfg); Object.assign(account,candidate);
  return account.orders.at(-1);
}

export function closeCombination(account, comboId, units, snapshot, cfg, options = {}) {
  const combo = account.combinations[comboId];
  if (!combo) throw new Error('組合不存在');
  const state = comboSummary(account,comboId), legs = [];
  if (!activeLots(account,comboId).length) throw new Error('組合沒有持倉');
  const all = units === null || units === undefined;
  if (!all && state.structureStatus !== 'intact') throw new Error('組合已拆腿，請按實際持倉全部平倉');
  if (state.structureStatus !== 'intact' && options.priceConstraint?.kind && options.priceConstraint.kind !== 'market') throw new Error('已拆腿組合只接受依實際剩餘數量的模擬市價平倉');
  const count = all ? state.units : positiveInteger(units,'減碼組數');
  if (!all && count > state.units) throw new Error('減碼組數超過持倉');
  for (const original of combo.legs) {
    const lots = activeLots(account,comboId).filter(l => l.legId === original.legId);
    const qty = all ? lots.reduce((n,l) => n+Math.abs(l.qty),0) : original.ratio*count;
    if (qty) legs.push({...clone(original), side:lots[0].qty > 0 ? 'sell' : 'buy', qty, positionEffect:'close'});
  }
  const order = {id:`o${account.seq+1}`, kind:combo.mode === 'single' ? 'single' : 'combo', comboId, cycleId:combo.cycleId,
    label:combo.name, action:all ? 'close' : 'reduce', units:count || 1, legs,
    priceConstraint:constraint(options.priceConstraint,legs), status:'pending', daysPending:0, fill:null,
    createdAfter:account.lastProcessed, createdAt:new Date().toISOString(), validEligibleDays:options.validEligibleDays || 5,
    executionModel:'daily_open_all_or_none_v1', reservation:{cash:0,allocations:[]}};
  return commitOrder(account,order,snapshot,cfg);
}
export function closeCombinationLeg(account,comboId,legId,snapshot,cfg){
  const combo=account.combinations[comboId],original=combo?.legs.find(l=>l.legId===legId);
  const lots=activeLots(account,comboId).filter(l=>l.legId===legId);
  if(!original||!lots.length)throw new Error('指定腿沒有持倉');
  const qty=lots.reduce((n,l)=>n+Math.abs(l.qty),0);
  const leg={...clone(original),side:lots[0].qty>0?'sell':'buy',qty,positionEffect:'close'};
  const order={id:`o${account.seq+1}`,kind:'combo',comboId,cycleId:combo.cycleId,label:`${combo.name}／主動拆腿`,action:'split',units:1,legs:[leg],
    priceConstraint:{kind:'market'},status:'pending',daysPending:0,fill:null,createdAfter:account.lastProcessed,createdAt:new Date().toISOString(),validEligibleDays:5,
    executionModel:'daily_open_all_or_none_v1',reservation:{cash:0,allocations:[]}};
  return commitOrder(account,order,snapshot,cfg);
}
export function cancelComboOrder(account, id) {
  const order = account.orders.find(o => o.id === id);
  if (order?.status === 'pending') {order.status='cancelled'; order.reservation={cash:0,allocations:[]}; record(account,{kind:'cancel_combo',orderId:id});}
  return order;
}
export function replaceComboOrder(account, id, spec, snapshot, cfg) {
  const candidate = clone(account), old = candidate.orders.find(o => o.id === id);
  if (!old || old.status !== 'pending' || old.action !== 'open' || old.kind !== 'combo') throw new Error('目前只能修改待成交的組合開倉單');
  cancelComboOrder(candidate,id);
  const replacement = placeComboOrder(candidate,{...spec,comboId:old.comboId},snapshot,cfg);
  Object.assign(account,candidate); return replacement;
}

export function replayComboCommands(account,journal,date,inclusive=false) {
  while (account.commandCursor < journal.length) {
    const command = journal[account.commandCursor];
    if (command.after && (inclusive ? command.after > date : command.after >= date)) break;
    if (command.kind === 'place_combo') {
      const order = clone(command.order);
      if (order.comboDefinition) {
        const prior = account.combinations[order.comboId];
        account.combinations[order.comboId] = {...clone(order.comboDefinition), history:prior?.history || []};
      }
      account.orders.push(order); account.seq = Math.max(account.seq,Number(order.id.slice(1)));
    } else if (command.kind === 'cancel_combo') {
      const order = account.orders.find(o => o.id === command.orderId);
      if (order?.status === 'pending') {order.status='cancelled'; order.reservation={cash:0,allocations:[]};}
    } else throw new Error('不支援的組合指令');
    account.commandCursor++; account.revision++;
  }
}

function endingPrice(lot,row,date,cfg) {
  if (!row) throw new Error(`${lot.label} 缺少評價資料`);
  if (row.paperBook && lot.instrument.class === 'warrants') {
    if (Number.isFinite(row.settlementPrice) && row.settlementPrice >= 0 && (row.settlementOnly || date >= row.expiry))
      return {price:row.settlementPrice,expiry:'warrant_expiry',fee:0};
    if (row.settlementPending || date >= row.expiry)
      return {price:n(row.markPrice) ?? lot.markPrice,pending:true};
  }
  if(row.contractEvents?.some(event=>event.requiresTransformation)&&lot.openedAt<date)throw new Error(`${lot.label} 遇契約調整事件，需先完成部位轉換才能繼續`);
  if (multiplier(row,lot.instrument.class) !== lot.multiplier || row.adjusted) throw new Error(`${lot.label} 契約規格已變更，等待事件處理`);
  const expiry = row.settlementDate || row.expiry;
  if (expiry && date >= expiry) {
    if (lot.instrument.class === 'stock_futures') {
      if (n(row.finalSettlement) === null) throw new Error('期貨最後結算價尚未公布');
      return {price:n(row.finalSettlement), expiry:'final_settlement', fee:0};
    }
    const underlying = n(lot.instrument.class === 'warrants' ? row.underlyingClose : row.finalSettlement);
    if (underlying === null || n(row.strike) === null || !['C','P'].includes(row.cp)) throw new Error('到期履約資料不足');
    const intrinsic = row.cp === 'C' ? Math.max(0,underlying-row.strike) : Math.max(0,row.strike-underlying);
    if (lot.instrument.class === 'warrants') {
      if (!(n(row.ratio) > 0)) throw new Error('權證行使比例不足');
      if (cfg.combination?.settlement_mode === 'exact' && row.settlementModel !== 'official') throw new Error('精確模式需要官方權證結算資料');
      return {price:intrinsic*row.ratio, expiry:'warrant_expiry',fee:0, approximation:row.settlementModel !== 'official'};
    }
    return {price:intrinsic, expiry:'option_expiry', fee:intrinsic > 0 ? money(underlying,lot.multiplier,Math.abs(lot.qty),row.settlementTaxRate ?? cfg.fees.stock_options.tax_rate_settlement) : 0};
  }
  const price = lot.instrument.class === 'warrants' ? n(row.close) ?? n(row.markPrice) ?? n(row.bid) ?? (row.paperBook ? lot.markPrice : null) : n(row.settle) ?? n(row.last);
  if (price === null || price < 0) throw new Error(`${lot.label} 缺少有效評價價`);
  if (lot.instrument.class === 'stock_futures' && !(n(row.initialAmount)>0 && n(row.maintenanceAmount)>0) && (!(n(row.initialRate) > 0) || !(n(row.maintenanceRate) > 0))) throw new Error('期貨保證金資料不足');
  return {price};
}

function terminal(order,status,reason,date,events) {
  order.status=status; order.reason=reason; order.reservation={cash:0,allocations:[]};
  events.push({date,type:`order_${status}`,orderId:order.id,reason});
}
function cancelRiskOrders(account,date,events) {
  for (const order of account.orders) if (order.status === 'pending' && order.legs?.some(l => l.positionEffect !== 'close')) terminal(order,'cancelled','帳戶風險處置取消新倉',date,events);
}
function riskAt(account,date,cfg,events,phase) {
  const s = accountSummary(account), ratio = cfg.margin?.liquidate_below_maintenance_ratio ?? 0.7;
  if (s.maintenance > 0 && account.cash < s.maintenance) {
    cancelRiskOrders(account,date,events);
    const liquidation = account.cash < money(s.maintenance,ratio) || account.risk?.status === 'liquidationPending';
    account.risk = {status:liquidation ? 'liquidationPending' : 'marginCall', since:account.risk?.since || date, phase};
    events.push({date,type:liquidation ? 'liquidation_pending' : 'margin_call',phase,equity:account.cash,maintenance:s.maintenance});
  } else if (account.risk?.status !== 'liquidationPending' || account.cash >= s.initialMargin) account.risk = {status:'normal'};
}
function liquidateOpen(account,snapshot,cfg,events) {
  if (account.risk?.status !== 'liquidationPending') return;
  const date=snapshot.date;
  const groups = Object.values(account.combinations).map(c => ({combo:c,state:comboSummary(account,c.id)})).filter(g => g.state.maintenance > 0)
    .sort((a,b) => (a.combo.liquidationPriority ?? 999) - (b.combo.liquidationPriority ?? 999) || b.state.maintenance-a.state.maintenance || a.combo.id.localeCompare(b.combo.id));
  for (const group of groups) {
    const lots=activeLots(account,group.combo.id);
    const canFill=l => complete(snapshot,l.instrument.class) && n(rowOf(snapshot,l.instrument)?.open)>0 && !rowOf(snapshot,l.instrument)?.settlementOnly;
    const targets=lots.every(canFill) ? lots : lots.filter(l => RULES[l.instrument.class].cashFlow === 'margin' && canFill(l));
    for (const order of account.orders) if (order.status==='pending' && order.reservation?.allocations?.some(a => targets.some(l => l.lotId===a.lotId))) terminal(order,'cancelled','強平釋放平倉數量鎖',date,events);
    const byLeg=new Map();
    for(const lot of targets){const key=`${lot.legId}|${instrumentId(lot.instrument)}`;if(!byLeg.has(key))byLeg.set(key,[]);byLeg.get(key).push(lot);}
    for (const lots of byLeg.values()) {
      const first=lots[0],row=rowOf(snapshot,first.instrument),price=n(row.open),quantities=lots.map(l=>Math.abs(l.qty));
      const fees=feesFor(first.instrument.class,quantities.reduce((a,b)=>a+b,0),first.qty>0?'sell':'buy',price,row,cfg);
      const parts=splitMoney(fees,quantities);
      lots.forEach((lot,index)=>{closeLot(account,lot,quantities[index],price,date,parts[index],`risk-${date}`,'liquidation');events.push({date,type:'liquidation',comboId:lot.comboId,lotId:lot.lotId,price,qty:quantities[index]});});
    }
    if (account.cash >= accountSummary(account).initialMargin) {account.risk={status:'normal'};break;}
  }
}

export function processComboSnapshot(account,snapshot,cfg) {
  if (account.lastProcessed && snapshot.date <= account.lastProcessed) return {account,events:[],skipped:true};
  let candidate=clone(account); const date=snapshot.date, events=[];
  let openingComplete=true;
  // Preflight every held lot, even one which could close today. Failure keeps the whole day unchanged.
  for (const lot of activeLots(candidate)) {
    if (!complete(snapshot,lot.instrument.class)) throw new Error(`${date} ${lot.instrument.class} 持倉行情不完整`);
    const row=rowOf(snapshot,lot.instrument); endingPrice(lot,row,date,cfg);
    if (RULES[lot.instrument.class].cashFlow==='margin') {
      if (n(row.open)>0 && !row.settlementOnly) markLot(candidate,lot,n(row.open),row,date,'開盤隔夜損益');
      else openingComplete=false;
    }
  }
  if (openingComplete) {riskAt(candidate,date,cfg,events,'open');liquidateOpen(candidate,snapshot,cfg,events);}
  const ids=candidate.orders.filter(o => o.status==='pending').map(o => o.id);
  for (const id of ids) {
    let order=candidate.orders.find(o => o.id===id);
    if (order.status!=='pending' || order.createdAfter && date<=order.createdAfter) continue;
    if (order.expiresOn && date>order.expiresOn) {terminal(order,'expired','已超過委託到期日',date,events);continue;}
    if (!openingComplete && order.legs.some(l => l.positionEffect!=='close')) {order.blockedReason='既有期貨缺少開盤評價，暫停新倉';continue;}
    let plan;
    try {plan=planComboFill(candidate,order,snapshot,cfg);}
    catch (error) {terminal(order,'rejected',error.message,date,events);continue;}
    if (plan.wait) {
      order.blockedReason=plan.wait;
      if (plan.eligible) order.daysPending++;
      if (order.daysPending >= (order.validEligibleDays || cfg.fill?.expire_after_days || 5)) terminal(order,'expired',plan.wait,date,events);
      continue;
    }
    if (plan.rejection) {terminal(order,'rejected',plan.rejection,date,events);continue;}
    candidate=plan.candidate; order=candidate.orders.find(o => o.id===id);
    order.status='filled'; order.blockedReason=null; order.reservation={cash:0,allocations:[]};
    order.fill={date,fees:plan.fees,quote:plan.quote,liquidityModel:'unmodeled',snapshotRevision:plan.snapshotRevision,
      legs:plan.fills.map(f => ({legId:f.leg.legId,key:f.leg.instrument.key,side:f.leg.side,qty:f.leg.qty,price:f.price,fees:f.fees,costs:f.costs,realized:f.realized}))};
    if (order.kind==='single') Object.assign(order.fill,order.fill.legs[0]);
    for (const fill of order.fill.legs) events.push({date,type:'fill',orderId:id,comboId:order.comboId,...fill});
  }
  for (const lot of activeLots(candidate)) {
    const row=rowOf(snapshot,lot.instrument), mark=endingPrice(lot,row,date,cfg);
    if (row.paperBook) lot.settlementPending = Boolean(mark.pending);
    if (mark.expiry) {
      closeLot(candidate,lot,Math.abs(lot.qty),mark.price,date,mark.fee,`expiry-${date}`,mark.expiry);
      lot.settlementApproximation=Boolean(mark.approximation);
      events.push({date,type:mark.expiry,comboId:lot.comboId,key:lot.instrument.key,approximation:Boolean(mark.approximation)});
      for (const order of candidate.orders) if (order.status==='pending' && order.reservation?.allocations.some(a => a.lotId===lot.lotId)) terminal(order,'cancelled','指定批次已到期',date,events);
    } else markLot(candidate,lot,mark.price,row,date,'收盤逐日結算');
  }
  riskAt(candidate,date,cfg,events,'close');
  candidate.lastProcessed=date; candidate.revision++;
  rebuildPositions(candidate); reconcileAccount(candidate);
  candidate.history.push({date,cash:candidate.cash,equity:accountSummary(candidate).equity});
  for (const combo of Object.values(candidate.combinations)) {
    const s=comboSummary(candidate,combo.id); combo.history.push({date,pnl:s.pnl,fees:s.fees,realized:s.realized,unrealized:s.unrealized});
  }
  Object.assign(account,candidate);
  return {account,events};
}
