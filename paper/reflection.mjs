const profileKey='paper-profiles-v1';
function profiles(){
 try{return JSON.parse(localStorage.getItem(profileKey)||'[]').filter(s=>/^[a-f0-9-]{36}$/.test(s.id)&&typeof s.name==='string')}catch{return []}
}
export function installBooks(t,blocked,notify){
 const $=id=>document.getElementById(id);
 const id=new URLSearchParams(location.search).get('book'),profile=profiles().find(s=>s.id===id);
 if(id&&!profile)throw Error(t('此裝置沒有指定的模擬帳戶。請從一般入口開啟。','Unknown local account. Open the default address.'));
 const pane=document.createElement('details'),summary=document.createElement('summary');
 summary.textContent=t('本機模擬帳戶 · ','Local account · ')+(profile?.name||t('主帳戶','Primary'));
 const label=document.createElement('label');label.textContent=t('切換帳戶','Switch account');
 const select=document.createElement('select');select.id='book-select';
 select.add(new Option(t('主帳戶','Primary'),''));
 for(const s of profiles())select.add(new Option(s.name,s.id));
 select.value=profile?.id||'';
 const change=next=>{
  if(blocked()){select.value=profile?.id||'';notify(t('同步中，請稍候。','Sync in progress.'),true);return}
  const url=new URL(location.href);
  if(next)url.searchParams.set('book',next);else url.searchParams.delete('book');
  location.href=url.href;
 };
 select.onchange=()=>change(select.value);label.append(select);
 const nameField=document.createElement('input');nameField.placeholder=t('新帳戶名稱','Account name');nameField.setAttribute('aria-label',nameField.placeholder);nameField.id='book-name';nameField.maxLength=32;
 const add=document.createElement('button');add.type='button';add.textContent=t('新增本機帳戶','Add local account');add.id='book-add';
 add.onclick=()=>{
  const name=nameField.value.trim(),items=profiles();
  if(!name||items.some(x=>x.name===name)||items.length>=20||blocked()){notify(t('請確認名稱不重複，最多新增 20 組，並等候同步完成。','Wait for sync. Use a unique name, up to 20.'),true);return}
  const id=crypto.randomUUID();
  try{localStorage.setItem(profileKey,JSON.stringify([...items,{id,name}]))}catch{notify(t('無法保存新帳戶','Unable to save account'),true);return}
  change(id);
 };
 pane.append(summary,label,nameField,add);pane.id='paper-profiles';pane.setAttribute('translate','no');$('practice-mode').after(pane);
 $('order-plan').hidden=false;
 $('plan-title').textContent=t('交易計畫與預期（選填，僅存本機帳本）','Optional trade plan · local ledger only');
 $('plan-tag-label').textContent=t('策略分類','Strategy');
 $('plan-note-label').textContent=t('交易理由與失效條件','Thesis and invalidation');
 $('plan-target-label').textContent=t('預期單位出場價','Target exit price');
 return profile?'-'+profile.id:'';
}

export function reviewAccount({a,lots,valid,table,text,amount,el,box,section,sumMoney}){
 const closed=lots.filter(x=>x.closedAt&&!x.qty);
 const pnl=x=>sumMoney([x.realizedGross||0,x.adjustment||0,-(x.fees||0)]);
 const categories=new Map();
 for(const x of closed){
  const source=a.orders.find(o=>String(o.id)===x.lotId.split('/')[0]);
  const label=source?.review?.strategy||text('未分類','Unclassified');
  if(!categories.has(label))categories.set(label,[]);
  categories.get(label).push(pnl(x));
 }
 let peak=a.initialCash,loss=0;
 for(const x of valid){peak=Math.max(peak,x.equity);loss=Math.max(loss,peak-x.equity)}
 table(text('交易復盤 · 已結清批次','Trade review · closed lots'),
  [text('策略','Strategy'),text('批次','Lots'),text('勝率','Win rate'),text('平均盈虧比','Payoff'),text('費後損益','Net P/L')],
  [...categories].map(([k,rows])=>{
   const gains=rows.filter(n=>n>0),losses=rows.filter(n=>n<0);
   return [k,rows.length,amount(gains.length*100/rows.length)+'%',gains.length&&losses.length?amount(-sumMoney(gains)*losses.length/(sumMoney(losses)*gains.length)):'—',amount(sumMoney(rows))];
  }));
 box.append(el('p',text('有效日終權益最大回撤（元）','Max drawdown from valid daily equity (TWD)')+' '+(valid.length?amount(loss):'—')));
 const decisions=a.orders.filter(o=>o.review);
 if(decisions.length)table(text('交易當下假設與結果','Original plan and execution'),
   [text('委託','Order'),text('資料日','Date'),text('策略','Strategy'),text('理由','Thesis'),text('試算價','Estimate'),text('成交','Fill'),text('預計費用','Est. fees'),text('入帳費用','Fees'),text('回本價','Break-even'),text('預期出場','Target'),text('最後平倉價','Last exit'),text('價格差','Exit gap')],
   decisions.map(o=>{
    const r=o.review,lot=closed.find(x=>x.lotId.startsWith(o.id+'/'));
    const price=lot?.markPrice;
    return [o.id,r.date,r.strategy||'—',r.reason||'—',amount(r.price),amount(o.fill?.price),amount(r.fees),amount(o.fill?.fees),amount(r.breakeven),amount(r.target),amount(price),amount(r.target!=null&&price!=null?price-r.target:null)];
   }));
 const held=lots.filter(l=>l.qty);
 if(held.length){
   section(text('持倉聯合壓力 · 商品報價變動','Portfolio stress · instrument price shocks'));
   const panel=el('div'),result=el('p');result.setAttribute('role','status');
   const fields={};for(const kind of new Set(held.map(l=>l.instrument.class))){
    const input=el('input'),label=el('label',({stock_futures:text('期貨 %','Futures %'),stock_options:text('選擇權 %','Options %'),warrants:text('權證 %','Warrants %')})[kind]||kind);
    input.type='number';input.value='-5';input.min='-100';input.max='500';input.step='any';input.required=true;label.append(input);panel.append(label);fields[kind]=input;
   }
   const update=()=>{
    const ok=held.every(l=>Number.isFinite(l.markPrice)&&!l.settlementPending&&fields[l.instrument.class].validity.valid);
    result.textContent=ok?text('估算權益變動，未扣平倉成本 NT$','Estimated equity change before exit costs NT$')+amount(sumMoney(held.map(l=>l.markPrice*l.qty*l.multiplier*fields[l.instrument.class].valueAsNumber/100))):text('請核對變動幅度與估值。','Verify inputs and marks.');
   };
   panel.oninput=update;update();box.append(panel,result);
 }
}
