import {cancelOrder, createAccount, placeOrder, processSnapshot, upgradeAccount} from './engine/engine.js';

export function practiceMarket(data) {
  const dates = Object.keys(data.bars).sort();
  const rules = {fees: data.fees, margin: data.margin, fill: {expire_after_days: 5}};
  function snapshot(date) {
    const classes = {};
    data.contracts.forEach((contract, index) => {
      const [open, high, low, valuation] = data.bars[date][index];
      const group = classes[contract.class] ||= {complete: true, rows: {}};
      const mark = contract.class === 'warrants' ? 'close' : 'settle';
      group.rows[contract.key] = {...contract, open, high, low, [mark]: valuation};
    });
    return {schemaVersion: 3, date, revision: 'replay-1-' + date, classes};
  }
  function newAccount() {
    const account = upgradeAccount(createAccount({id: 'personal', name: '我的模擬帳戶', cash: 1000000}));
    processSnapshot(account, snapshot(dates[0]), rules);
    return account;
  }
  function nextDate(account) {
    const index = dates.indexOf(account.lastProcessed);
    if (index < 0) throw new Error('此帳戶的行情日期不在目前的練習期間內。');
    return dates[index + 1];
  }
  function advance(account) {
    const day = nextDate(account);
    if (!day) throw new Error('已到練習期間的最後一天。');
    const result = processSnapshot(account, snapshot(day), rules);
    if (!nextDate(account)) {
      for (const order of account.orders.filter(item => item.status === 'pending')) {
        cancelOrder(account, order.id);
        order.reason = '練習期間結束';
      }
    }
    return result.events;
  }
  function order(account, key, spec) {
    if (!nextDate(account)) throw new Error('本期已結束。請先檢視結果，或重新開始練習。');
    const contract = data.contracts.find(item => item.key === key);
    if (!contract) throw new Error('請選擇商品。');
    return placeOrder(account, {...spec, instrument: contract, label: contract.name}, snapshot(account.lastProcessed), rules);
  }
  return {dates, contracts: data.contracts, snapshot, nextDate, newAccount, advance, order};
}

// Read, validate the displayed revision, and write the entire ledger in one transaction.
export async function openLedger(mode = 'replay') {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('derivatives-paper-' + mode + '-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('ledger');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('無法開啟帳戶，請檢查瀏覽器的儲存權限。'));
  });
  return (expected, update) => new Promise((resolve, reject) => {
    const tx = db.transaction('ledger', 'readwrite');
    const store = tx.objectStore('ledger');
    const read = store.get('personal');
    let record, failure;
    read.onsuccess = () => {
      try {
        record = read.result;
        if (expected !== undefined && record?.version !== expected) {
          throw new Error('另一個視窗已變更帳戶。請重新整理後再試。');
        }
        if (update && (expected !== undefined || !record)) {
          const account = update(record?.account);
          record = {version: (record?.version || 0) + 1, account};
          store.put(record, 'personal');
        }
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(record);
    tx.onabort = () => reject(failure || new Error('帳戶寫入失敗，請檢查裝置儲存空間。'));
  });
}
