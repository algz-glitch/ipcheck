import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import '../src/downlink.js';

const { bytes, run } = globalThis.IPDownlink;
const turn = () => new Promise(resolve => setImmediate(resolve));
const stalled = () => new Promise(() => {});

test('下行测速只发一次固定请求，按实际字节数和完整耗时计算 Mbps', async t => {
  assert.equal(bytes, 25_000_000);
  assert.ok(Object.isFrozen(globalThis.IPDownlink));
  const controller = new AbortController(), progress = [];
  let now = 50, calls = 0;
  const chunk = new Uint8Array(1_000_000);
  t.mock.method(performance, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls++;
    assert.equal(url, 'https://speed.cloudflare.com/__down?bytes=25000000');
    assert.deepEqual(options, {
      method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
      cache: 'no-store', redirect: 'error', signal: options.signal
    });
    assert.equal(options.signal.aborted, false);
    now += 500;
    let count = 0;
    return new Response(new ReadableStream({
      pull(stream) {
        now += 60;
        stream.enqueue(chunk);
        if (++count === 25) stream.close();
      }
    }), { headers: { 'Content-Length': String(bytes) } });
  });
  const result = await run({
    signal: controller.signal, onProgress: n => progress.push(n),
    url: 'https://example.invalid/', bytes: 1
  });
  assert.equal(calls, 1);
  assert.deepEqual(progress, Array.from({ length: 25 }, (_, i) => (i + 1) * chunk.length));
  assert.deepEqual(result, { bytes, ms: 2000, mbps: 100 });
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('拒绝 HTTP 错误、跳转、错误页和截断数据，不重试也不报虚假速率', async t => {
  const samples = [
    [new Response(null, { status: 429 }), /受限/],
    [new Response('bad', { status: 503 }), /无效|有效/],
    [new Response(null), /有效/],
    [{ ok: true, status: 200, redirected: true }, /有效/],
    [new Response('bad', { headers: { 'content-type': 'text/html' } }), /有效/],
    [new Response('bad', { headers: { 'content-length': String(bytes + 1) } }), /长度/],
    [new Response('short'), /不完整/]
  ];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => samples[calls++][0]);
  for (const [, pattern] of samples) await assert.rejects(run(), pattern);
  assert.equal(calls, samples.length);
});

test('无长度头时逐块检查上限，超过 25 MB 立即关闭流', async t => {
  const progress = [], chunk = new Uint8Array(1_000_000);
  let cancelled = false;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    pull(stream) { stream.enqueue(chunk); },
    cancel() { cancelled = true; }
  })));
  await assert.rejects(run({ onProgress: n => progress.push(n) }), /超出/);
  assert.ok(cancelled);
  assert.equal(progress.at(-1), bytes);
});

test('开始前取消不发请求，测速中取消释放流并阻止并行重复下载', async t => {
  let calls = 0, cancelled = false;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return new Response(new ReadableStream({ cancel() { cancelled = true; } }));
  });
  await assert.rejects(run({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(calls, 0);
  const controller = new AbortController();
  const pending = run({ signal: controller.signal });
  await turn();
  await assert.rejects(run(), /正在/);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls, 1);
  assert.ok(cancelled);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
});

test('连接和读取共用 60 秒时限，即使请求不响应取消也能退出', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const signals = [];
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    signals.push(signal);
    if (signals.length === 1) return stalled();
    return new Response(new ReadableStream());
  });
  for (let i = 0; i < 2; i++) {
    const pending = run();
    await turn();
    t.mock.timers.tick(60_000);
    await assert.rejects(pending, { name: 'TimeoutError' });
    assert.equal(signals[i].aborted, true);
  }
});
