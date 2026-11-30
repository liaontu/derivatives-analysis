const codePattern = /^[0-9A-Z]{6}$/;
const recent = new Map();
export async function archiveFile(root, date, file) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^(?:catalog|[A-Z0-9]{2})$/.test(file)) throw Error('權證行情路徑錯誤。');
  const url = new URL('paper-warrants/' + date + '/' + file + '.json.gz',root).href;
  if (recent.has(url)) return recent.get(url);
  const pending = (async () => {
    const res = await fetch(url,{signal:AbortSignal.timeout(30000)});
    if (!res.ok) throw Error('無法載入 ' + date + ' 權證行情，請稍後重試。');
    const bytes = new Uint8Array(await res.arrayBuffer());
    const decoded = bytes[0] === 31 && bytes[1] === 139 ?
      new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))) : new Response(bytes);
    const doc = await decoded.json();
    if (doc.date !== date || !Array.isArray(file === 'catalog' ? doc.items : doc.rows)) throw Error('權證行情日期或格式錯誤。');
    return doc;
  })();
  if (recent.size >= 4) recent.delete(recent.keys().next().value);
  recent.set(url,pending);
  try { return await pending; } catch (e) { recent.delete(url); throw e; }
}

// Only fetch buckets needed by this ledger, never every warrant for every date.
export async function withWarrants(feed, load, {account, selected, journal} = {}) {
  const latest = feed.sessions.at(-1);
  const held = new Set(Object.values(account?.positions || {}).filter(p => p.qty && p.instrument.class === 'warrants').map(p => p.instrument.code));
  for (const o of account?.orders || []) if (o.status === 'pending' && o.instrument.class === 'warrants') held.add(o.instrument.code);
  const start = journal?.opened || account?.lastProcessed || latest.date;
  const commands = journal?.commands || [];
  const sessions = [];
  for (const s of feed.sessions) {
    if (!s.warrantBook || s.date < start) { sessions.push(s); continue; }
    const codes = new Set(held);
    if (s === latest) {
      if (codePattern.test(selected || '')) codes.add(selected);
      for (const r of s.rows) if (r.class === 'warrants' && codePattern.test(r.code)) codes.add(r.code);
    }
    for (const c of commands) if (c.date <= s.date && codePattern.test(c.key || '')) codes.add(c.key);
    if (!codes.size) { sessions.push(s); continue; }
    const rows = new Map(s.rows.map(r => [r.key,r]));
    const buckets = new Set([...codes].map(c => s.warrantBook.bucketScheme === 'hex16' ?
      (parseInt(c.slice(-2),36) % 16).toString(16).padStart(2,'0').toUpperCase() : c.slice(-2)));
    for (const suffix of buckets) {
      if (!s.warrantBook.buckets.includes(suffix)) continue;
      const doc = await load(s.date,suffix);
      for (const row of doc.rows) if (codes.has(row.code)) rows.set(row.code,{...row,paperBook:true});
    }
    sessions.push({...s,rows:[...rows.values()]});
  }
  return {...feed,sessions};
}
