// 模擬交易引擎：純函式，輸入帳戶狀態與一天的快照，輸出新狀態與事件。不碰 DOM，不碰儲存。
// 流程：成交待成交的委託 -> 每日評價與期貨逐日結算 -> 到期結算 -> 保證金檢查 -> 記錄權益。
import { RULES, round2, n } from './rules.js';
import { placeSingleOrder, cancelComboOrder, processComboSnapshot, replayComboCommands, accountSummary } from './combinations.js';
export { upgradeAccount, placeComboOrder, previewComboOrder, closeCombination, closeCombinationLeg, replaceComboOrder, summarizeCombination, reconcileAccount } from './combinations.js';
export const ENGINE_VERSION = 3;

export function createAccount({ id, name, cash } = {}) {
  const initial = cash === undefined ? 0 : Number(cash);
  if (!Number.isFinite(initial) || initial < 0) throw new Error('初始資金必須是非負有限數字');
  return {
    id: id || `acct-${Date.now().toString(36)}`,
    name: name || '模擬帳戶',
    cash: initial,
    initialCash: initial,
    createdAt: new Date().toISOString(),
    lastProcessed: null,   // 最近處理過的快照日期；新委託只能在之後的日期成交
    orders: [],
    positions: {},         // key -> position
    ledger: [],
    history: [],           // {date, cash, equity}
    seq: 0,
    schemaVersion: 2, engineVersion: ENGINE_VERSION,
    commands: [], commandCursor: 0, receipts: {}, replayBase: null,
  };
}

export function placeOrder(account, spec, snapshot, cfg) {
  if (account.schemaVersion === 3) return placeSingleOrder(account, spec, snapshot, cfg);
  const rule = RULES[spec.instrument?.class];
  if (!rule) throw new Error(`不支援的商品類別：${spec.instrument?.class}`);
  const qty = Number(spec.qty);
  if (!Number.isSafeInteger(qty) || qty <= 0) throw new Error('數量必須是正整數');
  if (!['buy', 'sell'].includes(spec.side)) throw new Error('方向必須是 buy 或 sell');
  const type = spec.type || 'market';
  if (!['market', 'limit'].includes(type)) throw new Error('不支援的委託類型');
  if (type === 'limit' && (!Number.isFinite(Number(spec.limitPrice)) || !(Number(spec.limitPrice) > 0))) throw new Error('限價單需要有效限價');
  const key = rule.key(spec.instrument);
  if (rule.cashFlow === 'cash' && spec.side === 'sell') {
    const held = account.positions[key]?.qty || 0;
    if (held < qty) throw new Error(`持倉只有 ${held}，不能賣出 ${qty}`);
  }
  const order = {
    id: `o${++account.seq}`,
    instrument: { ...spec.instrument, key },
    label: spec.label || key,
    side: spec.side, qty, type,
    limitPrice: type === 'limit' ? Number(spec.limitPrice) : null,
    status: 'pending',
    createdAfter: account.lastProcessed,
    createdAt: new Date().toISOString(),
    daysPending: 0,
    fill: null,
  };
  account.orders.push(order);
  account.commands ||= [];
  account.commands.push({ kind: 'place', after: account.lastProcessed, order: structuredClone(order) });
  account.commandCursor = account.commands.length;
  return order;
}

export function cancelOrder(account, orderId) {
  if (account.schemaVersion === 3) return cancelComboOrder(account, orderId);
  const order = account.orders.find((o) => o.id === orderId);
  if (order && order.status === 'pending') {
    order.status = 'cancelled';
    account.commands ||= [];
    account.commands.push({ kind: 'cancel', after: account.lastProcessed, orderId });
    account.commandCursor = account.commands.length;
  }
  return order;
}

function ledger(account, date, type, amount, key = '', note = '') {
  account.ledger.push({ date, type, key, amount: round2(amount), note, cashAfter: round2(account.cash) });
}

function getPosition(account, order) {
  const key = order.instrument.key;
  if (!account.positions[key] || account.positions[key].qty === 0) {
    account.positions[key] = { instrument: { ...order.instrument }, label: order.label, qty: 0, avgPrice: 0, lastSettle: null,
      unrealized: 0, marketValue: 0, initialMargin: 0, maintenance: 0, markPrice: null, markDate: null, openedAt: null, meta: {} };
  }
  return account.positions[key];
}

function applyFill(account, order, price, row, rule, cfg, date, events) {
  const fees = rule.fees(order, price, row, cfg);
  const mult = rule.multiplier(row);
  const signed = order.side === 'buy' ? order.qty : -order.qty;
  const pos = getPosition(account, order);
  const sameDirection = pos.qty === 0 || Math.sign(pos.qty) === Math.sign(signed);
  let realized = 0;

  if (rule.cashFlow === 'margin') {
    // 期貨：逐日結算。開倉時以成交價當作最近結算價；平倉時結算成交價與最近結算價的差額。
    if (sameDirection) {
      const total = Math.abs(pos.qty) + order.qty;
      pos.avgPrice = (pos.avgPrice * Math.abs(pos.qty) + price * order.qty) / total;
      pos.lastSettle = pos.qty === 0 ? price : ((pos.lastSettle * Math.abs(pos.qty) + price * order.qty) / total);
      pos.qty += signed;
    } else {
      const closing = Math.min(Math.abs(pos.qty), order.qty);
      realized = (price - pos.lastSettle) * mult * closing * Math.sign(pos.qty);
      account.cash += realized;
      ledger(account, date, 'realized', realized, pos.instrument.key, `平倉 ${closing} 口`);
      pos.qty += signed;
      if (Math.sign(pos.qty) !== Math.sign(pos.qty - signed) && pos.qty !== 0) { pos.avgPrice = price; pos.lastSettle = price; }
    }
  } else {
    if (signed > 0) {
      const cost = price * mult * order.qty;
      account.cash -= cost;
      ledger(account, date, 'buy', -cost, pos.instrument.key, `${order.qty} 張/口 @ ${price}`);
      pos.avgPrice = (pos.avgPrice * pos.qty + price * order.qty) / (pos.qty + order.qty);
      pos.qty += order.qty;
    } else {
      const proceeds = price * mult * order.qty;
      realized = (price - pos.avgPrice) * mult * order.qty;
      account.cash += proceeds;
      ledger(account, date, 'sell', proceeds, pos.instrument.key, `${order.qty} 張/口 @ ${price}，損益 ${round2(realized)}`);
      pos.qty -= order.qty;
    }
  }
  account.cash -= fees;
  ledger(account, date, 'fees', -fees, pos.instrument.key, order.id);
  pos.openedAt = pos.openedAt || date;
  if (rule.meta) pos.meta = rule.meta(row);
  pos.markPrice = price;
  pos.marketValue = rule.cashFlow === 'cash' ? round2(price * mult * pos.qty) : 0;
  pos.initialMargin = rule.cashFlow === 'margin' && pos.qty ? rule.initialMargin(price, row, pos.qty) : 0;
  order.status = 'filled';
  order.fill = { date, price, fees, realized: round2(realized) };
  events.push({ date, type: 'fill', orderId: order.id, key: pos.instrument.key, side: order.side, qty: order.qty, price, fees });
}

function processCore(account, snapshot, cfg) {
  const date = snapshot.date;
  const events = [];
  if (account.lastProcessed && date <= account.lastProcessed) return { account, events, skipped: true };
  const classes = snapshot.classes || {};
  const rowOf = (inst) => classes[inst.class]?.rows?.[inst.key] || null;
  const expireAfter = cfg.fill?.expire_after_days ?? 5;

  // 1. 成交
  for (const order of account.orders) {
    if (order.status !== 'pending') continue;
    if (order.createdAfter && date <= order.createdAfter) continue;
    const rule = RULES[order.instrument.class];
    const row = rowOf(order.instrument);
    order.daysPending += 1;
    const fill = row ? rule.tryFill(order, row, cfg) : null;
    if (fill) {
      if (rule.cashFlow === 'cash' && order.side === 'sell' && (account.positions[order.instrument.key]?.qty || 0) < order.qty) {
        order.status = 'rejected';
        events.push({ date, type: 'order_rejected', orderId: order.id, reason: '持倉不足' });
        continue;
      }
      const held = account.positions[order.instrument.key]?.qty || 0;
      const signed = order.side === 'buy' ? order.qty : -order.qty;
      const opening = rule.cashFlow === 'margin' && (!held || Math.sign(held) === Math.sign(signed) || order.qty > Math.abs(held));
      if (row.currency && row.currency !== 'TWD') throw new Error('目前帳戶僅支援新臺幣');
      if (opening && !(n(row.initialAmount)>0 && n(row.maintenanceAmount)>0) && (!(n(row.initialRate) > 0) || !(n(row.maintenanceRate) > 0))) throw new Error(`${date} ${order.instrument.key} 保證金資料不足，等待補齊`);
      const candidate = structuredClone(account);
      const candidateOrder = candidate.orders.find((o) => o.id === order.id);
      const candidateEvents = [];
      applyFill(candidate, candidateOrder, fill.price, row, rule, cfg, date, candidateEvents);
      const required = reservedMargin(candidate);
      if ((opening || (rule.cashFlow === 'cash' && order.side === 'buy')) && (!Number.isFinite(required) || candidate.cash - required < -0.005)) {
        order.status = 'rejected';
        order.reason = '可用資金不足（含費用與原始保證金）';
        events.push({ date, type: 'order_rejected', orderId: order.id, reason: order.reason });
        continue;
      }
      // Preserve the live orders array while committing the validated position/cash changes.
      account.cash = candidate.cash; account.positions = candidate.positions; account.ledger = candidate.ledger;
      Object.assign(order, candidateOrder);
      events.push(...candidateEvents);
    } else if (order.daysPending >= expireAfter) {
      order.status = 'expired';
      events.push({ date, type: 'order_expired', orderId: order.id });
    }
  }

  // 2. 每日評價與到期
  let unrealized = 0;
  let maintenance = 0;
  for (const pos of Object.values(account.positions)) {
    if (pos.qty === 0) continue;
    const rule = RULES[pos.instrument.class];
    const row = rowOf(pos.instrument);
    if (row) {
      const m = rule.mark(pos, row, cfg);
      if (m.variation) {
        account.cash += m.variation;
        ledger(account, date, 'variation_margin', m.variation, pos.instrument.key);
      }
      pos.unrealized = m.unrealized; pos.maintenance = m.maintenance; pos.markPrice = m.price; pos.markDate = date;
      pos.marketValue = rule.cashFlow === 'cash' ? round2(m.price * rule.multiplier(row) * pos.qty) : 0;
      pos.initialMargin = rule.cashFlow === 'margin' ? rule.initialMargin(m.price ?? pos.avgPrice, row, pos.qty) : 0;
      if (rule.meta) pos.meta = rule.meta(row);
    }
    if (!row) throw new Error(`${date} ${pos.instrument.key} 缺少評價或到期資料，等待補齊`);
    const ref = row;
    const s = ref ? rule.settle(pos, ref, date, cfg) : null;
    if (s) {
      account.cash += s.cash;
      ledger(account, date, s.type, s.cash, pos.instrument.key, s.note);
      events.push({ date, type: s.type, key: pos.instrument.key, cash: s.cash, note: s.note });
      pos.qty = 0; pos.unrealized = 0; pos.marketValue = 0; pos.initialMargin = 0; pos.maintenance = 0; pos.closedAt = date;
      continue;
    }
    unrealized += pos.unrealized || 0;
    maintenance += pos.maintenance || 0;
  }

  // 3. 保證金檢查
  // Cash-paid holdings are assets, but are not accepted as futures collateral in this model.
  const equity = account.cash;
  if (maintenance > 0 && equity < maintenance) {
    const ratio = cfg.margin?.liquidate_below_maintenance_ratio ?? 0.7;
    if (equity < maintenance * ratio) {
      events.push({ date, type: 'liquidation', equity: round2(equity), maintenance });
      for (const pos of Object.values(account.positions)) {
        if (pos.qty === 0 || RULES[pos.instrument.class].cashFlow !== 'margin') continue;
        const row = rowOf(pos.instrument);
        const price = row ? (row.settle ?? row.last ?? pos.lastSettle) : pos.lastSettle;
        const realized = round2((price - pos.lastSettle) * RULES[pos.instrument.class].multiplier(row || pos.meta) * pos.qty);
        account.cash += realized;
        ledger(account, date, 'liquidation', realized, pos.instrument.key, `強制平倉 @ ${price}`);
        const rule = RULES[pos.instrument.class];
        const fees = rule.fees({ qty: Math.abs(pos.qty), side: pos.qty > 0 ? 'sell' : 'buy' }, price, row || pos.meta, cfg);
        account.cash -= fees;
        ledger(account, date, 'fees', -fees, pos.instrument.key, '強制平倉費用');
        pos.qty = 0; pos.unrealized = 0; pos.marketValue = 0; pos.initialMargin = 0; pos.maintenance = 0; pos.closedAt = date;
      }
    } else {
      events.push({ date, type: 'margin_call', equity: round2(equity), maintenance });
    }
  }

  account.lastProcessed = date;
  account.history.push({ date, cash: round2(account.cash), equity: summary(account).equity });
  return { account, events };
}

export function sumUnrealized(account) {
  return Object.values(account.positions).reduce((a, p) => a + (p.qty ? (p.unrealized || 0) : 0), 0);
}

export function summary(account) {
  if (account.schemaVersion === 3) return accountSummary(account);
  const unrealized = sumUnrealized(account);
  const maintenance = Object.values(account.positions).reduce((a, p) => a + (p.qty ? (p.maintenance || 0) : 0), 0);
  const marketValue = Object.values(account.positions).reduce((sum, p) => sum + (p.qty && RULES[p.instrument.class].cashFlow === 'cash' ? (p.marketValue ?? ((p.markPrice ?? p.avgPrice) * RULES[p.instrument.class].multiplier(p.meta) * p.qty)) : 0), 0);
  const initialMargin = reservedMargin(account);
  const equity = account.cash + marketValue;
  return { cash: round2(account.cash), marketValue: round2(marketValue), initialMargin, availableCash: round2(account.cash - initialMargin), unrealized: round2(unrealized), equity: round2(equity), maintenance: round2(maintenance),
    pnl: round2(equity - account.initialCash), pnlPct: account.initialCash ? round2((equity / account.initialCash - 1) * 100) : 0,
    openPositions: Object.values(account.positions).filter((p) => p.qty !== 0).length,
    pendingOrders: account.orders.filter((o) => o.status === 'pending').length };
}

export function reservedMargin(account) {
  return Object.values(account.positions).reduce((sum, p) => {
    if (!p.qty || RULES[p.instrument.class].cashFlow !== 'margin') return sum;
    return sum + (Number.isFinite(p.initialMargin) ? p.initialMargin : Infinity);
  }, 0);
}

/** One snapshot is a transaction: missing data cannot leave half-applied fills. */
export function processSnapshot(account, snapshot, cfg) {
  if (account.schemaVersion === 3) return processComboSnapshot(account, snapshot, cfg);
  if (account.lastProcessed && snapshot.date <= account.lastProcessed) return { account, events: [], skipped: true };
  const needed = new Set([
    ...account.orders.filter((o) => o.status === 'pending' && (!o.createdAfter || o.createdAfter < snapshot.date)).map((o) => o.instrument.class),
    ...Object.values(account.positions).filter((p) => p.qty).map((p) => p.instrument.class),
  ]);
  for (const kind of needed) {
    if ((snapshot.schemaVersion >= 2 && snapshot.classes?.[kind]?.complete !== true) || snapshot.classes?.[kind]?.complete === false) throw new Error(`${snapshot.date} ${kind} 資料未完整，等待補齊`);
  }
  const candidate = structuredClone(account);
  const result = processCore(candidate, snapshot, cfg);
  Object.assign(account, candidate);
  return { ...result, account };
}

export function replayCommands(account, journal, date, inclusive = false) {
  if (account.schemaVersion === 3) return replayComboCommands(account, journal, date, inclusive);
  account.commandCursor ||= 0;
  while (account.commandCursor < journal.length) {
    const command = journal[account.commandCursor];
    if (command.after && (inclusive ? command.after > date : command.after >= date)) break;
    if (command.kind === 'place') {
      account.orders.push(structuredClone(command.order));
      account.seq = Math.max(account.seq, Number(command.order.id.slice(1)));
    } else if (command.kind === 'cancel') {
      const order = account.orders.find((o) => o.id === command.orderId);
      if (order?.status === 'pending') order.status = 'cancelled';
    } else throw new Error('不支援的交易指令');
    account.commandCursor++;
  }
}
