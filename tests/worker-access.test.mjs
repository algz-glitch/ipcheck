import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as auth from '../worker/auth.mjs';
import { publicFeed, readState } from '../worker/store.mjs';
import { readTraffic, recordTraffic } from '../worker/traffic.mjs';

const site = 'https://ipck.top';
const consoleOrigin = 'https://manage.example.test';
const media = '/media/placements/'+'a'.repeat(64)+'.webp';
const draftMedia = '/media/placements/'+'b'.repeat(64)+'.webp';
const state = {
  revision:7,
  primary:{draft:{title:'仅草稿',image:draftMedia.slice(1)},live:{title:'已上线',image:media.slice(1)}},
  footer:{draft:{title:'未公开'},live:null}
};

// Public RFC 6238 SHA-1 test fixture. The six-digit variant starts with a zero
// at this timestamp, so the client must submit the entire code as a string.
const testSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const freeze = t => t.mock.timers.enable({apis:['Date'],now:1111111109000});
function codeAt(offset=0) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)+offset));
  const bytes = createHmac('sha1','12345678901234567890').update(counter).digest();
  const value = bytes.readUInt32BE(bytes.at(-1)&15) & 0x7fffffff;
  return String(value%1000000).padStart(6,'0');
}

// Exercise the real auth module and both Worker entry points in memory.
// Cloudflare's storage and request dispatch are local to each fixture.
function loadWorker(name, bindings={}) {
  const source = readFileSync(new URL('../worker/'+name+'.mjs',import.meta.url),'utf8')
    .replace(/^import [^;]+;\s*$/gm,'')
    .replace('export class Placements','globalThis.Placements = class Placements')
    .replace('export default {','globalThis.worker = {');
  const context = {Request,Response,Headers,URL,TextEncoder,TextDecoder,Uint8Array,
    crypto:webcrypto,atob,btoa,Date,...bindings};
  runInNewContext(source,context,{filename:name+'.mjs'});
  return context;
}

function fixture() {
  const calls=[],assets=[],writes=[];
  const env={
    TOTP_SECRET:testSecret,
    ASSETS:{async fetch(req){assets.push(req.url);return new Response('后台页面')}}
  };
  const {worker:admin,Placements}=loadWorker('console',{
    DurableObject:class {constructor(ctx,env){this.ctx=ctx;this.env=env}},
    ...auth,readState,publicFeed,readTraffic,recordTraffic,
    async getImage(storage,path,privateAccess){
      return path===media || (privateAccess && path===draftMedia) ? Uint8Array.of(1,2) : null;
    },
    async mutate(storage,command){writes.push(command);return state}
  });
  const data=new Map([['placements:state',state]]);
  const storage={
    async get(k){
      if(Array.isArray(k)) return structuredClone(new Map(k.filter(key=>data.has(key)).map(key=>[key,data.get(key)])));
      return structuredClone(data.get(k));
    },
    async put(k,v){data.set(k,structuredClone(v))},
    async delete(k){return Array.isArray(k)?k.map(key=>data.delete(key)):data.delete(k)}
  };
  let gate=Promise.resolve();
  const object=new Placements({storage,blockConcurrencyWhile(fn){
    const result=gate.then(fn);
    gate=result.catch(()=>{});
    return result;
  }},env);
  const stub={async fetch(input,init){
    const request=new Request(input,{...init,...(init?.body ? {duplex:'half'} : {})});
    calls.push(request);
    return object.fetch(request);
  }};
  env.PLACEMENTS={getByName(){return stub}};
  const {worker:publicWorker}=loadWorker('public');
  return {
    calls,assets,writes,env,
    publicRequest:(path,init,cf={})=>publicWorker.fetch(Object.assign(new Request('https://feed.example.test'+path,init),{cf}),env),
    adminRequest:(path,init)=>admin.fetch(new Request(consoleOrigin+path,init),env)
  };
}

const writeHeaders={Origin:consoleOrigin,'X-IPCheck-Admin':'1','CF-Connecting-IP':'192.0.2.1',
  'Content-Type':'application/json; charset=utf-8'};
function post(headers,payload={}) {
  const body=JSON.stringify(payload);
  return {method:'POST',headers:{'Content-Length':String(Buffer.byteLength(body)),...headers},body};
}
const login=(f,code=codeAt(),headers={})=>
  f.adminRequest('/api/login',post({...writeHeaders,...headers},{code}));

async function signIn(f,code=codeAt()) {
  const res=await login(f,code);
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),{authenticated:true});
  const header=res.headers.get('Set-Cookie');
  assert.match(header,/^__Host-ipck=[^;]+;/);
  for (const option of ['Path=/','Secure','HttpOnly','SameSite=Strict','Max-Age=28800']) {
    assert.ok(header.split(/;\s*/).includes(option),option);
  }
  assert.doesNotMatch(header,/;\s*Domain=/i);
  return {Cookie:header.split(';')[0]};
}

async function checkSession(f,headers,authenticated) {
  const res=await f.adminRequest('/api/session',{headers});
  assert.equal(res.status,200);
  assert.match(res.headers.get('Cache-Control'),/no-store/);
  assert.deepEqual(await res.json(),{authenticated});
}

test('公开入口只允许 GET 已发布列表和准确的图片路径',async()=>{
  const f=fixture();
  for(const path of ['/','/admin/','/api/session','/api/login','/api/logout','/api/state','/api/change','/api'+media,'/v1/placements/',
    '/v1/placements.json',media+'/extra',media+'.html',media.replace('a'.repeat(64),'A'.repeat(64)),
    media.replace('a'.repeat(64),'a'.repeat(63))]) {
    assert.equal((await f.publicRequest(path)).status,404,path);
  }
  for(const method of ['HEAD','POST','PUT','PATCH','DELETE','OPTIONS']) {
    for(const path of ['/api/login','/api/logout','/api/change','/v1/placements',media]) {
      assert.equal((await f.publicRequest(path,{method,headers:writeHeaders})).status,404,method+path);
    }
  }
  assert.equal(f.calls.length+f.assets.length+f.writes.length,0);
});

test('公开读取不转发来访者的请求头、凭据和参数，不返回草稿或私有图片',async()=>{
  const f=fixture();
  const headers={Origin:'https://unrelated.example.test',Cookie:'__Host-ipck=fake',
    Authorization:'Bearer ignored','X-IPCheck-Admin':'1'};
  for (const path of ['/v1/placements',media,draftMedia]) {
    const res=await f.publicRequest(path+'?privateAccess=true&draft=true',{headers});
    const req=f.calls.at(-1);
    assert.equal(req.method,'GET');
    assert.equal(req.url,'https://store'+path);
    for(const name of Object.keys(headers)) assert.equal(req.headers.get(name),null,name);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'),site);
    assert.equal(res.headers.get('Access-Control-Allow-Credentials'),null);
    assert.equal(res.headers.get('X-Content-Type-Options'),'nosniff');
    assert.match(res.headers.get('Cache-Control'),/no-store/);
    if(path===draftMedia) assert.equal(res.status,404);
    else if(path===media) assert.equal(res.headers.get('Content-Type'),'image/webp');
    else assert.deepEqual(await res.json(),{primary:state.primary.live,footer:null});
  }
  assert.equal(f.writes.length,0);
});

test('登录页可匿名加载，后台数据、脚本、草稿图和修改操作需要有效会话',async()=>{
  const f=fixture();
  for(const path of ['/admin/','/admin/start.js']) {
    const res=await f.adminRequest(path);
    assert.equal(res.status,200,path);
    assert.match(res.headers.get('Cache-Control'),/no-store/);
  }
  for(const headers of [{},{Cookie:'__Host-ipck=invalid'},{'Cf-Access-Jwt-Assertion':'old-login'}]) {
    await checkSession(f,headers,false);
    for(const path of ['/admin/admin.mjs','/admin/traffic.mjs','/api/traffic','/api/state','/api'+draftMedia,'/api/change']) {
      const res=await f.adminRequest(path,path==='/api/change'?post({...writeHeaders,...headers}):{headers});
      assert.equal(res.status,401,path);
      assert.match(res.headers.get('Cache-Control'),/no-store/);
      assert.equal(res.headers.get('X-Frame-Options'),'DENY');
    }
  }
  assert.equal(f.writes.length,0);
  assert.equal(f.assets.length,2);
});

test('两个版本共用每日估算，公开统计请求只返回已发布的广告，报表要求管理员会话',async t=>{
  freeze(t);
  const f=fixture();
  const headers={Origin:site,'User-Agent':'Mozilla/5.0 (iPhone)','CF-Connecting-IP':'192.0.2.9',Cookie:'not-forwarded'};
  for(const body of ['home.57','blue.57','blue.191','home']){
    const res=await f.publicRequest('/v1/overview',{method:'POST',body,headers},{country:'JP'});
    assert.equal(res.headers.get('X-IPCheck-View'),'counted');
    assert.deepEqual(await res.json(),{primary:state.primary.live,footer:null});
    const req=f.calls.at(-1);
    assert.equal(req.url,'https://store/internal/overview');
    for(const h of Object.keys(headers)) assert.equal(req.headers.get(h),null,h);
  }
  const identity=await signIn(f);
  const report=await f.adminRequest('/api/traffic',{headers:identity});
  assert.equal(report.status,200);
  assert.match(report.headers.get('cache-control'),/no-store/);
  const data=await report.json();
  assert.equal(data.days.length,30);
  const day=data.days.at(-1);
  assert.equal(day.visitors,2);
  assert.equal(day.views,4);
  assert.deepEqual(day.pages,{home:2,blue:2});
  assert.equal(day.devices.mobile,4);
  assert.deepEqual(day.countries,{JP:4});
  assert.doesNotMatch(JSON.stringify(data),/bucket|bits|Mozilla|192\.0\.2|Cookie|not-forwarded/);
  for(const path of ['/api/traffic','/internal/overview']){
    assert.equal((await f.publicRequest(path,{headers:identity})).status,404);
  }
  assert.equal((await f.adminRequest('/internal/overview',{method:'POST',body:'home',headers})).status,401);
});

test('拒绝其他来源，忽略机器人和隐私偏好，非法内容不写入统计',async t=>{
  freeze(t);
  const f=fixture();
  const visit=(body,headers={})=>f.publicRequest('/v1/overview',{method:'POST',body,headers:{Origin:site,...headers}});
  for(const origin of ['null','https://example.test','https://ipck.top.example']) {
    assert.equal((await visit('home',{Origin:origin})).status,404);
  }
  for(const h of [{DNT:'1'},{'Sec-GPC':'1'},{'User-Agent':'Googlebot/1.0'},{'Sec-Purpose':'prefetch'}]){
    assert.equal((await visit('home.77',h)).headers.get('X-IPCheck-View'),'skipped');
  }
  for(const body of ['https://example.test/?ip=8.8.8.8','blue.65536','home.-1','home.1.2','other','admin','8.8.8.8'])await visit(body);
  const report=await f.adminRequest('/api/traffic',{headers:await signIn(f)});
  assert.equal((await report.json()).since,null);
});

test('动态码保留开头的零，允许相邻 30 秒时段，过期或超前两段不能登录',async t=>{
  freeze(t);
  assert.equal(codeAt(),'081804');
  for(const offset of [-1,0,1]) {
    const f=fixture();
    const identity=await signIn(f,codeAt(offset));
    await checkSession(f,identity,true);
  }
  for(const offset of [-2,2]) {
    const res=await login(fixture(),codeAt(offset));
    assert.equal(res.status,401);
    assert.equal(res.headers.get('Set-Cookie'),null);
  }
});

test('缺少密钥时禁止登录，动态码必须是六位数字字符串',async t=>{
  freeze(t);
  const f=fixture();
  delete f.env.TOTP_SECRET;
  assert.equal((await login(f)).status,503);
  for(const invalid of [81804,null,'','81804','0818040','０８１８０４','abcdef']) {
    const res=await login(fixture(),invalid);
    assert.equal(res.status,400);
    assert.equal(res.headers.get('Set-Cookie'),null);
  }
});

test('同一时段的动态码并发提交时只有一个成功，跨设备也不能重复使用',async t=>{
  freeze(t);
  const f=fixture();
  const code=codeAt();
  const responses=await Promise.all([login(f,code),login(f,code,{'CF-Connecting-IP':'192.0.2.2'})]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,401]);
  assert.equal(responses.find(r=>r.status===401).headers.get('Set-Cookie'),null);
  t.mock.timers.tick(30000);
  assert.equal((await login(f,code)).status,401);
  await signIn(f);
});

test('连续输错五次后限制该来源，五分钟后可用新动态码登录',async t=>{
  freeze(t);
  const f=fixture();
  for(let i=0;i<5;i++)assert.equal((await login(f,codeAt(-2))).status,401);
  const limited=await login(f);
  assert.equal(limited.status,429);
  assert.equal(limited.headers.get('Retry-After'),'300');
  assert.equal((await login(f,codeAt(-2),{'CF-Connecting-IP':'192.0.2.2'})).status,401);
  t.mock.timers.tick(301000);
  await signIn(f);
});

test('不同来源十分钟内累计十二次失败也会暂时限制登录',async t=>{
  freeze(t);
  const f=fixture();
  for(let i=1;i<=12;i++) {
    const res=await login(f,codeAt(-2),{'CF-Connecting-IP':'192.0.2.'+i});
    assert.equal(res.status,401);
  }
  const res=await login(f,codeAt(),{'CF-Connecting-IP':'192.0.2.13'});
  assert.equal(res.status,429);
  assert.equal(res.headers.get('Retry-After'),'600');
  assert.equal(res.headers.get('Set-Cookie'),null);
  t.mock.timers.tick(601000);
  await signIn(f);
});

test('退出清除登录 Cookie 并撤销服务端会话，其他已登录设备仍可编辑',async t=>{
  freeze(t);
  const f=fixture();
  const identity=await signIn(f);
  t.mock.timers.tick(30000);
  const phone=await signIn(f);
  await checkSession(f,identity,true);
  const res=await f.adminRequest('/api/logout',post({...writeHeaders,...identity}));
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),{authenticated:false});
  assert.match(res.headers.get('Set-Cookie'),/^__Host-ipck=;.*Max-Age=0/i);
  await checkSession(f,identity,false);
  assert.equal((await f.adminRequest('/api/state',{headers:identity})).status,401);
  await checkSession(f,phone,true);
  assert.equal((await f.adminRequest('/api/change',post({...writeHeaders,...phone}))).status,200);
  assert.equal((await f.adminRequest('/api/logout',post(writeHeaders))).status,200);
});

test('会话八小时后失效，更换验证器密钥也会注销旧会话',async t=>{
  freeze(t);
  const f=fixture();
  const identity=await signIn(f);
  t.mock.timers.tick(8*3600000-1000);
  await checkSession(f,identity,true);
  t.mock.timers.tick(2000);
  await checkSession(f,identity,false);
  const second=await signIn(f);
  assert.notEqual(second.Cookie,identity.Cookie);
  f.env.TOTP_SECRET='JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
  await checkSession(f,second,false);
});

test('登录、退出和提交都要求本站来源、专用请求头及 JSON 格式',async t=>{
  freeze(t);
  const f=fixture();
  const identity=await signIn(f);
  for(const change of [{Origin:'https://app.example.test'},{Origin:site},{Origin:'null'},
    {Origin:null},{'X-IPCheck-Admin':null},{'X-IPCheck-Admin':'0'},{'Content-Type':'text/plain'},
    {'Content-Type':'application/x-www-form-urlencoded'},{'Content-Type':'application/jsonp'}]){
    const headers={...writeHeaders,...identity,...change};
    for (const k of Object.keys(headers)) if (headers[k]===null) delete headers[k];
    for (const path of ['/api/login','/api/logout','/api/change']) {
      const res=await f.adminRequest(path,post(headers,{code:codeAt(1)}));
      assert.equal(res.status,403,path+' '+JSON.stringify(change));
    }
  }
  await checkSession(f,identity,true);
  assert.equal(f.writes.length,0);
});

test('登录与退出只接受短小的 POST 请求，缺失、过长和损坏的请求不会建立会话',async t=>{
  freeze(t);
  const f=fixture();
  for(const path of ['/api/login','/api/logout']) {
    assert.equal((await f.adminRequest(path)).status,405);
    assert.equal((await f.adminRequest(path,post(writeHeaders,{code:codeAt(),extra:'x'.repeat(256)}))).status,413);
    assert.equal((await f.adminRequest(path,{method:'POST',headers:writeHeaders})).status,413);
  }
  const malformed=await f.adminRequest('/api/login',{method:'POST',headers:writeHeaders,body:'{"code":'});
  assert.equal(malformed.status,400);
  assert.equal(malformed.headers.get('Set-Cookie'),null);
  await signIn(f);
});

test('登录后可以读取私有状态、草稿图片并从本站提交更改',async t=>{
  freeze(t);
  const f=fixture();
  const identity=await signIn(f);
  const res=await f.adminRequest('/api/state',{headers:identity});
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),state);
  assert.match(res.headers.get('Cache-Control'),/no-store/);
  assert.equal((await f.adminRequest('/api'+draftMedia,{headers:identity})).status,200);
  const saved=await f.adminRequest('/api/change',post({...writeHeaders,...identity}));
  assert.equal(saved.status,200);
  assert.equal(f.writes.length,1);
  assert.deepEqual(f.writes[0],{});
});

test('手机提交可以省略长度，超限、截断及长度不符的请求无法写入',async t=>{
  freeze(t);
  const f=fixture();
  const headers={...writeHeaders,...await signIn(f)};
  const mobile=post(headers);
  delete mobile.headers['Content-Length'];
  assert.equal((await f.adminRequest('/api/change',mobile)).status,200);
  for (const size of ['3','1','NaN','800000']) {
    const response=await f.adminRequest('/api/change',post({...headers,'Content-Length':size}));
    assert.equal(response.status,413);
  }
  for (const request of [
    {...mobile,body:' '.repeat(715001)},
    {...post(headers),body:'{} '},
    {...mobile,body:''}
  ]) {
    const response=await f.adminRequest('/api/change',request);
    assert.equal(response.status,413);
  }
  assert.equal(f.writes.length,1);
});
