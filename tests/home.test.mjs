import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const code = ['address', 'egress', 'report', 'identity', 'fraud', 'profile', 'app'].map(name =>
  readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8')).join('\n;\n');
const v4 = '8.8.8.8', v6 = '2606:4700:4700::1111';
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  const state = {};
  state.promise = new Promise(resolve => { state.resolve = resolve; });
  return state;
}
const rows = [
  { id: 'ipquery', name: 'IPQuery', kind: 'geo', status: 'ok',
    data: { country: 'US', region: 'California', city: 'Davis', asn: '15169', org: 'Example & Co' } },
  { id: 'ripe', name: 'RIPEstat', kind: 'asn', status: 'ok', data: { asn: '15169' } }
];
function extraRows({ ip, version, localEgress }) {
  return {
    neighbors: version === 4
      ? { status: 'ok', total: 5, completed: 5, resi: 0, ptr: 1, text: '样本结果 ' + ip }
      : { status: 'na', text: '仅限 IPv4 网段' },
    dnsbl: version === 4
      ? { status: 'ok', hits: [], text: '名单结果 ' + ip,
          items: [{ name: '测试名单 ' + ip, status: 'clear', reason: '未列入' }] }
      : { status: 'na', text: '仅限 IPv4 名单' },
    shodan: localEgress
      ? { status: 'ok', count: 0, text: '本机历史结果 ' + ip }
      : { status: 'na', text: '仅核验本机出口' }
  };
}
function mount({ search = '', observe, query, supplement, lists, compare } = {}) {
  const events = {}, elements = new Map(), visits = [], jobs = [], checks = [], timers = new Map();
  let serial = 0, focus = 0;
  class Element {
    constructor() {
      this.classList = { add() {}, remove() {}, toggle() {} };
      this.dataset = {}; this.value = ''; this.hidden = false; this.open = false;
    }
    set id(value) { elements.set(value, this); }
    setAttribute() {}
    append() {}
    click() { this.onclick?.(); }
    focus() { focus++; }
    scrollIntoView() { focus++; }
    showModal() { this.open = true; }
    close() { this.open = false; this.onclose?.(); }
    replaceChildren() { this.innerHTML = this.textContent = ''; }
    set textContent(value) { this.content = String(value); }
    get textContent() { return this.content || ''; }
    set innerHTML(value) { this.content = String(value); }
    get innerHTML() { return this.content || ''; }
  }
  function get(id) {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  }
  get('heading').parentElement = get('original');
  get('original').parentElement = get('hero');
  get('address').parentElement = get('field');
  const env = {
    AbortController, DOMException, URLSearchParams, location: { search }, performance,
    document: { createElement: () => new Element(), getElementById: get, querySelectorAll: () => [],
      documentElement: new Element(), body: new Element() },
    requestAnimationFrame: fn => fn(), addEventListener(key, fn) { events[key] = fn; },
    setTimeout(run, ms) { timers.set(++serial, { run, ms }); return serial; },
    clearTimeout(id) { timers.delete(id); },
    fetch: async (url, options) => {
      const host = new URL(url).hostname;
      visits.push({ host, options });
      const ip = observe ? await observe(host) : host === 'api6.ipify.org' ? v6 : v4;
      return { status: 200, ok: true, json: async () => ({ ip }) };
    },
    IPReputation: {
      async inspect(report, { signal, onRow }) {
        const { ip, version, localEgress } = report;
        checks.push({ ip, version, localEgress, signal });
        if (supplement) return supplement(report, { signal, onRow });
        const extra = extraRows(report);
        await Promise.resolve();
        for (const [key, row] of Object.entries(extra)) onRow?.(key, row);
        return extra;
      }
    },
    IPSources: {
      names: rows,
      async detect(ip, { signal, onSource }) {
        jobs.push({ ip, signal });
        const result = query ? await query(ip) : rows;
        for (const row of result) onSource?.(row);
        return result;
      }
    }
  };
  env.IPPublicLists=lists;
  env.IPCompare=compare;
  env.window = env;
  runInNewContext(code, env);
  return { get, visits, jobs, checks, timers, events, api: env.IPHome, focused: () => focus,
    has: id => elements.has(id),
    inspectReport(ip) { env.IPLookup.inspect(ip); },
    submit(ip) { get('address').value = ip; get('form').onsubmit({ preventDefault() {} }); } };
}

test('首页获取双栈地址，自动展示一份含补充检测的 IPv4 报告，不写历史、不聚焦、不打开自检', async () => {
  const { get, visits, jobs, checks, focused, api, timers } = mount();
  await flush();
  assert.deepEqual(visits.map(v => v.host).sort(), ['api.ipify.org', 'api6.ipify.org']);
  assert.ok(visits.every(v => v.options.credentials === 'omit' && v.options.referrerPolicy === 'no-referrer'));
  assert.equal(timers.size, 0);
  assert.equal(get('homeIP4').textContent, v4);
  assert.equal(get('homeIP6').textContent, v6);
  assert.match(get('homeInfo').innerHTML, /California/);
  assert.match(get('homeInfo').innerHTML, /Example &amp; Co/);
  assert.match(get('homeScore').innerHTML, /住宅 IP.*纯度/);
  assert.deepEqual(jobs.map(j => j.ip), [v4]);
  assert.deepEqual(checks.map(c => [c.ip, c.version, c.localEgress]), [[v4, 4, true]]);
  assert.equal(get('homeDialog').open, false);
  assert.equal(get('homeSupplement').hidden, false);
  for (const label of ['邻居采样', '邮件黑名单', '历史端口', '0 / 5 有住宅特征', '未列入', '本机历史结果'])
    assert.ok(get('homeSupplement').innerHTML.includes(label), label);
  assert.equal(get('count').hidden, true);
  assert.equal(get('results').hidden, true);
  assert.equal(focused(), 0);
  api.setVisible(false);
  assert.equal(get('homePanel').hidden, true);
  assert.equal(get('original').hidden, false);
  api.setVisible(true);
  assert.equal(get('homePanel').hidden, false);
  get('homeDetails').onclick();
  assert.equal(get('homeDialog').open, true);
  assert.ok(get('homeBody').innerHTML.includes(v4));
  assert.equal(jobs.length, 1);
  assert.equal(checks.length, 1);
  get('clearHome').onclick();
  assert.equal(get('homeDialog').open, false);
  assert.equal(get('homeBody').innerHTML, '');
  assert.ok(!get('homeIP4').textContent.includes(v4));
  assert.equal(get('homePanel').hidden, true);
  assert.equal(get('mine').hidden, false);
});

test('auto=0 时不调用网络，手动启动后可刷新，新一轮不使用旧报告', async () => {
  const { get, visits, jobs, checks } = mount({ search: '?view=demo&auto=0' });
  await flush();
  assert.equal(visits.length, 0);
  assert.equal(jobs.length, 0);
  assert.equal(checks.length, 0);
  assert.equal(get('homePanel').hidden, true);
  get('address').value = '1.1.1.1';
  await get('mine').onclick();
  assert.equal(jobs.length, 1);
  await get('refreshHome').onclick();
  assert.equal(jobs.length, 2);
  assert.deepEqual(checks.map(c => c.ip), [v4, v4]);
  assert.equal(get('address').value, '1.1.1.1');
  assert.equal(get('count').hidden, true);
});

test('慢 IPv6 不阻塞 IPv4；接口错误不等同于没有 IPv6 支持', async () => {
  const six = deferred();
  const { get, visits, jobs } = mount({ observe: host => host === 'api6.ipify.org' ? six.promise : v4 });
  await flush();
  assert.equal(get('homeIP4').textContent, v4);
  assert.equal(get('homeDetails').disabled, false);
  assert.equal(get('address').disabled, false);
  assert.equal(jobs.length, 1);
  six.resolve('::1');
  await flush();
  assert.equal(get('homeIP6').textContent, '未检测到');
  assert.equal(visits.length, 2);
  assert.equal(jobs.length, 1);
});

test('IPv6 先到，等待 IPv4 及备选确认后只为 IPv6 生成一份报告', async () => {
  const four = deferred();
  const { get, visits, jobs, checks } = mount({ observe: h => h === 'api.ipify.org' ? four.promise : v6 });
  await flush();
  assert.equal(get('homeIP6').textContent, v6);
  assert.equal(jobs.length, 0);
  assert.equal(checks.length, 0);
  four.resolve('127.0.0.1');
  await flush();
  assert.equal(get('homeIP4').textContent, '未检测到');
  assert.deepEqual(jobs.map(j => j.ip), [v6]);
  assert.deepEqual(checks.map(c => [c.ip, c.version, c.localEgress]), [[v6, 6, true]]);
  assert.equal(visits.length, 3);
  assert.ok(visits.some(v => v.host === 'api64.ipify.org'));
});

test('缺少公网 IP 时不给分，每个服务最多请求一次且允许重测', async () => {
  const { get, visits, jobs, checks } = mount({ observe: () => '10.123.45.67' });
  await flush();
  assert.equal(visits.length, 4);
  assert.equal(new Set(visits.map(v => v.host)).size, 4);
  assert.equal(jobs.length, 0);
  assert.equal(checks.length, 0);
  assert.equal(get('homeIP4').textContent, '未检测到');
  assert.equal(get('homeIP6').textContent, '未检测到');
  assert.equal(get('homeScore').innerHTML, '');
  assert.equal(get('refreshHome').disabled, false);
  assert.equal(get('homeDetails').disabled, true);
});

test('首页与同 IP 独立报告共享在途请求，清空首页不取消独立报告', async () => {
  const report = deferred();
  const { get, jobs, inspectReport } = mount({ query: () => report.promise });
  await flush();
  inspectReport(v4);
  assert.equal(jobs.length, 1);
  get('clearHome').onclick();
  assert.equal(jobs[0].signal.aborted, false);
  report.resolve(rows);
  await flush();
  assert.ok(get('report').innerHTML.includes(v4));
  assert.match(get('report').innerHTML, /样本结果/);
  assert.doesNotMatch(get('report').innerHTML, /本机历史结果/);
  assert.equal(get('homePanel').hidden, true);
  assert.equal(get('count').textContent, '1');
});

test('首页迟到的结果不改手动输入或报告，查看本机详情不覆盖手查', async () => {
  const home = deferred();
  const { get, inspectReport, focused } = mount({ query: ip => ip === v4 ? home.promise : rows });
  inspectReport('1.1.1.1');
  await flush();
  const original = get('report').innerHTML, focus = focused();
  assert.ok(original.includes('1.1.1.1'));
  get('address').value = '9.9.9.9';
  home.resolve(rows);
  await flush();
  assert.equal(focused(), focus);
  get('homeDetails').onclick();
  assert.ok(get('homeBody').innerHTML.includes(v4));
  get('closeHome').onclick();
  assert.equal(get('address').value, '9.9.9.9');
  assert.equal(get('report').innerHTML, original);
  assert.equal(get('count').textContent, '1');
});

test('pagehide 取消首页地址请求，迟到地址不会触发鉴定', async () => {
  const response = deferred();
  const { events, get, visits, jobs, checks, timers } = mount({ observe: () => response.promise });
  events.pagehide();
  response.resolve(v4);
  await flush();
  assert.equal(get('homePanel').hidden, true);
  assert.equal(jobs.length, 0);
  assert.equal(checks.length, 0);
  assert.equal(timers.size, 0);
  assert.ok(visits.every(v => v.options.signal.aborted));
});

test('清除未完成的报告后忽略旧回调，重测结果独立', async () => {
  const old = deferred();
  let first = true;
  const { get, jobs } = mount({ query: () => first ? old.promise : rows });
  await flush();
  get('clearHome').onclick();
  assert.equal(jobs[0].signal.aborted, true);
  first = false;
  await get('mine').onclick();
  old.resolve([]);
  await flush();
  assert.match(get('homeInfo').innerHTML, /California/);
  assert.equal(get('homeDetails').disabled, false);
  assert.equal(jobs.length, 2);
});

const enter = (get, ip) => {
  get('heroIP').value = ip;
  get('heroIP').oninput();
  return get('homeEdit').onsubmit({preventDefault(){}});
};

test('换地址或重试时旧名单响应不能改变新地址的欺诈风险',async()=>{
  const jobs=[];
  const {get}=mount({compare:{clear(){},mount(r,signal,publish){
    jobs.push(publish);
    publish('pending');
  }}});
  await flush();
  jobs[0]('hit');
  assert.match(get('homeProfile').innerHTML,/55 \/ 100.*高风险/);
  await enter(get,'1.1.1.1');
  jobs[1]('clear');
  jobs[0]('hit');
  assert.match(get('homeProfile').innerHTML,/0 \/ 100.*未见命中/);
  assert.doesNotMatch(get('homeProfile').innerHTML,/高风险|待确认/);
  jobs[1]('pending');
  assert.match(get('homeProfile').innerHTML,/检测中/);
  jobs[1]('hit');
  get('homeDetails').onclick();
  assert.match(get('homeBody').innerHTML,/IPCheck 欺诈风险.*55 \/ 100/);
});

test('停止批量检测会同步结束名单查询，迟到的命中不再重绘',async()=>{
  const feed=deferred();
  const {get,submit}=mount({search:'?auto=0',lists:{async check(ip,{onlyIPsum,onRow}){
    assert.equal(onlyIPsum,true);
    await feed.promise;
    onRow('ipsum','hit');
  }}});
  get('batch').onclick();
  get('list').value='1.1.1.1 9.9.9.9';
  submit('');
  await flush();
  assert.match(get('progress').textContent,/已完成 0 \/ 2/);
  assert.match(get('report').innerHTML,/IPsum 比对中/);
  submit('');
  const result=get('report').innerHTML;
  assert.doesNotMatch(result,/检测中|比对中/);
  assert.match(result,/IPsum 查询失败/);
  feed.resolve();
  await flush();
  assert.equal(get('report').innerHTML,result);
});

test('首页直接展示住宅、风险和归属依据，手动换地址时先清空并复用报告判断',async()=>{
  const next=deferred();
  const {get,jobs,has}=mount({query:ip=>ip===v4?rows:next.promise});
  await flush();
  const evidence=get('homeEvidence'),profile=get('homeProfile');
  assert.equal(profile.hidden,false);
  assert.ok(profile.innerHTML.includes(v4));
  assert.match(profile.innerHTML,/AS15169/);
  assert.equal(has('homeTraffic'),false);
  assert.equal(evidence.hidden,false);
  assert.equal(get('homeDialog').open,false);
  for(const label of ['住宅特征','风险明细','原生 IP 判断','双 ISP 判断','Example &amp; Co','资料不足','未知','仅一个定位来源'])
    assert.ok(evidence.innerHTML.includes(label),label);
  const request=enter(get,'1.1.1.1');
  assert.equal(evidence.hidden,true);
  assert.equal(evidence.innerHTML,'');
  assert.equal(profile.hidden,true);
  assert.equal(profile.innerHTML,'');
  next.resolve([
    {id:'ipquery',kind:'geo',status:'ok',data:{country:'US',asn:'7922',isp:'Comcast <Test>',flags:{proxy:false,vpn:true}}},
    {id:'ipwho',kind:'geo',status:'ok',data:{country:'US',asn:'7922'}},
    {id:'rdap',kind:'registry',status:'ok',data:{country:'US',org:'COMCAST-CABLE',prefix:'1.1.1.0/24'}},
    {id:'dns',kind:'ptr',status:'ok',data:{ptr:'cpe-123.example.invalid'}}
  ]);
  await request;
  assert.equal(evidence.hidden,false);
  assert.equal(get('homeDialog').open,false);
  assert.equal(profile.hidden,false);
  assert.match(profile.innerHTML,/1\.1\.1\.1/);
  assert.ok(!profile.innerHTML.includes(v4));
  assert.match(profile.innerHTML,/AS7922/);
  assert.equal(has('homeTraffic'),false);
  assert.doesNotMatch(evidence.innerHTML,/Example &amp; Co|<Test>|data-route/);
  const values=['Comcast &lt;Test&gt;','COMCAST-CABLE','cpe-123.example.invalid','原生特征','双 ISP 特征','已标记','未标记'];
  for(const value of values)assert.ok(evidence.innerHTML.includes(value),value);
  get('homeDetails').onclick();
  const detail=get('homeBody').innerHTML;
  for(const value of values)assert.ok(detail.includes(value),value);
  assert.equal(jobs.length,2);
  get('clearHome').onclick();
  assert.equal(evidence.hidden,true);
  assert.equal(evidence.innerHTML,'');
  assert.equal(profile.hidden,true);
  assert.equal(profile.innerHTML,'');
});

test('大号 IP 可直接查询 IPv4/IPv6，报告和返回我的 IP 互不混淆', async () => {
  const { get, jobs, visits, checks } = mount();
  await flush();
  assert.equal(get('heroIP').value, v4);
  await enter(get, ' 1.1.1.1 ');
  assert.equal(get('heroIP').value, '1.1.1.1');
  assert.match(get('homeHeading').textContent, /查询目标.*IPv4/);
  assert.equal(get('homeRow6').hidden,true);
  assert.match(get('homeSupplement').innerHTML, /测试名单 1\.1\.1\.1/);
  assert.match(get('homeSupplement').innerHTML, /仅本机出口/);
  assert.doesNotMatch(get('homeSupplement').innerHTML, /本机历史结果/);
  get('homeDetails').onclick();
  assert.match(get('homeBody').innerHTML, /1\.1\.1\.1/);
  await enter(get,'2606:4700:4700:0:0:0:0:1111');
  assert.equal(get('heroIP').value,v6);
  assert.match(get('homeSupplement').innerHTML, /仅 IPv4/);
  assert.doesNotMatch(get('homeSupplement').innerHTML, /测试名单|本机历史结果/);
  assert.equal(get('homeRow4').hidden,true);
  assert.equal(get('count').textContent, '2');
  assert.equal(visits.length,2);
  await get('refreshHome').onclick();
  assert.equal(get('homeRow6').hidden,false);
  assert.equal(get('heroIP').value,v4);
  assert.deepEqual(jobs.map(j=>j.ip),[v4,'1.1.1.1',v6,v4]);
  assert.deepEqual(checks.map(c => [c.ip, c.localEgress]), [[v4, true], ['1.1.1.1', false], [v6, false], [v4, true]]);
  get('clearHome').onclick();
  assert.equal(get('heroIP').value,'');
  assert.ok(!get('heroMeasure').textContent.includes(v4));
});

test('输入中不联网，拒绝私网和无效地址，Esc 恢复原值',async()=>{
  const { get,jobs,checks }=mount();
  await flush();
  get('heroIP').value = '1.1.1.1';
  get('heroIP').oninput();
  await flush();
  for(const invalid of ['127.0.0.1','fe80::1','abc','1.1.1.1:443','8.8.8.8 1.1.1.1']){
    await enter(get,invalid);
    assert.equal(get('editHelp').hidden,false);
    assert.match(get('editHelp').textContent,/仅支持|有效/);
  }
  get('heroIP').onkeydown({key:'Escape',preventDefault(){}});
  assert.equal(get('heroIP').value,v4);
  assert.equal(jobs.length,1);
  assert.deepEqual(checks.map(c => c.ip), [v4]);
  assert.equal(get('count').hidden,true);
});

test('出口与目标交错返回时保留草稿，最后提交者拥有首页',async()=>{
  const pending=deferred(), old=deferred();
  const {get}=mount({observe:()=>pending.promise,query:ip=>ip==='1.1.1.1'?old.promise:rows});
  get('heroIP').value='1.1.1.1';get('heroIP').oninput();
  pending.resolve(v4);await flush();
  assert.equal(get('heroIP').value,'1.1.1.1');
  const earlier=enter(get,'1.1.1.1');
  await enter(get,'9.9.9.9');
  old.resolve([]);await earlier;
  assert.equal(get('heroIP').value,'9.9.9.9');
  assert.equal(get('count').textContent,'1');
  get('homeDetails').onclick();
  assert.match(get('homeBody').innerHTML,/9\.9\.9\.9/);
});

test('关闭自动获取时仍能在首页查询，只提交目标 IP',async()=>{
  const {get,visits,jobs,checks}=mount({search:'?auto=0'});
  get('blankIP').value='1.1.1.1';
  await get('blankForm').onsubmit({preventDefault(){}});
  assert.equal(visits.length,0);
  assert.equal(get('homePanel').hidden,false);
  assert.equal(get('heroIP').value,'1.1.1.1');
  assert.deepEqual(jobs.map(j=>j.ip),['1.1.1.1']);
  assert.deepEqual(checks.map(c => [c.ip, c.localEgress]), [['1.1.1.1', false]]);
  assert.match(get('homeSupplement').innerHTML, /测试名单 1\.1\.1\.1/);
});

test('地址确定后并行检测，基础报告和其余补充项尚未返回时首页已显示先到的结果', async () => {
  const base = deferred(), rest = deferred();
  const { get, jobs, checks } = mount({
    query: () => base.promise,
    async supplement(report, { onRow }) {
      const extra = extraRows(report);
      onRow('dnsbl', extra.dnsbl);
      await rest.promise;
      onRow('neighbors', extra.neighbors);
      onRow('shodan', extra.shodan);
      return extra;
    }
  });
  await flush();
  assert.equal(jobs.length, 1);
  assert.equal(checks.length, 1);
  assert.equal(get('homeSupplement').hidden, false);
  assert.match(get('homeSupplement').innerHTML, /测试名单/);
  assert.doesNotMatch(get('homeSupplement').innerHTML, /有住宅特征/);
  assert.equal(get('homeDialog').open, false);
  base.resolve(rows);
  await flush();
  assert.match(get('homeScore').innerHTML, /85 分/);
  assert.equal(get('homeDetails').disabled, false);
  get('homeDetails').onclick();
  rest.resolve();
  await flush();
  assert.match(get('homeScore').innerHTML, /75 分/);
  assert.match(get('homeSupplement').innerHTML, /0 \/ 5 有住宅特征/);
  assert.match(get('homeSupplement').innerHTML, /纯度 −10 分/);
  assert.match(get('homeBody').innerHTML, /样本结果/);
  assert.match(get('homeBody').innerHTML, /完整抽样中未见住宅宽带反解/);
  assert.equal(checks.length, 1);
});

test('补充检测失败仍能查看基础报告，缺少抽样不扣分', async () => {
  const { get, checks } = mount({ async supplement() { throw new Error('offline'); } });
  await flush();
  assert.equal(checks.length, 1);
  assert.match(get('homeInfo').innerHTML, /California/);
  assert.match(get('homeScore').innerHTML, /85 分/);
  assert.match(get('homeSupplement').innerHTML, /未核实/);
  assert.doesNotMatch(get('homeSupplement').innerHTML, /未列入|检测中/);
  assert.equal(get('homeDetails').disabled, false);
  get('homeDetails').onclick();
  assert.ok(get('homeBody').innerHTML.includes(v4));
  assert.doesNotMatch(get('homeBody').innerHTML, /完整抽样中未见住宅宽带反解/);
});

test('重新提交或清空会取消补充检测，迟到的单项和最终结果均不能写回首页', async () => {
  const old = deferred(), cleared = deferred();
  const { get, checks } = mount({
    async supplement(report, { onRow }) {
      const extra = extraRows(report);
      if (report.ip === v4) await old.promise;
      if (report.ip === '9.9.9.9') await cleared.promise;
      // Simulate an uncooperative provider that still returns after cancellation.
      for (const [key, row] of Object.entries(extra)) onRow(key, row);
      return extra;
    }
  });
  await flush();
  await enter(get, '1.1.1.1');
  assert.equal(checks[0].signal.aborted, true);
  const current = get('homeSupplement').innerHTML;
  assert.match(current, /测试名单 1\.1\.1\.1/);
  old.resolve();
  await flush();
  assert.equal(get('homeSupplement').innerHTML, current);
  get('homeDetails').onclick();
  assert.match(get('homeBody').innerHTML, /样本结果 1\.1\.1\.1/);
  const pending = enter(get, '9.9.9.9');
  await flush();
  assert.doesNotMatch(get('homeSupplement').innerHTML, /测试名单|有住宅特征/);
  get('clearHome').onclick();
  assert.equal(checks[2].signal.aborted, true);
  cleared.resolve();
  await pending;
  await flush();
  assert.equal(get('homePanel').hidden, true);
  assert.equal(get('homeSupplement').hidden, true);
  assert.equal(get('homeSupplement').innerHTML, '');
  assert.equal(get('homeScore').innerHTML, '');
});

test('单个和批量查询均自动补充，每批只查去重后的公网地址，离线示例不请求', async () => {
  const base = deferred();
  const { get, submit, jobs, checks, visits } = mount({ search: '?auto=0', query: () => base.promise });
  get('sample').onclick();
  assert.equal(checks.length, 0);
  submit(v4);
  await flush();
  assert.deepEqual(checks.map(c => [c.ip, c.localEgress]), [[v4, false]]);
  base.resolve(rows);
  await flush();
  assert.match(get('report').innerHTML, /样本结果 8\.8\.8\.8/);
  assert.equal(get('homePanel').hidden, false);
  assert.equal(get('heroIP').value,v4);
  assert.match(get('homeSupplement').innerHTML, /测试名单 8\.8\.8\.8/);
  assert.equal(get('count').textContent,'1');
  get('batch').onclick();
  get('list').value = '1.1.1.1 9.9.9.9 1.1.1.1';
  get('form').onsubmit({ preventDefault() {} });
  await flush();
  assert.deepEqual(jobs.map(c => c.ip), [v4, '1.1.1.1', '9.9.9.9']);
  assert.deepEqual(checks.map(c => [c.ip, c.localEgress]), [[v4, false], ['1.1.1.1', false], ['9.9.9.9', false]]);
  assert.match(get('report').innerHTML, /名单结果 1\.1\.1\.1/);
  assert.equal(visits.length, 0);
});

test('停止批量时保留基础报告和先到的一项，迟到的补充结果不会改动分数',async()=>{
  const remaining=deferred();
  const {get,checks}=mount({search:'?auto=0', async supplement(report,{onRow}){
    const extra=extraRows(report);
    onRow('dnsbl',extra.dnsbl);
    await remaining.promise;
    onRow('neighbors',extra.neighbors);
    return extra;
  }});
  get('batch').onclick();
  get('list').value='1.1.1.1 9.9.9.9';
  const submit=()=>get('form').onsubmit({preventDefault(){}});
  submit();
  await flush();
  assert.equal(checks.length,2);
  assert.match(get('report').innerHTML,/名单结果 1\.1\.1\.1/);
  submit();
  assert.ok(checks.every(check=>check.signal.aborted));
  const stopped=get('report').innerHTML;
  assert.match(stopped,/已停止检测/);
  assert.doesNotMatch(stopped,/检测中|纯度 −10|样本结果/);
  remaining.resolve();
  await flush();
  assert.equal(get('report').innerHTML,stopped);
});
test('仅测平台入口不触发查询本机 IP、归属或补充资料',async()=>{
  const {get,visits,jobs,checks}=mount({search:'?auto=platforms'});
  await flush();
  assert.equal(visits.length+jobs.length+checks.length,0);
  assert.equal(get('homePanel').hidden,true);
});
