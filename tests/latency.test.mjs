import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import '../src/latency.js';

const { nodes, run } = globalThis.IPLatency;
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const success = () => new Response('healthy');
const stalled = () => new Promise(() => {});

test('五个固定的 AWS 区域，忽略外部地址。每个区域预热一次，按采集次序保留三次结果', async t => {
  const ids = ['ap-northeast-1', 'ap-southeast-2', 'eu-central-1', 'ca-west-1', 'sa-east-1'];
  const urls = ids.map(id => 'https://dynamodb.' + id + '.amazonaws.com/ping');
  assert.deepEqual(nodes.map(n => n.url), urls);
  assert.ok(Object.isFrozen(nodes) && nodes.every(n => Object.isFrozen(n)));
  const progress = [], calls = [];
  const durations = [1200, 41, 2, 107];
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    // All five requests in one round start at the same instant.
    if (url === urls.at(-1)) now += durations.shift();
    return success();
  });
  const controller = new AbortController();
  const rows = await run({
    signal: controller.signal, onRow: row => progress.push(row.id),
    nodes: [{ url: 'https://example.invalid/' }], url: 'https://example.invalid/'
  });
  assert.deepEqual(rows.map(r => r.id), ids);
  assert.deepEqual(progress.sort(), [...ids].sort());
  assert.equal(calls.length, 20);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  for (const url of urls) assert.equal(calls.filter(c => c.url === url).length, 4);
  for (const { options } of calls) {
    assert.equal(options.method, 'GET');
    assert.equal(options.mode, 'cors');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
  }
  for (const [i, row] of rows.entries()) {
    assert.equal(row.name, nodes[i].name);
    assert.equal(row.region, nodes[i].region);
    assert.equal(row.status, 'ok');
    assert.deepEqual(row.samples, [41, 2, 107]);
    assert.equal(row.ms, 41);
    assert.match(row.message, /3\/3/);
  }
});

test('仅统计成功样本。拒绝不透明响应、重定向和 HTTP 错误，收到 429 后停止请求该区', async t => {
  const counts = [0, 0, 0, 0, 0];
  t.mock.method(globalThis, 'fetch', async url => {
    const i = nodes.findIndex(n => n.url === url);
    const round = counts[i]++;
    if (i === 0) return round === 2 ? new Response(null, { status: 503 }) : success();
    if (i === 1) return { ...success(), ok: true, status: 200, type: 'opaque', arrayBuffer: async () => null };
    if (i === 2) return { ok: true, status: 200, redirected: true, arrayBuffer: async () => null };
    if (i === 3) return new Response(null, { status: 429 });
    if (round === 1) return success();
    throw new Error('private diagnostic data');
  });
  const rows = await run();
  assert.deepEqual(counts, [4, 4, 4, 1, 4]);
  assert.deepEqual(rows.map(row => row.status), ['partial', 'error', 'error', 'error', 'partial']);
  const [first, , , , last] = rows;
  assert.equal(first.samples[1], null);
  assert.equal(first.ms, (first.samples[0] + first.samples[2]) / 2);
  assert.match(first.message, /503/);
  for (const row of rows.slice(1, 4)) {
    assert.deepEqual(row.samples, [null, null, null]);
    assert.equal(row.ms, null);
  }
  assert.match(rows[3].message, /受限/);
  assert.ok(Number.isFinite(last.ms));
  assert.equal(last.ms, last.samples[0]);
  assert.doesNotMatch(last.message, /private/);
});

test('卡住的请求与响应正文都受单次时限约束，正常区域先回报，不等待超时区域', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = [], progress = [];
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url === nodes[0].url) {
      pending.push(signal);
      return stalled();
    }
    if (url === nodes[1].url) {
      pending.push(signal);
      return { status: 200, ok: true, arrayBuffer: stalled };
    }
    return success();
  });
  const result = run({ onRow: row => progress.push(row.id) });
  await nextTurn();
  assert.equal(progress.length, 3);
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(3000);
    await nextTurn();
  }
  const rows = await result;
  assert.equal(pending.length, 8);
  assert.ok(pending.every(s => s.aborted));
  assert.equal(progress.length, 5);
  assert.deepEqual(rows.map(r => r.status), ['timeout', 'timeout', 'ok', 'ok', 'ok']);
  assert.ok(rows.slice(0, 2).every(r => r.ms === null && r.samples.every(x => x === null)));
});

test('开始前取消不发请求，过程中取消释放全部请求且不会迟到回调', async t => {
  const requests = [], progress = [];
  t.mock.method(globalThis, 'fetch', (url, { signal }) => {
    requests.push(signal);
    return stalled();
  });
  await assert.rejects(run({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(requests.length, 0);
  const controller = new AbortController();
  const result = run({ signal: controller.signal, onRow: row => progress.push(row) });
  assert.equal(requests.length, 5);
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  await nextTurn();
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  assert.ok(requests.every(s => s.aborted));
  assert.equal(requests.length, 5);
  assert.deepEqual(progress, []);
});
