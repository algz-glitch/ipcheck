// Create a deployment folder outside the public site. No access secrets go in the repository.
import { copyFileSync,mkdirSync,writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const repo=fileURLToPath(new URL('../',import.meta.url));
if(!process.argv[2])throw Error('Provide a separate Wrangler staging directory');
const dir=resolve(process.argv[2]);
if(dir.startsWith(resolve(repo)))throw Error('Staging must be outside the public repository');
const write=(name,data)=>{const dst=resolve(dir,name);mkdirSync(dirname(dst),{recursive:true});writeFileSync(dst,JSON.stringify(data,null,2))};
const copy=(name,target=name)=>{
  const dst=resolve(dir,target);
  mkdirSync(dirname(dst),{recursive:true});
  copyFileSync(resolve(repo,name),dst);
};
copy('worker/traffic.mjs');
copy('admin/traffic.css','static/admin/traffic.css');
copy('admin/traffic.mjs','static/admin/traffic.mjs');
for(const f of ['worker/console.mjs','worker/auth.mjs','worker/public.mjs','worker/store.mjs','tools/render-placement.mjs','tools/placement-art.mjs','admin/image.mjs'])copy(f);
for(const f of ['admin/index.html','admin/admin.css','admin/admin.mjs','admin/image.mjs','admin/start.js','tools/render-placement.mjs','tools/placement-art.mjs','src/placements.css','blue/ipcheck.svg','blue/ipcheck-mark.svg'])copy(f,'static/'+f);
// Serve only the portable encoder, behind the same login. No CDN or third-party uploads.
const webp=resolve(dir,'node_modules/@jsquash/webp');
const target=resolve(dir,'static/vendor/webp');
mkdirSync(target,{recursive:true});
for(const [from,to] of [
  ['meta.js','meta.js'],['codec/enc/webp_enc.js','webp_enc.js'],
  ['codec/enc/webp_enc.wasm','webp_enc.wasm'],['LICENSE','LICENSE.txt'],
  ['codec/LICENSE.codec.md','LICENSE.codec.txt']
])copyFileSync(resolve(webp,from),resolve(target,to));
copy('worker/mobile-encoder.mjs','static/vendor/webp/encode.js');
const base={compatibility_date:'2026-06-10',workers_dev:true,preview_urls:false,observability:{enabled:false}};
const name='ipck-console-71c4d';
const binding={name:'PLACEMENTS',class_name:'Placements'};
write('console.jsonc',{...base,name,main:'worker/console.mjs',keep_vars:true,
  assets:{binding:'ASSETS',directory:'./static',run_worker_first:true},
  durable_objects:{bindings:[binding]},migrations:[{tag:'v1',new_sqlite_classes:['Placements']}]});
write('feed.jsonc',{...base,name:'ipck-feed-71c4d',main:'worker/public.mjs',
  durable_objects:{bindings:[{...binding,script_name:name}]}});
