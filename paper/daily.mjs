import {cancelOrder, createAccount, placeOrder, processSnapshot, upgradeAccount} from './engine/engine.js';
import {archiveFile,withWarrants} from './warrants.mjs';

const file = '../data/derivatives/paper-market.json';
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
// The original single-warrant release stored this issue under its bare code.
const legacyIssue = r => r.code === '065059' && r.expiry === '2028-04-27';

function validDay(value) {
  const time = Date.parse(value+'T00:00:00Z');
  return datePattern.test(value) && Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===value;
}

export function tradingWindow(calendar, day, next) {
  if (!['retained','verified'].includes(calendar?.status) || calendar.timeZone!=='Asia/Taipei' ||
      !calendar.version || !validDay(day) || !validDay(next) || day>=next) return false;
  const cursor=new Date(day+'T00:00:00Z');
  for (let i=0;i<=31;i++,cursor.setUTCDate(cursor.getUTCDate()+1)) {
    const key=cursor.toISOString().slice(0,10), year=calendar.years?.[key.slice(0,4)];
    if (!year?.closed || !year.opened || Array.isArray(year.closed) || Array.isArray(year.opened)) return false;
    const open=!(key in year.closed || key in (year.exceptions||{})) &&
      (key in year.opened || ![0,6].includes(cursor.getUTCDay()));
    if (!i && !open) return false;
    if (i && open) return next===key;
    if (key>=next) return false;
  }
  return false;
}

export function dailyMarket(data, rules) {
  if (data.schemaVersion !== 1 || !data.sessions?.length) throw new Error('每日行情尚未發布。');
  const byDate = new Map();
  let previous;
  for (const session of data.sessions) {
    if (!validDay(session.date) || !validDay(session.nextSession) || session.nextSession <= session.date ||
        !session.rows?.length || (previous && (session.previousDate !== previous || previous >= session.date))) {
      throw new Error('每日行情日期不連續，已保留帳戶。');
    }
    byDate.set(session.date, session);
    previous = session.date;
  }
  const latest = data.sessions.at(-1);
  const calendarOK = tradingWindow(data.calendar,latest.date,latest.nextSession);
  const calendarLabel = calendarOK ? (data.calendar.status==='retained'?'沿用核實日曆':'已核實日曆') : '日期未核實，暫停委託及撤單';
  const contracts = latest.rows.filter(r => !r.quoteUnavailable && !r.settlementOnly && !(r.paperBook ? r.nextHalt : r.tradingHalt) && (!r.lastTrade || r.lastTrade >= latest.nextSession));
  const cutoff = Date.parse(latest.nextSession + 'T08:45:00+08:00');
  function snapshot(day) {
    const classes = {};
    for (const r of byDate.get(day).rows) {
      const group = classes[r.class] ||= {complete:true, rows:{}};
      group.rows[r.key] = {...r, paperDaily:true};
      if (r.paperBook) {
        for (const issue of [r,...(r.previousIssues || [])]) {
          group.rows[issue.code + '@' + issue.expiry] = {...issue,paperBook:true,paperDaily:true};
          if (legacyIssue(issue)) group.rows[issue.code] = {...issue,paperBook:true,paperDaily:true};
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
    const pending=data.sessions.filter(session=>session.date>account.lastProcessed);
    if (pending.some(s=>!tradingWindow(data.calendar,s.previousDate,s.date))) throw new Error('未核實連續交易日，已暫停結算。');
    for (const session of pending) {
      if (session.previousDate !== account.lastProcessed) throw new Error('缺少前一交易日，已暫停結算。');
      processSnapshot(account, snapshot(session.date), rules);
      const retired = new Set(session.rows.filter(r => r.settlementOnly || (r.lastTrade && r.lastTrade <= session.date)).map(r => r.key));
      for (const o of account.orders.filter(o => o.status === 'pending' && (retired.has(o.instrument.code || o.instrument.key) || o.instrument.paperExpiry <= session.date))) {
        cancelOrder(account, o.id);
        o.reason = '契約已結束交易';
      }
    }
  }
  function canOrder(now = Date.now()) { return calendarOK && now < cutoff; }
  function orderInstrument(key) {
    const instrument = contracts.find(c => c.key === key);
    if (!instrument) throw new Error('此契約已結束交易，請重新選擇。');
    return instrument.paperBook && !legacyIssue(instrument) ? {...instrument,paperExpiry:instrument.expiry} : instrument;
  }
  function order(account, key, spec, now = Date.now()) {
    if (account.lastProcessed !== latest.date || !canOrder(now)) throw new Error('下一個交易時段已開盤，請等盤後行情發布再委託。');
    const instrument = orderInstrument(key);
    return placeOrder(account, {...spec, instrument, label:instrument.name}, snapshot(latest.date), rules);
  }
  return {calendarLabel, calendarOK, latest:latest.date, nextSession:latest.nextSession, warrantBook:latest.warrantBook, contracts, snapshot, settle, canOrder, newAccount, order, orderInstrument};
}

// Recreate the ledger from validated commands. Never accept balances or fills
// from an import. The caller commits only after the entire replay succeeds.
export function replayJournal(journal, feed, rules) {
  if (journal?.format!=='derivatives-paper-journal-v1' || !Array.isArray(journal.commands) ||
      journal.commands.length>5000) throw Error('交易紀錄格式或長度錯誤。');
  const start=feed.sessions.findIndex(s=>s.date===journal.opened);
  if(start<0) throw Error('找不到開戶日行情，無法還原。');
  let cursor=0,account;
  for(let i=start;i<feed.sessions.length;i++){
    const day=feed.sessions[i].date;
    const market=dailyMarket({...feed,sessions:feed.sessions.slice(Math.max(start,i-1),i+1)},rules);
    if(!account)account=market.newAccount();
    else market.settle(account);
    while(cursor<journal.commands.length && journal.commands[cursor]?.date===day){
      const cmd=journal.commands[cursor++];
      if(!market.calendarOK) throw Error('交易日曆待核實，無法還原。');
      if(cmd.action==='order'){
        const order=market.order(account,cmd.key,{qty:cmd.qty,side:cmd.side,type:cmd.type,limitPrice:cmd.limitPrice},Date.parse(day+'T16:00:00+08:00'));
        if(Number.isFinite(Date.parse(cmd.createdAt))){
          order.createdAt=new Date(cmd.createdAt).toISOString();
          account.commands.at(-1).order.createdAt=order.createdAt;
        }
      }else if(cmd.action==='cancel' && account.orders.some(o=>o.id===cmd.id && o.status==='pending')){
        cancelOrder(account,cmd.id);
      }else throw Error('無法核對委託或撤單。');
    }
  }
  if(cursor!==journal.commands.length)throw Error('交易日期缺漏或順序錯誤。');
  return account;
}

export async function fetchDaily(rules, selection) {
  const cache = await globalThis.caches?.open('paper-daily-feed-' + location.pathname.replace(/index\.html$/, '')).catch(() => null);
  const url = new URL(file, document.baseURI).href;
  const load = (date, name) => archiveFile(new URL('./',url),date,name);
  try {
    const response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const feed = await withWarrants(await response.clone().json(),load,selection);
    const market = dailyMarket(feed, rules);
    await cache?.put(url, response).catch(() => {});
    return {market, online:true, feed};
  } catch (error) {
    const cached = await cache?.match(url);
    if (!cached) throw new Error('暫時無法取得每日行情。請連線並按「同步行情」重試。');
    return {market:dailyMarket(await cached.json(), rules), online:false};
  }
}
