import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/address.js';

// Keep module initialisation offline even if a future change adds a fetch at import.
const original = globalThis.fetch;
let automatic = 0;
try {
  globalThis.fetch = () => { automatic++; throw Error('unexpected request'); };
  await import('../src/resolver.js');
} finally {
  globalThis.fetch = original;
}
const { check } = globalThis.IPResolver;
const base = 'https://edns.upset.dev/';
const sample = 'https://test-only.edns.upset.dev/';
const result = { dns: { ip: '1.1.1.1' } };
const response = (body = result, extra = {}) => ({
  status: 200, url: sample, redirected: true,
  headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
  json: async () => body, ...extra
});
const fail = row => {
  assert.equal(row.status, 'error');
  assert.equal(row.ip, '');
  assert.equal(row.country, '');
  assert.equal(row.org, '');
  assert.ok(row.message);
};

test('导入不发请求，每次点击只访问固定服务，不携带凭据、来源或用户输入', async t => {
  assert.equal(automatic, 0);
  const requests = t.mock.method(globalThis, 'fetch', async () => response()).mock;
  for (let n = 1; n <= 2; n++) {
    const row = await check({ url: 'https://example.org/', ip: '192.0.2.2' });
    assert.equal(row.status, 'ok');
    assert.equal(row.ip, '1.1.1.1');
    assert.equal(requests.callCount(), n);
    const [url, opts] = requests.calls[n - 1].arguments;
    assert.equal(url, base);
    assert.equal(opts.mode, 'cors');
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.redirect, 'follow');
    assert.equal(opts.referrerPolicy, 'no-referrer');
    assert.equal(opts.cache, 'no-store');
    assert.equal(opts.body, undefined);
    assert.deepEqual(opts.headers, { Accept: 'application/json' });
    assert.match(row.message, /无法据此判断/);
  }
});

test('规范化解析器 IPv6，丢弃 ECS、无文档依据的归属和额外字段，不做二次查询', async t => {
  const calls = t.mock.method(globalThis, 'fetch', async () => response({
    dns: { ip: '2606:4700:4700:0:0:0:0:1111', country: 'JP', org: 'untrusted' },
    edns: { ip: '192.0.2.0' }, secret: 'private'
  })).mock;
  const row = await check();
  assert.deepEqual(row, { status: 'ok', ip: '2606:4700:4700::1111', country: '', org: '', message: row.message });
  assert.doesNotMatch(JSON.stringify(row), /192\.0\.2|untrusted|private|test-only/);
  assert.equal(calls.callCount(), 1);
});

test('拒绝非服务子域、非 HTTPS、无随机重定向、端口、用户名、路径、查询和 HTML', async t => {
  let extra, parsed = 0;
  t.mock.method(globalThis, 'fetch', async () => response(result, { ...extra, json: () => { parsed++; return result; } }));
  for (const url of [base, 'http://token.edns.upset.dev/', 'https://token.edns.upset.dev.example.org/',
    'https://token@a.edns.upset.dev/', 'https://a.b.edns.upset.dev/', 'https://a.edns.upset.dev:8443/',
    sample + 'fake', sample + '?id=test', sample + '#fragment']) {
    extra = { url };
    fail(await check());
  }
  for (extra of [{ redirected: false }, { status: 503 }, { headers: new Headers({ 'content-type': 'text/html' }) }])
    fail(await check());
  assert.equal(parsed, 0);
});

test('空值、私有地址、伪造输入和只含 ECS 的响应均不显示为解析器', async t => {
  let data;
  t.mock.method(globalThis, 'fetch', async () => response(data));
  for (const ip of ['', null, 123, [], ' 1.1.1.1', '1.1.1.1/24', 'localhost', '127.0.0.1',
    '169.254.0.1', '10.0.0.1', '192.0.2.1', '::1', 'fe80::123', '::ffff:192.168.0.1', '<b>1.1.1.1</b>']) {
    data = { dns: { ip }, edns: { ip: '1.1.1.1' } };
    fail(await check());
  }
  for (data of [null, {}, { edns: { ip: '1.1.1.1' } }, { ...result, error: 'failed' }]) fail(await check());
});

test('限流不重试，网络及解析异常不泄露原文', async t => {
  let n = 0;
  const calls = t.mock.method(globalThis, 'fetch', async () => {
    n++;
    if (n === 1) return response(result, { status: 429 });
    if (n === 2) return response(result, { json: () => { throw Error('private body'); } });
    throw Error('private URL');
  }).mock;
  assert.match((await check()).message, /受限/);
  assert.equal(calls.callCount(), 1);
  for (let i = 0; i < 2; i++) {
    const row = await check();
    fail(row);
    assert.doesNotMatch(row.message, /private/);
  }
});

test('预取消不发包，进行中取消抛出 AbortError 并中止传输', async t => {
  const calls = t.mock.method(globalThis, 'fetch', () => new Promise(() => {})).mock;
  await assert.rejects(check({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(calls.callCount(), 0);
  const controller = new AbortController();
  const task = check({ signal: controller.signal });
  controller.abort();
  await assert.rejects(task, { name: 'AbortError' });
  assert.equal(calls.calls[0].arguments[1].signal.aborted, true);
});

test('9 秒超时覆盖响应体读取，即使传输忽略取消也能结束', async t => {
  let timeout, delay;
  t.mock.method(globalThis, 'setTimeout', (cb, ms) => { timeout = cb; delay = ms; });
  t.mock.method(globalThis, 'fetch', async () => response(result, { json: () => new Promise(() => {}) }));
  const task = check();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(delay, 9000);
  timeout();
  const row = await task;
  fail(row);
  assert.match(row.message, /超时/);
});
