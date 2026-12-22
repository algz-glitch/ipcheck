import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/address.js';
import '../src/timeline.js';

const { load } = globalThis.IPTimeline;
const prefix = '1.1.1.0/24', ip = '1.1.1.1';
const now = Date.parse('2026-04-01T08:00:00Z');
const interval = (start, end) => ({ starttime: start, endtime: end });
const period = interval('2026-01-03T00:00:00', '2026-01-03T23:59:59');
const record = (origin, timelines = [period], network = prefix) => ({
  origin, prefixes: [{ prefix: network, timelines }]
});
const body = (by_origin, resource = prefix) => ({
  status: 'ok', data: { resource, query_starttime: '2026-01-01T08:00:00', query_endtime: '2026-04-01T00:00:00', by_origin }
});
function setup(t, results) {
  t.mock.method(Date, 'now', () => now);
  return t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, status: 200, json: async () => results.shift()
  })).mock;
}

test('只在调用时通过固定 HTTPS 接口查询一个前缀，窗口为近 90 天', async t => {
  const requests = setup(t, [body([record('13335')])]);
  assert.equal(requests.callCount(), 0);
  const result = await load(prefix, { ip });
  assert.equal(requests.callCount(), 1);
  const [target, options] = requests.calls[0].arguments;
  const url = new URL(target);
  assert.equal(url.origin + url.pathname, 'https://stat.ripe.net/data/routing-history/data.json');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    resource: prefix, starttime: String(now / 1000 - 90 * 86400), endtime: String(now / 1000),
    include_first_hop: 'false', min_peers: '10'
  });
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.redirect, 'error');
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.entries, [{ asn: 'AS13335', start: '2026-01-03', end: '2026-01-03' }]);
  assert.equal(result.asnCount, 1);
  assert.equal(result.total, 1);
  assert.match(result.message, /同时公告/);
});

test('不发送私网、非法前缀、主机位非零和与本次 IP 不匹配的查询', async t => {
  const requests = setup(t, []);
  for (const bad of [null, {}, 'AS13335', ip, '10.0.0.0/8', '192.0.2.0/24', '2001:db8::/32',
    '1.1.1.1/24', '1.1.1.0/33', '1.1.1.0/024', '1.1.1.0/0', '1.1.1.0/24&resource=AS1',
    '::ffff:1.1.1.0/24', '2606:4700::/129', '2606:4700::1/64', '1.1.1.0/24,1.1.1.0/24'])
    assert.equal((await load(bad)).status, 'error', String(bad));
  for (const bad of ['1.1.2.1', '2606:4700::1', '10.1.1.1', null, ''])
    assert.equal((await load(prefix, { ip: bad })).status, 'error');
  assert.equal(requests.callCount(), 0);
});

test('IPv6 采用规范化比较，支持非整字节的网络边界', async t => {
  const net = '2606:4700:8000::/33';
  const requests = setup(t, [body([record(13335, [period], '2606:4700:8000:0:0:0:0:0/33')], net)]);
  assert.equal((await load(net, { ip: '2606:4700:7fff::1' })).status, 'error');
  const result = await load('2606:4700:8000:0000::/33', { ip: '2606:4700:ffff::1' });
  assert.equal(result.status, 'ok');
  assert.equal(result.prefix, net);
  assert.equal(requests.callCount(), 1);
});

test('校验响应资源及每条记录，排除更大网段、子前缀和无关记录', async t => {
  const other = [record(64496, [period], '1.1.0.0/16'), record(64497, [period], '1.1.1.0/25')];
  setup(t, [body([record(13335)], '1.1.0.0/16'), body(other), body([...other, record(13335)])]);
  for (let n = 0; n < 2; n++) {
    const r = await load(prefix);
    assert.equal(r.status, 'error');
    assert.deepEqual(r.entries, []);
  }
  const r = await load(prefix);
  assert.equal(r.asnCount, 1);
  assert.deepEqual(r.entries.map(x => x.asn), ['AS13335']);
});

test('先按秒合并可见度波动、重叠与重复段，保留真实间隔和不同起源并发', async t => {
  setup(t, [body([
    record('13335', [
      interval('2026-01-04T00:00:00', '2026-01-04T08:00:00'),
      period, period, interval('2026-01-04T07:00:00Z', '2026-01-05T09:00:00Z'),
      interval('2026-01-05T10:00:00', '2026-01-05T10:00:00')
    ]),
    record(13335, [period]),
    record(64496, [interval('2026-01-04T00:00:00', '2026-01-06T00:00:00')])
  ])]);
  const r = await load(prefix);
  assert.equal(r.total, 3);
  assert.equal(r.asnCount, 2);
  assert.deepEqual(r.entries, [
    { asn: 'AS64496', start: '2026-01-04', end: '2026-01-06' },
    { asn: 'AS13335', start: '2026-01-05', end: '2026-01-05' },
    { asn: 'AS13335', start: '2026-01-03', end: '2026-01-05' }
  ]);
});

test('按实际可见窗口裁切，最新段优先，仅展示 12 行，汇总覆盖全部结果', async t => {
  const groups = Array.from({ length: 13 }, (_, n) => record(64496 + n));
  groups.push(record(13335, [interval('2025-12-10T00:00:00', '2026-05-01T16:00:00')]));
  groups.push(record(64510, [interval('2026-04-01T01:00:00', '2026-04-02T16:00:00')]));
  setup(t, [body(groups)]);
  const r = await load(prefix);
  assert.equal(r.total, 14);
  assert.equal(r.asnCount, 14);
  assert.equal(r.truncated, true);
  assert.equal(r.entries.length, 12);
  assert.deepEqual(r.entries[0], { asn: 'AS13335', start: '2026-01-01', end: '2026-04-01' });
});

test('区分无观测和异常响应，拒绝无效 ASN、反序时间、非法日期或异常字段', async t => {
  const malformed = [null, {}, { ...body([]), status: 'error' }, body([null]), body([record('<span>')]),
    body([record(['13335'])]), body([record(0)]), body([record(4294967295)]),
    body([record(13335, [interval('2026-02-30T00:00:00', '2026-03-04T00:00:00')])]),
    body([record(13335, [interval(period.endtime, period.starttime)])])];
  setup(t, [body([]), ...malformed]);
  const empty = await load(prefix);
  assert.equal(empty.status, 'empty');
  assert.match(empty.message, /不代表/);
  for (const _ of malformed) assert.equal((await load(prefix)).status, 'error');
});

test('拒绝跳转，区别限流和其他错误，不泄露远端异常文本', async t => {
  const responses = [
    { status: 429 }, { status: 503 }, { ok: true, redirected: true },
    { ok: true, json: () => { throw Error('private error'); } }
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  assert.match((await load(prefix)).message, /受限/);
  for (let i = 0; i < 3; i++) {
    const result = await load(prefix);
    assert.equal(result.status, 'error');
    assert.doesNotMatch(result.message, /private/);
  }
});

test('取消会抛 AbortError 并终止底层请求，预取消时不发包', async t => {
  const requests = t.mock.method(globalThis, 'fetch', () => new Promise(() => {})).mock;
  const group = new AbortController();
  await assert.rejects(load(prefix, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(requests.callCount(), 0);
  const pending = load(prefix, { signal: group.signal });
  group.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(requests.calls[0].arguments[1].signal.aborted, true);
});

test('超时上限覆盖响应体解析，传输忽略取消时仍结束', async t => {
  let stop, delay;
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { stop = fn; delay = ms; });
  const wait = new Promise(() => {});
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: () => wait }));
  const result = load(prefix);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(delay >= 8000 && delay <= 12000);
  stop();
  const row = await result;
  assert.equal(row.status, 'error');
  assert.match(row.message, /超时/);
});
