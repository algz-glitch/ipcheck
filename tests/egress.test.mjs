import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/address.js';
import '../src/sources.js';
import '../src/egress.js';

// All addresses and HTTP responses in this file are fixtures.
const { providers, check, home } = globalThis.IPEgress;
const v4 = '1.1.1.1';
const v6 = '2606:4700:4700::1111';
const reply = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
const flush = () => new Promise(resolve => setImmediate(resolve));
const never = () => new Promise(() => {});
const host = url => new URL(url).hostname;

function pendingRequests(t) {
  const requests = [];
  // Intentionally ignore abort signals, including during body parsing.
  t.mock.method(globalThis, 'fetch', (url, { signal }) => new Promise(resolve => {
    const name = host(url);
    requests.push({ name, signal, finish(ip = name === 'api6.ipify.org' ? v6 : v4) {
      resolve(reply({ ip }));
    } });
  }));
  return requests;
}

test('首页和环境检测同时启动时共享四个在途请求，重测不能复用结果', async t => {
  const requests = pendingRequests(t);
  const first = home();
  const network = check();
  assert.equal(requests.length, 4);
  assert.equal(new Set(requests.map(r => r.name)).size, 4);
  for (const r of requests) r.finish();
  assert.deepEqual(await first, { 4: v4, 6: v6 });
  assert.deepEqual((await network).map(r => r.ip), [v4, v6, v4, v4]);
  const again = check();
  const second = home();
  assert.equal(requests.length, 8);
  for (const r of requests.slice(4)) r.finish(r.name === 'api6.ipify.org' ? v6 : '8.8.8.8');
  assert.equal((await second)[4], '8.8.8.8');
  assert.equal((await again)[0].ip, '8.8.8.8');
});

test('停止环境检测只取消独占请求，首页仍能完成', async t => {
  const requests = pendingRequests(t);
  const stop = new AbortController();
  const network = check({ signal: stop.signal });
  const primary = home();
  stop.abort();
  await assert.rejects(network, { name: 'AbortError' });
  assert.deepEqual(requests.map(r => r.signal.aborted), [false, false, true, true]);
  for (const r of requests) r.finish();
  assert.deepEqual(await primary, { 4: v4, 6: v6 });
});

test('取消后立即刷新首页不复用上一轮尚未返回的环境请求', async t => {
  const requests = pendingRequests(t);
  const stop = new AbortController();
  const old = home({ signal: stop.signal });
  const network = check();
  stop.abort();
  await assert.rejects(old, { name: 'AbortError' });
  assert.ok(requests.every(r => !r.signal.aborted));
  const fresh = home();
  assert.equal(requests.length, 6);
  requests[4].finish('8.8.8.8');
  requests[5].finish();
  assert.equal((await fresh)[4], '8.8.8.8');
  for (const r of requests.slice(0, 4)) r.finish();
  assert.equal((await network)[0].ip, v4);
});

test('首页较短的超时可借用在途双栈回退，环境检测仍能等到原始地址', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = pendingRequests(t);
  const network = check();
  const primary = home();
  requests[1].finish();
  await flush();
  t.mock.timers.tick(3200);
  await flush();
  assert.equal(requests.length, 4);
  assert.equal(requests[0].signal.aborted, false);
  requests[2].finish('8.8.8.8');
  assert.deepEqual(await primary, { 4: '8.8.8.8', 6: v6 });
  requests[0].finish();
  requests[3].finish();
  assert.deepEqual((await network).map(r => r.ip), [v4, v6, '8.8.8.8', v4]);
});

test('预取消首页不发请求，两个视图都已停止时关闭全部底层请求', async t => {
  const requests = pendingRequests(t);
  await assert.rejects(home({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(requests.length, 0);
  const a = new AbortController(), b = new AbortController(), progress = [];
  const primary = home({ signal: a.signal, onFamily: v => progress.push(v) });
  const network = check({ signal: b.signal, onRow: r => progress.push(r) });
  a.abort();
  b.abort();
  await Promise.all([primary, network].map(p => assert.rejects(p, { name: 'AbortError' })));
  assert.equal(requests.length, 4);
  assert.ok(requests.every(r => r.signal.aborted));
  for (const r of requests) r.finish();
  await flush();
  assert.deepEqual(progress, []);
});

test('自检按完成顺序通知界面，按配置顺序返回。每家只得到本次请求，不互传结果', async t => {
  let release;
  const seen = [], progress = [];
  t.mock.method(globalThis, 'fetch', (url, options) => {
    seen.push({ url, options });
    switch (host(url)) {
      case 'api.ipify.org': return new Promise(resolve => { release = () => resolve(reply({ ip: v4 })); });
      case 'api6.ipify.org': return reply({ ip: '2606:4700:4700:0000:0000::1111' });
      case 'api64.ipify.org': return reply({ ip: v6 });
      case 'api.ipquery.io': return reply({ ip: '8.8.8.8', isp: { org: 'unneeded' }, location: { city: 'hidden' } });
      default: throw Error('unexpected host');
    }
  });
  const result = check({ onRow: row => progress.push(row.id) });
  await flush();
  assert.equal(seen.length, 4);
  assert.equal(progress.length, 3);
  assert.ok(!progress.includes('ipify4'));
  release();
  const rows = await result;
  assert.deepEqual(rows.map(r => r.id), providers.map(s => s.id));
  assert.deepEqual(rows.map(r => r.family), [4, 6, 0, 0]);
  assert.deepEqual(rows.map(r => r.version), [4, 6, 6, 4]);
  assert.deepEqual(rows.map(r => r.ip), [v4, v6, v6, '8.8.8.8']);
  assert.deepEqual(rows.map(r => r.status), ['ok', 'ok', 'ok', 'ok']);
  assert.equal(new Set(progress).size, 4);
  assert.ok(rows.every(r => r.ms >= 0 && r.message === ''));
  assert.doesNotMatch(JSON.stringify(rows), /hidden|unneeded/);
  for (const { url, options } of seen) {
    const endpoint = new URL(url);
    assert.equal(endpoint.protocol, 'https:');
    assert.equal(endpoint.pathname, '/');
    assert.equal(endpoint.search, '?format=json');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
  }
});

test('只接受匹配来源协议的公网地址，拒绝回环、保留地址以及 IPv4 映射的错误协议', async t => {
  const responses = [v6, '::ffff:1.1.1.1', '127.0.0.1', '2001:db8::1'];
  t.mock.method(globalThis, 'fetch', async () => reply({ ip: responses.shift() }));
  const rows = await check();
  assert.ok(rows.every(r => r.status === 'error' && r.ip === '' && r.version === 0));
  assert.match(rows[0].message, /版本/);
  assert.match(rows[1].message, /版本/);
  assert.match(rows[2].message, /公网/);
  assert.match(rows[3].message, /公网/);
});

test('限流、单栈不通或异常 JSON 不影响其它来源，不直接打印网络异常中的信息', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    switch (host(url)) {
      case 'api.ipify.org': return reply({ ip: v4 });
      case 'api6.ipify.org': throw Error('private network details');
      case 'api64.ipify.org': return reply({}, 429);
      default: return { ok: true, status: 200, json: () => { throw Error('private network details'); } };
    }
  });
  const rows = await check();
  assert.deepEqual(rows.map(r => r.status), ['ok', 'error', 'limited', 'error']);
  assert.ok(rows.slice(1).every(r => !r.ip && !r.version && r.message));
  assert.doesNotMatch(JSON.stringify(rows), /private network details/);
});

test('同一轮自检共用八秒预算，保留早到结果，响应体卡住也能结束', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 5000 });
  t.mock.method(performance, 'now', () => Date.now());
  let aborted = 0;
  t.mock.method(globalThis, 'fetch', (url, { signal }) => {
    if (host(url) === 'api.ipify.org') return reply({ ip: v4 });
    signal.addEventListener('abort', () => aborted++);
    if (host(url) === 'api6.ipify.org') return { ok: true, status: 200, json: never };
    if (host(url) === 'api64.ipify.org') return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
    return never();
  });
  const progress = [];
  const work = check({ onRow: row => progress.push(row.status) });
  await flush();
  assert.deepEqual(progress, ['ok']);
  t.mock.timers.tick(8000);
  const rows = await work;
  assert.equal(aborted, 3);
  assert.ok(rows.every(r => r.ms <= 8000));
  assert.deepEqual(progress, ['ok', 'timeout', 'timeout', 'timeout']);
});

test('中止前不发请求，中止后的迟到响应不回写', async t => {
  const controller = new AbortController();
  const resolveResults = [];
  const fetch = t.mock.method(globalThis, 'fetch', () => new Promise(done => resolveResults.push(done)));
  await assert.rejects(check({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 0);
  const progress = [];
  const task = check({ signal: controller.signal, onRow: row => progress.push(row) });
  assert.equal(resolveResults.length, 4);
  controller.abort();
  await assert.rejects(task, { name: 'AbortError' });
  for (const done of resolveResults) done(reply({ ip: v4 }));
  await flush();
  assert.deepEqual(progress, []);
});

test('IPQuery、IPWHO、IPinfo 与备用 GeoJS 提取各自 IANA 时区，不从浏览器回填', async t => {
  let mode = 'valid';
  t.mock.method(globalThis, 'fetch', async url => {
    const bad = mode === 'bad';
    switch (host(url)) {
      case 'api.ipquery.io':
        return reply({ ip: v4, location: { country_code: 'AU', timezone: bad ? '+10:00' : 'Australia/Brisbane' } });
      case 'ipwho.is':
        return mode === 'fallback' ? reply({}, 503) : reply({
          ip: v4, country_code: 'US', timezone: { id: bad ? 'PST' : 'America/Los_Angeles' }
        });
      case 'ipinfo.io':
        return reply({ ip: v4, country: 'GB', timezone: bad ? 'Invalid/Anywhere' : 'Europe/London' });
      case 'get.geojs.io':
        return reply({ ip: v4, country_code: 'CN', timezone: 'Asia/Shanghai' });
      default: return reply({}, 404);
    }
  });
  const rows = await globalThis.IPSources.detect(v4);
  assert.deepEqual(rows.slice(0, 3).map(r => r.data.timezone),
    ['Australia/Brisbane', 'America/Los_Angeles', 'Europe/London']);
  mode = 'fallback';
  const fallback = await globalThis.IPSources.detect(v4);
  assert.equal(fallback[1].name, 'GeoJS');
  assert.equal(fallback[1].data.timezone, 'Asia/Shanghai');
  mode = 'bad';
  const bad = await globalThis.IPSources.detect(v4);
  assert.ok(bad.slice(0, 3).every(r => r.status === 'ok' && !('timezone' in r.data)));
});
