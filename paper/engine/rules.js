// 各類商品的規則：成交價、費用、每日評價、到期結算。
// 每個規則物件的介面相同，引擎只透過這些方法操作，新增商品類別時加一個物件即可。
// 規則說明見 docs/10-paper-trading.md。

export const n = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) ? null : Number(v);
export const round2 = (v) => Math.round(v * 100) / 100;

// 共用的成交價判定：市價單用開盤價，沒有開盤價就用最佳買賣價；限價單看當日高低價是否觸及。
export function fillPrice(order, row) {
  if (row.paperDaily && (row.noTrade || !(n(row.open)>0) ||
      ('volume' in row && !(n(row.volume)>0)) ||
      (n(row.high)!==null && n(row.high)<n(row.open)) ||
      (n(row.low)!==null && n(row.low)>n(row.open)))) return null;
  if (row.settlementOnly || row.tradingHalt || (row.paperBook && !(row.volume > 0 && row.open > 0))) return null;
  const positive = (value) => n(value) > 0 ? n(value) : null;
  const open = positive(row.open), high = positive(row.high), low = positive(row.low), bid = positive(row.bid), ask = positive(row.ask);
  if (order.type === 'market') {
    if (open !== null) return open;
    return order.side === 'buy' ? ask : bid;
  }
  const limit = order.limitPrice;
  if (order.side === 'buy') {
    if (open !== null && open <= limit) return open;
    if (low !== null && low <= limit) return limit;
    if (open === null && ask !== null && ask <= limit) return ask;
    return null;
  }
  if (open !== null && open >= limit) return open;
  if (high !== null && high >= limit) return limit;
  if (open === null && bid !== null && bid >= limit) return bid;
  return null;
}

const intrinsic = (cp, S, K) => (cp === 'C' ? Math.max(0, S - K) : Math.max(0, K - S));

export const stockFutures = {
  class: 'stock_futures',
  cashFlow: 'margin',                       // 成交不付價金，只凍結保證金
  key: (i) => `${i.contract}:${i.month}`,
  multiplier: (row) => n(row?.shares) || 2000,
  tryFill(order, row) { const p = fillPrice(order, row); return p === null ? null : { price: p }; },
  fees(order, price, row, cfg) {
    const f = cfg.fees.stock_futures;
    return round2(f.commission_per_lot * order.qty + price * this.multiplier(row) * order.qty * (row.taxRate ?? f.tax_rate));
  },
  initialMargin(price, row, qty) { return n(row.initialAmount)>0 ? round2(row.initialAmount*Math.abs(qty)) : n(row.initialRate) > 0 ? round2(price * this.multiplier(row) * Math.abs(qty) * n(row.initialRate)) : null; },
  meta: (row) => ({ settlementDate: row.settlementDate, finalSettlement: n(row.finalSettlement), settle: n(row.settle), shares: n(row.shares), initialRate: n(row.initialRate), maintenanceRate: n(row.maintenanceRate), initialAmount:n(row.initialAmount), maintenanceAmount:n(row.maintenanceAmount), currency:row.currency || 'TWD' }),
  mark(pos, row) {
    const mult = this.multiplier(row);
    const settle = n(row.settle) ?? n(row.last);
    if (settle === null || (!row.settlementOnly && !(n(row.initialAmount)>0 && n(row.maintenanceAmount)>0) && (!(n(row.maintenanceRate) > 0) || !(n(row.initialRate) > 0)))) throw new Error('期貨評價或保證金資料不足');
    const variation = (settle === null || pos.lastSettle === null || pos.lastSettle === undefined) ? 0 : (settle - pos.lastSettle) * mult * pos.qty;
    if (settle !== null) pos.lastSettle = settle;
    const value = Math.abs(pos.qty) * (settle ?? pos.avgPrice) * mult;
    return { price: settle, variation: round2(variation), unrealized: 0, maintenance: n(row.maintenanceAmount)>0 ? round2(row.maintenanceAmount*Math.abs(pos.qty)) : round2(value * (n(row.maintenanceRate) ?? 0)) };
  },
  settle(pos, row, date) {
    if (!row.settlementDate || date < row.settlementDate) return null;
    const price = n(row.finalSettlement);
    if (price === null) throw new Error('最後結算價尚未公布，等待補齊');
    const cash = round2((price - pos.lastSettle) * this.multiplier(row) * pos.qty);
    return { type: 'final_settlement', cash, note: `最後結算價 ${price}` };
  },
};

export const stockOptions = {
  class: 'stock_options',
  cashFlow: 'cash',                         // 骨架只做買方：買進付權利金，賣出只能平倉
  key: (i) => `${i.contract}:${i.month}:${Number(i.strike)}:${i.cp}`,
  multiplier: (row) => n(row?.shares) || 2000,
  tryFill(order, row) { const p = fillPrice(order, row); return p === null ? null : { price: p }; },
  fees(order, price, row, cfg) {
    const f = cfg.fees.stock_options;
    return round2(f.commission_per_lot * order.qty + price * this.multiplier(row) * order.qty * (row.taxRate ?? f.tax_rate_premium));
  },
  meta: (row) => ({ settlementDate: row.settlementDate, finalSettlement: n(row.finalSettlement), underlyingClose: n(row.underlyingClose), strike: n(row.strike), cp: row.cp, shares: n(row.shares) }),
  mark(pos, row) {
    const price = n(row.settle) ?? n(row.last) ?? (row.settlementOnly ? pos.markPrice ?? pos.avgPrice : null);
    if (price === null) throw new Error('選擇權評價資料不足');
    return { price, variation: 0, unrealized: round2((price - pos.avgPrice) * this.multiplier(row) * pos.qty), maintenance: 0 };
  },
  settle(pos, row, date, cfg) {
    if (!row.settlementDate || date < row.settlementDate) return null;
    const S = n(row.finalSettlement);
    const K = n(row.strike);
    if (S === null || K === null) throw new Error('選擇權結算資料不足，等待補齊');
    const mult = this.multiplier(row);
    const value = intrinsic(row.cp, S, K) * mult * pos.qty;
    const tax = value > 0 ? S * mult * pos.qty * (row.settlementTaxRate ?? cfg.fees.stock_options.tax_rate_settlement) : 0;
    return { type: 'option_expiry', cash: round2(value - tax), note: `結算價 ${S}，履約價 ${K}` };
  },
};

export const warrants = {
  class: 'warrants',
  cashFlow: 'cash',
  key: (i) => i.paperExpiry ? i.code + '@' + i.paperExpiry : i.code,
  multiplier: (row) => n(row?.units) || 1000,
  tryFill(order, row) { const p = fillPrice(order, row); return p === null ? null : { price: p }; },
  fees(order, price, row, cfg) {
    const f = cfg.fees.warrants;
    const value = price * this.multiplier(row) * order.qty;
    const commission = Math.max(f.min_commission, value * f.commission_rate * f.commission_discount);
    const tax = order.side === 'sell' ? value * f.tax_rate_sell : 0;
    return round2(commission + tax);
  },
  meta: (row) => ({ expiry: row.expiry, lastTrade: row.lastTrade, strike: n(row.strike), ratio: n(row.ratio), cp: row.cp, underlyingClose: n(row.underlyingClose), units: n(row.units) }),
  mark(pos, row) {
    const price = n(row.close) ?? n(row.bid) ?? (row.settlementOnly ? pos.markPrice ?? pos.avgPrice : null);
    if (price === null) throw new Error('權證評價資料不足');
    return { price, variation: 0, unrealized: round2((price - pos.avgPrice) * this.multiplier(row) * pos.qty), maintenance: 0 };
  },
  settle(pos, row, date) {
    if (!row.expiry || date < row.expiry) return null;
    const S = n(row.underlyingClose), K = n(row.strike), r = n(row.ratio);
    if (S === null || K === null || !(r > 0)) throw new Error('權證結算資料不足，等待補齊');
    return { type: 'warrant_expiry', cash: round2(intrinsic(row.cp, S, K) * r * this.multiplier(row) * pos.qty), note: `標的 ${S}，履約價 ${K}，行使比例 ${r}` };
  },
};

export const RULES = { stock_futures: stockFutures, stock_options: stockOptions, warrants };
