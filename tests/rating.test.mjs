import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/address.js';
import '../src/sources.js';
import '../src/report.js';

const { analyze, plain } = globalThis.IPReport;
const schema = [
  ['ipquery', 'IPQuery', 'geo'], ['ipwho', 'IPWHO', 'geo'], ['ipinfo', 'IPinfo', 'geo'],
  ['ripe', 'RIPEstat', 'asn'], ['rdap', 'RDAP', 'registry'], ['dns', 'Google DNS', 'ptr']
];
const geo = { country: 'US', region: 'California', city: 'Oakland', isp: 'AT&T', asn: '7018' };
const flags = { proxy: false, hosting: false, tor: false, vpn: false, mobile: false };
const defaults = {
  ipquery: { ...geo, flags, risk: 0 }, ipwho: geo, ipinfo: geo,
  ripe: { asn: '7018', prefix: '192.0.2.0/24' },
  rdap: { registry: 'ARIN', org: 'AT&T', registered: '2000-01-01', prefix: '192.0.2.0/24' },
  dns: { ptr: 'cpe-1.example.org' }
};
function records(changes = {}) {
  return schema.map(([id, name, kind]) => {
    const change = changes[id];
    const status = typeof change === 'string' ? change : 'ok';
    const data = status === 'ok' ? { ...defaults[id], ...change } : {};
    return { id, name, kind, status, data, message: '', ms: 10 };
  });
}
function rate(changes) {
  const { rating: r } = analyze(records(changes));
  assert.equal(r.total, r.deductions.reduce((sum, d) => sum + d.points, 0));
  assert.ok(r.deductions.every(d => Number.isInteger(d.points) && d.points > 0 && d.reason && d.source));
  if (r.score !== null) {
    assert.equal(r.score, Math.max(0, 100 - r.total));
    assert.ok(r.score >= 0 && r.score <= 100);
    assert.equal(r.partial, r.missing.length > 0);
  }
  assert.ok(r.reason);
  assert.equal(r.verdict==='检测失败',r.score===null);
  assert.doesNotMatch(r.reason,/待确认|暂不判定/);
  return r;
}
function txt(rows) {
  return plain({ rows, ip: '192.0.2.1', version: 4, time: '2026-01-01', demo: true });
}

test('未来登记日期不能作为已经核实的记录，也不触发新登记扣分', () => {
  const r=rate({rdap:{registered:'2999-01-01'}});
  assert.equal(r.total,0);
  assert.equal(r.partial,true);
  assert.ok(r.missing.includes('登记日期'));
});

test('完整运营商、宽带反解、定位和标记同时匹配，100 分与住宅推断相互独立', () => {
  const good = rate();
  assert.equal(good.score, 100);
  assert.equal(good.total, 0);
  assert.equal(good.verdict, '是');
  assert.deepEqual(good.missing, []);
  const ambiguous = rate({ dns: { ptr: 'gateway.example.org' } });
  assert.equal(ambiguous.score, 100);
  assert.equal(ambiguous.verdict, '未达住宅标准');
  assert.match(ambiguous.reason,/反向域名未匹配/);
  const text = txt(records());
  assert.match(text, /IP 纯度\s+100\/100/);
  assert.match(text, /住宅 IP（推断）\s+是/);
  assert.match(text, /未发现可核实的扣分项/);
});

test('不足以评分时明确报告检测失败和缺少的依据，不作非住宅判定', () => {
  const missing = Object.fromEntries(schema.map(([id]) => [id, 'timeout']));
  for (const [changes,reason] of [
    [missing,/有效记录/],
    [{ ...missing, ipquery: { flags: { ...flags, hosting: true } } },/一个有效来源/],
    [{ ipquery: { asn: undefined }, ipwho: 'error', ipinfo: 'limited', ripe: 'timeout' },/ASN/],
    [{ ...missing, ipquery: { country: undefined }, ripe: {}, dns: {} },/定位和登记/],
    [{ ...missing, ipinfo: {}, ripe: {} },/代理类标记和登记/],
    [{ ...missing, ipquery: {}, ipwho: { asn:'13335' } },/ASN 冲突/]
  ]) {
    const r = rate(changes);
    assert.equal(r.score, null);
    assert.equal(r.verdict, '检测失败');
    assert.match(r.reason, reason);
    const text = txt(records(changes));
    assert.match(text, /IP 纯度\s+不评分/);
    assert.match(text, /住宅 IP（推断）\s+检测失败/);
    assert.ok(text.includes(r.reason));
    assert.doesNotMatch(text,/待确认|非住宅/);
    if (r.deductions.length) assert.match(text, /参考项/);
    assert.doesNotMatch(text, /^-\d+ 分/m);
    assert.doesNotMatch(text, /IP 纯度\s+(?:暂计\s+)?\d+\/100|undefined|null|NaN/);
  }
});

test('登记名称缺失不判定住宅，登记日期、登记前缀、路由公告缺失时显示暂计', () => {
  const absent = rate({ rdap: 'timeout' });
  assert.equal(absent.verdict, '未达住宅标准');
  assert.match(absent.reason,/缺少登记/);
  for (const [changes, label] of [
    [{ rdap: { org: undefined } }, '登记名称'],
    [{ rdap: { registered: undefined } }, '登记日期'],
    [{ rdap: { registered: 'unknown' } }, '登记日期'],
    [{ rdap: { prefix: undefined } }, '对应登记前缀'],
    [{ ripe: { prefix: undefined } }, '公告前缀'],
    [{ ripe: 'error' }, '公告前缀']
  ]) {
    const r = rate(changes);
    assert.ok(r.partial);
    assert.ok(r.missing.includes(label));
    assert.equal(r.total, 0);
    const text = txt(records(changes));
    assert.match(text, /IP 纯度\s+暂计\s+100\/100/);
    assert.ok(text.includes(label));
  }
});

test('公告与登记要同族且有包含关系，只用最具体的匹配前缀计算一次', () => {
  for (const prefix of ['198.51.0.0/16', '192.0.2.0/25', '192.0.2.123/16', '192.0.2.0/48', '2001::/16']) {
    const noMatch = rate({ rdap: { prefix } });
    assert.equal(noMatch.total, 0);
    assert.ok(noMatch.missing.includes('对应登记前缀'));
  }
  const contained = rate({ rdap: { prefix: '192.0.0.0/16, 192.0.0.0/19' } });
  assert.equal(contained.total, 0);
  assert.equal(contained.partial, false);
  const subnet = rate({ rdap: { prefix: '192.0.0.0/16, 192.0.0.0/18' } });
  assert.equal(subnet.total, 5);
  assert.equal(subnet.deductions.length, 1);
  const v6 = { prefix: '2001:db8:4100::/48' };
  assert.equal(rate({ ripe: v6, rdap: { prefix: '2001:db8:4000::/36' } }).total, 5);
  assert.equal(rate({ ripe: v6, rdap: { prefix: '2001:db8:5000::/36' } }).total, 0);
});

test('两个 DNS 接口的 HTTP 404 或 204 不代表 PTR 确认不存在，不应扣分', async t => {
  let status = 404;
  t.mock.method(globalThis, 'fetch', async () => ({ ok: status === 204, status }));
  for (status of [404, 204]) {
    const results = await globalThis.IPSources.detect('1.1.1.1');
    const dns = results.find(row => row.kind === 'ptr');
    assert.equal(dns.status, 'error');
    const rows = records().map(row => row.kind === 'ptr' ? dns : row);
    const { rating } = analyze(rows);
    assert.equal(rating.total, 0);
    assert.ok(rating.missing.includes('反向域名'));
    assert.equal(rating.verdict, '未达住宅标准');
    assert.match(rating.reason,/没有取得.*反向域名/);
  }
});

test('风险分 25 分在边界内，26 分有扣分，未知风险与未知标记不会被当作完整结果', () => {
  assert.equal(rate({ ipquery: { risk: 25 } }).score, 100);
  const above = rate({ ipquery: { risk: 26 } });
  assert.equal(above.score, 85);
  assert.equal(above.verdict, '未达住宅标准');
  assert.match(above.reason,/风险分.*25/);
  assert.match(above.deductions[0].reason, /26/);
  for (const ipquery of [
    { risk: undefined },
    { flags: { ...flags, mobile: undefined } },
    { flags: { ...flags, vpn: undefined } },
    'timeout'
  ]) {
    const r = rate({ ipquery });
    assert.equal(r.partial, true);
    assert.equal(r.verdict, '未达住宅标准');
    assert.match(r.reason,/风险分或网络标记不完整/);
    assert.equal(r.total, 0);
    const text = txt(records({ ipquery }));
    assert.match(text, /暂计/);
    assert.match(text, /缺失信息未计分/);
    assert.match(text, /未知/);
  }
});

test('32 种标记组合中四项代理类信号合并扣一次，移动与风险分独立计算', () => {
  for (let mask = 0; mask < 32; mask++) {
    const known = Object.fromEntries(['proxy', 'vpn', 'tor', 'hosting', 'mobile']
      .map((key, i) => [key, Boolean(mask & (1 << i))]));
    for (const risk of [0, 100]) {
      const r = rate({ ipquery: { risk, flags: known } });
      assert.equal(r.total, ((mask & 15) ? 20 : 0) + (known.mobile ? 15 : 0) + (risk ? 15 : 0));
      assert.equal(r.verdict, known.mobile || known.hosting ? '否' : mask || risk ? '未达住宅标准' : '是');
    }
  }
});

test('DNS 查询失败不扣分，明确无记录才扣 10 分，两者均不假定住宅', () => {
  for (const dns of ['timeout', 'error', 'limited']) {
    const unknown = rate({ dns });
    assert.equal(unknown.total, 0);
    assert.ok(unknown.missing.includes('反向域名'));
    assert.equal(unknown.verdict, '未达住宅标准');
    assert.match(unknown.reason,/没有取得/);
  }
  const absent = rate({ dns: 'empty' });
  assert.equal(absent.total, 10);
  assert.equal(absent.verdict, '未达住宅标准');
  assert.match(absent.reason,/没有该地址的记录/);
  assert.ok(!absent.missing.includes('反向域名'));
});

test('同国地区不同扣 10 分，跨国仅扣 25 分，登记地不参与定位投票', () => {
  assert.equal(rate({ ipwho: { region: 'Texas' } }).total, 10);
  assert.equal(rate({ ipwho: { region: ' california ' } }).total, 0);
  const conflict = rate({ ipwho: { region: 'Ontario', country: 'CA' }, ipinfo: { region: 'Texas' } });
  assert.equal(conflict.total, 25);
  assert.equal(conflict.verdict, '未达住宅标准');
  assert.match(conflict.reason,/国家或地区不一致/);
  assert.equal(rate({ rdap: { country: 'CA' } }).total, 0);
});

test('ASN 冲突与云网络扣分互斥，无冲突的公共设施或云网络判为非住宅', () => {
  for (const asn of ['13335', '16509']) {
    const mixed = rate({ ripe: { asn } });
    assert.equal(mixed.total, 15);
    assert.equal(mixed.verdict, '未达住宅标准');
    assert.match(mixed.reason,/ASN 不一致/);
    const cloud = rate({ ipquery: { asn }, ipwho: { asn }, ipinfo: { asn }, ripe: { asn } });
    assert.equal(cloud.total, 15);
    assert.equal(cloud.verdict, '否');
  }
});

test('注册年龄和机构按独立证据扣分，细分阈值是同族地址相差 6 位', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-01-01T00:00:00Z'));
  const reg = rate({ rdap: { org: 'EXAMPLE HOSTING', registered: '2025-07-01' } });
  assert.equal(reg.total, 30);
  assert.equal(reg.verdict, '未达住宅标准');
  assert.match(reg.reason,/登记机构名称/);
  assert.equal(rate({ rdap: { registered: '2023-01-01' } }).total, 0);
  assert.equal(rate({ rdap: { prefix: '192.0.0.0/19' } }).total, 0);
  assert.equal(rate({ rdap: { prefix: '192.0.0.0/18' } }).total, 5);
  assert.equal(rate({ ripe: { prefix: '2001:db8::/48' }, rdap: { prefix: '2001:db8::/32' } }).total, 5);
  assert.equal(rate({ ripe: { prefix: '2001:db8::/48' }, rdap: { prefix: '192.0.0.0/18' } }).total, 0);
});

test('累计扣分超过 100 时下限为零，TXT 保留真实明细与备用来源说明', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-01-01T00:00:00Z'));
  const changes = {
    ipquery: { flags: { ...flags, proxy: true, vpn: true, hosting: true, mobile: true }, risk: 100 },
    ipwho: { country: 'GB', asn: '16509' },
    dns: 'empty',
    rdap: { prefix: '192.0.0.0/18', org: 'EXAMPLE HOSTING', registered: '2025-12-01' }
  };
  const r = rate(changes);
  assert.equal(r.total, 135);
  assert.equal(r.score, 0);
  const rows = records(changes);
  Object.assign(rows[1], { name: 'GeoJS', fallback: 'IPWHO 已限流，改用 GeoJS' });
  const text = txt(rows);
  assert.match(text, /IP 纯度\s+0\/100/);
  assert.match(text, /IPWHO 已限流，改用 GeoJS/);
  const exported = [...text.matchAll(/^-(\d+) 分/gm)].map(m => Number(m[1]));
  assert.equal(exported.length, r.deductions.length);
  assert.equal(exported.reduce((a, b) => a + b, 0), r.total);
  for (const item of r.deductions) {
    assert.ok(text.includes(item.reason));
    assert.ok(text.includes(item.source));
  }
});
