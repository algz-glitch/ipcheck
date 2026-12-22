import fs from 'node:fs';
import { Script } from 'node:vm';
const text=name=>fs.readFileSync('src/'+name,'utf8').replaceAll('\r','').trimEnd();
const logo=text('brand.svg');
const mark=logo.slice(0,logo.indexOf('<g fill="currentColor"')).replace('172 48','48 48')+'</svg>';
const parts={
  BRAND:logo.replace('color="#131e2f"','aria-hidden="true"').replace('role="img"','focusable="false"'),
  FAVICON:'data:image/svg+xml,'+encodeURIComponent(mark),
  CSS:text('style.css'), LABCSS:text('lab.css'), ICONS:text('icons.svg'),
  ART:text('art.svg').replace('<svg ', '<svg aria-hidden="true" class="sprite" width="0" height="0" '),
  LAYERS:text('layers.svg'), GLASS:text('glass.css'), OVERVIEW:text('overview.css')+'\n'+text('compare.css'), PLUS:text('plus.css'),
  SCRIPT:['address','sources','report','identity','profile','timeline','egress','checks','unlock','platform-core','auto-platform','latency','downlink','device','overview','score-import','public-lists','compare','environment','resolver','consistency','reputation','reach','app','lab'].map(k=>text(k+'.js')).join('\n;\n')
};
if (/<\/script/i.test(parts.SCRIPT)) throw new Error('Unexpected script end');
// Check the combined script, including the UI code outside the unit tests.
new Script(parts.SCRIPT, { filename: 'index.html' });
const result=text('page.html').replace(/@@([A-Z]+)@@/g,(_,token)=>parts[token] ?? (()=>{throw Error(token)})())+'\n';
const outputs={
  'index.html':result.replaceAll('href="../IPCheck-Local.zip"', 'href="./IPCheck-Local.zip"'),
  'blue/index.html':result,
  'blue/ipcheck.svg':logo+'\n',
  'blue/ipcheck-dark.svg':logo.replace('color="#131e2f"','color="#f4f8fc"')+'\n',
  'blue/ipcheck-mark.svg':mark+'\n'
};
if (process.argv.includes('--check')) {
  for(const [file,contents] of Object.entries(outputs)){
    if (fs.readFileSync(file,'utf8').replaceAll('\r','')!==contents) throw Error('Regenerate '+file+' with node build.mjs');
  }
} else {
  fs.mkdirSync('blue',{recursive:true});
  for(const [file,contents] of Object.entries(outputs))fs.writeFileSync(file,contents);
}
