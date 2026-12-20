import {esc,taipeiTime} from './model.mjs';
const names={supplement_sources:'結算／除權息／全股行情來源',market_completion:'全股涵蓋與到期結算研究',market_history:'期權全表歷史與補漏',institutional_history:'法人歷史補漏',institutional_research:'法人股證事件回測',derivative_daily:'期貨選擇權日報',derivative_series:'期貨選擇權週月報',stock_institutional:'現股法人',collect:'官方行情',directory:'發行名錄',option_history:'選擇權歷史',stock_options:'個股選擇權',reports:'量價／籌碼日報',journal:'整合日報',report_brief:'權證與現股日報',tpex_history:'上櫃歷史補漏',relationship:'近月關聯',signal_backtest:'分點線索回測',branches:'分點排行',coverage:'覆蓋檢查',series:'週月報',lab:'模擬交易',lab_reports:'模擬觀察報告',focus:'重點清單',spreads:'價差觀察'};
const english=()=>globalThis.insightLanguage?.lang==='en';
// Only zoned ISO instants are comparable. Date.parse alone normalises invalid days.
export function storageTrend(storage){
 const history=storage?.daily||[],last=history.at(-1);
 if(!last)return '';
 const past=history.find(d=>Date.parse(last.date)-Date.parse(d.date)===604800000);
 if(!past)return '尚無相隔七天的容量快照。';
 const diff=last.dataBytes-past.dataBytes,files=last.files-past.files;
 return ` ${esc(past.date)} → ${esc(last.date)} 七日淨變化 ${diff>0?'+':''}${(diff/1048576).toFixed(1)} MiB、${files>0?'+':''}${files} 檔。含封裝變更，不外推容量。超過 700 MiB 時保留歷史，優先核對每月壓縮封存與還原。`;
}
export function sourceGrowth(storage){
 const daily=storage?.daily??[],change=storage?.growth;
 if(!daily.length)return '';
 const rows=daily.slice(-14).map((v,i,a)=>{
  const previous=a[i-1];
  return '<li>'+esc(v.date)+' · '+(v.dataBytes/1e6).toFixed(2)+' MB'+(previous?' · Δ '+((v.dataBytes-previous.dataBytes)/1e6).toFixed(2)+' MB / '+(v.files-previous.files)+' files':'')+'</li>';
 }).join('');
 const top=(change?.top??[]).slice(0,10).map(v=>'<li>'+esc(v.path)+' · +'+(v.delta/1e6).toFixed(3)+' MB</li>').join('');
 return '<details><summary>來源容量與增長前十檔 / Source growth</summary><ul>'+rows+'</ul><p>Δ 為相鄰紀錄差額，非正式發布包。前十檔比較更新前 Git 版本。</p>'+
 (top?'<p>'+esc(change.commit.slice(0,10))+'</p><ol>'+top+'</ol>':'<p>待取得更新前檔案基準或正增量。</p>')+'</details>';
}
export function receiptTime(value){
 if(typeof value!=='string'||!/^20\d\d-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value))return null;
 const day=value.slice(0,10),ms=Date.parse(value);
 if(!Number.isFinite(ms)||ms>Date.now()+300000||new Date(day).toISOString().slice(0,10)!==day)return null;
 return ms;
}
export function incompleteReceipts(receipts){
  return ['market','branches','series-reports','liquidity'].filter((_,i)=>{
    const data=receipts[i],key=['collect','branches','series','warrant_liquidity'][i];
    return data?.coverage?.complete===false&&data?.outcome==='success'||!data?.modules?.[key]||!['success','failure'].includes(data.outcome)||
      Object.values(data.modules).some(r=>receiptTime(r?.checkedAt)===null||!r.status||!r.outcome)||
      (data.checkedAt!=null&&receiptTime(data.checkedAt)===null)||
      (data.outcome==='success'&&Object.values(data.modules).some(needsReview))||
      (data.outcome==='failure'&&!Object.values(data.modules).some(needsReview));
  });
}
export function needsReview(r){
  return r?.outcome!=='success'||r.status!=='ok'||receiptTime(r.checkedAt)===null||
    !!r.alignment||r.incident?.state==='open';
}
export function quoteEvidence(receipt,file,en=false){
 const r=receipt?.modules?.warrant_liquidity,review=receipt?.artifactReview;
 const rows=Array.isArray(file?.missingCatalogueRows)?file.missingCatalogueRows:[];
 const counts=file?.status==='ok'&&Number.isInteger(file.catalogue)&&file.catalogue>0&&Number.isInteger(file.matched)&&file.matched>=0&&
  rows.length+file.matched===file.catalogue&&new Set(rows.map(v=>v.code)).size===rows.length;
 const accepted=!!(counts&&review?.dataDate&&file.date===review.dataDate&&review.modules?.includes('warrant_liquidity')&&receiptTime(review.checkedAt)&&review.report);
 const scheduled=(en?'Scheduled check':'原排程')+' · '+(r?.dataDate||'—')+' · '+(r?.status||'—')+' · '+(r?.checkedAt||'—');
 const checked=(en?'Artifact review':'事後複核')+' · '+(review?.dataDate||'—')+' · '+(review?.checkedAt||'—')+' · '+
  (accepted?review.report:(en?'Not verified against this file':'尚未與此版本核實'));
 const coverage=counts?file.date+' · '+file.matched+' / '+file.catalogue+(en?' matched, absent ':' 筆配對，未見報價 ')+rows.length:'';
 return {accepted,scheduled,checked,coverage,rows:counts?rows:[]};
}
export function quotationMessage(r,en=english()){
  if(!r)return en?'Quotation check unavailable':'報價檢查紀錄未齊';
  const a=r.alignment,legacy=String(r.reason||'').match(/Quotation date differs from catalogue: .{0,6}?(\d{4}-\d\d-\d\d).+?(\d{4}-\d\d-\d\d)/);
  const retained=r.retainedDate?(en?' · Showing ':' · 沿用 ')+r.retainedDate:'';
  if(a||legacy)return (en?'Quotation dates differ · ':'報價日期未對齊 · ')+
    [a?.quotation||legacy?.[1],a?.starred||legacy?.[2]].join(' / ')+
    (a?.catalogue?(en?' · Catalogue ':' · 名錄 ')+a.catalogue:'')+retained+
    (en?' · Awaiting the next scheduled check':' · 等待排程再核對');
  return (needsReview(r)?(en?'Quotation quality unconfirmed':'報價品質待查'):(en?'Quotation check passed':'報價檢查通過'))+retained;
}
export function latestModules(receipts) {
  const result={};
  for(const receipt of receipts.filter(Boolean)) for(const [key,row] of Object.entries(receipt.modules||{})) {
    if(!/^[a-z][a-z0-9_]*$/.test(key)||!row||typeof row!=='object')continue;
    const at=receiptTime(row.checkedAt),prior=Object.hasOwn(result,key)?result[key]:null;
    const prev=receiptTime(prior?.checkedAt);
    if(at===null)continue;
    if(prev===null||at>prev||(at===prev&&needsReview(row)&&!needsReview(prior)))
      result[key]={...row,runId:receipt.runId};
  }
  return result;
}
export async function pipelineHealth({load,table,tr}) {
  const receipts=await Promise.all(['check-market','check-branches','check-series-reports','check-liquidity'].map(k=>load(k).catch(()=>null)));
  const rows=latestModules(receipts);
  const reviewed=receipts.map(r=>r?.artifactReview).filter(r=>r&&receiptTime(r.checkedAt)).flatMap(r=>r.modules.filter(k=>rows[k]&&receiptTime(rows[k].checkedAt)<=receiptTime(r.checkedAt)).map(k=>[k,r]));
  const follow=reviewed.length?'<div class="coverage"><b>排程後已複核資料</b> '+esc(reviewed[0][1].dataDate)+' · '+esc([...new Set(reviewed.map(([k])=>names[k]||k))].join('、'))+'。下表保留原排程結果，複核未重新執行排程。<br>'+esc(taipeiTime(reviewed[0][1].checkedAt))+' · '+esc(reviewed[0][1].report)+'</div>':'';
  names.warrant_liquidity='權證官方報價品質';names.extra_history='上市權證歷史價量補漏';
  names.stock_history_repair='現股歷史收盤補漏';
  const missing=incompleteReceipts(receipts);
  const issues=Object.values(rows).filter(needsReview);
  const batches=receipts.map((v,i)=>{
    const all=Object.entries(v?.modules||{}),bad=all.filter(([,r])=>needsReview(r));
    return tr([['market','branches','series-reports','liquidity'][i],esc(v?.execution||v?.outcome||'—'),(all.length-bad.length)+' / '+all.length,
     esc(bad.map(([k,r])=>k+' · '+(r?.status||'—')+' · '+(r?.dataDate||'—')).join(' / ')||'—')]);
  });
  const batchTable='<details><summary>'+(english()?'Execution and data completeness':'執行結果與資料完整度')+'</summary>'+table(english()?['Batch','Execution / legacy result','Verified / total','Review']:['批次','執行或舊版結果','已核對 / 全部','待核對模組與日期'],batches)+'</details>';
  const notices=missing.length?'<p class="notice warning">'+(english()?'Missing or invalid checks · ':'檢查紀錄缺少或無效 · ')+missing.join(' / ')+'</p>':'';
  const quote=needsReview(rows.warrant_liquidity)?'<p class="notice warning">'+esc(quotationMessage(rows.warrant_liquidity))+'</p>':'';
  const incidentRows=Object.entries(rows).filter(([,r])=>r.incident).map(([key,r])=>{
    const i=r.incident;
    return tr([esc(names[key]||key),i.state==='open'?'待查':'已恢復',esc(taipeiTime(i.firstAt)),esc(i.attempts),
      i.recoveredAt?esc(taipeiTime(i.recoveredAt)):'—',esc(i.dataDate||r.dataDate||'待核對')]);
  });
  const publication=receipts[2]?.publication;
  if(publication && publication.status!=='verified') issues.push({status:publication.status});
  return `<section class="panel pipeline-health"><h2>分析模組實際更新結果</h2><p class="${issues.length?'notice warning':'muted'}">${missing.length?(english()?'Some results cannot be confirmed.':'部分結果無法確認。'):Object.keys(rows).length?issues.length?`${issues.length} 個步驟未確認成功，已保留既有資料；請查看原因。`:'最近記錄的分析步驟已完成；資料日仍以各報告為準。':'新版逐項檢查紀錄尚未產生，不能據此宣稱全部分析已更新。'}</p>
  ${follow}${notices}${quote}${batchTable}${incidentRows.length?'<details><summary>排程異常及恢復紀錄</summary>'+table(['模組','狀態','首次失敗','連續失敗','恢復時間','資料截至'],incidentRows)+'</details>':''}
  <details ${issues.length?'open':''}><summary>逐項查看資料日、檢查時間與失敗證據</summary>${table(['模組','資料日','檢查時間（台北）','結果／原因'],Object.entries(rows).map(([key,r])=>tr([esc(names[key]||key),esc(r.dataDate||'見報告'),esc(taipeiTime(r.checkedAt)),`${esc(r.outcome)}／${esc(r.status)}${r.reason?'<small>'+esc(key==='warrant_liquidity'&&String(r.reason).includes('Quotation date differs')?quotationMessage(r):r.reason)+'</small>':''}${r.evidence?'<small><a href="data/derivatives/'+esc(r.evidence)+'">失敗快照</a></small>':''}<small>上次成功：${esc(taipeiTime(r.lastSuccessAt))}</small><a href="https://github.com/liaontu/derivatives-analysis/actions/runs/${esc(r.runId)}" target="_blank" rel="noopener">執行紀錄 ↗</a>`])))}</details>
  ${publication?`<p>週月報線上內容驗證：${esc(publication.status)}；${esc(taipeiTime(publication.checkedAt))}。${esc(publication.error||'')}<small>目標提交 <code>${esc(publication.commit)}</code> · 已驗證 ${publication.verifiedFiles?.length||publication.fileCount||0} 個檔案</small></p>`:''}</section>`;
}

export async function freshnessPanel({load,table,tr}) {
  const data=await load('update-health').catch(()=>null),storage=await load('storage-health').catch(()=>null);
  if(!Array.isArray(data?.groups)||!data.groups.length)return '<p class="notice warning">'+(english()?'Freshness data unavailable':'各來源資料日期未能核對')+'</p>';
  const labels={current:'日期已核對',awaiting:'等待來源／補查',failed:'來源檢查異常',unknown:'尚未確認'};
  const issue=data.groups.filter(r=>r.status!=='current');
  return `<section class="panel"><h2>更新時間與資料新鮮度</h2><p>${esc(data.schedule)}</p><p class="${issue.length?'notice warning':'muted'}">台灣預期資料日 ${esc(data.expectedTaiwanDate||'日曆待核對')}；${issue.length?issue.length+' 類仍待核對／更新':'各類資料已按原頻率核對'}。檢查時間 ${esc(taipeiTime(data.checkedAt))}。</p><details><summary>各市場日期、原因與更新觀察</summary>${table(['資料','實際資料日範圍','狀態','說明'],data.groups.map(r=>tr([esc(r.label),esc(r.dataFrom===r.dataThrough?r.dataThrough||'尚無':r.dataFrom+'～'+r.dataThrough),esc(labels[r.status]||r.status),esc(r.reason)])))}<p>行情內容最後變更 ${esc(taipeiTime(data.contentUpdatedAt))}；檢查完成不等於新行情已發布。<a href="data/derivatives/update-health.json">下載近 60 日檢查觀察</a></p></details>${storage?`<p>來源資料目錄 ${(storage.dataBytes/1048576).toFixed(1)} MiB（未計發布壓縮及媒體）／${storage.dataFiles} 檔；研究輸入已保存 ${storage.researchSnapshots} 份。${storageTrend(storage)}<a href="data/derivatives/storage-health.json">容量與保留政策</a></p>${sourceGrowth(storage)}`:''}<p><a href="#stock-institutional">現股法人與權證同日觀察 →</a></p></section>`;
}
