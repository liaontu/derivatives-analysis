export async function cloudRequest(command, currentVersion) {
  const headers = {Accept:'application/json'};
  if (command) headers['Content-Type'] = 'application/json';
  else if (currentVersion) headers['If-None-Match'] = '"' + currentVersion + '"';
  let result;
  try {
    result = await fetch('/api/account', {
      method:command ? 'POST' : 'GET', credentials:'same-origin', cache:'no-store', redirect:'error',
      headers, body:command ? JSON.stringify(command) : undefined, signal:AbortSignal.timeout(20000)
    });
  } catch {
    throw new Error('無法連到雲端帳戶。請確認網路與登入狀態，再同步委託紀錄。');
  }
  if (result.status === 304) return null;
  if (result.status === 401 || result.status === 403) throw new Error('請重新登入雲端帳戶。');
  const body = await result.json().catch(() => ({}));
  if (!result.ok) throw new Error(body.error || '暫時無法讀寫雲端帳戶，請重新同步。');
  if (!body.account || !body.version) throw new Error('請重新開啟雲端帳戶並登入。');
  return body;
}

export function exportJournal(account) {
  return {format:'derivatives-paper-journal-v1', opened:account.history[0].date,
    commands:account.commands.map(command => {
      if (command.kind === 'cancel_combo') return {action:'cancel', date:command.after, id:command.orderId};
      const order = command.order;
      if (command.kind !== 'place_combo' || order.kind !== 'single') throw new Error('這份紀錄包含不支援匯出的委託。');
      return {action:'order', date:command.after, key:order.instrument.code || order.instrument.key, side:order.side, qty:order.qty,
        type:order.type, limitPrice:order.limitPrice, createdAt:order.createdAt};
    })};
}
