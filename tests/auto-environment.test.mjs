import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = name => readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8');
const helpers = ['address', 'checks', 'consistency', 'unlock'].map(source).join('\n;\n');
const lab = source('lab');
const flush = () => new Promise(resolve => setImmediate(resolve));
const exit = '8.8.8.8', resolver = '9.9.9.9';

// Exercise the actual lab event handlers and the homepage render boundary.
// Providers below only return fixtures, even after their signal is cancelled.
function mount({ search = '', hash = '', wait = {}, fail = [] } = {}) {
  const fields = new Map(), events = {}, calls = [], targets = [];
  let view, active;
  const get = id => {
    if (!fields.has(id)) fields.set(id, {
      value: '', hidden: false, disabled: false, dataset: {},
      classList: { toggle() {}, add() {}, remove() {} },
      setAttribute() {}, querySelectorAll: () => [],
      click() { if (!this.disabled) return this.onclick?.(); }
    });
    return fields.get(id);
  };
  const probe = async (key, signal) => {
    calls.push({ key, signal });
    if (wait[key]) await wait[key];
    if (fail.includes(key)) throw Error('offline');
  };
  const providers = ['ipify4', 'ipify6', 'ipify64', 'ipquery'].map((id,i) =>
    ({ id, name:id, family:[4,6,0,0][i] }));
  const nodes = Array.from({ length:5 }, (_,i) => ({ id:'node'+i, name:'Test '+i }));
  const context = createContext({
    AbortController, DOMException, URLSearchParams, atob, performance,
    setTimeout: () => 1, clearTimeout() {}, scrollTo() {},
    document: { getElementById:get }, navigator: { language:'en-US' },
    location: { search, hash, pathname:'/' },
    history: { replaceState() { context.location.hash = ''; } },
    addEventListener(type, handler) { events[type] = handler; },
    IPHome: { setVisible() {}, lookupTarget(item) { targets.push(item.ip); } },
    IPOverview: {
      lab() {},
      environment(data, jobs) {
        view = structuredClone(data);
        active = new Set(jobs.keys());
      }
    },
    IPReach: { mount: () => ({ clear() {}, hasData: () => false }) },
    IPDownlink: { run: () => probe('download') },
    IPEnvironment: { async collect() {
      await probe('local');
      return { groups:[], checks:[{ label:'本机', status:'pass', detail:'一致' }] };
    } },
    IPEgress: { providers, async check({ signal, onRow }) {
      await probe('egress', signal);
      const rows = providers.map(p => p.family === 6 ? { ...p, status:'error' }
        : { ...p, ip:exit, version:4, status:'ok', ms:5 });
      rows.forEach(row => onRow?.(row));
      return rows;
    } },
    IPSources: { async detect(ip, { signal }) {
      await probe('geo', signal);
      return ['a','b'].map(id => ({ id, kind:'geo', status:'ok', data:{ ip, country:'US', timezone:'UTC' } }));
    } },
    IPDevice: { async stun({ signal }) {
      await probe('rtc', signal);
      return { ips:[exit] };
    } },
    IPResolver: {
      async check({ signal }) {
        await probe('dns', signal);
        return { status:'ok', ip:resolver, message:'OK' };
      },
      locate: () => probe('locate')
    },
    IPLatency: { nodes, async run({ signal, onRow }) {
      await probe('speed', signal);
      nodes.forEach(node => onRow({ ...node, ms:42, samples:[42] }));
    } }
  });
  context.window = context;
  runInContext(helpers, context);
  context.IPConsistency = { ...context.IPConsistency, async repeat(signal) {
    await probe('gpu', signal);
    return { stable:{ webgl:true, canvas:true }, notes:[] };
  } };
  runInContext(lab, context);
  return { get, events, calls, targets, latest:() => view, keys:() => calls.map(c => c.key),
    busy:key => active.has(key), refresh:() => context.IPLab.refresh() };
}

test('首页打开即运行环境检测，结果自动送到首页，不主动下载测速文件或查询 DNS 归属', async () => {
  const { latest, keys, get } = mount();
  await flush();
  assert.deepEqual(keys().sort(), ['dns','egress','geo','gpu','local','rtc','speed']);
  const data = latest();
  assert.equal(data.ref.ip, exit);
  assert.equal(data.geo.country, 'US');
  assert.equal(data.env.checks[0].status, 'pass');
  assert.deepEqual(data.rtc.ips, [exit]);
  assert.equal(data.dns.ip, resolver);
  assert.equal(data.gpu.stable.canvas, true);
  assert.equal(Object.keys(data.speed).length, 5);
  assert.equal(get('homeSpace').hidden, false);
  assert.equal(get('homeClearEnv').hidden, false);
});

test('关闭自动查询或导入平台报告时不自动启动环境检测', async () => {
  const payload = [Math.floor(Date.now()/1000), Array(6).fill(['unknown',''])];
  const hash = '#verify=IPC2-' + Buffer.from(JSON.stringify(payload)).toString('base64url');
  const off = mount({ search:'?view=home&auto=0' }), link = mount({ hash });
  off.refresh();
  link.refresh();
  await flush();
  assert.deepEqual(off.keys(), []);
  assert.deepEqual(link.keys(), []);
  assert.match(link.get('verifyMessage').textContent, /已导入/);
  assert.equal(link.get('homeSpace').hidden, true);
  await off.get('homeRunEnv').click();
  assert.equal(off.latest().ref.ip, exit);
  assert.equal(off.latest().dns.ip, resolver);
});

test('手查其他地址不重跑环境检测，保留本机出口', async () => {
  let release;
  const rtc = new Promise(resolve => { release = resolve; });
  const { get, targets, keys, latest } = mount({ wait:{ rtc } });
  await flush();
  get('quickValue').value = '1.1.1.1';
  await get('quick').onsubmit({ preventDefault() {} });
  release();
  await flush();
  assert.deepEqual(targets, ['1.1.1.1']);
  assert.equal(new Set(keys()).size, keys().length);
  assert.deepEqual(latest().rtc.ips, [exit]);
  assert.equal(latest().ref.ip, exit);
  assert.equal(latest().dns.ip, resolver);
});

test('DNS 未返回时已显示本机检查，DNS 失败不会清除其他检测结果', async () => {
  let release;
  const dns = new Promise(resolve => { release = resolve; });
  const { latest, keys } = mount({ wait:{ dns }, fail:['dns'] });
  await flush();
  assert.ok(keys().includes('dns'));
  assert.ok(latest().env);
  assert.ok(!latest().dns?.ip);
  release();
  await flush();
  assert.ok(!latest().dns?.ip);
  assert.equal(latest().rtc.ips[0], exit);
  assert.equal(latest().gpu.stable.webgl, true);
  assert.equal(latest().geo.country, 'US');
  assert.equal(Object.keys(latest().speed).length, 5);
});

test('首页可停止和重跑，停止后不测速，旧轮次的 DNS 不能写入新结果', async () => {
  let releaseRoute, releaseDNS;
  const wait = {
    egress:new Promise(resolve => { releaseRoute = resolve; }),
    dns:new Promise(resolve => { releaseDNS = resolve; })
  };
  const { get, busy, calls, keys, latest, refresh } = mount({ wait });
  await flush();
  assert.ok(busy('network'));
  refresh();
  assert.equal(keys().filter(key => key === 'egress').length, 1);
  await get('homeRunEnv').click();
  assert.ok(calls.find(c => c.key === 'dns').signal.aborted);
  assert.ok(calls.find(c => c.key === 'egress').signal.aborted);
  releaseRoute();
  await flush();
  assert.ok(!busy('network'));
  assert.ok(!keys().includes('speed'));

  // Keep the first DNS result pending while a second run starts.
  let releaseNew, releaseGPU;
  wait.dns = new Promise(resolve => { releaseNew = resolve; });
  wait.gpu = new Promise(resolve => { releaseGPU = resolve; });
  const retry = get('homeRunEnv').click();
  await flush();
  assert.ok(busy('dns'));
  assert.equal(keys().filter(key => key === 'dns').length, 2);
  releaseDNS();
  await flush();
  // Trigger an independent redraw while the second DNS request is in flight.
  releaseGPU();
  await flush();
  assert.ok(latest().gpu.stable.webgl);
  assert.ok(busy('dns'));
  assert.ok(!latest().dns?.ip);
  releaseNew();
  await retry;
  assert.equal(latest().dns.ip, resolver);
  assert.equal(keys().filter(key => key === 'speed').length, 1);
  assert.ok(!busy('network'));
});

for (const action of ['homeClearEnv', 'clearNetwork', 'pagehide']) {
  test(action + ' 取消环境检测，忽略迟到结果和进度，不再启动后续请求', async () => {
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const wait = { local:pending, egress:pending, rtc:pending, gpu:pending, dns:pending, speed:pending };
    const { latest, get, events, calls, keys } = mount({ wait });
    await flush();
    assert.ok(keys().includes('egress'));
    if (action === 'pagehide') events.pagehide();
    else get(action).click();
    const before = keys();
    assert.ok(calls.filter(c => c.signal).every(c => c.signal.aborted));
    release();
    await flush();
    assert.deepEqual(keys(), before);
    assert.equal(get('homeClearEnv').hidden, true);
    const data = latest();
    assert.equal(data.r.length, 0);
    assert.equal(Object.keys(data.speed).length, 0);
    for (const name of ['env','gpu','dns','rtc','geo','ref']) assert.ok(!data[name], name);
  });
}
