import { RULES } from './rules.js';
import { money, sumMoney } from './money.js';

export const instrumentId = (instrument) => `${instrument.class}|${instrument.key}`;
export const activeLots = (account, comboId) => Object.values(account.lots || {}).filter(l => l.qty && (!comboId || l.comboId === comboId));
export const lotUnrealized = (lot) => lot.qty ? money(Math.sign(lot.qty) * (money(lot.markPrice, lot.multiplier, Math.abs(lot.qty)) - lot.remainingBasis)) : 0;
export function instrument(spec) {
  const rule = RULES[spec?.class];
  if (!rule) throw new Error('不支援的商品類別');
  if (spec.class === 'warrants') {
    if (!/^[A-Za-z0-9]{1,24}$/.test(spec.code || '')) throw new Error('權證代碼無效');
  } else {
    if (!/^[A-Za-z0-9]{1,24}$/.test(spec.contract || '') || !/^\d{6}([WF][1-5])?$/.test(spec.month || '')) throw new Error('契約或月份無效');
    if (spec.class === 'stock_options' && (!(Number(spec.strike) > 0) || !['C', 'P'].includes(spec.cp))) throw new Error('選擇權履約條件無效');
  }
  const value = { class: spec.class };
  for (const key of ['code', 'contract', 'month', 'strike', 'cp']) if (spec[key] !== undefined) value[key] = spec[key];
  if (spec.class === 'warrants' && spec.paperExpiry) value.paperExpiry = spec.paperExpiry;
  value.key = rule.key(value);
  return value;
}
export function rebuildPositions(account) {
  const grouped = {};
  for (const lot of Object.values(account.lots)) {
    const key = instrumentId(lot.instrument);
    (grouped[key] ||= []).push(lot);
  }
  account.positions = {};
  for (const lots of Object.values(grouped)) {
    const live = lots.filter(l => l.qty), first = live[0] || lots.at(-1);
    const qty = live.reduce((sum, l) => sum + l.qty, 0), weight = live.reduce((sum, l) => sum + Math.abs(l.qty), 0);
    const mean = (field) => weight ? live.reduce((sum, l) => sum + l[field] * Math.abs(l.qty), 0) / weight : first[field];
    let key = first.instrument.key;
    if (account.positions[key]) key = instrumentId(first.instrument);
    account.positions[key] = {
      instrument: first.instrument, label: first.label, qty, avgPrice: mean('avgPrice'), lastSettle: mean('lastSettle'),
      markPrice: first.markPrice, markDate: first.markDate, openedAt: first.openedAt, meta: first.meta,
      unrealized: sumMoney(live.map(l => l.unrealized || 0)), marketValue: sumMoney(live.map(l => l.marketValue || 0)),
      initialMargin: sumMoney(live.map(l => l.initialMargin || 0)), maintenance: sumMoney(live.map(l => l.maintenance || 0)),
    };
  }
}
export function comboSummary(account, comboId, cycleId) {
  const combo = account.combinations[comboId];
  if (!combo) throw new Error('找不到組合');
  const lots = Object.values(account.lots).filter(l => l.comboId === comboId && (!cycleId || l.cycleId === cycleId));
  const current = lots.filter(l => l.qty);
  const archived = !cycleId ? combo.archived || {} : {};
  const realized = sumMoney([archived.realized || 0,...lots.map(l => l.realizedGross || 0)]);
  const unrealized = sumMoney(current.map(lotUnrealized));
  const fees = sumMoney([archived.fees || 0,...lots.map(l => l.fees || 0)]);
  const adjustments = sumMoney([archived.adjustments || 0,...lots.map(l => l.adjustment || 0)]);
  const pnl = sumMoney([realized, unrealized, adjustments, -fees]);
  const quantities = combo.legs.map(leg => ({legId: leg.legId, qty: current.filter(l => l.legId === leg.legId).reduce((n, l) => n + Math.abs(l.qty), 0), ratio: leg.ratio}));
  const counts = quantities.map(l => l.qty / l.ratio);
  const intact = !current.length || (counts.every(q => Number.isInteger(q) && q === counts[0]) && current.every(l => combo.legs.some(leg => leg.legId === l.legId)));
  const pending = account.orders.filter(o => o.comboId === comboId && o.status === 'pending');
  const history = combo.history || [];
  const previous = history.at(-1)?.date === account.lastProcessed ? history.at(-2) : history.at(-1);
  return { comboId, name: combo.name, realized, unrealized, fees, adjustments, pnl,
    todayPnl: money(pnl - (previous?.pnl || 0)),
    cashFlow: sumMoney([archived.cashFlow || 0,...account.ledger.filter(l => l.comboId === comboId && (!cycleId || l.cycleId === cycleId)).map(l => l.amount)]),
    marketValue: sumMoney(current.map(l => l.marketValue)), initialMargin: sumMoney(current.map(l => l.initialMargin)),
    maintenance: sumMoney(current.map(l => l.maintenance)), reserved: sumMoney(pending.map(o => o.reservation?.cash || 0)),
    units: intact ? (counts[0] || 0) : null, structureStatus: intact ? 'intact' : 'broken',
    status: current.length ? 'active' : pending.length ? 'pending' : lots.length || archived.lots ? 'closed' : 'draft',
    budgetReturn: combo.budget > 0 ? money(pnl / combo.budget * 100) : null, lots, pending, quantities,
  };
}
export function accountSummary(account) {
  const lots = activeLots(account);
  const marketValue = sumMoney(lots.map(l => l.marketValue || 0));
  const initialMargin = sumMoney(lots.map(l => l.initialMargin || 0));
  const maintenance = sumMoney(lots.map(l => l.maintenance || 0));
  const pendingCash = sumMoney(account.orders.filter(o => o.status === 'pending').map(o => o.reservation?.cash || 0));
  const equity = sumMoney([account.cash, marketValue]);
  const pnl = sumMoney([equity, -account.initialCash, -(account.netExternal || 0)]);
  return { cash: account.cash, marketValue, initialMargin, maintenance, pendingCash,
    availableCash: sumMoney([account.cash, -initialMargin, -pendingCash]), equity, pnl,
    pnlPct: account.initialCash ? money(pnl / account.initialCash * 100) : 0,
    unrealized: sumMoney(lots.map(lotUnrealized)),
    openPositions: new Set(lots.map(l => instrumentId(l.instrument))).size,
    pendingOrders: account.orders.filter(o => o.status === 'pending').length,
  };
}
export function reconcileAccount(account) {
  const totals = accountSummary(account);
  const attributed = sumMoney(Object.keys(account.combinations).map(id => comboSummary(account, id).pnl));
  const difference = sumMoney([totals.pnl, -attributed, -(account.legacyAdjustment || 0)]);
  const cashDifference = sumMoney([account.cash, -account.cashBaseline, -sumMoney(account.ledger.slice(account.ledgerBaseline).map(e => e.amount))]);
  if (difference || cashDifference) throw new Error(`帳務對帳不符：組合 ${difference}，現金 ${cashDifference}`);
  for (const lot of Object.values(account.lots)) {
    if (!account.combinations[lot.comboId] || !Number.isSafeInteger(lot.qty) || !Number.isFinite(lot.multiplier) || lot.multiplier <= 0) throw new Error('批次關聯或數量無效');
  }
  return { difference, cashDifference, equity: totals.equity, pnl: totals.pnl };
}
