import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Exercise the real address and same-protocol comparison functions. Only the
// synthetic graphics samples below are available; the VM has no network or DOM.
const source = ['address', 'checks', 'consistency'].map(name =>
  readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8')).join('\n;\n');
function load(fingerprint = () => assert.fail('review must not start rendering')) {
  const context = { DOMException, IPDevice: { fingerprint } };
  runInNewContext(source, context);
  return context.IPConsistency;
}
const { review } = load();
const env = (...states) => ({ checks: states.map((status, i) => ({ label: '本机 ' + i, status, detail: 'fixture' })) });
const a = '1.1.1.1', b = '8.8.8.8', six = '2606:4700:4700::1111';
const route = (id, ip, status = 'ok') => ({ id, ip, version: ip.includes(':') ? 6 : 4, status });
const same = [route('ipify4', a), route('ipquery', a)];
const status = (result, label) => result.checks.find(row => row.label === label).status;
const totals = ({ match, diff, count, unknown, score }) => ({ match, diff, count, unknown, score });

test('未检测时无分数，只有两项有效时也不评分', () => {
  assert.deepEqual(totals(review({ r: [] })), { match: 0, diff: 0, count: 0, unknown: 6, score: null });
  assert.deepEqual(totals(review({ r: same, env: env('pass', 'unknown') })),
    { match: 2, diff: 0, count: 2, unknown: 6, score: null });
});

test('仅计算可比项的相符比例，四舍五入且 0 分与未判定不同', () => {
  for (const [states, score] of [
    [['pass', 'pass', 'pass'], 100], [['pass', 'pass', 'diff'], 67],
    [['pass', 'diff', 'diff'], 33], [['diff', 'diff', 'diff'], 0]
  ]) {
    const result = review({ r: [], env: env(...states, 'unknown', 'unknown') });
    assert.equal(result.score, score);
    assert.equal(result.count, 3);
    assert.equal(result.unknown, 8);
    assert.equal(result.checks.length, result.count + result.unknown);
  }
});

test('双栈、同供应商域名和失败来源不作为独立出口对照，STUN 也要同协议', () => {
  for (const routes of [
    [route('ipify4', a), route('ipquery', six)],
    [route('ipify4', a), route('ipify64', a)],
    [route('ipify4', a), route('ipquery', b, 'timeout')]
  ]) {
    const result = review({ r: routes });
    assert.equal(status(result, '同协议多源出口'), 'unknown');
  }
  for (const ips of [[], [six], [a, six]]) {
    const result = review({ r: same, rtc: { ips } });
    assert.equal(status(result, 'WebRTC 与 HTTP 出口'), 'unknown');
    assert.equal(result.diff, 0);
  }
});

test('HTTP 分流和 WebRTC 匹配分别计分，一个协议分流优先于另一个协议一致', () => {
  const routes = [...same, route('ipify6', six), route('ipify64', '2001:4860:4860::8888')];
  const result = review({ r: routes, rtc: { ips: [a, six] }, geo: { clock: '季度时差一致' } });
  assert.equal(status(result, '同协议多源出口'), 'diff');
  assert.equal(status(result, 'WebRTC 与 HTTP 出口'), 'pass');
  assert.equal(result.score, 67);
  const other = review({ r: same, rtc: { ips: [b] } });
  assert.equal(status(other, '同协议多源出口'), 'pass');
  assert.equal(status(other, 'WebRTC 与 HTTP 出口'), 'diff');
});

test('时区和语言缺失或来源分歧时不扣分，已知差异各算一项', () => {
  for (const geo of [
    { clock: '时区来源有分歧', locale: '定位证据不足' },
    { clock: '时区无法比较', locale: '语言未指定地区' }
  ]) {
    const result = review({ r: same, geo });
    assert.equal(status(result, '出口与本机时区'), 'unknown');
    assert.equal(status(result, '出口与首选语言'), 'unknown');
    assert.equal(result.count, 1);
  }
  const result = review({ r: same, geo: { clock: '时区偏移不同', locale: '地区标签不同' } });
  assert.deepEqual(totals(result), { match: 1, diff: 2, count: 3, unknown: 3, score: 33 });
});

test('环境分独立于 IP 纯度、平台与延迟，重复调用不会累加或改写检查项', () => {
  const local = env('pass', 'diff', 'unknown');
  const state = { env: local, r: same, geo: { clock: '时区相符', locale: '地区标签相符' },
    rtc: { ips: [a] }, gpu: { stable: { webgl: false, canvas: null } } };
  const snapshot = JSON.stringify(state);
  const result = review(state);
  assert.equal(status(result, 'WebGL 稳定性'), 'diff');
  assert.equal(status(result, 'Canvas 稳定性'), 'unknown');
  assert.deepEqual(totals(result), { match: 5, diff: 2, count: 7, unknown: 2, score: 71 });
  for (const score of [0, 100, null]) {
    const alternate = review({ ...state, rating: { score }, ref: { score }, speed: { test: { ms: 300 } },
      sites: { ChatGPT: '未能连接' } });
    assert.deepEqual(alternate, result);
  }
  assert.deepEqual(review(state), result);
  assert.equal(JSON.stringify(state), snapshot);
});

const A = 'ab'.repeat(32), B = 'cd'.repeat(32);
const sample = (webgl = A, canvas = B) => ({ webgl, canvas, renderer: '示例', vendor: '模拟', notes: [] });
async function render(samples) {
  const { signal } = new AbortController();
  let calls = 0, active = 0;
  const { repeat } = load(async options => {
    assert.equal(options.signal, signal);
    assert.equal(active++, 0);
    await Promise.resolve();
    active--;
    return samples[calls++];
  });
  const result = await repeat(signal);
  assert.equal(calls, 3);
  return result;
}

test('固定执行三次串行绘制，分别判断 WebGL 与 Canvas，保留第一份结果', async () => {
  const [first, second, third] = [sample(), sample(), sample()];
  const stable = await render([first, second, third]);
  assert.equal(stable.stable.webgl, true);
  assert.equal(stable.stable.canvas, true);
  assert.equal(stable.renderer, first.renderer);
  assert.equal(stable.vendor, first.vendor);
  const changed = await render([first, sample(B, B), third]);
  assert.equal(changed.stable.webgl, false);
  assert.equal(changed.stable.canvas, true);
  const final = await render([first, second, sample(A, A)]);
  assert.equal(final.stable.webgl, true);
  assert.equal(final.stable.canvas, false);
  assert.equal(final.canvas, B);
  assert.equal('stable' in first, false);
});

test('缺失或格式无效的摘要不能标为相符或不同，两种画面的可用性互不影响', async () => {
  for (const invalid of ['未知', null, '', 'f'.repeat(63), 'z'.repeat(64)]) {
    const gpu = await render([sample(), sample(invalid), sample(B)]);
    assert.equal(gpu.stable.webgl, null);
    assert.equal(gpu.stable.canvas, true);
    const result = review({ r: [], gpu });
    assert.equal(result.count, 1);
    assert.equal(result.diff, 0);
  }
  const empty = await render(Array.from({ length: 3 }, () => sample('未知', '未知')));
  assert.equal(empty.stable.webgl, null);
  assert.equal(empty.stable.canvas, null);
});

test('调用前取消不采样，第一轮结束时取消不开始第二轮', async () => {
  const controller = new AbortController();
  let calls = 0;
  const { repeat } = load(async () => {
    calls++;
    controller.abort();
    return sample();
  });
  await assert.rejects(repeat(AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(calls, 0);
  await assert.rejects(repeat(controller.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('渲染中止会传播 AbortError，不返回部分比较结果', async () => {
  const controller = new AbortController();
  let calls = 0, started;
  const pending = new Promise(resolve => { started = resolve; });
  const { repeat } = load(async ({ signal }) => {
    if (++calls === 1) return sample();
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      started();
    });
  });
  const job = repeat(controller.signal);
  await pending;
  controller.abort();
  await assert.rejects(job, { name: 'AbortError' });
  assert.equal(calls, 2);
});

test('第三次采样返回时已取消，仍须丢弃结果', async () => {
  const controller = new AbortController();
  let calls = 0;
  const { repeat } = load(async () => {
    if (++calls === 3) controller.abort();
    return sample();
  });
  await assert.rejects(repeat(controller.signal), { name: 'AbortError' });
  assert.equal(calls, 3);
});

test('出口来源未全部返回前不判定 STUN 出口不同，不计入一致性分',()=>{
  const first={env:env('pass','pass','pass'),r:[route('ipify4',a)],rtc:{ips:[b]}};
  const early=review(first,new Set(['route']));
  assert.equal(status(early,'WebRTC 与 HTTP 出口'),'pending');
  assert.equal(early.diff,0);
  assert.equal(early.score,100);
  assert.equal(status(review({...first,r:[...first.r,route('ipquery',b)]}),'WebRTC 与 HTTP 出口'),'pass');
});
