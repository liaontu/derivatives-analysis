import {terms,companies,branches,issues} from './en-catalog.mjs';
import {copy} from './en-copy.mjs';

const han=/[\u3400-\u9fff]/u;
const exact=new Map([...Object.entries(terms),...Object.entries(copy)]);
const names=new Map([...Object.entries(branches),...Object.entries(companies)]);
const phraseIndex=new Map();
for(const key of exact.keys()){
  if(key.length<2||!/^[\u3400-\u9fff]+$/u.test(key))continue;
  if(!phraseIndex.has(key[0]))phraseIndex.set(key[0],[]);
  phraseIndex.get(key[0]).push(key);
}
for(const row of phraseIndex.values())row.sort((a,b)=>b.length-a.length);
const cache=new Map();
const stock=s=>Object.hasOwn(companies,s)?companies[s]:'';
const label=s=>Object.hasOwn(copy,s)?copy[s]:(names.get(s)||exact.get(s));
function phrase(s) {
  const match=label(s);
  if(match)return match;
  if(cache.has(s))return cache.get(s);
  const dp=new Map([[s.length,[]]]);
  for(let i=s.length-1;i>=0;i--){
    const choices=phraseIndex.get(s[i])||[];
    for(const sub of [...choices,s[i]]){
      if(s.startsWith(sub,i)&&dp.has(i+sub.length)&&label(sub)){
        dp.set(i,[label(sub),...dp.get(i+sub.length)]);break;
      }
    }
  }
  const result=dp.has(0)?dp.get(0).join(' '):s;
  if(cache.size<5000)cache.set(s,result);
  return result;
}
function warrant(_,prefix,series,cp,id) {
  const name=issues[prefix]||stock(prefix)||phrase(prefix);
  return name+' '+({購:'Call',售:'Put',牛:'Bull',熊:'Bear'})[cp]+' '+series+'-'+id;
}
const ticker=/([a-zA-Z0-9*+&\u3400-\u9fff]{1,16}?)(\d[\dA-C])([購售牛熊])([a-zA-Z0-9]{2})(?!\d)/gu;
export function alias(value){
  const s=String(value??'');
  return names.get(s)||copy[s]||s.replace(/^元展(?=\d)/,'Yuanta Zhan ').replace(ticker,warrant);
}
function patterns(s){
  return s
    .replace(/，比較前一筆 ([\d-]+)。按同類別口數計算，不加總重疊分類。/g,' · Previous observation $1. Only contracts within the same category are compared. Overlapping categories are never added together.')
    .replace(/共 ([\d,]+) 檔，顯示第 ([\d,]+) 至 ([\d,]+) 檔/g,'Showing $2–$3 of $1 warrants')
    .replace(/查找上市、上櫃權證（([\d,]+) 檔）/g,'Search $1 TWSE and TPEx warrants')
    .replace(/依 ([\d-]+) 行情試算 · 費稅 NT\$([\d.,]+) · 預留 NT\$([\d.,]+) · 預留後可用 NT\$([\d.,]+)。實際以撮合價重算。/g,'Estimate at $1 prices · Fees and tax NT$$$2 · Reserved NT$$$3 · Remaining cash NT$$$4. Final amounts use the execution price.')
    .replace(/結算價 ([\d.,]+) 點\s*每點 NT\$([\d.,]+)\s*每口保證金 NT\$([\d.,]+)/g,'Settlement $1 points · NT$$$2 per point · Margin NT$$$3 per contract')
    .replace(/掃描官方清單 ([\d,]+) 檔，當期通過基本條件 ([\d,]+) 檔。含 ETF 等標的。/g,'Of $1 listed warrants, $2 passed the initial screen. Underlyings include ETFs.')
    .replace(/目前僅載入成交量前 ([\d,]+) 檔，全市場共 ([\d,]+) 檔。搜尋、排序與匯出限於目前範圍。/g,'Search, sorting and export cover the top $1 of $2 warrants by volume. ')
    .replace(/成交量前 ([\d,]+) 檔的篩選結果/g,'Results for the top $1 warrants by volume')
    .replace(/載入全部 ([\d,]+) 檔/g,'Load all $1 warrants')
    .replace(/([\d,]+) 檔符合目前條件/g,'$1 matching warrants')
    .replace(/重點前 ([\d,]+) 檔/g,'Top $1')
    .replace(/([\d,]+) 檔個股權證中，([\d,]+) 檔可比較前五期均量，([\d,]+) 檔達放量門檻。/g,'Of $1 stock warrants, $2 had a five-session volume baseline and $3 met the volume spike threshold.')
    .replace(/買超與賣超各最多 (\d+) 名，未入榜不等於零成交。/g,'Up to $1 net buyers and sellers each. Unranked branches may still have traded.')
    .replace(/第\s*([\d,]+)\s*版/g,'Version $1')
    .replace(/(\d{4}-\d\d-\d\d)～(\d{4}-\d\d-\d\d)/g,'$1 to $2')
    .replace(/已累積 ([\d,]+) 個資料日 · 法人單位：股/g,'$1 days of history · Institutional flows in shares')
    .replace(/已重算 ([\d,]+) 筆操作至 ([\d-]+)，淨值 NT\$([\d.,]+)。要還原至空白本機帳戶嗎？/g,'Replayed $1 actions through $2. Equity NT$$$3. Restore this history to the empty local account?')
    .replace(/將 ([\d,]+) 筆操作匯入目前的私人雲端帳戶？/g,'Import $1 actions into the current private cloud account?')
    .replace(/第\s*(\d+)\s*[／/]\s*(\d+)\s*頁/g,'Page $1 of $2')
    .replace(/第\s*(\d+)\s*頁/g,'Page $1')
    .replace(/共\s*([\d,]+)\s*筆/g,'$1 records')
    .replace(/共\s*([\d,]+)\s*檔/g,'$1 warrants')
    .replace(/([\d,]+)\s*個交易日/g,'$1 trading days')
    .replace(/([\d,]+)\s*個步驟待查/g,'$1 checks pending')
    .replace(/([\d,]+)\s*檔權證/g,'$1 warrants')
    .replace(/([\d,]+)\s*檔個股/g,'$1 stocks')
    .replace(/([\d,.]+)\s*個百分點/g,'$1 pp')
    .replace(/([\d,.]+)\s*倍/g,'$1×')
    .replace(/([\d,.]+)\s*萬元/g,'$1 × NT$$10,000')
    .replace(/([\d,.]+)\s*億元/g,'$1 × NT$$100m')
    .replace(/([\d,.]+)\s*元(?![一-鿿])/g,'NT$$$1')
    .replace(/(\d{4})\s*年\s*(\d+)\s*月/g,'$1-$2')
    .replace(/([\d,]+)\s*日曆天/g,'$1 calendar days')
    .replace(/(買權|賣權) (Call|Put)/g,'$2')
    .replace(/最新已核對行情\s*(\d{4}-\d\d-\d\d)。已核實日曆\s*([a-f\d]+)。下個可撮合交易日\s*(\d{4}-\d\d-\d\d)，台北時間\s*(\d\d:\d\d)\s*前可送單或取消。/g,'Verified prices as of $1. Calendar $2. Submit or cancel orders before $4 Taipei time on $3, the next trading day.')
    .replace(/(\d{4}-\d\d-\d\d) 一般盤選樣，共 (\d+) 個月份、(\d+) 份臺指選擇權。.+$/,'Regular session on $1. $3 TAIEX options across $2 expiries. Each month includes up to four calls and four puts. Existing strikes remain available. New strikes are selected near the front-month Micro TAIEX settlement. Orders cannot fill without traded volume.')
    .replace(/(\d{4})\s*·\s*([^ ·]+)/g,(all,code,name)=>stock(name)?code+' · '+stock(name):all);
}
const punctuation={'，':', ','、':', ','。':'. ','：':': ','；':'. ','（':' (','）':') ','／':' / ','＋':' + ','－':' − ','＝':' = ','｜':' | ','「':'“','」':'”','？':'? ','！':'! ','　':'  ','・':' · '};
export function translate(input){
  if(typeof input!=='string'||!han.test(input))return input;
  const s=input.trim(),start=input.slice(0,input.indexOf(s)),end=input.slice(start.length+s.length);
  let output=label(s);
  if(!output){
    let line=patterns(s);
    line=line.replace(ticker,warrant);
    line=line.replace(/[\u3400-\u9fff]+/gu,(word,pos,value)=>{
      const en=phrase(word);
      return (pos&&/[\w%)]/.test(value[pos-1])?' ':'')+en+(/[\w(]/.test(value[pos+word.length]||'')?' ':'');
    });
    output=line.replace(/[，、。：；（）／＋－＝｜「」？！　・]/g,c=>punctuation[c])
      .replace(/ +([.,?!:)%])/g,'$1').replace(/ {2,}/g,' ').replace(/\( +/g,'(')
      .replace(/^[a-z]/,c=>c.toUpperCase()).trim();
  }
  return start+output.replace(/^[a-z]/,c=>c.toUpperCase()).replace(/([.!?] )([a-z])/g,(s,stop,c)=>stop+c.toUpperCase()).trim()+end;
}


// Static report charts are SVG images. Translate only labels and accessibility text.
export function chartSource(uri) {
  const prefix='data:image/svg+xml;base64,';
  if(!uri?.startsWith(prefix))return uri;
  const input=new TextDecoder().decode(Uint8Array.from(atob(uri.slice(prefix.length)),c=>c.charCodeAt(0)));
  const svg=input.replace(/>([^<>]+)</g,(all,s)=>han.test(s)?'>'+translate(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'<':all);
  if(svg===input)return uri;
  let encoded='';
  for(const byte of new TextEncoder().encode(svg))encoded+=String.fromCharCode(byte);
  return prefix+btoa(encoded);
}
