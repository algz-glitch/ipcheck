import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const code = ['address', 'egress', 'report', 'identity', 'app'].map(name =>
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
function mount({ search = '', observe, query } = {}) {
  const events = {}, elements = new Map(), visits = [], jobs = [], timers = new Map();
  let serial = 0, focus = 0;
  class Element {
    constructor() {
      this.classList = { add() {}, remove() {}, toggle() {} };
      this.dataset = {}; this.value = ''; this.hidden = false; this.open = false;
    }
    set id(value) { elements.set(value, this); }
    setAttribute() {}
    append() {}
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
  env.window = env;
  runInNewContext(code, env);
  return { get, visits, jobs, timers, events, api: env.IPHome, focused: () => focus,
    submit(ip) { get('address').value = ip; get('form').onsubmit({ preventDefault() {} }); } };
}

test('首页只发两条专用地址请求和一份 IPv4 报告，不写历史、不聚焦、不打开自检', async () => {
  const { get, visits, jobs, focused, api, timers } = mount();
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
  get('clearHome').onclick();
  assert.equal(get('homeDialog').open, false);
  assert.equal(get('homeBody').innerHTML, '');
  assert.ok(!get('homeIP4').textContent.includes(v4));
  assert.equal(get('homePanel').hidden, true);
  assert.equal(get('mine').hidden, false);
});

test('auto=0 时不调用网络，手动启动后可刷新，新一轮不使用旧报告', async () => {
  const { get, visits, jobs } = mount({ search: '?view=demo&auto=0' });
  await flush();
  assert.equal(visits.length, 0);
  assert.equal(jobs.length, 0);
  assert.equal(get('homePanel').hidden, true);
  get('address').value = '1.1.1.1';
  await get('mine').onclick();
  assert.equal(jobs.length, 1);
  await get('refreshHome').onclick();
  assert.equal(jobs.length, 2);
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
  const { get, visits, jobs } = mount({ observe: h => h === 'api.ipify.org' ? four.promise : v6 });
  await flush();
  assert.equal(get('homeIP6').textContent, v6);
  assert.equal(jobs.length, 0);
  four.resolve('127.0.0.1');
  await flush();
  assert.equal(get('homeIP4').textContent, '未检测到');
  assert.deepEqual(jobs.map(j => j.ip), [v6]);
  assert.equal(visits.length, 3);
  assert.ok(visits.some(v => v.host === 'api64.ipify.org'));
});

test('缺少公网 IP 时不给分，每个服务最多请求一次且允许重测', async () => {
  const { get, visits, jobs } = mount({ observe: () => '10.123.45.67' });
  await flush();
  assert.equal(visits.length, 4);
  assert.equal(new Set(visits.map(v => v.host)).size, 4);
  assert.equal(jobs.length, 0);
  assert.equal(get('homeIP4').textContent, '未检测到');
  assert.equal(get('homeIP6').textContent, '未检测到');
  assert.equal(get('homeScore').innerHTML, '');
  assert.equal(get('refreshHome').disabled, false);
  assert.equal(get('homeDetails').disabled, true);
});

test('首页与同 IP 手动检测共享在途请求，清空首页不取消手查', async () => {
  const report = deferred();
  const { get, jobs, submit } = mount({ query: () => report.promise });
  await flush();
  submit(v4);
  assert.equal(jobs.length, 1);
  get('clearHome').onclick();
  assert.equal(jobs[0].signal.aborted, false);
  report.resolve(rows);
  await flush();
  assert.ok(get('report').innerHTML.includes(v4));
  assert.equal(get('homePanel').hidden, true);
  assert.equal(get('count').textContent, '1');
});

test('首页迟到的结果不改手动输入或报告，查看本机详情不覆盖手查', async () => {
  const home = deferred();
  const { get, submit, focused } = mount({ query: ip => ip === v4 ? home.promise : rows });
  submit('1.1.1.1');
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
  const { events, get, visits, jobs, timers } = mount({ observe: () => response.promise });
  events.pagehide();
  response.resolve(v4);
  await flush();
  assert.equal(get('homePanel').hidden, true);
  assert.equal(jobs.length, 0);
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

test('大号 IP 可直接查询 IPv4/IPv6，报告和返回我的 IP 互不混淆', async () => {
  const { get, jobs, visits } = mount();
  await flush();
  assert.equal(get('heroIP').value, v4);
  await enter(get, ' 1.1.1.1 ');
  assert.equal(get('heroIP').value, '1.1.1.1');
  assert.match(get('homeHeading').textContent, /查询目标.*IPv4/);
  assert.equal(get('homeRow6').hidden,true);
  get('homeDetails').onclick();
  assert.match(get('homeBody').innerHTML, /1\.1\.1\.1/);
  await enter(get,'2606:4700:4700:0:0:0:0:1111');
  assert.equal(get('heroIP').value,v6);
  assert.equal(get('homeRow4').hidden,true);
  assert.equal(get('count').textContent, '2');
  assert.equal(visits.length,2);
  await get('refreshHome').onclick();
  assert.equal(get('homeRow6').hidden,false);
  assert.equal(get('heroIP').value,v4);
  assert.deepEqual(jobs.map(j=>j.ip),[v4,'1.1.1.1',v6,v4]);
  get('clearHome').onclick();
  assert.equal(get('heroIP').value,'');
  assert.ok(!get('heroMeasure').textContent.includes(v4));
});

test('输入中不联网，拒绝私网和无效地址，Esc 恢复原值',async()=>{
  const { get,jobs }=mount();
  await flush();
  for(const invalid of ['127.0.0.1','fe80::1','abc','1.1.1.1:443','8.8.8.8 1.1.1.1']){
    await enter(get,invalid);
    assert.equal(get('editHelp').hidden,false);
    assert.match(get('editHelp').textContent,/仅支持|有效/);
  }
  get('heroIP').onkeydown({key:'Escape',preventDefault(){}});
  assert.equal(get('heroIP').value,v4);
  assert.equal(jobs.length,1);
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
  const {get,visits,jobs}=mount({search:'?auto=0'});
  get('blankIP').value='1.1.1.1';
  await get('blankForm').onsubmit({preventDefault(){}});
  assert.equal(visits.length,0);
  assert.equal(get('homePanel').hidden,false);
  assert.equal(get('heroIP').value,'1.1.1.1');
  assert.deepEqual(jobs.map(j=>j.ip),['1.1.1.1']);
});
