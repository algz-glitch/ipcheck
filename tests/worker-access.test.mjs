import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { publicFeed, readState } from '../worker/store.mjs';

const site = 'https://ipck.top';
const consoleOrigin = 'https://manage.example.test';
const media = '/media/placements/'+'a'.repeat(64)+'.webp';
const draftMedia = '/media/placements/'+'b'.repeat(64)+'.webp';
const state = {
  revision:7,
  primary:{draft:{title:'仅草稿',image:draftMedia.slice(1)},live:{title:'已上线',image:media.slice(1)}},
  footer:{draft:{title:'未公开'},live:null}
};

// Execute the two worker entry points in isolated contexts. No network APIs
// or signing keys are supplied. Only the result of Access validation is mocked.
function loadWorker(name, bindings={}) {
  const source = readFileSync(new URL('../worker/'+name+'.mjs',import.meta.url),'utf8')
    .replace(/^import .*?;\s*$/gm,'')
    .replace('export class Placements','globalThis.Placements = class Placements')
    .replace('export default {','globalThis.worker = {');
  const context = {Request,Response,Headers,URL,TextEncoder,TextDecoder,Uint8Array,...bindings};
  runInNewContext(source,context,{filename:name+'.mjs'});
  return context;
}

function fixture() {
  const calls=[],assets=[],writes=[];
  const env={
    ADMIN_EMAIL:'admin@example.test',ACCESS_ISSUER:'https://unit-test.cloudflareaccess.com',
    ACCESS_AUD:'unit-test-app',
    ASSETS:{async fetch(req){assets.push(req.url);return new Response('后台页面')}}
  };
  const {worker:admin,Placements}=loadWorker('console',{
    DurableObject:class {constructor(ctx){this.ctx=ctx}},
    createRemoteJWKSet:()=>({}),
    async jwtVerify(identity){
      if (identity==='denied') throw new Error('已拒绝');
      return {payload:{type:identity==='service'?'service':'app',
        email:identity==='other'?'another@example.test':env.ADMIN_EMAIL}};
    },
    readState,publicFeed,
    async getImage(storage,path,privateAccess){
      return path===media || (privateAccess && path===draftMedia) ? Uint8Array.of(1,2) : null;
    },
    async mutate(storage,command){writes.push(command);return state}
  });
  const object=new Placements({
    storage:{async get(){return state}},
    blockConcurrencyWhile:async fn=>fn()
  },env);
  const stub={async fetch(input,init){
    const request=new Request(input,{...init,...(init?.body ? {duplex:'half'} : {})});
    calls.push(request);
    return object.fetch(request);
  }};
  env.PLACEMENTS={getByName(){return stub}};
  const {worker:publicWorker}=loadWorker('public');
  return {
    calls,assets,writes,env,
    publicRequest:(path,init)=>publicWorker.fetch(new Request('https://feed.example.test'+path,init),env),
    adminRequest:(path,init)=>admin.fetch(new Request(consoleOrigin+path,init),env)
  };
}

const identity={'Cf-Access-Jwt-Assertion':'approved'};
const writeHeaders={...identity,Origin:consoleOrigin,'X-IPCheck-Admin':'1',
  'Content-Type':'application/json; charset=utf-8','Content-Length':'2'};
const post=headers=>({method:'POST',headers,body:'{}'});

test('公开入口只允许 GET 已发布列表和准确的图片路径',async()=>{
  const f=fixture();
  for(const path of ['/','/admin/','/api/state','/api/change','/api'+media,'/v1/placements/',
    '/v1/placements.json',media+'/extra',media+'.html',media.replace('a'.repeat(64),'A'.repeat(64)),
    media.replace('a'.repeat(64),'a'.repeat(63))]) {
    assert.equal((await f.publicRequest(path)).status,404,path);
  }
  for(const method of ['HEAD','POST','PUT','PATCH','DELETE','OPTIONS']) {
    for(const path of ['/api/change','/v1/placements',media]) {
      assert.equal((await f.publicRequest(path,{method,headers:identity})).status,404,method+path);
    }
  }
  assert.equal(f.calls.length+f.assets.length+f.writes.length,0);
});

test('公开读取不转发来访者的请求头、凭据和参数，不返回草稿或私有图片',async()=>{
  const f=fixture();
  const headers={...identity,Origin:'https://unrelated.example.test',Cookie:'session=fake',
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

test('未登录、Access 拒绝、管理员邮箱不匹配或服务身份均不能读写后台',async()=>{
  const f=fixture();
  for(const token of ['', 'denied', 'other', 'service']) {
    const headers={'Cf-Access-Jwt-Assertion':token,'Cf-Access-Authenticated-User-Email':f.env.ADMIN_EMAIL};
    for(const path of ['/admin/','/api/state','/api'+draftMedia,'/api/change']) {
      const res=await f.adminRequest(path,path==='/api/change'?post({...writeHeaders,...headers}):{headers});
      assert.equal(res.status,403,path);
      assert.match(res.headers.get('Cache-Control'),/no-store/);
      assert.equal(res.headers.get('X-Frame-Options'),'DENY');
    }
  }
  assert.equal(f.calls.length+f.writes.length+f.assets.length,0);
});

test('管理员写操作要求本站来源、专用请求头及 JSON 格式',async()=>{
  const f=fixture();
  for(const change of [{Origin:'https://app.example.test'},{Origin:site},{Origin:'null'},
    {Origin:null},{'X-IPCheck-Admin':null},{'X-IPCheck-Admin':'0'},{'Content-Type':'text/plain'},
    {'Content-Type':'application/x-www-form-urlencoded'},{'Content-Type':'application/jsonp'}]){
    const headers={...writeHeaders,...change};
    for (const k of Object.keys(headers)) if (headers[k]===null) delete headers[k];
    const res=await f.adminRequest('/api/change',post(headers));
    assert.equal(res.status,403,JSON.stringify(change));
  }
  assert.equal(f.calls.length+f.writes.length,0);
});

test('指定管理员可以读取私有状态、草稿图片并从本站提交更改',async()=>{
  const f=fixture();
  const res=await f.adminRequest('/api/state',{headers:identity});
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),state);
  assert.match(res.headers.get('Cache-Control'),/no-store/);
  assert.equal((await f.adminRequest('/api'+draftMedia,{headers:identity})).status,200);
  const saved=await f.adminRequest('/api/change',post(writeHeaders));
  assert.equal(saved.status,200);
  assert.equal(f.writes.length,1);
  assert.deepEqual(f.writes[0],{});
});

test('手机提交可以省略长度，超限、截断及长度不符的请求无法写入',async()=>{
  const f=fixture();
  const headers={...writeHeaders};
  delete headers['Content-Length'];
  assert.equal((await f.adminRequest('/api/change',post(headers))).status,200);
  for (const size of ['3','1','NaN','800000']) {
    const response=await f.adminRequest('/api/change',post({...headers,'Content-Length':size}));
    assert.equal(response.status,413);
  }
  for (const request of [
    {...post(headers),body:' '.repeat(715001)},
    {...post(writeHeaders),body:'{} '},
    {...post(headers),body:''}
  ]) {
    const response=await f.adminRequest('/api/change',request);
    assert.equal(response.status,413);
  }
  assert.equal(f.writes.length,1);
});
