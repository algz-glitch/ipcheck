import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const code = ['address', 'public-lists'].map(file =>
  readFileSync(new URL('../src/' + file + '.js', import.meta.url), 'utf8')).join('\n;\n');
const urls = {
  ipsum: 'https://raw.githubusercontent.com/stamparm/ipsum/master/levels/3.txt',
  gptbot: 'https://openai.com/gptbot.json',
  searchbot: 'https://openai.com/searchbot.json'
};
const keys = Object.keys(urls);
const all = status => Object.fromEntries(keys.map(key => [key, status]));
const flush = () => new Promise(resolve => setImmediate(resolve));
const ip = '8.8.8.8';
const list = Array.from({ length: 1200 }, (_, i) => '8.8.' + (8 + (i >> 8)) + '.' + (i % 256)).join('\r\n') + '\r\n';
const bot = (first, extra = []) => JSON.stringify({
  creationTime: '2026-01-02T11:00:00',
  prefixes: [first, { ipv4Prefix: '1.1.1.0/24' }, { ipv4Prefix: '8.8.4.0/25' }, { ipv4Prefix: '9.9.9.9/32' }, ...extra]
});
const fixtures = {
  ipsum: list,
  gptbot: bot({ ipv4Prefix: '8.8.8.0/28' }),
  searchbot: bot({ ipv4Prefix: '8.8.8.16/28' })
};
function page(key, data = fixtures[key], overrides = {}) {
  const type = key === 'ipsum' ? 'text/plain' : 'application/json';
  const res = new Response(data, { headers: { 'Content-Type': type + '; charset=utf-8' } });
  return { url: urls[key], status: 200, headers: res.headers, body: res.body, ...overrides };
}

// A fresh, offline browser context per case, with real byte streams and a
// controllable clock. There is no path from this stub to the host's fetch.
function setup(reply = key => page(key)) {
  let now = 1000000;
  const requests = [], timers = new Map();
  const context = {
    AbortController, TextDecoder, Date: class extends Date { static now() { return now; } },
    setTimeout(fn, ms) { timers.set(fn, now + ms); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
    async fetch(url, options) {
      const key = keys.find(k => urls[k] === url);
      requests.push({ url, options });
      return reply(key, options);
    }
  };
  runInNewContext(code, context);
  function tick(ms) {
    now += ms;
    for (const [fn, until] of timers) if (until <= now) { timers.delete(fn); fn(); }
  }
  const api = context.IPPublicLists;
  async function check(address = ip, signal) {
    const rows = [];
    const result = await api.check(address, { signal, onRow: (key, status) => rows.push([key, status]) });
    assert.equal(result, undefined);
    assert.equal(new Set(rows.map(([key]) => key)).size, rows.length);
    return Object.fromEntries(rows);
  }
  return { api, check, requests, tick, timers };
}

test('固定三份清单并发加载，不发送查询目标、来源、凭据或额外请求', async () => {
  const { api, check, requests, timers } = setup();
  assert.deepEqual([...api.keys], keys);
  assert.ok(Object.isFrozen(api.keys));
  const done = check();
  assert.deepEqual(requests.map(({ url }) => url), Object.values(urls));
  assert.deepEqual(await done, { ipsum: 'hit', gptbot: 'hit', searchbot: 'clear' });
  for (const { options } of requests) {
    const { signal, ...rest } = options;
    assert.ok(signal instanceof AbortSignal);
    assert.deepEqual(rest, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: 'error', cache: 'no-store' });
  }
  assert.equal(timers.size, 0);
});

test('精确匹配 IP 与 CIDR 边界，重叠分别报告，缓存只保存清单并定期更新', async () => {
  const { check, requests, tick } = setup();
  assert.deepEqual(await check('::ffff:8.8.8.15'), { ipsum: 'hit', gptbot: 'hit', searchbot: 'clear' });
  assert.deepEqual(await check('8.8.8.16'), { ipsum: 'hit', gptbot: 'clear', searchbot: 'hit' });
  assert.deepEqual(await check('9.9.9.9'), { ipsum: 'clear', gptbot: 'hit', searchbot: 'hit' });
  assert.deepEqual(await check('9.9.9.90'), all('clear'));
  tick(299999);
  assert.deepEqual(await check('1.1.1.255'), { ipsum: 'clear', gptbot: 'hit', searchbot: 'hit' });
  assert.equal(requests.length, 3);
  tick(1);
  assert.deepEqual(await check('8.8.4.128'), all('clear'));
  assert.equal(requests.length, 6);
});

test('仅支持 IPv4 的清单对 IPv6 显示不适用；支持压缩地址和非整字边界', async () => {
  const { check, requests } = setup(key => key === 'gptbot'
    ? page(key, bot({ ipv6Prefix: '2001:4860:4860::8000/113' })) : page(key));
  assert.deepEqual(await check('2001:4860:4860:0:0:0:0:8888'), { ...all('na'), gptbot: 'hit' });
  assert.deepEqual(await check('2001:4860:4860::7fff'), { ...all('na'), gptbot: 'clear' });
  assert.deepEqual(requests.map(r => r.url), [urls.gptbot, urls.searchbot]);
});

test('无效、保留和私网地址不下载，已取消查询不回调', async () => {
  const { check, requests } = setup();
  for (const address of ['8.8.8.8/path', '127.0.0.1', '192.168.1.1', '::ffff:10.0.0.1', '2001:db8::1']) {
    assert.deepEqual(await check(address), all('na'));
  }
  assert.deepEqual(await check(ip, AbortSignal.abort()), {});
  assert.equal(requests.length, 0);
});

test('拒绝截断、异常数量、重复、字段损坏、私有或未对齐的前缀，失败不写缓存', async () => {
  const data = {};
  const { check, requests } = setup(key => page(key, data[key]));
  for (const [ipv4, json] of [
    [ip + '\n', '{}'],
    [list.trimEnd(), bot({ ipv4Prefix: '8.8.8.1/24' })],
    [list + '10.0.0.1\n', bot({ ipv4Prefix: '10.0.0.0/24' })],
    [list + 'bad\n', bot({ ipv4Prefix: '8.8.8.8/33' })],
    [(ip + '\n').repeat(1200), bot({ ipv4Prefix: '1.1.1.0/24' })],
    [list + '1.1.1.1/32\n', bot({ ipv6Prefix: '8.8.8.8/32' })],
    [list + '8.8.8.8\n', bot({ ipv4Prefix: '8.8.8.8/32', ipv6Prefix: '::/0' })],
    ['\n'.repeat(100002), bot({ ipv4Prefix: '8.8.8.8/32' }, Array(1024).fill({}))]
  ]) {
    Object.assign(data, { ipsum: ipv4, gptbot: json, searchbot: json });
    assert.deepEqual(await check(), all('error'));
  }
  assert.equal(requests.length, 24);
  Object.assign(data, fixtures);
  assert.deepEqual(await check(), { ipsum: 'hit', gptbot: 'hit', searchbot: 'clear' });
});

test('拒绝重定向、错误内容类型、限流与超大正文，检查实际字节数', async () => {
  for (const overrides of [
    { redirected: true }, { url: 'https://example.invalid/' }, { status: 429 }, { status: 206 },
    { headers: new Headers({ 'Content-Type': 'text/html' }) }
  ]) {
    const { check, requests } = setup(key => page(key, undefined, overrides));
    assert.deepEqual(await check(), all('error'));
    assert.equal(requests.length, 3);
  }
  const { check } = setup(key => {
    const res = page(key, key === 'ipsum' ? list : fixtures[key] + ' '.repeat(140000));
    res.headers.set('Content-Length', key === 'ipsum' ? '4000000' : '120');
    return res;
  });
  assert.deepEqual(await check(), all('error'));
});

test('瞬时失败只重试一次，遵守服务端退避，其他清单先返回', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const calls = all(0);
  const { api } = setup(key => {
    calls[key]++;
    if (key === 'ipsum') throw new TypeError('CORS');
    if (key === 'gptbot') return calls[key] === 1 ? page(key, '', { status: 502 }) : pending;
    return page(key, '', { status: 503, headers: new Headers({ 'Retry-After': '60' }) });
  });
  const rows = {};
  const done = api.check(ip, { onRow: (key, status) => { rows[key] = status; } });
  await flush();
  assert.deepEqual(rows, { ipsum: 'error', searchbot: 'error' });
  release(page('gptbot'));
  await done;
  assert.deepEqual(rows, { ipsum: 'error', gptbot: 'hit', searchbot: 'error' });
  assert.deepEqual(calls, { ipsum: 2, gptbot: 2, searchbot: 1 });
});

test('并发共享下载，取消一个调用不影响其他调用，最后取消会终止下载且丢弃迟到结果', async () => {
  const a = new AbortController(), b = new AbortController();
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { check, requests, timers } = setup(async key => { await pending; return page(key); });
  const first = check(ip, a.signal), second = check('1.1.1.1', b.signal);
  assert.equal(requests.length, 3);
  a.abort();
  assert.deepEqual(await first, {});
  assert.ok(requests.every(r => !r.options.signal.aborted));
  b.abort();
  assert.deepEqual(await second, {});
  assert.ok(requests.every(r => r.options.signal.aborted));
  release();
  await flush();
  assert.equal(timers.size, 0);
  assert.deepEqual(await check(), { ipsum: 'hit', gptbot: 'hit', searchbot: 'clear' });
  assert.equal(requests.length, 6);
});

test('同一截止时间覆盖请求和正文流，超时返回未知且下次可重试', async () => {
  let stall = true, cancelled = false;
  const { check, requests, tick, timers } = setup(key => {
    if (!stall) return page(key);
    if (key === 'ipsum') return page(key, new ReadableStream({ cancel() { cancelled = true; } }));
    return new Promise(() => {});
  });
  const done = check();
  await flush();
  tick(9000);
  assert.deepEqual(await done, all('error'));
  assert.equal(cancelled, true);
  assert.equal(timers.size, 0);
  assert.ok(requests.every(r => r.options.signal.aborted));
  stall = false;
  assert.deepEqual(await check(), { ipsum: 'hit', gptbot: 'hit', searchbot: 'clear' });
  assert.equal(requests.length, 6);
});
