import fs from 'node:fs';
import { Script } from 'node:vm';
const text=name=>fs.readFileSync('src/'+name,'utf8').replaceAll('\r','').trimEnd();
const parts={
  CSS:text('style.css'), LABCSS:text('lab.css'), ICONS:text('icons.svg'),
  ART:text('art.svg').replace('<svg ', '<svg aria-hidden="true" class="sprite" width="0" height="0" '),
  LAYERS:text('layers.svg'), GLASS:text('glass.css'), OVERVIEW:text('overview.css'), PLUS:text('plus.css'),
  SCRIPT:['address','sources','report','identity','timeline','egress','checks','unlock','latency','downlink','device','overview','environment','resolver','consistency','app','lab'].map(k=>text(k+'.js')).join('\n;\n')
};
if (/<\/script/i.test(parts.SCRIPT)) throw new Error('Unexpected script end');
// Check the combined script, including the UI code outside the unit tests.
new Script(parts.SCRIPT, { filename: 'index.html' });
const result=text('page.html').replace(/@@([A-Z]+)@@/g,(_,token)=>parts[token] ?? (()=>{throw Error(token)})())+'\n';
const output='blue/index.html';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(output,'utf8').replaceAll('\r','')!==result) throw Error('Run node build.mjs');
} else {
  fs.mkdirSync('blue',{recursive:true});
  fs.writeFileSync(output,result);
}
