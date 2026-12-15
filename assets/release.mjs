// Plain Pages checkouts and compact releases use the same logical file names.
const release = globalThis.document?.getElementById('release-data');
export const build = release ? JSON.parse(release.textContent) : null;
const maps = new Map();
const groupOf = key => key.includes('/') ? key.split('/')[0] : 'root';
async function checked(response, expected) {
  if (!response.ok || !expected) throw Error('資料版本不一致，請重新載入網站');
  const bytes = await response.arrayBuffer();
  const actual = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(v => v.toString(16).padStart(2,'0')).join('');
  if (actual !== expected) throw Error('資料校驗失敗，請重新載入網站');
  return bytes;
}
async function fetchAsset(path) {
  const response=await fetch(path,{cache:'no-cache'});
  if (![502,503,504].includes(response.status)) return response;
  const after=response.headers.get('retry-after');
  const delay=after==null?650:/^\d+$/.test(after)?Number(after)*1000:Date.parse(after)-Date.now();
  if (!Number.isFinite(delay)||delay>2500) return response;
  await response.body?.cancel().catch(()=>{});
  await new Promise(resolve=>setTimeout(resolve,Math.max(350,delay)));
  return fetch(path,{cache:'reload'});
}
async function mapFor(group) {
  if (!maps.has(group)) {
    const pending = fetchAsset('checks/'+group+'.json')
      .then(r => checked(r, build.groups[group]))
      .then(b => JSON.parse(new TextDecoder().decode(b)))
      .catch(e => {maps.delete(group); throw e;});
    maps.set(group, pending);
  }
  return maps.get(group);
}
async function readFile(name) {
  const group = groupOf(name);
  const packed = build?.packed.includes(group);
  const path = 'data/derivatives/'+name+'.json'+(packed ? '.gz' : '');
  const [response, hashes] = await Promise.all([
    fetchAsset(path), build && mapFor(group)
  ]);
  if (!response.ok) throw Error(name+': HTTP '+response.status);
  if (!build) return response.arrayBuffer();
  const raw = packed ? new Response(response.body.pipeThrough(new DecompressionStream('gzip'))) : response;
  return checked(raw, hashes[name]);
}
const fetched=new Map();
let held=0;
export async function readJSON(name) {
  // Only immutable verified shards are reused. Never share mutable parsed objects.
  if(!build||!name.includes('/'))return JSON.parse(new TextDecoder().decode(await readFile(name)));
  let entry=fetched.get(name);
  if(entry&&entry.size){fetched.delete(name);fetched.set(name,entry)}
  if(!entry){
    entry={size:0};
    entry.bytes=readFile(name).then(bytes=>{
      entry.size=bytes.byteLength;
      if(fetched.get(name)===entry){
        held+=entry.size;
        while(held>8*1024*1024||fetched.size>24){
          const first=[...fetched.keys()].find(k=>fetched.get(k).size>0);
          if(first===undefined)break;
          held-=fetched.get(first).size;fetched.delete(first);
        }
      }
      return bytes;
    }).catch(e=>{if(fetched.get(name)===entry)fetched.delete(name);throw e});
    fetched.set(name,entry);
  }
  try{return JSON.parse(new TextDecoder().decode(await entry.bytes))}
  catch(e){if(fetched.get(name)===entry){held-=entry.size;fetched.delete(name)}throw e}
}
export function wireDownloads(container) {
  if (!build) return;
  for (const link of container.querySelectorAll('a[href^="data/derivatives/"][href$=".json"]')) {
    const key = link.getAttribute('href').slice('data/derivatives/'.length, -5);
    if (!build.packed.includes(groupOf(key))) continue;
    link.href += '.gz';
    link.addEventListener('click', async event => {
      event.preventDefault();
      try {
        const blob = new Blob([await readFile(key)], {type:'application/json'});
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = key.split('/').at(-1)+'.json';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      } catch {
        document.getElementById('notice').textContent = '下載失敗或資料版本不一致，請重新載入網站後再試。';
      }
    });
  }
}
