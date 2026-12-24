// Localize presentation only. Data keys, form values and published evidence stay unchanged.
const key = 'derivative-insight-language';
const doc = document.documentElement;
const query = new URL(location.href).searchParams.get('lang');
const normalize = value => value==='en'?'en':/^zh(?:-Hant|-TW)?$/i.test(value||'')?'zh-Hant':'';
let saved;
try { saved = localStorage.getItem(key); } catch {}
let language = normalize(query) || normalize(saved) || (/^zh/i.test(navigator.language)?'zh-Hant':'en');
// Let independently rendered controls choose the right language before the
// large English translation catalogue arrives.
doc.lang=language;
let translator;
let working=false;
const original=new WeakMap();
const charts=new WeakMap();
const fields=['aria-label','aria-valuetext','aria-description','placeholder','alt','title','label','content'];
const controls=document.querySelectorAll('[data-language-switch]');
const english=()=>language==='en';
const localize=value=>english()&&translator?translator.translate(value):value;
const base= new URL('../',import.meta.url);
const ignore='script,style,noscript,textarea,template,[translate="no"],[data-language-switch],[contenteditable=true]';
function change(node,field,current,write) {
  if(current==null)return;
  const previous=original.get(node)?.[field];
  const source=previous?.output===current?previous.source:current;
  if(!previous&&!/[\u3400-\u9fff]/u.test(source))return;
  const output=localize(source);
  if(!original.has(node))original.set(node,Object.create(null));
  original.get(node)[field]={source,output};
  if(output!==current)write(output);
}
function text(node) {
  const parent=node.parentElement;
  if(!parent||parent.closest(ignore))return;
  if(parent.tagName==='OPTION'&&!parent.hasAttribute('value'))parent.value=parent.textContent;
  change(node,'text',node.data,result=>{node.data=result});
}
function attributes(el) {
  if(!el?.hasAttribute||el.closest(ignore))return;
  for(const field of fields)if(el.hasAttribute(field)){
    if(field==='content'&&el.tagName!=='META')continue;
    change(el,field,el.getAttribute(field),value=>el.setAttribute(field,value));
  }
  if((el.id==='w-underlying'&&el.value===el.defaultValue)||el.matches('datalist option[value]')){
    change(el,'value',el.getAttribute('value'),v=>el.setAttribute('value',v));
    if(el.matches('#w-underlying'))el.value=el.defaultValue;
  }
  if(el.tagName==='IMG'&&el.getAttribute('src')?.startsWith('data:image/svg+xml;base64,')){
    const uri=el.getAttribute('src');
    const prior=charts.get(el);
    const source=prior?.output===uri?prior.source:uri;
    const output=english()?translator.chartSource(source):source;
    charts.set(el,{source,output});
    if(uri!==output)el.setAttribute('src',output);
  }
  if(el.matches('a[href]')){
    const raw=el.getAttribute('href');
    if(!raw||raw[0]==='#'||raw.startsWith('blob:'))return;
    const url=new URL(raw,location.href);
    if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
    const name=url.pathname.slice(base.pathname.length);
    if(/^data\/derivatives\/[\w/-]+(?:\.en)?\.html$/.test(name)&&document.getElementById('release-data')){
      url.pathname=url.pathname.replace(/(?:\.en)?\.html$/,english()?'.en.html':'.html');
    }else if(!/^(?:(?:paper|media)(?:\/[\w-]+)?\/)?(?:index\.html)?$/.test(name))return;
    if(english())url.searchParams.set('lang','en');
    else if(query||url.searchParams.has('lang'))url.searchParams.set('lang','zh-Hant');
    if(el.href!==url.href)el.href=url.href;
  }
}
function refresh(root) {
  if(root.nodeType===Node.TEXT_NODE){text(root);return;}
  if(root.nodeType!==Node.ELEMENT_NODE||root.closest(ignore))return;
  attributes(root);
  const nodes=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{
    acceptNode:node=>node.nodeType===1&&node.matches(ignore)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT
  });
  for(let node; (node=nodes.nextNode());)node.nodeType===3?text(node):attributes(node);
}
const options={childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:[...fields,'href']};
const watcher=new MutationObserver(events=>{
  if(!english())return;
  watcher.disconnect();
  try{
    const roots=new Set();
    for(const e of events){
      if(e.type==='attributes')attributes(e.target);
      else if(e.type==='characterData')roots.add(e.target);
      else for(const n of e.addedNodes)roots.add(n);
    }
    for(const root of roots)if(root.isConnected)refresh(root);
  }finally{watcher.observe(doc,options)}
});
async function choose(next,persist=false) {
  if(working)return;
  working=true;
  try{
    if(next==='en')translator??=await import('./en-text.mjs');
    watcher.disconnect();
    language=next;
    doc.lang=next;
    if(persist){
      const url=new URL(location.href);
      url.searchParams.set('lang',language);
      history.replaceState(history.state,'',url);
    }
    if(persist||normalize(query))try{localStorage.setItem(key,language)}catch{}
    for(const b of controls){
      b.textContent=english()?'繁中':'English';
      b.lang=english()?'zh-Hant':'en';
      b.setAttribute('aria-label',english()?'Switch to Traditional Chinese':'Switch to English');
      b.title=english()?'Switch to Traditional Chinese':'Switch to English';
    }
    globalThis.insightLanguage={
      text:localize,
      alias:value=>english()?translator.alias(value):'',
      lang:next
    };
    refresh(doc);
    const meta=document.querySelector('meta[property="og:locale"]');
    if(meta)meta.content=english()?'en_US':'zh_TW';
    for(const video of document.querySelectorAll('video')){
      for(const track of video.textTracks)track.mode=track.language===language?'showing':'disabled';
    }
    if(english())watcher.observe(doc,options);
    doc.dataset.locale=next;
    window.dispatchEvent(new Event('insight-language'));
  }catch(err){
    console.error('Language selection failed',err);
    for(const b of controls)b.textContent='Retry English';
  }finally{working=false}
}
for(const b of controls)b.addEventListener('click',()=>choose(english()?'zh-Hant':'en',true));
await choose(language);
