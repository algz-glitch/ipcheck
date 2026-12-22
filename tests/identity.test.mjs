import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/address.js';
import '../src/report.js';
import '../src/identity.js';

const { describe } = globalThis.IPIdentity;
const row = (id, kind, data, status = 'ok') => ({ id, kind, data, status });
const geo = (id, country = 'US', extra = {}) => row(id, 'geo', {
  country, asn: '7922', region: 'California', timezone: 'America/Los_Angeles', ...extra
});
const reg = (data = {}) => row('rdap', 'registry', {
  country: 'US', org: 'COMCAST-CABLE', prefix: '192.0.2.0/24', registry: 'ARIN', registered: '2010-06-03', ...data
});
const route = (prefix = '192.0.2.0/25', asn = '7922') => row('ripe', 'asn', { prefix, asn });
const report = (...rows) => describe({ ip: '192.0.2.86', rows });
const item = (result, label) => result.facts.find(f => f.label === label);
const value = (result, label) => item(result, label).value;

test('地区和双 ISP 是独立推断，组织、ISP、登记网络分别展示', () => {
  const input = { ip: '192.0.2.86', rows: [
    geo('ipquery', 'US', { isp: 'Comcast Cable', org: 'Comcast Corp.' }), geo('ipwho'),
    reg(), route(), row('dns', 'ptr', { ptr: 'example.invalid' })
  ] };
  const before = JSON.stringify(input);
  const result = describe(input);
  assert.equal(JSON.stringify(input), before);
  assert.equal(result.native.value, '原生特征');
  assert.match(result.native.detail, /不能确定实际广播位置/);
  assert.equal(result.isp.value, '双 ISP 特征');
  assert.match(result.isp.detail, /不能确定住宅/);
  assert.equal(result.prefix, '192.0.2.0/25');
  assert.equal(value(result, '接入运营商'), 'Comcast Cable');
  assert.equal(value(result, 'ASN 组织'), 'Comcast Corp.');
  assert.match(item(result, 'ASN 组织').detail, /AS7922/);
  assert.equal(value(result, '登记主体'), 'COMCAST-CABLE');
  assert.equal(value(result, '反向域名'), 'example.invalid');
  assert.equal(value(result, '地区时区'), 'America/Los_Angeles');
  assert.match(value(result, '登记年限'), /已满 \d+ 年/);
  assert.match(item(result, '登记年限').detail, /2010-06-03/);
  assert.match(item(result, '公告网段').detail, /128 个地址/);
  assert.match(item(result, '登记网段').detail, /256 个地址/);
  assert.equal(result.facts.length, 10);
  assert.ok(result.facts.every(f => [f.label, f.value, f.detail].every(x => typeof x === 'string' && x.length)));
});

test('登记地和两家定位库不一致时只提示跨区特征，登记地不计入表决', () => {
  const result = report(geo('ipinfo', 'JP'), geo('ipwho', 'JP'), reg());
  assert.equal(result.native.value, '跨区广播特征');
  assert.match(value(result, '使用地区'), /JP/);
  assert.match(value(result, '登记地区'), /US/);
  assert.match(result.native.detail, /US.*JP/);
});

test('只统计独立且有效的定位来源，缺失与分歧分别说明原因', () => {
  for (const rows of [
    [geo('ipquery'), reg()], [geo('ipquery'), geo('ipquery'), reg()],
    [geo('ipquery'), geo('ipinfo', 'US', { ip: '192.0.2.1' }), reg()],
    [geo('ipquery'), { ...geo('ipwho'), status: 'timeout' }, reg()],
    [geo('ipquery'), geo('ipwho', 'ZZ'), reg()]
  ]) assert.equal(report(...rows).native.value, '仅一个定位来源');
  const conflict = report(geo('ipquery'), geo('ipinfo'), geo('ipwho', 'GB'), reg());
  assert.equal(conflict.native.value, '定位来源有分歧');
  assert.match(conflict.native.detail, /US.*GB/);
  assert.equal(conflict.isp.value, '双 ISP 特征');
  for (const rows of [
    [geo('ipquery'), geo('ipinfo')], [geo('ipquery'), geo('ipinfo'), reg({ country: 'EU' })],
    [geo('ipquery'), geo('ipwho'), { ...reg(), status: 'error' }]
  ]) assert.equal(report(...rows).native.value, '缺少登记地区');
  const invalid = report(geo('ipwho', 'ZZ'), geo('ipinfo', 'ZZ'), reg({ country: 'ZZ' }));
  assert.equal(invalid.native.value, '缺少定位记录');
  assert.match(invalid.native.detail, /未取得有效的 RDAP 登记地区/);
});

test('区分缺少证据、ASN 分歧、公共网络和托管特征', () => {
  assert.equal(report(geo('ipquery'), route()).isp.value, '缺少登记名称');
  assert.equal(report(reg()).isp.value, '缺少 ASN');
  assert.equal(report(geo('ipquery', 'US', { asn: '174' }), reg()).isp.value, '缺少接入信息');
  assert.equal(report(geo('ipquery'), reg(), route(undefined, '64512')).isp.value, 'ASN 来源有分歧');
  assert.equal(report(geo('ipquery', 'US', { asn: '15169', org: 'Comcast' }), reg()).isp.value, '公共基础设施');
  assert.equal(report(geo('ipquery'), reg({ org: 'Comcast Hosting' })).isp.value, '托管网络特征');
});

test('只有接入信息和登记名称都可用时才报告哪一端未匹配运营商', () => {
  const other = geo('ipquery', 'US', { asn: '174', org: 'Example Networks' });
  const unknownReg = reg({ org: 'Example Networks' });
  for (const [rows, detail] of [
    [[geo('ipquery'), unknownReg], /登记名称未匹配/],
    [[other, reg()], /接入网络未匹配/],
    [[other, unknownReg], /接入网络和 RDAP 登记名称均未匹配/]
  ]) {
    const { isp } = report(...rows);
    assert.equal(isp.value, '未匹配双 ISP');
    assert.match(isp.detail, detail);
  }
});

test('登记网段失配时排除登记证据，公告网段失配不影响登记地区对比', () => {
  const geoRows = [geo('ipquery'), geo('ipinfo')];
  const wrongReg = report(...geoRows, reg({ prefix: '192.0.3.0/24' }));
  assert.equal(wrongReg.native.value, '登记网段不匹配');
  assert.equal(wrongReg.isp.value, '登记网段不匹配');
  const wrongRoute = report(...geoRows, reg(), route('192.0.2.128/25'));
  assert.equal(wrongRoute.native.value, '原生特征');
  assert.equal(wrongRoute.isp.value, '公告网段不匹配');
});

test('公告地址必须对齐并包含原 IP，登记网段从多个分配范围中匹配', () => {
  for (const raw of ['192.0.2.85/24', '192.0.3.0/24', '192.0.2.0/33', '192.0.2.0/-1', '2001:db8::/32', 'bad']) {
    assert.equal(report(route(raw)).prefix, '', raw);
  }
  const result = report(route('192.0.2.86/32'), reg({ prefix: '192.0.1.0/24, 192.0.2.0/24, 192.0.2.64/26' }));
  assert.match(item(result, '公告网段').detail, /1 个地址/);
  assert.equal(value(result, '登记网段'), '192.0.2.64/26');
  assert.match(item(result, '登记网段').detail, /64 个地址/);
  const single = report(reg({ prefix: '192.0.2.86 – 192.0.2.86' }));
  assert.match(item(single, '登记网段').detail, /1 个地址/);
});

test('IPv6 大网段保持精确整数，并检查区间端点、方向和地址族', () => {
  const result = describe({ ip: '2001:db8:8::86', rows: [
    route('2001:0DB8:0008::/64'), reg({ prefix: '2001:db8:8::1 – 2001:db8:8::ff' })
  ] });
  assert.equal(result.prefix, '2001:db8:8::/64');
  assert.match(item(result, '公告网段').detail, /18,446,744,073,709,551,616 个地址/);
  assert.match(item(result, '登记网段').detail, /255 个地址/);
  for (const prefix of ['2001:db8:8::ff – 2001:db8:8::1', '2001:db8:8::ff – 192.0.2.86', '2001:db8::/64']) {
    const failed = describe({ ip: '2001:db8:8::86', rows: [reg({ prefix })] });
    assert.equal(value(failed, '登记网段'), '未知');
  }
});

test('无记录和请求失败分开处理，不补入本机时区、未来日期或不存在的日期', () => {
  assert.equal(value(report(row('dns', 'ptr', {}, 'empty')), '反向域名'), '无 PTR 记录');
  assert.equal(value(report(row('dns', 'ptr', {}, 'timeout')), '反向域名'), '未知');
  for (const registered of ['', '2019-02-29', '2099-01-01', 'US/Eastern']) {
    assert.equal(value(report(reg({ registered })), '登记年限'), '未知');
  }
  assert.equal(value(report(geo('ipinfo', 'US', { timezone: 'Bad/Zone' })), '地区时区'), '未知');
  const result = describe();
  assert.equal(result.native.value, '地址无效');
  assert.equal(result.isp.value, '地址无效');
  const empty = report();
  assert.equal(empty.native.value, '缺少定位记录');
  assert.equal(empty.isp.value, '缺少 ASN');
  assert.match(empty.isp.detail, /RDAP 登记名称/);
  assert.equal(result.prefix, '');
  assert.ok(result.facts.every(f => f.value === '未知'));
});
