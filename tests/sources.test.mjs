import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/address.js';
import '../src/sources.js';

const { names, detect, myIP } = globalThis.IPSources;
const addr = '1.1.1.1';
const v6 = '2606:4700:4700::1111';
function reply(body, status = 200, url = '') {
  return { ok: status === 200, status, url, json: async () => body };
}
function response(url, ip = addr) {
  switch (new URL(url).hostname) {
    case 'api.ipquery.io':
      return reply({
        ip, location: { country_code: 'au', city: 'Brisbane', state: 'Queensland' },
        risk: { is_proxy: false, is_mobile: false, is_datacenter: true, risk_score: 0 },
        isp: { asn: 'AS13335', isp: 'Example ISP', org: 'Example Inc.' }
      });
    case 'ipwho.is':
      return reply({ ip, success: true, country_code: 'AU', connection: { asn: 13335 } });
    case 'ipinfo.io':
      return reply({ ip, country: 'AU', org: 'AS13335 Example Inc.' });
    case 'stat.ripe.net':
      return reply({ data: { asns: ['13335'], prefix: '1.1.1.0/24' } });
    case 'rdap.arin.net':
      return reply({
        objectClassName: 'ip network', name: 'EXAMPLE', startAddress: '1.1.1.0', endAddress: '1.1.1.255',
        country: 'AU', cidr0_cidrs: [{ v4prefix: '1.1.1.0', length: 24 }],
        events: [{ eventAction: 'registration', eventDate: '2011-08-10T23:12:35Z' }],
        entities: [{ vcardArray: ['vcard', [['fn', {}, 'text', 'private name']]] }]
      }, 200, 'https://rdap.apnic.net/ip/' + ip);
    case 'dns.google':
      return reply({ Status: 0, Answer: [{ type: 12, data: 'one.one.one.one.' }] });
    default:
      throw Error('Unexpected destination');
  }
}
const stalled = signal => new Promise((_, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason), { once: true });
});

test('公网 IPv4 按固定次序汇总，风险分零值、布尔值和缺失值相互独立', async t => {
  const requests = [], progress = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options });
    return response(url);
  });
  const rows = await detect(addr, { onSource: result => progress.push(result.id) });
  assert.deepEqual(rows.map(x => x.id), names.map(x => x.id));
  assert.deepEqual(progress.sort(), names.map(x => x.id).sort());
  assert.equal(requests.length, 6);
  assert.ok(requests.every(({ url, options }) => url.startsWith('https://') &&
    options.credentials === 'omit' && options.referrerPolicy === 'no-referrer' && options.cache === 'no-store'));
  assert.ok(rows.every(r => r.status === 'ok' && r.ms >= 0));
  assert.equal(rows[0].data.risk, 0);
  assert.deepEqual(rows[0].data.flags, { proxy: false, mobile: false, hosting: true });
  assert.equal(rows[1].data.flags, undefined);
  assert.ok(rows.slice(0, 4).every(r => r.data.asn === '13335'));
  assert.equal(rows[2].data.org, 'Example Inc.');
  assert.equal(rows[3].data.prefix, '1.1.1.0/24');
  assert.deepEqual(rows[4].data, { org: 'EXAMPLE', registered: '2011-08-10', country: 'AU',
    prefix: '1.1.1.0/24', registry: 'APNIC' });
  assert.equal(rows[5].data.ptr, 'one.one.one.one');
  assert.ok(requests.some(r => r.url.endsWith('1.1.1.1.in-addr.arpa&type=PTR')));
});

test('三家定位保留各自的坐标、邮编、明确的企业名称和网站，不添加请求或改变评分标志', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('api.ipquery.io')) return reply({
      ip: addr, location: { latitude: 0, longitude: -80.25, zipcode: '00123' },
      isp: { domain: 'Example.ISP.', org: 'Registration A', company: 'Company A' },
      risk: { is_vpn: false, is_anycast: true, is_relay: 'true', risk_score: 0 }
    });
    if (url.includes('ipwho.is')) return reply({
      ip: addr, latitude: '-43.7', longitude: '0', postal: 'SW1A 1AA',
      connection: { domain: 'www.Example.org', isp: 'Network B' },
      security: { anonymous: false, vpn: true, proxy: 'false', tor: 0 }
    });
    if (url.includes('ipinfo.io')) return reply({
      ip: addr, loc: ' 90, 180 ', postal: 0, org: 'AS13335 Organization C',
      company: { name: 'Company C', domain: 'company.invalid' }, asn: { domain: 'network.example' },
      anycast: false, is_satellite: true, privacy: { relay: false, hosting: true, mobile: null }
    });
    return response(url);
  });
  const [a,b,c] = await detect(addr);
  assert.equal(fetch.mock.callCount(), 6);
  assert.deepEqual(a.data, {
    latitude: 0, longitude: -80.25, postal: '00123', company: 'Company A', domain: 'example.isp',
    org: 'Registration A', privacy: { anycast: true, vpn: false }, flags: { vpn: false }, risk: 0
  });
  assert.deepEqual(b.data, {
    latitude: -43.7, longitude: 0, postal: 'SW1A 1AA', domain: 'www.example.org', isp: 'Network B',
    privacy: { anonymous: false, vpn: true }
  });
  assert.deepEqual(c.data, {
    latitude: 90, longitude: 180, postal: '0', org: 'Organization C', asn: '13335',
    domain: 'network.example', company: 'Company C',
    privacy: { anycast: false, satellite: true, relay: false, hosting: true }
  });
});

test('坐标必须成对有效；不猜测企业、域名、缺失或冲突的标志', async t => {
  let latitude, longitude, loc, domain;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('api.ipquery.io')) return reply({
      ip: addr, location: { latitude, longitude, postal_code: 'null' },
      isp: { domain, org: 'Org A' }, risk: { is_anycast: 'true' }
    });
    if (url.includes('ipwho.is')) return reply({
      ip: addr, longitude: 150, postal: 'unknown', connection: { isp: 'ISP B' },
      is_anonymous: false, security: { anonymous: true }
    });
    if (url.includes('ipinfo.io')) return reply({
      ip: addr, loc, hostname: 'cpe-123.example.com', country: 'AU',
      company: { name: 'N/A', domain: 'customer.example.com' }
    });
    return response(url);
  });
  for ([latitude, longitude, loc, domain] of [
    [0, undefined, '0,', 'https://example.com'],
    [null, 1, ',0', 'a.b@elsewhere.com'],
    [' ', '0', '-91,0', 'example.com:443'],
    [91, 90, '1,181', '127.0.0.1'],
    [1, -181, '0,0,0', '-bad.example'],
    [false, '0', '0x55,20', 'example..com'],
    ['1E2', 0, '0,Infinity', 'example.com/path'],
    [[], [], null, 'a'.repeat(64) + '.com']
  ]) {
    const [a,b,c] = await detect(addr);
    assert.deepEqual(a.data, { org: 'Org A' });
    assert.deepEqual(b.data, { isp: 'ISP B' });
    assert.deepEqual(c.data, { country: 'AU' });
  }
});

test('IPv6 统一字面量并反转完整的 32 个半字节', async t => {
  let reverse = '';
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('dns.google')) reverse = new URL(url).searchParams.get('name');
    if (url.includes('rdap.arin.net')) return reply({
      objectClassName: 'ip network', startAddress: '2606:4700::', endAddress: '2606:4700:ffff:ffff:ffff:ffff:ffff:ffff',
      cidr0_cidrs: [{ v6prefix: '2606:4700::', length: 32 }]
    });
    return response(url, v6);
  });
  const rows = await detect('2606:4700:4700:0:0:0::1111');
  assert.equal(reverse, '1.1.1.1.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.7.4.0.0.7.4.6.0.6.2.ip6.arpa');
  assert.equal(rows[4].data.prefix, '2606:4700::/32');
  assert.equal(rows[0].status, 'ok');
  assert.equal(rows[5].status, 'ok');
});

test('异常、空记录、地址不匹配、频限和超时不冲掉有效结果', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.includes('api.ipquery.io')) return reply({ ip: '8.8.8.8', risk: { risk_score: 0 } });
    if (url.includes('ipwho.is')) return reply({ success: false, message: 'rate limit exceeded' });
    if (url.includes('ipinfo.io')) return reply({}, 429);
    if (url.includes('rdap.arin.net')) return stalled(signal);
    if (url.includes('dns.google')) return reply({ Status: 3 });
    return response(url);
  });
  const result = detect(addr);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(8100);
  const rows = await result;
  assert.deepEqual(rows.map(r => r.status), ['error', 'limited', 'limited', 'ok', 'timeout', 'empty']);
  assert.equal(rows[3].data.asn, '13335');
  assert.ok(rows.filter(r => r.status !== 'ok').every(r => !Object.keys(r.data).length && r.message.length));
});

test('限流后 GeoJS 只替代 IPWHO 的一票，冷却内不重复访问，遵循 Retry-After', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 900000 });
  const requests = [], progress = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    if (url.includes('ipwho.is')) return {
      ...reply({}, 429), headers: new Headers({ 'Retry-After': '120' })
    };
    if (url === 'https://get.geojs.io/v1/ip/geo/' + addr + '.json') return reply({
      ip: addr, country_code: 'AU', asn: 13335, organization: 'AS13335 Example ISP', city: 'nil',
      latitude: '-27.4679', longitude: '153.0281', postal_code: '4000'
    });
    return response(url);
  });
  const rows = await detect(addr, { onSource: row => progress.push(row) });
  assert.equal(rows.length, 6);
  assert.equal(progress.length, 6);
  assert.equal(rows[1].id, 'ipwho');
  assert.equal(rows[1].name, 'GeoJS');
  assert.equal(rows[1].kind, 'geo');
  assert.equal(rows[1].status, 'ok');
  assert.deepEqual(rows[1].data, { country: 'AU', asn: '13335', org: 'Example ISP',
    latitude: -27.4679, longitude: 153.0281, postal: '4000' });
  assert.equal(rows[1].fallback, 'IPWHO 已限流，改用 GeoJS');
  t.mock.timers.tick(90000);
  const next = await detect(addr);
  assert.equal(next[1].name, 'GeoJS');
  assert.equal(requests.filter(url => url.includes('ipwho.is')).length, 1);
  t.mock.timers.tick(31000);
  await detect(addr);
  assert.equal(requests.filter(url => url.includes('ipwho.is')).length, 2);
});

test('IPv6 DNS 主源失败时将原反查名称送到 Cloudflare，并使用 DNS JSON 请求头', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes('dns.google') || url.includes('cloudflare-dns.com')) {
      requests.push([new URL(url), options.headers.Accept]);
      return url.includes('dns.google') ? reply({ Status: 2 })
        : reply({ Status: 0, Answer: [{ type: 12, data: 'example.org.' }] });
    }
    return response(url, v6);
  });
  const rows = await detect(v6);
  assert.equal(requests.length, 2);
  assert.equal(requests[0][0].search, requests[1][0].search);
  assert.equal(requests[1][1], 'application/dns-json');
  assert.equal(rows[5].id, 'dns');
  assert.equal(rows[5].name, 'Cloudflare DNS');
  assert.equal(rows[5].data.ptr, 'example.org');
  assert.match(rows[5].fallback, /Google DNS.*Cloudflare DNS/);
});

test('权威无记录、无 PTR 时均不向备用源发请求', async t => {
  let count = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    count++;
    if (url.includes('dns.google')) return reply({ Status: 3 });
    if (url.includes('ipwho.is')) return reply({}, 404);
    return response(url);
  });
  const rows = await detect(addr);
  assert.equal(count, 6);
  assert.equal(rows[1].status, 'empty');
  assert.equal(rows[5].status, 'empty');
  assert.equal(rows[5].fallback, undefined);
});

test('主、备 DNS 共用 8 秒总预算，主源超时才开始第二次请求', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 2000000 });
  t.mock.method(performance, 'now', () => Date.now());
  const starts = [];
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.includes('dns.google') || url.includes('cloudflare-dns.com')) {
      starts.push(Date.now());
      return stalled(signal);
    }
    return response(url);
  });
  const exhausted = detect(addr);
  const flush = () => new Promise(resolve => setImmediate(resolve));
  await flush();
  t.mock.timers.tick(4000);
  await flush();
  assert.deepEqual(starts, [2000000, 2004000]);
  t.mock.timers.tick(4000);
  const rows = await exhausted;
  assert.equal(rows[5].ms, 8000);
  assert.equal(rows[5].status, 'timeout');
  assert.match(rows[5].message, /Google DNS.*Cloudflare DNS/);
});

test('取消备用请求后不返回该来源的迟到结果', async t => {
  const controller = new AbortController();
  const progress = [];
  let fallback = false;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.includes('dns.google')) throw Error('blocked');
    if (url.includes('cloudflare-dns.com')) {
      fallback = true;
      return stalled(signal);
    }
    return response(url);
  });
  const task = detect(addr, { signal: controller.signal, onSource: row => progress.push(row.id) });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fallback, true);
  controller.abort();
  await assert.rejects(task, { name: 'AbortError' });
  assert.ok(!progress.includes('dns'));
});

test('DNS 服务失败不当作无 PTR，空对象、错误和错误类型不会生成风险结论', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('api.ipquery.io')) return reply({ ip: addr, risk: { risk_score: null, is_proxy: 'false' } });
    if (url.includes('ipwho.is')) return reply({ success: false });
    if (url.includes('ipinfo.io')) throw Error('private details');
    if (url.includes('stat.ripe.net')) return reply({ data: { asns: [] } });
    if (url.includes('rdap.arin.net')) return reply({}, 404);
    return reply({ Status: 2 });
  });
  const rows = await detect(addr);
  assert.deepEqual(rows.map(r => r.status), ['empty', 'error', 'error', 'empty', 'empty', 'error']);
  assert.ok(!JSON.stringify(rows).includes('private details'));
});

test('不合法、本地地址、预先取消，均不发请求', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => reply({}));
  for (const value of ['localhost', '127.0.0.1', 'fd00::1', '::ffff:192.168.1.1', '1.1.1.1/?x=1']) {
    await assert.rejects(detect(value));
  }
  await assert.rejects(detect(addr, { signal: AbortSignal.abort() }), { name: 'AbortError' });
  await assert.rejects(myIP({ signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('六源并发上限，排队请求和在途请求均可取消，取消后无晚到进度', async t => {
  let requests = 0, updates = 0;
  t.mock.method(globalThis, 'fetch', (url, { signal }) => {
    requests++;
    return stalled(signal);
  });
  const a = new AbortController(), b = new AbortController();
  const report = signal => detect(addr, { signal, onSource: () => updates++ });
  const first = report(a.signal), second = report(b.signal);
  assert.equal(requests, 6);
  b.abort();
  await assert.rejects(second, { name: 'AbortError' });
  a.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(requests, 6);
  assert.equal(updates, 0);
});

test('出口获取只有手动调用才请求，验证响应、支持备用来源和取消', async t => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    return reply({ ip: urls.length === 2 ? v6 : '192.168.1.1' });
  });
  assert.equal(await myIP(), v6);
  assert.deepEqual(urls, ['https://api64.ipify.org?format=json', 'https://api.ipquery.io/?format=json']);
  await assert.rejects(myIP(), /暂时无法获取出口 IP/);
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', (url, { signal }) => stalled(signal));
  const pending = myIP({ signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
});
