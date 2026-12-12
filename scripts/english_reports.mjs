// Produce downloadable, self-contained English editions. Leave every source file intact.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const root=path.resolve(process.argv[2]);
const {translate,chartSource}=await import(pathToFileURL(path.resolve(root,'../../assets/en-text.mjs')));
function render(source,original){
  const escape=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  // These three report templates contain only static markup, text, and inline CSS.
  if(/<script\b/i.test(source))throw Error('Unexpected interactive report');
  const output=source.replace(/<style\b[^>]*>[\s\S]*?<\/style>|<[^>]+>|[^<]+/gi,part=>{
    if(/^<img\b/i.test(part))return part.replace(/alt="([^"]+)"/g,(_,s)=>'alt="'+escape(translate(s)).replaceAll('"','&quot;')+'"')
      .replace(/data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+/g,chartSource);
    if(part[0]==='<'||!/[\u3400-\u9fff]/u.test(part))return part;
    return escape(translate(part.replaceAll('&amp;','&').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&#x27;',"'").replaceAll('&quot;','"')));
  });
  return output.replace('lang="zh-Hant"','lang="en"')
    .replace('</style>','h1,h2,h3{line-height:1.3;letter-spacing:normal}body{overflow-wrap:anywhere}table{display:block;overflow:auto}th,td{min-width:6em}p.english-copy{font:14px/1.5 system-ui;color:#38534f}</style>')
    .replace('<h1>', '<p class="english-copy">English translation · <a href="'+encodeURIComponent(original)+'" hreflang="zh-Hant">Original report in Chinese</a></p><h1>');
}
function visit(dir){
  for(const file of fs.readdirSync(dir,{withFileTypes:true})){
    const name=path.join(dir,file.name);
    if(file.isDirectory()){visit(name);continue}
    if(!file.name.endsWith('.html')||file.name.endsWith('.en.html'))continue;
    fs.writeFileSync(name.replace(/\.html$/,'.en.html'),render(fs.readFileSync(name,'utf8'),file.name));
  }
}
visit(root);
