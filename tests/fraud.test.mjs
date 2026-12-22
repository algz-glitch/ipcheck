import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/fraud.js';

const {evaluate}=IPFraud;
const clean={proxy:false,vpn:false,tor:false};
const geo=data=>({status:'ok',kind:'geo',data});
const report=({ipsum='clear',rows=[geo({flags:clean})],mail=[],version=4}={})=>({
  version,rows,ipsum,extra:{dnsbl:{status:mail.includes('?')?'partial':'ok',
    items:['Spamhaus ZEN','Barracuda','SpamCop'].map((name,i)=>({
      name,status:mail[i]==='?'?'unknown':mail[i]?'listed':'clear',reason:mail[i]||'未列入'
    }))}}
});
test('风险与外部风险分、机房、移动网络和纯度相互独立',()=>{
  const r=report({rows:[geo({flags:{...clean,mobile:true,hosting:true},risk:100})]});
  const a=evaluate({...r,rating:{score:0},gptbot:'hit',searchbot:'hit'});
  assert.equal(a.summary,'0 / 100 · 低风险');
  assert.equal(a.checked,7);
});
test('代理特征只取最高值，名单按来源去重，极值为 100',()=>{
  const r=report({ipsum:'hit',mail:['已列入','已列入','已列入'],
    rows:[geo({flags:{tor:true,proxy:true,vpn:true}})]});
  const a=evaluate(r);
  assert.equal(a.summary,'100 / 100 · 高风险');
  assert.deepEqual(a.factors.map(f=>f.points),[55,25,20]);
  assert.match(a.detail,/Tor、代理、VPN \+20/);
  r.extra.dnsbl.items.fill(r.extra.dnsbl.items[0]);
  assert.equal(evaluate(r).score,87);
});
test('策略名单、字段冲突、失败来源和非布尔值不计分',()=>{
  const r=report({mail:['策略名单'],rows:[geo({flags:clean}),geo({privacy:{proxy:true,vpn:'true'}}),
    {...geo({flags:{tor:true}}),status:'timeout'}]});
  const a=evaluate(r);
  assert.equal(a.score,0);
  assert.equal(a.checked,6);
  assert.match(a.detail,/策略名单不计分/);
  assert.match(a.detail,/代理有分歧/);
  assert.equal(a.level,'未见命中');
});
test('缺一条邮件响应仍报告准确实得分与覆盖数，不标为低风险',()=>{
  const a=evaluate(report({mail:['?']}));
  assert.equal(a.summary,'0 / 100 · 未见命中');
  assert.match(a.detail,/已核实 6\/7 项.*Spamhaus ZEN 未核实/);
  assert.equal(a.complete,false);
  const r=report({ipsum:'error',mail:['?','已列入','已列入'],rows:[geo({flags:{vpn:true}})]});
  assert.equal(evaluate(r).summary,'31 / 100 · 中风险');
});
test('没有可核实项、请求未完成和示例均不冒充零分',()=>{
  const r=report({ipsum:'error',rows:[],mail:['?','?','?']});
  assert.equal(evaluate(r).summary,'检测失败');
  assert.equal(evaluate({...r,ipsum:'pending'}).summary,'检测中');
  assert.equal(evaluate({...r,demo:true}).summary,'示例不评分');
  for(const ipsum of ['error','pending'])assert.equal(evaluate({...r,ipsum}).score,null);
});
test('IPv6 忽略不适用的 IPv4 名单，仅列出本次核实的特征',()=>{
  const r=report({version:6,ipsum:'hit',mail:['已列入'],rows:[geo({privacy:{proxy:true,tor:false}})]});
  const a=evaluate(r);
  assert.equal(a.summary,'12 / 100 · 需留意');
  assert.match(a.detail,/IPv6.*2\/3/);
  assert.doesNotMatch(a.detail,/IPsum|邮件/);
});
