import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/report.js';

const { analyze, plain } = globalThis.IPReport;
const sources = [
  ['ipquery', 'IPQuery', 'geo'], ['ipwho', 'IPWHO', 'geo'], ['ipinfo', 'IPinfo', 'geo'],
  ['ripe', 'RIPEstat', 'asn'], ['rdap', 'RDAP', 'registry'], ['dns', 'Google DNS', 'ptr']
];
function fixture(values) {
  return sources.map(([id, name, kind]) => {
    const value = values[id] ?? 'empty';
    const ok = typeof value === 'object';
    return { id, name, kind, status: ok ? 'ok' : value, data: ok ? value : {}, ms: 125 };
  });
}
const clean = { proxy: false, hosting: false, tor: false, vpn: false, mobile: false };
const carrier = { country: 'US', asn: '7018', isp: 'AT&T' };
const access = { ptr: 'cpe-1.example.org' };

test('缺少风险字段和单一网络归属均不能判定住宅',()=>{
  const partial=analyze(fixture({ipquery:'error',ipinfo:carrier,ipwho:carrier,dns:access,ripe:carrier}));
  assert.equal(partial.network,'运营商网络');
  assert.equal(partial.risk,undefined);
  assert.notEqual(analyze(fixture({ipquery:{...carrier,flags:clean},dns:access})).network,'住宅宽带特征');
});
test('地区和城市不会拼成无来源的组合，城市分歧会注明',()=>{
  const incomplete=analyze(fixture({ipquery:{country:'US',region:'California'},ipinfo:{country:'US',city:'New York'}}));
  assert.doesNotMatch(incomplete.area,/California.*New York/);
  const different=analyze(fixture({ipquery:{country:'US',city:'Oakland'},ipinfo:{country:'US',city:'Chicago'}}));
  assert.match(different.area,/城市记录有差异/);
});
const exportText = (rows, demo = false) => plain({
  ip: '192.0.2.1', version: 4, time: '2026-12-22 01:00:00', demo, rows
});

test('无有效来源时不推断出口类型、国家、ASN 或风险分', () => {
  const rows = fixture({ ipquery: 'timeout', ipwho: 'limited', ipinfo: 'error', ripe: 'error' });
  const r = analyze(rows);
  assert.equal(r.received, 0);
  assert.equal(r.errors, 4);
  assert.equal(r.network, '检测失败');
  assert.equal(r.rating.verdict, '检测失败');
  assert.equal(r.geo.n, 0);
  assert.equal(r.asCompare.n, 0);
  assert.equal(r.tone, 'bad');
  assert.equal(r.count, 0);
  assert.equal(r.risk, undefined);
  assert.ok(r.flags.every(f => f.value === undefined));
  const text = exportText(rows);
  assert.match(text, /风险分\s*未知/);
  assert.match(text, /限流/);
  assert.match(text, /超时/);
  assert.match(text, /无记录/);
  assert.doesNotMatch(text, /未见标记|住宅宽带|undefined|null|NaN/);
});

test('仅一个来源命中已知 ASN 也不判定类型，不把失败行残留字段纳入报告', () => {
  const rows = fixture({ ipquery: 'error', ipinfo: { asn: '13335', country: 'AU' } });
  rows[0].data = { asn: '7018', country: 'US', flags: { vpn: true }, risk: 95 };
  const r = analyze(rows);
  assert.equal(r.received, 1);
  assert.equal(r.network, '仅单一来源');
  assert.equal(r.rating.verdict, '检测失败');
  assert.equal(r.geo.n, 1);
  assert.equal(r.asn, 'AS13335');
  assert.equal(r.conflict, false);
  assert.deepEqual(r.hits, []);
  assert.equal(r.risk, undefined);
  assert.doesNotMatch(exportText(rows), /95\/100|AS7018/);
});

test('国家投票排除 RDAP 登记地，地理及网络归属证据单独计数', () => {
  const rows = fixture({
    ipquery: { ...carrier, flags: clean, risk: 0 },
    ipwho: { ...carrier, region: 'California' },
    ripe: { asn: '7018', prefix: '192.0.2.0/24' },
    rdap: { registry: 'ARIN', country: 'CA', org: 'EXAMPLE', registered: '2001-09-02' },
    dns: access
  });
  const r = analyze(rows);
  assert.equal(r.geo.best, 'US');
  assert.equal(r.geo.n, 2);
  assert.equal(r.asCompare.n, 3);
  assert.equal(r.conflict, false);
  assert.equal(r.network, '住宅宽带特征');
  assert.equal(r.count, 4);
  assert.equal(r.risk, 0);
  const text = exportText(rows);
  assert.match(text, /IPQuery 风险分\s*0\/100/);
  assert.match(text, /2001-09-02/);
  assert.match(text, /192\.0\.2\.0\/24/);
  assert.match(text, /cpe-1\.example\.org/);
  assert.match(text, /VPN 否/);
});

test('国家票数相同不取第一家，有多数时显示分歧且不判定住宅宽带', () => {
  const base = {
    ipquery: { ...carrier, flags: clean }, ipwho: { ...carrier, country: 'CA' },
    ripe: { asn: '7018' }, dns: access
  };
  const tie = analyze(fixture(base));
  assert.equal(tie.geo.conflict, true);
  assert.ok(!tie.geo.best);
  assert.notEqual(tie.network, '住宅宽带特征');
  const majority = analyze(fixture({ ...base, ipinfo: { ...carrier } }));
  assert.equal(majority.geo.best, 'US');
  assert.equal(majority.conflict, true);
  assert.notEqual(majority.network, '住宅宽带特征');
  assert.match(majority.summary, /分歧|不一致/);
});

test('ASN 分歧时按 RIPEstat 展示路由归属，不混入另一个 ASN 的机构', () => {
  const rows = fixture({
    ipquery: { ...carrier, flags: clean }, ipwho: carrier,
    ipinfo: { country: 'US', asn: '13335', org: 'Sample CDN' },
    ripe: { asn: '13335' }, dns: access
  });
  const r = analyze(rows);
  assert.equal(r.asCompare.conflict, true);
  assert.equal(r.geo.conflict, false);
  assert.equal(r.asn, 'AS13335');
  assert.equal(r.org, 'Sample CDN');
  assert.equal(r.network, 'ASN 冲突');
  assert.equal(r.rating.verdict, '未达住宅标准');
  assert.match(r.summary, /ASN/);
  assert.notEqual(r.tone, 'accent');
});

test('缺少 ASN 与有 ASN 但未匹配网络类型时，按可用证据分别说明', () => {
  const base = { ipquery:{country:'US', flags:clean, risk:0}, ipwho:{country:'US'} };
  const missing=analyze(fixture(base));
  assert.equal(missing.network,'缺少 ASN');
  assert.equal(missing.rating.verdict,'检测失败');
  assert.match(missing.summary,/未提供 ASN/);
  const rows=fixture({...base,ripe:{asn:'64496'}});
  const other=analyze(rows);
  assert.equal(other.network,'已识别 ASN');
  assert.equal(other.rating.verdict,'未达住宅标准');
  assert.match(other.summary,/AS64496/);
  const text=exportText(rows);
  assert.match(text,/住宅 IP（推断）\s+未达住宅标准/);
  assert.doesNotMatch(text,/待确认|非住宅|住宅 IP（推断）\s+否/);
});

test('单源仅提供一部分标记时，其余保持未知，移动网络不计风险', () => {
  const rows = fixture({
    ipquery: { ...carrier, flags: { mobile: true, proxy: false } }, ripe: { asn: '7018' }
  });
  const r = analyze(rows);
  assert.deepEqual(r.hits, []);
  assert.equal(r.count, 1);
  assert.equal(r.network, '移动网络特征');
  assert.notEqual(r.flagLabel, '未见标记');
  const text = exportText(rows);
  assert.match(text, /移动网络 是/);
  assert.match(text, /VPN 未知/);
  assert.match(text, /代理 否/);
});

test('多个正向风险标记只采信 IPQuery 字段，保留原始风险分且不推断住宅', () => {
  const rows = fixture({
    ipquery: { ...carrier, flags: { ...clean, vpn: true, proxy: true, tor: true }, risk: 87 },
    ipwho: { ...carrier, flags: { hosting: true }, risk: 1 },
    ripe: { asn: '7018' }, dns: access
  });
  const r = analyze(rows);
  assert.deepEqual(new Set(r.hits), new Set(['代理', 'VPN', 'Tor']));
  assert.equal(r.risk, 87);
  assert.notEqual(r.network, '住宅宽带特征');
  assert.notEqual(r.tone, 'accent');
  assert.match(exportText(rows), /87\/100/);
});

test('演示导出带明确标识，列出六个来源并保留风险分和布尔值差异', () => {
  const rows = fixture({
    ipquery: { country: 'US', flags: { hosting: true, mobile: false }, risk: 36 },
    ipinfo: { country: 'US' }, ripe: 'timeout'
  });
  const text = exportText(rows, true);
  assert.match(text, /示例|模拟/);
  assert.match(text, /192\.0\.2\.1\s+IPv4/);
  assert.match(text, /数据中心 是/);
  assert.match(text, /移动网络 否/);
  assert.match(text, /Tor 未知/);
  for (const [, name] of sources) assert.ok(text.includes(name));
  assert.doesNotMatch(text, /undefined|null|NaN/);
});
