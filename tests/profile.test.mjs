import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/address.js';
import '../src/sources.js';
import '../src/report.js';
import '../src/identity.js';
import '../src/profile.js';

const ip = '1.1.1.1';
const geo = (id, data, status = 'ok') => ({
  id, name: IPSources.names.find(s => s.id === id).name, kind: 'geo', data, status
});
function render(rows, address = ip) {
  const report = { ...IPAddress.parse(address), rows };
  return IPProfile.render(report, IPReport.analyze(rows), IPIdentity.describe(report));
}
// Check named rows independently, so one provider's value cannot satisfy a
// different field and adding or reordering rows does not change the tests.
function cell(html, name) {
  const row = html.split('</tr>').find(row => row.includes('>' + name + '</th>'));
  assert.ok(row, '缺少表格行 ' + name);
  return row.slice(row.indexOf('<td>'));
}
const value = (html, name) => cell(html, name).replace(/<[^>]+>/g, ' ').replace(/\s+/g,' ').trim();

test('从六个模拟响应生成多源定位表，坐标、邮编、企业和运营商各自保留来源', async t => {
  const replies = {
    'api.ipquery.io': { ip, location: { country_code: 'AU', state: 'Queensland', city: 'Brisbane', timezone: 'Australia/Brisbane' },
      isp: { asn: 'AS13335', org: 'Organization A', isp: 'Carrier A' }, risk: { risk_score: 0, is_datacenter: true } },
    'ipwho.is': { ip, country_code: 'AU', city: 'Sydney', latitude: -33.868819, longitude: 151.20929,
      connection: { asn: 13335, org: 'Organization B', domain: 'B.Example' } },
    'ipinfo.io': { ip, country: 'AU', city: 'Melbourne', loc: '-37.814,144.96332',
      postal: '00123', org: 'AS13335 Organization C', company: { name: 'Customer C' } },
    'stat.ripe.net': { data: { asns: [13335], prefix: '1.1.1.0/24' } },
    'rdap.arin.net': { objectClassName: 'ip network', name: 'REGISTRY-AU', country: 'AU',
      startAddress: '1.1.1.0', endAddress: '1.1.1.255' },
    'dns.google': { Status: 3 }
  };
  const visited = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const host = new URL(url).hostname;
    visited.push(host);
    return { status: 200, ok: true, json: async () => replies[host] };
  });
  const html = render(await IPSources.detect(ip));
  assert.deepEqual(visited.sort(), Object.keys(replies).sort());
  assert.match(value(html, 'IP 地址'), /^1\.1\.1\.1 IPv4/);
  assert.match(cell(html, 'IP 地址'), /data-copy-ip.*data-save-ip/);
  const places = value(html, '国家 / 地区');
  assert.match(places, /^IPinfo .*Melbourne IPQuery .*Queensland · Brisbane IPWHO .*Sydney/);
  assert.match(value(html, '经纬度'), /^-37\.8140, 144\.9633 IPinfo/);
  assert.match(cell(html, '经纬度'), /mlat=-37\.8140&amp;mlon=144\.9633/);
  assert.equal(value(html, '邮政编码'), '00123 IPinfo');
  assert.equal(value(html, '企业'), 'Customer C IPinfo');
  assert.equal(value(html, 'ASN 所有者'), 'Organization B — b.example IPWHO');
  assert.match(value(html, '时区'), /Australia\/Brisbane/);
  assert.match(value(html, 'IP 范围'), /1\.1\.1\.0\/24 .*RIPEstat/);
  assert.match(value(html, 'IP 类型'), /原生特征/);
  assert.match(value(html, '登记资料'), /AU .*REGISTRY-AU RDAP/);
  assert.equal(value(html, '反向域名'), '无 PTR 记录');
  assert.match(value(html, '隐私检测'), /托管 未知/);
  assert.match(value(html, '网络检测'), /数据中心 是/);
});

test('只用同一有效来源的一对数值坐标，保留经纬度零值和四位小数', () => {
  const partial = [
    geo('ipquery', { latitude: 10 }),
    geo('ipwho', { longitude: -80 }),
    geo('ipinfo', { latitude: 40, longitude: 20, postal: '12345' }, 'timeout')
  ];
  const unknown = render(partial);
  assert.equal(value(unknown, '经纬度'), '未知');
  assert.doesNotMatch(unknown, /openstreetmap/);
  assert.equal(value(unknown, '邮政编码'), '未知');
  assert.match(value(unknown, '国家 / 地区'), /IPinfo 已超时/);
  const valid = render([...partial.slice(0,2), geo('ipinfo', { latitude: 0, longitude: -0.00599 })]);
  assert.match(value(valid, '经纬度'), /^0\.0000, -0\.0060 IPinfo/);
});

test('ASN 分歧时按公告归属选择所有者，不借用别家的域名或将接入商认作企业', () => {
  const html = render([
    geo('ipquery', { asn: '15169', org: 'Unrelated', isp: 'Wrong ISP', domain: 'wrong.example' }),
    geo('ipwho', { asn: '13335', org: 'Correct', isp: 'Carrier B' }),
    { id: 'ripe', kind: 'asn', status: 'ok', data: { asn: '13335' } }
  ]);
  assert.match(value(html, 'ASN'), /AS13335 .*分歧/);
  assert.equal(value(html, 'ASN 所有者'), 'Correct IPWHO');
  assert.match(value(html, '企业'), /ISP Carrier B IPWHO .*未核实/);
  assert.doesNotMatch(html, /wrong\.example|Unrelated|Wrong ISP/);
});

test('隐私标志区分明确真值、明确否定、来源分歧和资料缺失，失败行及字符串不投票', () => {
  const html = render([
    geo('ipquery', { flags: { vpn: true, proxy: false, mobile: false, hosting: false }, privacy: { anycast: true } }),
    geo('ipwho', { privacy: { vpn: false, tor: 'false', hosting: true, relay: null, anonymous: true } }),
    geo('ipinfo', { privacy: { proxy: true, tor: true, satellite: true } }, 'error')
  ]);
  const privacy = value(html, '隐私检测');
  for (const pair of ['VPN 有分歧', '代理 否', 'Tor 未知', '中继 未知', '托管 是'])
    assert.ok(privacy.includes(pair), pair);
  const network = value(html, '网络检测');
  for (const pair of ['Anycast 是', '移动网络 否', '匿名网络 是', '卫星网络 未知', '数据中心 否'])
    assert.ok(network.includes(pair), pair);
});

test('风险分只标为 IPQuery，Scamalytics 只提供独立链接，不用纯度或其他来源填补风险分', () => {
  for (const score of [0, 87]) {
    const html = render([geo('ipquery', { risk: score })]);
    const risk = cell(html, '风险分');
    assert.ok(value(html, '风险分').startsWith(score + ' / 100 IPQuery'));
    assert.match(risk, /<a href="https:\/\/scamalytics\.com\/ip\/1\.1\.1\.1"[^>]*>查看 Scamalytics [^<]*<\/a>/);
    assert.equal((risk.match(/\/ 100/g) || []).length, 1);
  }
  const missing = render([geo('ipquery', {}, 'limited'), geo('ipinfo', { risk: 89 })]);
  assert.match(value(missing, '风险分'), /未取得风险分/);
  assert.doesNotMatch(value(missing, '风险分'), /\/ 100/);
});

test('不可信的定位、运营商、企业与来源名称在表格中只能显示为文字', () => {
  const attack = '<img src=x onerror="x">&\'';
  const html = render([{
    ...geo('ipquery', { asn: '13335', city: attack, org: attack, domain: attack, company: attack,
      latitude: 1, longitude: 2, postal: attack }), name: attack
  }]);
  assert.doesNotMatch(html, /<img|<script|onerror="x"/i);
  for (const name of ['国家 / 地区','经纬度','ASN 所有者','企业','邮政编码'])
    assert.match(cell(html, name), /&lt;img src=x onerror=&quot;x&quot;&gt;&amp;&#39;/);
  for (const [tag] of html.matchAll(/<a [^>]+>/g)) {
    assert.match(tag, /href="https:\/\/(?:stat\.ripe\.net|scamalytics\.com|www\.openstreetmap\.org)\//);
    assert.match(tag, /rel="noreferrer noopener"/);
  }
});

test('IPv6 使用覆盖本地址的公告网段，拒绝不相关的登记网段和仅限 IPv4 的链接', () => {
  const html = render([
    geo('ipinfo', { asn: '13335', org: 'Example', country: 'AU' }),
    { id: 'ripe', kind: 'asn', status: 'ok', data: { asn: '13335', prefix: '2606:4700::/32' } },
    { id: 'rdap', kind: 'registry', status: 'ok', data: { prefix: '1.1.1.0/24', country: 'AU', org: 'Wrong registry' } }
  ], '2606:4700:4700::1111');
  assert.match(value(html, 'IP 地址'), /^2606:4700:4700::1111 IPv6/);
  assert.equal(value(html, '登记资料'), '未知');
  assert.match(value(html, 'IP 范围'), /2606:4700::\/32/);
  assert.doesNotMatch(html, /scamalytics|1\.1\.1\.0\/24|Wrong registry/i);
});
test('住宅和优秀绿标分开判断，资料不足、低于门槛或风险命中时不标优秀',()=>{
  const clean={proxy:false,vpn:false,tor:false,hosting:false,mobile:false};
  const home=[
    geo('ipquery',{asn:'7018',org:'AT&T',country:'US',flags:clean,risk:0}),
    geo('ipinfo',{asn:'7018',org:'AT&T',country:'US'}),
    {id:'ripe',kind:'asn',status:'ok',data:{asn:'7018',prefix:'1.1.1.0/24'}},
    {id:'rdap',kind:'registry',status:'ok',data:{org:'AT&T',country:'US',registered:'2001-01-01',prefix:'1.1.1.0/24'}},
    {id:'dns',kind:'ptr',status:'ok',data:{ptr:'cpe-12.example.org'}}
  ];
  const labels=rows=>cell(render(rows),'IP 类型');
  assert.match(labels(home),/pr-good">住宅 IP/);
  assert.match(labels(home),/pr-good">纯度优秀/);
  assert.doesNotMatch(labels(home.slice(0,3)),/pr-good/);
  const incomplete=structuredClone(home);
  delete incomplete[3].data.registered;
  assert.match(labels(incomplete),/pr-good">住宅 IP/);
  assert.doesNotMatch(labels(incomplete),/纯度优秀/);
  assert.equal(IPReport.analyze(home,{dnsbl:{hits:['sample']}}).rating.excellent,false);
  const risk=structuredClone(home);
  risk[0].data.risk=26;
  assert.equal(IPReport.analyze(risk).rating.score,85);
  assert.doesNotMatch(labels(risk),/pr-good/);
  const isp=structuredClone(home);
  isp.at(-1).data.ptr='network.example.org';
  assert.doesNotMatch(labels(isp),/住宅 IP/);
  assert.match(labels(isp),/pr-good">纯度优秀/);
  const atLimit=structuredClone(home);
  atLimit[2].data.prefix='1.1.1.1/32';
  atLimit[4]={id:'dns',kind:'ptr',status:'empty',data:{}};
  assert.equal(IPReport.analyze(atLimit).rating.score,85);
  assert.match(labels(atLimit),/pr-good">纯度优秀/);
  atLimit[0].data.region='CA';atLimit[1].data.region='NV';
  assert.ok(IPReport.analyze(atLimit).rating.score<85);
  assert.doesNotMatch(labels(atLimit),/纯度优秀/);
});
test('人机流量使用公告 ASN 和官方图表，不向图表传入目标 IP 或本机环境',()=>{
  const rows=[geo('ipquery',{asn:'13335'}),{id:'ripe',kind:'asn',status:'ok',data:{asn:'15169'}}];
  const report={ip,rows},a=IPReport.analyze(rows);
  assert.ok(a.asCompare.conflict);
  const src=IPProfile.traffic(report,a);
  assert.match(src,/Cloudflare Radar/);
  assert.match(src,/https:\/\/radar\.cloudflare\.com\/embed\/BotHumanXY\?theme=light&amp;location=as15169&amp;ref=%2Ftraffic%2Fas15169"/);
  assert.match(src,/referrerpolicy="no-referrer"/);
  assert.match(src,/loading="lazy"/);
  assert.match(src,/traffic\/as15169#bot-vs-human/);
  assert.ok(!src.includes(ip)&&!src.includes('13335'));
  assert.match(IPProfile.traffic(report,a,'dark'),/theme=dark/);
  assert.match(cell(render(rows),'人机流量比'),/data-radar/);
  assert.equal(IPProfile.traffic({...report,demo:true},a),'');
  for(const asn of ['AS0','AS23456','AS65535','AS4200000001','ASxyz','AS123&foo=1'])
    assert.equal(IPProfile.traffic(report,{...a,asn}),'');
});
test('缺少可用 ASN 或多源有分歧且无公告时不展示错误流量数据',()=>{
  const rows=[geo('ipquery',{asn:'13335'}),geo('ipwho',{asn:'15169'}),geo('ipinfo',{asn:'13335'})];
  assert.equal(IPProfile.traffic({ip,rows},IPReport.analyze(rows)),'');
  assert.doesNotMatch(cell(render(rows),'人机流量比'),/data-radar/);
  assert.doesNotMatch(cell(render([]),'人机流量比'),/data-radar/);
  const v6={ip:'2606:4700:4700::1111',rows:[rows[0]]};
  assert.match(IPProfile.traffic(v6,IPReport.analyze(v6.rows)),/location=as13335/);
});
