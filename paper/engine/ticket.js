// A read-only round trip at the ticket's assumed fill. All cash arithmetic uses ledger cents.
import {inspectSingleOrder} from './combinations.js';
import {feeDetails} from './accounting.js';
import {accountSummary, instrumentId} from './positions.js';
import {money, splitMoney, sumMoney} from './money.js';

// Upper bounds are exclusive. Price bands and ticks are in hundredths of a point / NT dollar.
// https://www.taifex.com.tw/cht/2/tXO   https://www.taifex.com.tw/cht/2/tMF
// https://twse-regulation.twse.com.tw/m/LawContent.aspx?FID=FL007277 (article 6)
function step(row, cents) {
  if (row.class === 'warrants') return cents < 500 ? 1 : cents < 1000 ? 5 : cents < 5000 ? 10 : cents < 10000 ? 50 : cents < 50000 ? 100 : 500;
  if (row.contract === 'TXO') return cents < 1000 ? 10 : cents < 5000 ? 50 : cents < 50000 ? 100 : cents < 100000 ? 500 : 1000;
  if (row.contract === 'TMF') return 100;
  return 1;
}

// Find the nearest profitable quote on the right side of zero, including minimum commissions
// and exit taxes recalculated at each candidate price. Never round toward a loss.
function threshold(row, direction, anchor, pnl) {
  const first = step(row, 0);
  if (direction < 0 && pnl(first / 100) < 0) return null;
  let lo = first, hi = Math.max(first + 1, Math.ceil(anchor * 100) + 1);
  while (direction > 0 ? pnl(hi / 100) < 0 : pnl(hi / 100) >= 0) {
    hi *= 2;
    if (!Number.isSafeInteger(hi)) return null;
  }
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    const wins = pnl(mid / 100) >= 0;
    if (direction > 0 ? wins : !wins) hi = mid;
    else lo = mid + 1;
  }
  const raw = direction > 0 ? lo : lo - 1;
  const tick = step(row, raw);
  const price = (direction > 0 ? Math.ceil(raw / tick) : Math.floor(raw / tick)) * tick / 100;
  return price > 0 && pnl(price) >= 0 ? price : null;
}

function holdingCost(account, allocation) {
  const lot = account.lots[allocation.lotId];
  if (lot.lotId.endsWith('/baseline')) return null; // Migrated mark, not an original paid basis.
  const held = Math.abs(lot.qty);
  const [basis] = splitMoney(lot.remainingBasis, [allocation.qty, held - allocation.qty]);
  // lot.fees includes earlier partial closes. Trace only the original debit for this lot.
  const entry = account.ledger.find(e => e.type === 'fees' && e.lotId === lot.lotId && e.orderId + '/' + lot.legId === lot.lotId);
  const initial = entry ? -entry.amount : held === lot.openedQty ? lot.fees : null;
  if (initial == null || !lot.openedQty) return null;
  const fees = splitMoney(initial, [lot.openedQty - held, held])[1];
  return {basis, fee:splitMoney(fees, [allocation.qty, held - allocation.qty])[0], qty:allocation.qty};
}

export function estimateTicket(account, spec, snapshot, cfg) {
  const plan = inspectSingleOrder(account, spec, snapshot, cfg);
  const {leg, row, price, costs, opening, allocations} = plan.fills[0];
  const {qty, side, instrument} = leg, kind = instrument.class, mult = costs.multiplier;
  const margin = kind === 'stock_futures', direction = side === 'buy' ? 1 : -1;
  const cash = accountSummary(account);
  const parts = [...allocations.map(x => x.qty), ...(opening ? [opening] : [])];
  const fees = splitMoney(costs.total, parts);
  const result = {
    date:snapshot.date, price, kind, qty, mult, side, opening, closing:qty-opening, margin,
    gross:money(price, mult, qty), commission:costs.commission, tax:costs.tax, fees:costs.total,
    reserved:plan.cashRequired, available:cash.availableCash, afterReserve:sumMoney([cash.availableCash,-plan.cashRequired]),
    cashChange:plan.cashChange, afterFill:plan.availableAfter, marginChange:sumMoney([plan.marginAfter,-cash.initialMargin]),
    shortage:opening ? Math.max(0,-plan.availableAfter) : 0
  };
  if (opening) {
    const basis = money(price, mult, opening);
    const entryFee = fees.at(-1);
    const exitFee = value => feeDetails(kind, opening, direction > 0 ? 'sell' : 'buy', value, row, cfg).total;
    const pnl = value => sumMoney([direction * money(value, mult, opening), -direction * basis, -entryFee, -exitFee(value)]);
    const target = threshold(row, direction, price, pnl);
    result.open = {direction, target, entryFee, exitFee:target == null ? null : exitFee(target)};
    if (target != null) {
      result.open.change = money(target - price);
      result.open.percent = money((target - price) / price * 100);
    }
    result.initialMargin = plan.fills[0].openMargin;
    // An add-on has two useful targets: this fill alone, and one exit for all same-side lots.
    const existing = Object.values(account.lots).filter(l => Math.sign(l.qty)===direction &&
      account.combinations[l.comboId]?.mode==='single' && instrumentId(l.instrument)===instrumentId(instrument));
    if (!allocations.length && existing.length && existing.every(l=>l.multiplier===mult)) {
      const lots=existing.map(l=>holdingCost(account,{lotId:l.lotId,qty:Math.abs(l.qty)}));
      if (lots.every(Boolean)) {
        const all=[...lots,{basis,qty:opening,fee:entryFee}];
        const total=all.reduce((sum,l)=>sum+l.qty,0);
        const paid=sumMoney(all.map(l=>l.basis)), charges=sumMoney(all.map(l=>l.fee));
        const exit = value => feeDetails(kind,total,direction>0?'sell':'buy',value,row,cfg).total;
        const net = value => sumMoney([direction * sumMoney(all.map(l=>money(value,mult,l.qty))), -direction * paid,-charges,-exit(value)]);
        result.combined={qty:total,target:threshold(row,direction,paid/mult/total,net)};
      }
    }
  }
  if (allocations.length) {
    const lots = allocations.map(a => holdingCost(account, a));
    if (lots.every(Boolean)) {
      const basis = sumMoney(lots.map(l => l.basis)), entry = sumMoney(lots.map(l => l.fee));
      const pnl = value => {
        const exit = splitMoney(feeDetails(kind, qty, side, value, row, cfg).total, parts).slice(0, lots.length);
        const gross = sumMoney(lots.map(l => money(value, mult, l.qty)));
        return sumMoney([-direction * gross, direction * basis, -entry, -sumMoney(exit)]);
      };
      result.close = {target:threshold(row,-direction,basis / mult / result.closing,pnl), pnl:pnl(price), entryFee:entry};
    }
  }
  return result;
}

// Only unopposed new positions have a monotonic cost. Closing and reversing use the locked lots.
export function quantityForBudget(ticket, budget, row, cfg) {
  if (!Number.isFinite(budget) || budget <= 0 || ticket.closing || !ticket.opening) return 0;
  const cap = Math.min(ticket.available, budget);
  const cost = n => {
    const principal = ticket.margin
      ? row.initialAmount > 0 && row.maintenanceAmount > 0 ? money(row.initialAmount, n) : money(ticket.price,ticket.mult,n,row.initialRate)
      : money(ticket.price, ticket.mult, n);
    return sumMoney([principal,feeDetails(ticket.kind,n,ticket.side,ticket.price,row,cfg).total]);
  };
  if (cap < cost(1)) return 0;
  let low=1, high=2;
  while (cost(high) <= cap) {
    low=high; high*=2;
    if (!Number.isSafeInteger(high)) throw new Error('金額超出安全計算範圍');
  }
  while (high-low>1) {
    const mid = low + Math.floor((high-low)/2);
    if (cost(mid) <= cap) low=mid;
    else high=mid;
  }
  return low;
}
