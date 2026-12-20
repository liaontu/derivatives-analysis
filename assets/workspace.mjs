import {safeCSV} from './review-model.mjs';
import {esc,fmt,finite,daysUntil,warrantCp,priceStatus} from './model.mjs';
import {latestModules,incompleteReceipts,needsReview,quotationMessage,quoteEvidence} from './pipeline-health.mjs';

const $ = id => document.getElementById(id);
const safe = v => /^[\w-]{1,24}$/.test(v || '');
const link = (href,label) => '<a href="'+esc(href)+'">'+esc(label)+'</a>';
const count = (n,d) => fmt(n)+'／'+fmt(d)+(d ? ' · '+(100*n/d).toFixed(2)+'%' : ' · 無分母');
const sum = (rows,key) => rows.reduce((s,r)=>s+(r[key]??0),0);

export function catalogReview(data,table,tr) {
  if (!data.sameDay) return '<p class="notice warning">模擬名錄與行情不同日，暫不比較檔數。</p>';
  const rows=data.excluded.map(r=>tr([esc(r.code),esc(r.name),esc(r.lastTrade||'待核對'),esc(r.reason)]));
  return '<section class="panel"><h2>行情與模擬名錄差異</h2><p>'+esc(data.date)+' · 排行預覽 '+fmt(data.preview)+' 檔，全市場 '+fmt(data.market)+' 檔，模擬可選 '+fmt(data.paper)+' 檔。模擬帳戶以 '+esc(data.next)+' 能否交易為準。</p>'+
    '<details><summary>行情有列、模擬未列 '+fmt(rows.length)+' 檔</summary>'+table(['代碼','名稱','最後交易日','限制'],rows)+'</details>'+
    (data.onlyPaper.length?'<p>僅模擬名錄有列　'+esc(data.onlyPaper.join('、'))+'</p>':'')+
    '<a class="text-link" href="data/derivatives/catalog-review.json" download>下載差異清單</a></section>';
}

export function putCall(row,kind) {
  const put=row?.['put'+kind],call=row?.['call'+kind];
  return finite(put)&&put>=0&&finite(call)&&call>0 ? put/call : null;
}

export function ratioPanel(data,row,table,tr) {
  const previous=(data.history||[]).filter(d=>d.date<data.date).sort((a,b)=>b.date.localeCompare(a.date))[0];
  const before=previous?.rows.find(r=>r.contract===row.contract);
  const rows=['Volume','Oi'].map(kind=>{
    const value=putCall(row,kind), prior=putCall(before,kind);
    return tr([kind==='Oi'?'未平倉':'成交量',fmt(row['put'+kind]),fmt(row['call'+kind]),
      value===null?(row['call'+kind]===0?'買權為零':'缺資料'):fmt(value,4)+' 倍',
      value===null?'—':fmt(100*value,2)+'%',value===null||prior===null?'—':fmt((value-prior)*100,2)]);
  });
  return '<section class="panel"><h2>P/C 比怎麼算？</h2><p>'+esc(row.contract||'臺指選擇權')+' · '+esc(data.date)+'，比較前一筆 '+esc(previous?.date||'尚無資料')+'。按同類別口數計算，不加總重疊分類。</p>'+
    table(['項目','賣權（口）','買權（口）','賣權 ÷ 買權','百分比','變化（百分點）'],rows)+'</section>';
}

export function coverageStats(branches, directory) {
  const items = branches?.items || [], rows = directory?.current || [];
  if (!items.length || !rows.length || directory.status!=='ok' || ['retained','unavailable'].includes(branches.status) ||
      directory.rankIndexAt!==branches.updatedAt || new Set(rows.map(r=>r.date)).size!==1) return null;
  const date = rows[0].date;
  if (items.some(i=>i.quoteDate!==date)) return null;
  const pending = items.filter(i=>i.status!=='ok' || i.date!==date);
  const ranked = sum(rows,'ranked');
  const tracked = rows.every(r=>finite(r.tracked)) ? sum(rows,'tracked') : null;
  return {date, pending, all:count(items.length-pending.length,items.length),
    stocks:tracked===null ? '舊版缺追蹤分母' : count(ranked,tracked),
    market:count(ranked,sum(rows,'total')), volume:rows.every(r=>finite(r.knownVolume)) ?
      count(sum(rows,'rankedVolume'),sum(rows,'knownVolume')) : '尚未核對', missing:sum(rows,'volumeMissing')};
}

export function coverageBox(stats) {
  if (!stats) return '<p class="notice warning">排行與名錄的版本或資料日尚未對齊，各母體覆蓋率暫停比較。</p>';
  const cells = [['全追蹤核對成功',stats.all],['個股追蹤有排行',stats.stocks],['全市場個股有排行',stats.market],['有排行占已知成交量（張）',stats.volume]];
  const pending = stats.pending.map(i=>link('#warrant-branches?code='+encodeURIComponent(i.code),i.code+' · '+(i.date?'上次 '+i.date:'尚無排行'))).join('　');
  return '<section class="panel scope-box"><h2>分點排行涵蓋範圍</h2><p>'+esc(stats.date)+' · 買超與賣超各最多 15 名，未入榜不等於零成交。</p><div class="scope-grid">'+
    cells.map(([name,value])=>'<div>'+name+'<strong>'+esc(value)+'</strong></div>').join('')+
    '</div><small>成交量統計排除缺量 '+fmt(stats.missing)+' 檔。核對成功可能包含當日無成交，只有當日取得排行才計入有排行檔數。</small>'+
    (pending?'<details><summary>待補查 '+stats.pending.length+' 檔 · 舊值排除於當日訊號</summary><div class="pending">'+pending+'</div></details>':'')+
    '<a href="data/derivatives/stock-warrant-coverage.json" download>下載各市場與歷史分母</a></section>';
}

export async function healthSummary(load,manifest,historyStatus,scope={}) {
  const [quality,market,branches,series,liquidity,quotes] = await Promise.all(['data-quality','check-market','check-branches','check-series-reports','check-liquidity','warrant-liquidity'].map(k=>load(k).catch(()=>null)));
  const receipts = [market,branches,series,liquidity], modules = latestModules(receipts);
  const issues = Object.entries(modules).filter(([,r])=>needsReview(r));
  const missing = incompleteReceipts(receipts);
  const cal = manifest.calendarStatus || {};
  const history = historyStatus || modules.market_history?.status;
  const en=globalThis.insightLanguage?.lang==='en';
  const evidence=quoteEvidence(liquidity,quotes,en);
  const summary='<div class="notice"><b>'+esc(evidence.scheduled)+'</b><br>'+esc(evidence.checked)+
   (evidence.coverage?'<br>'+esc(evidence.coverage):'')+'</div>';
  const detail=evidence.rows.length?'<details><summary>'+(en?'Missing rows':'未見報價明細')+' ('+evidence.rows.length+')</summary><p>'+
   (en?'Catalogue IDs absent from the source. Actual cause unknown.':'名錄代碼未見於當日報價原檔。原因待查，不推定為零成交或下市。')+'</p><ul>'+
   evidence.rows.map(r=>'<li>'+esc([r.market,r.code,r.name,r.underlying,r.reason].join(' · '))+'</li>').join('')+'</ul></details>':'';
  const branch=modules.branches;
  const rank=await load('warrant-branches').catch(()=>null);
  const valid=(Array.isArray(rank?.items)?rank.items:[]).filter(r=>r.status==='ok'&&r.date&&r.date===r.quoteDate);
  const ranked=valid.filter(r=>r.count>0).length,noTrade=valid.filter(r=>!r.count&&r.rankingState==='no_trade').length;
  const receiptsPanel=[branches,liquidity].map((q,i)=>{
   const stat=q?.coverage,notes=Object.entries(q?.modules||{}).map(([key,m])=>'<li>'+esc([key,m.status,m.dataDate||'—',m.reason||''].join(' · '))+'</li>').join('');
   return '<p>'+(i?(en?'Quotes':'報價排程'):(en?'Branches':'分點排程'))+' · '+esc(stat?stat.verified+' / '+stat.total:'—')+'</p><ul>'+notes+'</ul>';
  }).join('');
  const steps='<details><summary>'+(en?'Schedule evidence vs observed ranks':'排程步驟與分點原檔對照')+'</summary>'+
   (rank?'<p>'+esc((en?'Ranked / no trades / total tracked ':'有排行／無成交／追蹤名錄 ')+[ranked,noTrade,rank.items?.length??0].join(' / '))+
    (en?'. Untracked securities excluded. Artifact checks do not change run status.':'。不涵蓋名錄外商品，事後核對不更改原排程結果。')+'</p>':'')+receiptsPanel+'</details>';
  const verified=!missing.includes('branches')&&!needsReview(branch)&&scope.branchStatus!=='partial'&&!scope.pendingCount;
  const span=scope.historyWindow??[scope.start,scope.end];
  const period=span.every(Boolean)?' · '+span.join(' – '):'';
  const pending=Number.isInteger(scope.pendingCount)&&scope.pendingCount>0?' · '+scope.pendingCount+(en?' pending':' 筆待補'):'';
  const parts = [
    [en?'Source checks':'來源校驗', quality?.counts ? fmt(quality.counts.checked||0)+'／'+fmt(quality.sources?.length)+' 通過' : '尚未核對', '#quality',quality?.counts?.checked!==manifest.sources.length],
    [en?'Branch rankings':'分點排行',verified?(en?'Updated':'已更新'):branch?(en?'Incomplete or stale':'部分涵蓋或未更新')+pending:(en?'Unchecked':'待核對'),'#warrant-branches',!verified],
    [en?'Options & futures history':'期權歷史', history==='ok'?(en?'Complete within tracked dates'+period:'追蹤期間日期已齊'+period):history==='partial'?'部分缺日':'待核對','#market-history',history!=='ok'],
    [en?'Checks':'排程結果',missing.length?(en?'Missing checks':'紀錄未齊'):issues.length+(en?' to review':' 個步驟待查'),'#sources',issues.length>0||missing.length>0],
    ['交易日曆',cal.status==='verified'?'已核實':cal.status==='retained'?'沿用核實版':'待核實','#sources',cal.status!=='verified']
  ];
  const targets = {branches:['warrant-branches','分點'],warrant_liquidity:['market-completion','報價'],market_history:['market-history','期權歷史']};
  Object.assign(targets,{stock_institutional:['stock-institutional',en?'Institutional sources':'現股法人來源'],institutional_research:['stock-institutional',en?'Event study':'法人事件研究']});
  const paths = issues.map(([key,r])=>link('#'+(targets[key]?.[0]||'sources'),(targets[key]?.[1]||key)+' · '+r.status));
  const [inst,research,archive]=await Promise.all(['stock-institutional','stock-institutional-research','daily-reports/warrant-volume/index'].map(k=>load(k).catch(()=>null)));
  const rows=[...(inst?.attemptSources||inst?.sources||[])].map(r=>{
    const prior=inst.sources?.find(v=>v.market===r.market);
    return [r.market,r.date,r.status,r.rows??r.error,r.retrievedAt||inst.checkedAt,prior?.date===r.date&&prior?.sha256&&r.sha256&&prior.sha256!==r.sha256?(en?'same day revision':'同日內容有變'):''].filter(Boolean).join(' · ');
  });
  const gap=(research?.missingVolumeDates||[]).map(day=>day+(archive?.dates?.includes(day)?(en?' (archived, pending recomputation)':'（已補檔，待研究重算）'):(en?' (missing volume)':'（成交量缺檔）')));
  const trace=inst||research?'<details class="notice"><summary>'+esc([en?'Institutional data':'現股法人',inst?.status,inst?.date,inst?.coverage?.matchedStocks,research?.status].join(' · '))+'</summary><p>'+
    esc(en?'Data date and count refer to the last complete snapshot. Latest source attempts below.':'資料日與家數採用最後完整快照。以下為最近來源檢查，個別成功仍須等兩市核對。')+'</p><ul>'+[...rows,...gap].map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul></details>':'';
  return '<div class="health-bar" aria-label="'+(en?'Data checks':'資料核對')+'">'+parts.map(([label,value,url,bad])=>'<a href="'+url+'" class="'+(bad?'attention':'')+'">'+label+' <b>'+esc(value)+'</b></a>').join('')+'</div>'+
    summary+detail+steps+trace+
    (needsReview(modules.warrant_liquidity)?'<p class="notice warning">'+(en?'Scheduled check · ':'排程當時 · ')+esc(quotationMessage(modules.warrant_liquidity,en))+'</p>':'')+
    (issues.length?'<p class="muted">'+(en?'Source checks do not establish branch coverage or backtest eligibility.':'來源校驗僅核對資料檔，分點完整度與回測資格另行檢查。')+'</p>':'')+
    (paths.length ? '<div class="health-links">待查明細　'+paths.join('　')+'</div>' : '');
}

export function installSearch(load) {
  const finder = $('finder'), input = $('lookup'), matches = $('matches');
  const menu = $('menu'), sections = $('sections');
  const setMenu = open => {menu.setAttribute('aria-expanded',String(open));sections.classList.toggle('expanded',open);};
  menu.onclick = ()=>setMenu(menu.getAttribute('aria-expanded')!=='true');
  sections.onclick = e=>{if(e.target.closest('a'))setMenu(false);};
  const dialog=$('terms'), openTerms=$('terms-open'), openFinder=$('search-open');
  openTerms.onclick=()=>dialog.showModal();
  dialog.addEventListener('close',()=>openTerms.focus({preventScroll:true}));
  finder.addEventListener('close',()=>{
    clearTimeout(timer);++serial;
    if(!finder.dataset.follow)openFinder.focus({preventScroll:true});
    delete finder.dataset.follow;
  });
  finder.addEventListener('keydown',event=>{
   if(!['ArrowDown','ArrowUp'].includes(event.key))return;
   const anchors=[...matches.querySelectorAll('a')];
   if(!anchors.length)return;
   event.preventDefault();
   const index=anchors.indexOf(document.activeElement);
   const next=event.key==='ArrowDown'?index+1:index<0?anchors.length-1:index-1;
   (anchors[next]||input).focus();
  });
  const pages = [...sections.querySelectorAll('a')];
  let serial=0, timer;
  async function find() {
    const id=++serial, q=input.value.trim().toUpperCase();
    const pageResults=pages.filter(a=>a.textContent.toUpperCase().includes(q)).slice(0,6).map(a=>link(a.getAttribute('href'),a.textContent));
    if (!q) {matches.innerHTML='<h3>快速前往</h3>'+pageResults.join('');return;}
    matches.textContent='查詢中…';
    try {
      const items=(await load('warrant-catalog')).items;
      const results=[];
      if (/^[0-9]{5}[A-Z0-9]$/.test(q)) {
        const code=(await load('warrant-code-index')).codes[q];
        if (safe(code)) {
          const row=(await load('warrants-by-underlying/'+code)).rows.find(r=>r.code===q);
          if (row) results.push(link('#warrants?underlying='+code+'&code='+q,q+' · '+row.name+'　'+row.date),
            link('#daily-watch?code='+q+'&date='+row.date,'每日量價與籌碼 → '+q),link('#warrant-branches?code='+q+'&date='+row.date,'分點排行 → '+q),
            link('#stock-institutional?underlying='+code+'&date='+row.date+'&warrant='+q,'現股法人與權證觀察 → '+code),
            link('#warrant-daily?underlying='+code+'&code='+q+'&date='+row.date,'個股權證觀察表 → '+code));
        }
      }
      for (const r of items.filter(r=>r.label.toUpperCase().includes(q)||globalThis.insightLanguage?.alias(r.name).toUpperCase().includes(q)).slice(0,6)) {
        if (!safe(r.code)) continue;
        results.push(link('#warrants?underlying='+r.code,r.label+'　'+fmt(r.count)+' 檔權證'));
        if (r.code===q || r.name===q || globalThis.insightLanguage?.alias(r.name).toUpperCase()===q) results.push(link('#stock-institutional?underlying='+r.code,'現股法人與權證觀察 → '+r.code),link('#warrant-daily?underlying='+r.code,'個股觀察表 → '+r.code),link('#warrant-directory?underlying='+r.code,'發行與分點 → '+r.code),link('#warrant-spreads?underlying='+r.code,'價差觀察 → '+r.code));
      }
      if(id===serial)matches.innerHTML=[...results,...pageResults].join('')||'<p>沒有相符的標的、代碼或功能。權證名稱可用全市場篩選查詢。</p>'+link('#warrants?all=full','查看全市場');
    } catch {if(id===serial)matches.innerHTML=pageResults.join('')+'<p>暫時無法讀取名錄，請稍後重試。</p>';}
  }
  $('search-open').onclick=()=>{finder.showModal();input.focus();input.select();find();};
  input.oninput=()=>{++serial;clearTimeout(timer);timer=setTimeout(find,150);matches.textContent='查詢中…';};
  input.onkeydown=async e=>{
    if(e.key==='Enter'){e.preventDefault();clearTimeout(timer);const q=input.value;await find();if(finder.open&&input.value===q)matches.querySelector('a')?.click();}
  };
  matches.onclick=e=>{if(e.target.closest('a')){finder.dataset.follow='1';finder.close();}};
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!document.querySelector('dialog[open]')&&menu.getAttribute('aria-expanded')==='true'){
      setMenu(false);menu.focus({preventScroll:true});
    }
    if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!document.querySelector('dialog[open]')&&!e.target.closest('input,textarea,select,[contenteditable]')){e.preventDefault();$('search-open').click();}
  });
}

export function syncNavigation(route) {
  const current=document.querySelector('[data-nav="'+route+'"]');
  current?.closest('details')?.setAttribute('open','');
  if (current && matchMedia('(min-width: 801px)').matches) current.scrollIntoView({block:'nearest'});
  for(const chart of document.querySelectorAll('#content svg:has(circle.dot)')){
    const points=[...chart.querySelectorAll('circle.dot')];
    const output=document.createElement('output');
    output.className='chart-value';
    output.setAttribute('role','status');output.setAttribute('aria-atomic','true');
    output.id='chart-value-'+document.querySelectorAll('#content .chart-value').length;
    chart.setAttribute('aria-describedby',output.id);
    chart.setAttribute('aria-keyshortcuts','ArrowLeft ArrowRight Home End');
    chart.after(output);
    chart.setAttribute('tabindex','0');
    let index=points.length-1;
    function show(i){
      index=Math.max(0,Math.min(i,points.length-1));
      chart.querySelector('.inspected')?.classList.remove('inspected');
      points[index].classList.add('inspected');
      output.textContent=points[index].querySelector('title')?.textContent||'';
    }
    chart.onfocus=()=>show(index);
    chart.addEventListener('blur',()=>chart.querySelector('.inspected')?.classList.remove('inspected'));
    chart.onkeydown=e=>{
      if(e.key==='Home'||e.key==='End'){e.preventDefault();show(e.key==='Home'?0:points.length-1);return;}
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();show(index+(e.key==='ArrowRight'?1:-1));}
    };
    chart.onpointerdown=e=>{
      const client=new DOMPoint(e.clientX,e.clientY).matrixTransform(chart.getScreenCTM().inverse());
      const distance=p=>Math.abs(p.cx.baseVal.value-client.x);
      show(points.reduce((best,p,i)=>distance(p)<distance(points[best])?i:best,0));
    };
  }
  for(const button of document.querySelectorAll('#content .chart-csv')){
    button.onclick=()=>{
      const grid=button.closest('details').querySelector('table');
      const heading=grid.querySelector('caption').textContent;
      const headers=[...grid.tHead.rows[0].cells].map(c=>c.textContent);
      const rows=[...grid.tBodies[0].rows].map(r=>({date:r.cells[0].textContent,
        value:r.cells[1].dataset.value===''?null:Number(r.cells[1].dataset.value),series:heading}));
      const blob=new Blob([safeCSV([['date',headers[0]],['value',headers[1]],['series',globalThis.insightLanguage?.lang==='en'?'Series':'圖表']],rows)],{type:'text/csv;charset=utf-8'});
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=route+'-chart.csv';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    };
  }
  for(const wrap of document.querySelectorAll('#content .table-wrap')) {
    wrap.tabIndex=0;
    wrap.setAttribute('role','region');
    const en=globalThis.insightLanguage?.lang==='en';
    const title=wrap.querySelector('caption')?.textContent||wrap.closest('section')?.querySelector('h2')?.textContent||(en?'Data table':'資料表');
    wrap.setAttribute('aria-label',title+(en?', scroll horizontally':'，可左右捲動'));
    wrap.querySelectorAll('thead th').forEach(th=>th.scope='col');
  }
}

const compareKey='insight-comparison-v1';
export function comparePanel(rows, table, tr, quotes=null) {
  const target=$('compare');
  if(!target) return;
  let codes=[];
  try {const saved=JSON.parse(localStorage.getItem(compareKey));if(Array.isArray(saved))codes=saved.filter(safe).slice(0,4);} catch {}
  const render=()=>{
    const selected=codes.map(code=>rows.find(r=>r.code===code)).filter(Boolean);
    target.innerHTML='<div class="panel-head"><h2>同標的權證比較 · '+selected.length+'／4</h2><button id="clear-compare">清除比較</button></div>'+
      (selected.length ? table(['權證','行情日','權別','履約價','行使比例','價內外（以履約價為基準）','收盤（元）','成交量（張）','距到期（日曆天）','條款日',globalThis.insightLanguage?.lang==='en'?'Bid-ask spread %':'買賣價差 %'],selected.map(r=>tr([
        esc(r.name)+'<small>'+esc(r.code)+'</small>',esc(r.date),warrantCp(r.cp),fmt(r.strike,3),fmt(r.ratio,6),
        r.strike>0&&r.underlyingPrice>0&&['C','P'].includes(r.cp)&&r.termsDate===r.date?fmt((r.cp==='C'?1:-1)*(r.underlyingPrice/r.strike-1)*100,2)+'%':'待核對',
        finite(r.price)&&r.volume>0?fmt(r.price,3):esc(priceStatus(r.price,r.volume)),fmt(r.volume),fmt(daysUntil(r.expiry,r.date)),esc(r.termsDate||'未核對'),fmt(quotes?.find(q=>q.code===r.code&&q.date===r.date)?.spreadPct,3)
      ]))) : '<p>在結果表選取最多四檔。比較名單保留在這部裝置，切換標的後重新選取會取代原名單。</p>')+'<span role="status"></span>';
    target.querySelector('.table-wrap')?.setAttribute('tabindex','0');
    $('clear-compare').onclick=()=>save([]);
    for(const b of document.querySelectorAll('[data-compare]')){
      b.setAttribute('aria-pressed',String(codes.includes(b.dataset.compare)));
      b.textContent=codes.includes(b.dataset.compare)?'移出比較':'＋ 比較';
      b.onclick=()=>{
        const code=b.dataset.compare, saved=selected.map(r=>r.code);
        if(!saved.includes(code)&&saved.length>=4){target.querySelector('[role=status]').textContent='最多比較四檔，請先移除一檔。';return;}
        save(saved.includes(code)?saved.filter(c=>c!==code):[...saved,code]);
      };
    }
  };
  function save(next){
    codes=next;render();
    try {localStorage.setItem(compareKey,JSON.stringify(codes));} catch {target.querySelector('[role=status]').textContent='此瀏覽器無法保存名單。';}
  }
  render();
}

export function rightsPanel(register,table,tr) {
  const rows=register.sources.map(s=>tr([esc(s.name),esc(s.method),esc(s.date||'依分檔'),esc(s.checked||'未提供'),
    /^https:\/\//.test(s.endpoint)?link(s.endpoint,s.endpoint):esc(s.endpoint),
    s.terms?link(s.terms,'網站條款，仍需逐項確認'):'待核對文件']));
  return '<details class="panel"><summary>資料使用權限清冊 · '+rows.length+' 項來源</summary><p>以下記錄核心行情、名錄與部分補充來源。公開展示、下載、再散布、收費及移轉權均待逐項核實，未確認前不擴大用途。證交所網站與政府開放資料須依實際資料集查核。</p>'+
    '<a class="text-link" href="data/derivatives/source-register.json" download>下載來源、日期與各用途核對狀態</a>'+table(['來源','取得方式','資料日','擷取或檢查時間','端點或樣式','文件'],rows)+'</details>';
}

export function reportMenu(route) {
  const reports=[
    ['position-report','期權籌碼','法人部位、履約價'],
    ['derivative-report','台美期權','跨市場日週月報、訊號後續'],
    ['warrant-volume-report','權證量價','前五日均量與放量比例'],
    ['warrant-report','權證追蹤','分點變化、訊號後續'],
    ['series-report','股證比較','現股與權證日週月報']
  ];
  if(!reports.some(([id])=>id===route))return '';
  return '<details class="panel report-menu"><summary>選擇報告 · '+reports.find(([id])=>id===route)[2]+'</summary>'+
    reports.map(([id,title,caption])=>link('#'+id,title+'　'+caption)).join('')+'</details>';
}
