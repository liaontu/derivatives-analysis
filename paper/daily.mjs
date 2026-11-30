import {cancelOrder, createAccount, placeOrder, processSnapshot, upgradeAccount} from './engine/engine.js';
import {archiveFile,withWarrants} from './warrants.mjs';

const file = '../data/derivatives/paper-market.json';
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
// The original single-warrant release stored this issue under its bare code.
const legacyIssue = r => r.code === '065059' && r.expiry === '2028-04-27';

export function dailyMarket(data, rules) {
  if (data.schemaVersion !== 1 || !data.sessions?.length) throw new Error('每日行情尚未發布。');
  const byDate = new Map();
  let previous;
  for (const session of data.sessions) {
    if (!datePattern.test(session.date) || !datePattern.test(session.nextSession) || session.nextSession <= session.date ||
        !session.rows?.length || (previous && (session.previousDate !== previous || previous >= session.date))) {
      throw new Error('每日行情日期不連續，已保留帳戶。');
    }
    byDate.set(session.date, session);
    previous = session.date;
  }
  const latest = data.sessions.at(-1);
  const contracts = latest.rows.filter(r => !r.settlementOnly && !(r.paperBook ? r.nextHalt : r.tradingHalt) && (!r.lastTrade || r.lastTrade >= latest.nextSession));
  const cutoff = Date.parse(latest.nextSession + 'T08:45:00+08:00');
  function snapshot(day) {
    const classes = {};
    for (const r of byDate.get(day).rows) {
      const group = classes[r.class] ||= {complete:true, rows:{}};
      group.rows[r.key] = r;
      if (r.paperBook) {
        for (const issue of [r,...(r.previousIssues || [])]) {
          group.rows[issue.code + '@' + issue.expiry] = {...issue,paperBook:true};
          if (legacyIssue(issue)) group.rows[issue.code] = {...issue,paperBook:true};
        }
      }
    }
    return {schemaVersion:3, date:day, revision:'official-daily-' + day, classes};
  }
  function newAccount() {
    const a = upgradeAccount(createAccount({id:'daily', name:'每日模擬帳戶', cash:1000000}));
    processSnapshot(a, snapshot(latest.date), rules);
    return a;
  }
  function settle(account) {
    if (!byDate.has(account.lastProcessed)) throw new Error('行情版本落後或缺少帳戶所需日期，請稍後同步。');
    for (const session of data.sessions) {
      if (session.date <= account.lastProcessed) continue;
      if (session.previousDate !== account.lastProcessed) throw new Error('缺少前一交易日，已暫停結算。');
      processSnapshot(account, snapshot(session.date), rules);
      const retired = new Set(session.rows.filter(r => r.settlementOnly || (r.lastTrade && r.lastTrade <= session.date)).map(r => r.key));
      for (const o of account.orders.filter(o => o.status === 'pending' && (retired.has(o.instrument.code || o.instrument.key) || o.instrument.paperExpiry <= session.date))) {
        cancelOrder(account, o.id);
        o.reason = '契約已結束交易';
      }
    }
  }
  function canOrder(now = Date.now()) { return now < cutoff; }
  function order(account, key, spec, now = Date.now()) {
    if (account.lastProcessed !== latest.date || !canOrder(now)) throw new Error('下一個交易時段已開盤，請等盤後行情發布再委託。');
    const instrument = contracts.find(c => c.key === key);
    if (!instrument) throw new Error('此契約已結束交易，請重新選擇。');
    const identity = instrument.paperBook && !legacyIssue(instrument) ? {...instrument,paperExpiry:instrument.expiry} : instrument;
    return placeOrder(account, {...spec, instrument:identity, label:instrument.name}, snapshot(latest.date), rules);
  }
  return {latest:latest.date, nextSession:latest.nextSession, warrantBook:latest.warrantBook, contracts, snapshot, settle, canOrder, newAccount, order};
}

export async function fetchDaily(rules, selection) {
  const cache = await globalThis.caches?.open('paper-daily-feed-' + location.pathname.replace(/index\.html$/, '')).catch(() => null);
  const url = new URL(file, document.baseURI).href;
  const load = (date, name) => archiveFile(new URL('./',url),date,name);
  try {
    const response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const market = dailyMarket(await withWarrants(await response.clone().json(),load,selection), rules);
    await cache?.put(url, response).catch(() => {});
    return {market, online:true};
  } catch (error) {
    const cached = await cache?.match(url);
    if (!cached) throw new Error('暫時無法取得每日行情。請連線並按「同步行情」重試。');
    return {market:dailyMarket(await cached.json(), rules), online:false};
  }
}
