import {esc,finite,fmt,toCSV} from './model.mjs';

export function downloadRows(file,rows,fields){
  const link=document.createElement('a');
  link.download=file;
  link.href=URL.createObjectURL(new Blob([toCSV(rows,fields)],{type:'text/csv;charset=utf-8'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
const median=xs=>{
  if(!xs.length)return null;
  const a=[...xs].sort((a,b)=>a-b),i=Math.floor(a.length/2);
  return a.length%2?a[i]:(a[i-1]+a[i])/2;
};
const pct=x=>finite(x)?fmt(x,2)+'%':'—';
const pp=x=>finite(x)?fmt(x,2)+' 個百分點':'—';

// Nonparametric cluster bootstrap. Resample entire dates (or issuers) with
// replacement and retain the original event weights within each cluster.
export function clusterInterval(rows,key){
  const groups=new Map();
  for(const row of rows){
    const v=groups.get(row[key])||[0,0];
    v[0]+=row.diff;v[1]++;groups.set(row[key],v);
  }
  const blocks=[...groups.values()],n=blocks.length;
  if(n<10)return {n,interval:null};
  let seed=23909;
  const sample=Array.from({length:1000},()=>{
    let sum=0,total=0;
    for(let j=0;j<n;j++){
      seed=(Math.imul(1664525,seed)+1013904223)>>>0;
      const [v,count]=blocks[Math.floor(seed*n/4294967296)];
      sum+=v;total+=count;
    }
    return sum/total;
  }).sort((a,b)=>a-b);
  return {n,interval:[sample[24],sample[974]]};
}

export function commonPairs(doc,market,horizon,phase,rule){
  const seen=new Set(),rows=[];
  for(const e of doc.items){
    const o=e.outcomes[horizon];
    if(e.market!==market||e.rule!==rule||!o||!e.id||seen.has(e.id))continue;
    seen.add(e.id);
    if(e.inputRevised||!o.exitDate||o.exitDate>doc.asOf||(phase!=='all'&&phase!==o.phase))continue;
    if(!finite(o.stockPct)||!finite(o.warrantPct))continue;
    rows.push({id:e.id,signal:e.date,code:e.code,issue:e.warrant?.code,rule,market,horizon,phase:o.phase,
      entry:o.entryDate,exit:o.exitDate,stock:o.stockPct,warrant:o.warrantPct,diff:o.warrantPct-o.stockPct});
  }
  return rows;
}
export function pairedReport(doc,rows,state,table,tr){
  const exports=[];
  const ci=x=>fmt(x.n)+' 組 · '+(x.interval?x.interval.map(v=>fmt(v,2)).join(' ～ '):'不足 10 組');
  const summary=rows.map(r=>{
    const pairs=commonPairs(doc,state.market,state.horizon,state.phase,r.rule);
    if(pairs.length!==r.pairedSamples)throw Error('共同樣本與彙總的日期或筆數不符');
    exports.push(...pairs);
    const mean=pairs.length?pairs.reduce((s,v)=>s+v.diff,0)/pairs.length:null;
    return tr([esc(r.label),fmt(pairs.length)+'／'+fmt(r.events),pct(median(pairs.map(p=>p.stock))),
      pct(median(pairs.map(p=>p.warrant))),pp(median(pairs.map(p=>p.diff))),pp(mean),
      ci(clusterInterval(pairs,'signal')),ci(clusterInterval(pairs,'code'))]);
  });
  const html='<h3>同一事件的股證差額</h3><p>只納入起訖兩日股價與權證價格均有效的事件。逐筆以權證漲跌幅減去現股漲跌幅，再計算中位數。差額未扣費，也沒有調整槓桿。</p>'+
    table(['規則','配對／候選','現股中位數','權證中位數','逐筆差中位數','逐筆差平均','按訊號日分組 · 95% 區間','按標的分組 · 95% 區間'],summary)+
    '<p class="note">分組區間以平均差為準，單位為百分點。各按日期或標的整組重抽 1,000 次，少於 10 組留空。兩種分組各自估計，仍可能受其他共同因素影響。</p>'+
    '<button id="export-pairs" '+(exports.length?'':'disabled')+'>下載共同事件與逐筆差額 CSV</button><h3>各自有效的樣本</h3>';
  return {html,save:()=>downloadRows('paired-'+state.market+'-'+state.horizon+'-'+state.phase+'-'+doc.asOf+'.csv',exports,[
    ['id','事件 ID'],['signal','訊號日'],['rule','規則'],['market','市場'],['horizon','觀察期'],['phase','區段'],['code','標的'],['issue','權證'],
    ['entry','基準日'],['exit','觀察日'],['stock','現股%'],['warrant','權證%'],['diff','逐筆差額百分點']])};
}

export function alignSettlement(oldDoc,newDoc){
  if(oldDoc.splitDate!==newDoc.splitDate||oldDoc.version!==newDoc.sourceVersion)throw Error('研究分割或訊號版本不同');
  const key=r=>[r.rule,r.date,r.month,r.strike,r.cp].join('/');
  const v1=new Map(oldDoc.events.map(r=>[key(r),r])),seen=new Set();
  if(v1.size!==oldDoc.events.length||v1.size!==newDoc.events.length)throw Error('事件清冊缺漏或重複');
  return newDoc.events.map(r=>{
    const id=key(r),a=v1.get(id);
    if(!a||seen.has(id)||a.segment!==r.segment||a.status!==r.v1Status)throw Error('同一事件無法核對，停止版本比較');
    seen.add(id);
    const old=a.status==='evaluated'&&finite(a.returnPct),current=r.status==='evaluated'&&finite(r.returnPct);
    const common=old&&current;
    return {id,rule:r.rule,cp:r.cp,segment:r.segment,date:r.date,month:r.month,strike:r.strike,entryDate:r.entryDate,
      group:common?'共同有效':current?'僅新版有效':old?'僅舊版有效':'兩版均排除',old,current,common,
      oldState:a.status,newState:r.status,oldEnd:a.exitDate,newEnd:r.exitDate,oldExit:a.exit,newExit:r.exit,
      basis:r.exitBasis,oldGross:a.returnPct,newGross:r.returnPct,
      gap:common?r.returnPct-a.returnPct:null,net:r.costs?.base?.netReturnPct,stress:r.costs?.stress?.netReturnPct,
      cost:r.costs?.base?.total,tax:r.costs?.base?.tax,commission:r.costs?.base?.commission,
      slippage:r.costs?.base?.slippage,funding:r.costs?.base?.funding};
  });
}
export async function settlementPanel(btn,load,table,tr){
  const panel=btn.parentElement,area=panel.querySelector('[role=status]');
  btn.disabled=true;area.textContent='正在核對兩版的事件與成本…';
  try{
    const [oldDoc,newDoc]=await Promise.all(['option-backtest/TXO','option-settlement-study/TXO'].map(load));
    const all=alignSettlement(oldDoc,newDoc);
    const summaries=newDoc.summary.map(s=>{
      const rows=all.filter(r=>r.cp===s.cp&&r.rule===s.rule&&r.segment===s.segment);
      const common=rows.filter(r=>r.common);
      const name=({volume:'放量',momentum:'動能',pullback:'拉回'})[s.rule]||s.rule;
      const old=rows.filter(r=>r.old).length,current=rows.filter(r=>r.current).length;
      const settled=rows.filter(r=>r.current&&r.basis==='official-settlement').length;
      if(rows.length!==s.signals||old!==s.v1Evaluated||current!==s.evaluated||settled!==s.settled)throw Error('事件總數未通過核對');
      return tr([esc(name+' '+s.cp+' '+({evaluation:'評估',development:'開發',purged:'跨界排除'}[s.segment]||s.segment)),fmt(rows.length),
        fmt(old)+'／'+fmt(current),fmt(common.length),fmt(current-common.length)+'／'+fmt(old-common.length),fmt(settled),
        pp(median(common.map(r=>r.gap))),pct(median(common.map(r=>r.net).filter(finite)))]);
    });
    area.innerHTML=table(['規則與區段','事件','舊版／新版有效','共同有效','新增／移除','新版採結算','共同樣本費前差中位數','共同樣本新版示例費後中位數'],summaries)+
      '<p class="note">逐筆對齊規則、訊號日、到期別、履約價與權別。費前差為新版減舊版。到期內含價值為零仍列入，缺少價格另計。示例成本逐筆列於下載檔。</p>';
    btn.textContent='下載兩版事件及成本 CSV';
    btn.onclick=()=>downloadRows('TXO-v1-v2-'+newDoc.asOf+'.csv',all,[['id','事件 ID'],['segment','區段'],['rule','規則'],['date','訊號日'],['month','到期別'],['strike','履約價'],['cp','權別'],['group','分類'],['entryDate','新版進場日'],['oldState','舊版狀態'],['newState','新版狀態'],['oldEnd','舊退出日'],['newEnd','新退出日'],['oldExit','舊退出價'],['newExit','新退出價'],['basis','新退出來源'],['oldGross','舊費前%'],['newGross','新費前%'],['gap','費前差百分點'],['cost','示例總成本元'],['tax','稅元'],['commission','費元'],['slippage','滑價元'],['funding','資金元'],['net','示例費後%'],['stress','較高成本費後%']]);
  }catch(e){area.textContent='無法比對。'+e.message}
  finally{btn.disabled=false}
}

