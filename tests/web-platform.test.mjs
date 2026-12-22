import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const code=['platform-core','auto-platform'].map(file=>
  readFileSync(new URL('../src/'+file+'.js',import.meta.url),'utf8')).join('\n;\n');
const pages=[
  'https://chatgpt.com/','https://claude.ai/','https://gemini.google.com/app',
  'https://www.netflix.com/','https://www.youtube.com/premium','https://www.spotify.com/premium/'
];
const edge=pages.slice(0,2).map(url=>url+'cdn-cgi/trace');
const types=rows=>rows.map(row=>[row.state,row.cc]);
const flush=()=>new Promise(resolve=>setImmediate(resolve));

// Use real streams and UTF-8 decoding, with strictly local response fixtures.
// A CORS denial rejects fetch; an opaque redirect has no readable body/status.
function page(url,doc='',status=200,headers={}){
  const response=new Response(doc,{ status,headers });
  return {type:'cors',url,status,redirected:false,headers:response.headers,body:response.body};
}
function start(reply,{aborted=false}={}){
  const controller=new AbortController();
  const calls=[],rows=[],updates=[],timers=new Set();
  if(aborted)controller.abort();
  const context={
    URL,AbortController,DOMException,TextDecoder,Headers,
    setTimeout(fn){timers.add(fn);return fn;},
    clearTimeout(fn){timers.delete(fn);},
    async fetch(url,options){
      calls.push({url,options});
      return reply(url,pages.indexOf(url),options);
    }
  };
  context.window=context;
  runInNewContext(code,context);
  const done=context.IPAutoPlatform.run({signal:controller.signal,onRow(i,row){
    updates.push(i);
    rows[i]=structuredClone(row);
  }});
  return {controller,calls,rows,updates,timers,done};
}

test('浏览器对六个平台只发匿名固定 HTTPS 请求，200 站点欢迎页不证明功能开放',async()=>{
  const {calls,rows,updates,done,timers}=start(url=>page(url,'<p>Welcome</p>'));
  await done;
  assert.deepEqual(updates.sort(),[0,1,2,3,4,5]);
  for(const url of pages)assert.ok(calls.some(req=>req.url===url));
  for(const {url,options} of calls){
    assert.ok([...pages,...edge].includes(url),url);
    assert.equal(options.credentials,'omit');
    assert.equal(options.mode,'cors');
    assert.equal(options.redirect,'manual');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.cache,'no-store');
    assert.equal(options.method||'GET','GET');
    assert.equal(options.body,undefined);
    assert.ok(!new Headers(options.headers).has('authorization'));
  }
  assert.ok(rows.every(row=>row.via==='web'&&row.state==='unknown'&&!row.cc));
  assert.equal(timers.size,0);
});

test('浏览器读取公开正文及站点地区，不能将套餐、边缘位置或对话入口当作账号授权',async()=>{
  const examples=[
    '<textarea placeholder="Ask anything"></textarea>',
    '<div contenteditable="true" role="textbox"></div>',
    '<textarea placeholder="Ask Gemini"></textarea><script>{"country":"JP"}</script>',
    '<script>{"consumer_available":true,"country":"CA"}</script><button>Get Started</button> Sign up',
    '<script>var ytInitialData={"GL":"DE","plan":"Join Premium. Family plan. 9 per month."};</script>',
    '<script>{"market":"gb"}</script><h1>Premium Family</h1><p>15/month</p>'
  ];
  const {rows,done}=start((url,i)=>page(url,i>=0?examples[i]:
    'ip=192.0.2.2\r\ncolo=TEST\r\nloc='+(url===edge[0]?'MX':'FR')+'\r\n'));
  await done;
  assert.deepEqual(types(rows),[
    ['chat','MX'],['chat','FR'],['chat',''],['catalog','CA'],['offer','DE'],['offer','GB']
  ]);
  assert.doesNotMatch(JSON.stringify(rows),/192\.0\.2\.2|colo=|textarea|ytInitialData/);
});

test('CORS 拒绝、不可读响应和响应地址不匹配不推断为地区封锁或已解锁',async()=>{
  const {rows,done}=start((url,i)=>{
    if(i<3)throw TypeError('CORS');
    const data=page(url,'This service is not available in your country');
    if(i===3)data.type='opaque';
    if(i===4)data.redirected=true;
    if(i===5)data.url='https://example.invalid/';
    return data;
  });
  await done;
  assert.equal(rows.length,6);
  for(const row of rows){
    assert.equal(row.state,'unreadable');
    assert.equal(row.cc,'');
  }
});

test('AI 主站跨域拒绝后只保留同站边缘地区，地区信号本身不提供功能结论',async()=>{
  const {calls,rows,done}=start(url=>{
    if(url===edge[0])return page(url,'ip=192.0.2.10\r\nloc=AU\r\ncolo=TEST\r\n');
    if(url===edge[1])return page(url,'loc=JP\nloc=CA\n');
    throw TypeError('CORS');
  });
  await done;
  assert.ok(rows.every(row=>row.state==='unreadable'));
  assert.equal(rows[0].cc,'AU');
  assert.ok(rows.slice(1).every(row=>!row.cc));
  assert.ok(calls.every(req=>[...pages,...edge].includes(req.url)));
  assert.doesNotMatch(JSON.stringify(rows),/192\.0\.2\.10|colo=TEST/);
});

test('边缘回退拒绝人机验证页、过大的响应、无效地区和跳转',async()=>{
  for(const trace of [
    url=>page(url,'loc=CA',200,{'cf-mitigated':'challenge'}),
    url=>page(url,'loc=JP\n'+'x'.repeat(65536)),
    url=>page(url,'loc=ZZ'),
    url=>({...page(url,'loc=DE'),redirected:true})
  ]){
    const {rows,done}=start(url=>{
      if(edge.includes(url))return trace(url);
      throw TypeError('CORS');
    });
    await done;
    assert.ok(rows.every(row=>row.state==='unreadable'&&!row.cc));
  }
});

test('只承认明确的地区限制，人机验证、登录、限流和跨域跳转各自归类',async()=>{
  const {rows,done}=start((url,i)=>{
    if(i===0)return page(url,'Unsupported country, region, or territory',403);
    if(i===1)return page(url,'Forbidden',403);
    if(i===2)return {type:'opaqueredirect',status:0,url,body:null};
    if(i===3)return page(url,'This service is not available in your country',403,{'cf-mitigated':'challenge'});
    if(i===4)return page(url,'',401);
    if(i===5)return page(url,'',429);
    return page(url,'');
  });
  await done;
  assert.deepEqual(rows.map(row=>row.state),['blocked','rejected','redirect','challenge','auth','limit']);
  assert.ok(rows.every(row=>!row.cc));
});

test('地区字段冲突、无效地区与不相关内容全部保留未知',async()=>{
  const {rows,done}=start((url,i)=>{
    if(url===edge[0])return page(url,'loc=JP\nloc=CA\n');
    if(url===edge[1])return page(url,'loc=ZZ\n');
    if(i===3)return page(url,'<script>{"country":"DE","country":"FR"}</script>');
    if(i===4)return page(url,'<script>{"country":"US","GL":"EU"}</script>');
    if(i===5)return page(url,'<script>{"market":"ZZ"}</script>');
    return page(url,'<p>Welcome</p>');
  });
  await done;
  assert.ok(rows.every(row=>row.cc===''));
});

test('声明长度超限或读取过程中超限均取消正文，丢弃开头看似有效的限制信息',async()=>{
  const max=4*1024*1024;
  const stopped=[];
  const {rows,done}=start((url,i)=>{
    if(i!==3&&i!==4)return page(url,'');
    const body=new ReadableStream({
      start(stream){
        stream.enqueue(new TextEncoder().encode('Service is not available in your region.'));
        if(i===4)stream.enqueue(new Uint8Array(max));
      },
      cancel(){ stopped.push(i); }
    });
    return page(url,body,200,i===3?{'content-length':String(max+1)}:{});
  });
  await done;
  assert.deepEqual(stopped.sort(),[3,4]);
  for(const i of stopped)assert.equal(rows[i].state,'unknown');
});

test('预先取消不发请求，进行中取消会中断传输并丢弃迟到响应',async()=>{
  const skip=start(url=>page(url),{aborted:true});
  await skip.done;
  assert.deepEqual(skip.calls,[]);
  assert.deepEqual(skip.updates,[]);
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const {controller,calls,updates,done,timers}=start(async(url,i)=>{
    if(i!==2)await gate;
    return page(url,'Service is not available in your region.');
  });
  await flush();
  assert.deepEqual(updates,[2]);
  controller.abort();
  release();
  await done;
  assert.ok(calls.filter(call=>call.url!==pages[2]).every(call=>call.options.signal.aborted));
  assert.deepEqual(updates,[2]);
  assert.equal(timers.size,0);
});

test('即使传输不响应取消，超时也能结束并给出超时状态',async()=>{
  const {rows,calls,timers,done}=start(()=>new Promise(()=>{}));
  await flush();
  for(const timeout of [...timers])timeout();
  await done;
  assert.ok(calls.every(call=>call.options.signal.aborted));
  assert.equal(rows.length,6);
  assert.ok(rows.every(row=>row.state==='timeout'&&!row.cc));
  assert.equal(timers.size,0);
});

test('站点地区请求卡住时，到达时限仍会结束',async()=>{
  const {done,rows,timers}=start((url,i)=>{
    if(edge.includes(url))return new Promise(()=>{});
    if(i===0||i===1)throw new TypeError('CORS');
    return page(url,'<div>Welcome</div>');
  });
  await flush();
  for(const timer of [...timers])timer();
  await done;
  assert.equal(rows[0].state,'timeout');
  assert.equal(rows[1].state,'timeout');
  assert.equal(timers.size,0);
});
