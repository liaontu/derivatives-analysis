import { money, sumMoney, splitMoney } from './money.js';
import { RULES, n } from './rules.js';
import { lotUnrealized } from './positions.js';

export function multiplier(row, kind) {
  const value = n(kind === 'warrants' ? row?.units : row?.shares);
  if (!(value > 0)) throw new Error('缺少契約乘數');
  return value;
}
export function feesFor(kind, qty, side, price, row, cfg) {
  return feeDetails(kind, qty, side, price, row, cfg).total;
}
export function feeDetails(kind, qty, side, price, row, cfg) {
  const f = cfg.fees?.[kind];
  if (!f) throw new Error('缺少費稅規則');
  for (const value of Object.values(f)) if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('費稅參數無效');
  const mult = multiplier(row, kind);
  if (kind === 'warrants') {
    const commission = Math.max(f.min_commission, money(price, mult, qty, f.commission_rate, f.commission_discount));
    const taxRate = side === 'sell' ? f.tax_rate_sell : 0;
    const tax = money(price, mult, qty, taxRate);
    return {commission, tax, taxRate, multiplier:mult, total:sumMoney([commission, tax]),
      commissionRate:f.commission_rate, discount:f.commission_discount, minimum:f.min_commission};
  }
  const rate = row.taxRate ?? (kind === 'stock_futures' ? f.tax_rate : f.tax_rate_premium);
  if (!Number.isFinite(rate) || rate < 0) throw new Error('商品交易稅率無效');
  const commission = money(f.commission_per_lot, qty), tax = money(price, mult, qty, rate);
  return {commission, tax, taxRate:rate, multiplier:mult, total:sumMoney([commission, tax]),
    perLot:f.commission_per_lot};
}
export function post(account, {date, type, amount, lot, orderId = '', note = ''}) {
  amount = money(amount);
  account.cash = sumMoney([account.cash, amount]);
  account.ledger.push({ id: `e${++account.eventSeq}`, date, type, amount, comboId: lot?.comboId || null,
    cycleId: lot?.cycleId || null, lotId: lot?.lotId || null, legId: lot?.legId || null,
    key: lot?.instrument.key || '', orderId, note, cashAfter: account.cash });
}
export function updateMargin(lot, price, row) {
  if (RULES[lot.instrument.class].cashFlow !== 'margin' || !lot.qty) { lot.initialMargin = 0; lot.maintenance = 0; return; }
  if (n(row.initialAmount) > 0 && n(row.maintenanceAmount) > 0) {
    lot.initialMargin = money(row.initialAmount, Math.abs(lot.qty));
    lot.maintenance = money(row.maintenanceAmount, Math.abs(lot.qty));
    return;
  }
  if (!(n(row.initialRate) > 0) || !(n(row.maintenanceRate) > 0)) throw new Error('期貨保證金參數不足');
  lot.initialMargin = money(price, lot.multiplier, Math.abs(lot.qty), row.initialRate);
  lot.maintenance = money(price, lot.multiplier, Math.abs(lot.qty), row.maintenanceRate);
}
export function markLot(account, lot, price, row, date, phase) {
  if (n(price) === null || price < 0 || multiplier(row, lot.instrument.class) !== lot.multiplier) throw new Error('評價價格或乘數變更需處理契約事件');
  const value = money(price, lot.multiplier, Math.abs(lot.qty));
  const margin = RULES[lot.instrument.class].cashFlow === 'margin';
  if (margin) {
    const variation = money(Math.sign(lot.qty) * (value - lot.lastSettleValue));
    if (variation) post(account, {date, type:'variation_margin', amount:variation, lot, note:phase});
    lot.lastSettle = price; lot.lastSettleValue = value;
  }
  lot.markPrice = price; lot.markDate = date;
  lot.marketValue = margin ? 0 : money(Math.sign(lot.qty) * value);
  lot.unrealized = lotUnrealized(lot);
  if (!row.settlementOnly) updateMargin(lot, price, row);
}
export function openLot(account, order, leg, row, price, date, fees) {
  const mult = multiplier(row, leg.instrument.class), direction = leg.side === 'buy' ? 1 : -1;
  const value = money(price, mult, leg.qty), margin = RULES[leg.instrument.class].cashFlow === 'margin';
  const lot = {lotId:`${order.id}/${leg.legId}`, comboId:order.comboId, cycleId:order.cycleId, legId:leg.legId,
    instrument:leg.instrument, label:leg.label, qty:direction * leg.qty, openedQty:leg.qty,
    avgPrice:price, pnlBasisPrice:price, remainingBasis:value, lastSettle:price, lastSettleValue:value,
    multiplier:mult, fees, realizedGross:0, adjustment:0, unrealized:0,
    markPrice:price, markDate:date, marketValue:margin ? 0 : direction * value,
    initialMargin:0, maintenance:0, openedAt:date, meta:RULES[leg.instrument.class].meta(row)};
  if (account.lots[lot.lotId]) throw new Error('成交批次 ID 重複');
  updateMargin(lot, price, row);
  account.lots[lot.lotId] = lot;
  if (!margin) post(account, {date, type:'buy', amount:-direction * value, lot, orderId:order.id});
  post(account, {date, type:'fees', amount:-fees, lot, orderId:order.id});
  return lot;
}
export function closeLot(account, lot, qty, price, date, fees, orderId, type = 'sell') {
  const held = Math.abs(lot.qty), direction = Math.sign(lot.qty);
  if (!Number.isSafeInteger(qty) || qty <= 0 || qty > held) throw new Error('平倉批次數量不足');
  const [basis, remainingBasis] = splitMoney(lot.remainingBasis, [qty, held - qty]);
  const [settleValue, remainingSettle] = splitMoney(lot.lastSettleValue, [qty, held - qty]);
  const value = money(price, lot.multiplier, qty), margin = RULES[lot.instrument.class].cashFlow === 'margin';
  const realized = money(direction * (value - basis));
  lot.realizedGross = sumMoney([lot.realizedGross, realized]);
  lot.fees = sumMoney([lot.fees, fees]);
  post(account, {date, type:margin && type === 'sell' ? 'realized' : type, amount:margin ? money(direction * (value - settleValue)) : direction * value, lot, orderId, note:`平倉 ${qty} @ ${price}`});
  if (fees) post(account, {date, type:'fees', amount:-fees, lot, orderId});
  lot.qty -= direction * qty; lot.remainingBasis = remainingBasis; lot.lastSettleValue = remainingSettle;
  lot.markPrice = price; lot.markDate = date;
  lot.marketValue = margin ? 0 : money(price, lot.multiplier, lot.qty);
  lot.unrealized = lotUnrealized(lot);
  if (!lot.qty) {lot.initialMargin = 0; lot.maintenance = 0; lot.closedAt = date;}
  return realized;
}
