import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/address.js';
import '../src/report.js';
import '../src/reputation.js';
const ip='8.8.8.8';
const report={ip,version:4};
const inspect=globalThis.IPReputation.inspect;
const rows=[
  {name:'A',kind:'geo',status:'ok',id:'ipquery',data:{asn:'15169',country:'US',risk:0,flags:{proxy:false,hosting:false,tor:false,vpn:false,mobile:false}}},
  {name:'B',kind:'geo',status:'ok',id:'ipinfo',data:{asn:'15169',country:'US'}},
  {name:'C',kind:'ptr',status:'empty',id:'dns'}
];
const score=extra=>IPReport.analyze(rows,extra).rating;
const body=(data,status=200)=>({status,headers:new Headers(),json:async()=>data});
function mock(t,opts={}){
  const urls=[];
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    const u=new URL(url);
    urls.push({u,init});
    if(u.hostname==='api.ipify.org')return body({ip:opts.observed||ip});
    if(u.hostname==='internetdb.shodan.io')return body({ip,ports:[1,1,2],hostnames:['sensitive.invalid']},opts.status||200);
    if(u.hostname!=='dns.google')throw Error('unexpected receiver');
    const name=u.searchParams.get('name'),ptr=u.searchParams.get('type')==='PTR',type=ptr?12:1;
    const Question=[{name:name+'.',type}];
    const negative=()=>body({Status:3,Question,Authority:[{type:6}]});
    const positive=data=>body({Status:0,Question,Answer:[{name,type,data}]});
    if(ptr){
      if(opts.missing&&name.startsWith('1.'))return body({},500);
      return opts.residential?positive('cpe-123.sensitive.invalid.'):negative();
    }
    if(opts.block&&name.endsWith('.spamhaus.org'))return positive('127.255.255.254');
    if(opts.wild||name.startsWith('2.0.0.127.'))return positive('127.0.0.2');
    if(name.startsWith('1.0.0.127.'))return negative();
    if(opts.listed&&name.endsWith('.spamcop.net'))return positive('127.0.0.2');
    return negative();
  });
  return urls;
}
test('完整住宅样本保留分数，DNS 结果与住宅域名仅留统计',async t=>{
  const requests=mock(t,{residential:true});
  const updates=[];
  const result=await inspect(report,{onRow:(name,row)=>updates.push([name,row])});
  assert.deepEqual(updates.map(([name])=>name).sort(),['dnsbl','neighbors','shodan']);
  for(const [name,row] of updates)assert.equal(row,result[name]);
  assert.equal(result.neighbors.resi,5);
  assert.equal(result.shodan.status,'na');
  assert.ok(!JSON.stringify(result).includes('sensitive'));
  assert.equal(score(result).score,score().score);
  assert.deepEqual(score(result).completeness,{x:5,y:5,missing:[],na:['端口暴露']});
  assert.ok(requests.every(({u,init})=>u.hostname==='dns.google'&&init.credentials==='omit'&&init.referrerPolicy==='no-referrer'&&init.redirect==='error'));
});
test('全部样本完成且未出现住宅特征才扣十分，邮件名单只提示并写入文本',async t=>{
  mock(t,{listed:true});
  const extra=await inspect(report);
  assert.equal(score(extra).score,score().score-10);
  assert.deepEqual(extra.dnsbl.hits,['SpamCop']);
  const plain=IPReport.plain({...report,rows,extra});
  assert.match(plain,/邻居采样/);assert.match(plain,/SpamCop 已列入/);assert.match(plain,/5 \/ 5 项完整响应/);
});
test('缺失反解、公共解析受限不能扣分或误报命中',async t=>{
  mock(t,{missing:true,block:true});
  const extra=await inspect(report);
  assert.equal(extra.neighbors.status,'partial');
  assert.equal(extra.dnsbl.status,'partial');
  assert.deepEqual(extra.dnsbl.hits,[]);
  assert.equal(score(extra).score,score().score);
  assert.deepEqual(score(extra).completeness.missing,['邻居采样','邮件黑名单']);
});
test('通配解析不能视为名单命中或未列入',async t=>{
  mock(t,{wild:true});
  const extra=await inspect(report);
  assert.equal(extra.dnsbl.status,'error');assert.deepEqual(extra.dnsbl.hits,[]);
});
test('历史暴露仅在本机复核一致时统计，原响应不会进入报告',async t=>{
  mock(t);
  const extra=await inspect({...report,localEgress:true});
  assert.equal(extra.shodan.count,2);
  assert.ok(!JSON.stringify(extra).includes('sensitive'));
  assert.equal(score(extra).completeness.y,6);
});
test('地址变化时不向历史库发请求',async t=>{
  const requests=mock(t,{observed:'1.1.1.1'});
  const extra=await inspect({...report,localEgress:true});
  assert.equal(extra.shodan.status,'error');
  assert.ok(requests.every(({u})=>!u.hostname.includes('shodan')));
});
test('无记录与服务异常分开统计',async t=>{
  mock(t,{status:404});
  const extra=await inspect({...report,localEgress:true});
  assert.equal(extra.shodan.status,'empty');
  assert.equal(score(extra).completeness.x,6);
});
test('手动 IPv6 的不适用项不占分母，保留地址、示例和预先取消不发请求',async t=>{
  const requests=mock(t);
  const extra=await inspect({ip:'2606:4700:4700::1111',version:6});
  assert.equal(score(extra).completeness.y,3);
  for(const invalid of [{ip:'10.0.0.3'},{...report,demo:true},{ip:'bad'}])await assert.rejects(inspect(invalid));
  await assert.rejects(inspect(report,{signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.equal(requests.length,0);
});
test('停止后中断所有分支，不返回过时结果',async t=>{
  const abort=new AbortController();
  const requests=[];
  t.mock.method(globalThis,'fetch',(_,opts)=>new Promise((resolve,reject)=>{
    requests.push(opts.signal);
    opts.signal.addEventListener('abort',()=>reject(Error('aborted')));
  }));
  const updates=[];
  const pending=inspect({...report,localEgress:true},{signal:abort.signal,onRow:k=>updates.push(k)});
  abort.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.deepEqual(updates,[]);
  assert.equal(requests.length,3);assert.ok(requests.every(signal=>signal.aborted));
});
