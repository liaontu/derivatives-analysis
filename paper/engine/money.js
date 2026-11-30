// Exact decimal products, rounded once to the simulator's NT$ 0.01 ledger unit.
// BigInt stays inside this module; persisted amounts remain safe JSON numbers.
function decimal(value) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) throw new Error('金額或價格無效');
  const text = String(value).trim().replace(/^([+-]?)\./, '$10.');
  const match = text.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i);
  if (!match) throw new Error('十進位數值無效');
  const scale = (match[3]?.length || 0) - Number(match[4] || 0);
  if (Math.abs(scale) > 100) throw new Error('金額精度超出範圍');
  let integer = BigInt(`${match[1] === '-' ? '-' : ''}${match[2]}${match[3] || ''}`);
  if (scale < 0) integer *= 10n ** BigInt(-scale);
  return [integer, Math.max(0, scale)];
}
export function cents(...values) {
  let integer = 1n, scale = 0;
  for (const value of values) { const [v, s] = decimal(value); integer *= v; scale += s; }
  const negative = integer < 0n;
  if (negative) integer = -integer;
  if (scale <= 2) integer *= 10n ** BigInt(2 - scale);
  else { const divisor = 10n ** BigInt(scale - 2); integer = (integer + divisor / 2n) / divisor; }
  const result = Number(negative ? -integer : integer);
  if (!Number.isSafeInteger(result)) throw new Error('金額超出安全計算範圍');
  return result;
}
function fromCents(minor) {
  const value = minor / 100;
  if (cents(value) !== minor) throw new Error('金額無法以安全分位精度保存');
  return value;
}
export const money = (...values) => fromCents(cents(...values));
export function sumMoney(values) {
  const sum = values.reduce((total, value) => total + BigInt(cents(value)), 0n);
  if (sum > BigInt(Number.MAX_SAFE_INTEGER) || sum < -BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('金額總和超出範圍');
  return fromCents(Number(sum));
}
export function splitMoney(value, weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total) || total <= 0) throw new Error('費用分攤數量無效');
  const minor = BigInt(cents(value)), denominator = BigInt(total);
  let used = 0n;
  return weights.map((weight, index) => {
    const part = index === weights.length - 1 ? minor - used : minor * BigInt(weight) / denominator;
    used += part;
    return fromCents(Number(part));
  });
}
