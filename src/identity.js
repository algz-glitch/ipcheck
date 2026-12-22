(() => {
  'use strict';

  // Read only a single report. A registration country is never a location vote.
  const codes = new Set(('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
    'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP ' +
    'KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
    'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
    'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW').split(' '));
  const clean = v => typeof v === 'string' ? v.trim() : '';
  const unique = items => [...new Set(items.filter(Boolean))];
  const country = value => {
    const code = clean(value).toUpperCase();
    return codes.has(code) ? code : '';
  };
  const regions = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames('zh-CN', { type: 'region' }) : null;
  function region(code) {
    const name = code && regions?.of(code);
    return name && name !== code ? name + ' · ' + code : code;
  }
  function zone(value) {
    if (!/^(?:UTC|GMT|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(clean(value))) return '';
    try { return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone; }
    catch { return ''; }
  }

  // The shared parser expands IPv4-mapped addresses to IPv4. Use integer
  // arithmetic throughout so large IPv6 networks never lose precision.
  function address(raw) {
    const item = IPAddress.parse(raw);
    if (!item) return null;
    if (item.version === 4) {
      const number = item.ip.split('.').reduce((n, octet) => n * 256n + BigInt(octet), 0n);
      return { ip: item.ip, number, bits: 32 };
    }
    const [a, b] = item.ip.split('::');
    const left = a ? a.split(':') : [], right = b ? b.split(':') : [];
    const full = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
    return { ip: item.ip, number: BigInt('0x' + full.map(s => s.padStart(4, '0')).join('')), bits: 128 };
  }
  function prefixFor(raw, target) {
    const match = /^([a-f0-9:.]+)\/(0|[1-9]\d{0,2})$/i.exec(clean(raw));
    if (!match || !target) return null;
    const net = address(match[1]), length = +match[2];
    if (!net || net.bits !== target.bits || length > net.bits || (net.bits === 32 && match[1].includes(':'))) return null;
    const count = 1n << BigInt(net.bits - length);
    if (net.number % count || target.number < net.number || target.number >= net.number + count) return null;
    return { text: net.ip + '/' + length, count, length };
  }
  function registration(raw, target) {
    if (!raw || !target) return null;
    const range = raw.split(/\s*[–—-]\s*/);
    if (range.length === 2) {
      const start = address(range[0]), end = address(range[1]);
      if (start?.bits === target.bits && end?.bits === target.bits &&
          start.number <= target.number && target.number <= end.number) {
        return { text: start.ip + ' – ' + end.ip, count: end.number - start.number + 1n };
      }
      return null;
    }
    return raw.split(/[,，]/).map(p => prefixFor(p, target)).filter(Boolean).sort((a, b) => b.length - a.length)[0];
  }
  function years(date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
    const stamp = new Date(date + 'T00:00:00Z'), now = new Date();
    if (!Number.isFinite(stamp.getTime()) || stamp.toISOString().slice(0, 10) !== date || stamp > now) return '';
    const n = now.getUTCFullYear() - stamp.getUTCFullYear() - Number(now.toISOString().slice(5, 10) < date.slice(5));
    return n ? '已满 ' + n + ' 年' : '未满 1 年';
  }

  function describe(report) {
    const target = address(report?.ip);
    const rows = Array.isArray(report?.rows) ? report.rows.filter(row => row?.status === 'ok' && row.data &&
      typeof row.data === 'object' && (!row.data.ip || IPAddress.parse(row.data.ip)?.ip === target?.ip)) : [];
    const geo = rows.filter(r => r.kind === 'geo' && r.id);
    const get = id => rows.find(r => r.id === id)?.data || {};
    const reg = get('rdap'), route = get('ripe');
    const allocation = registration(clean(reg.prefix), target);
    const mismatch = !!reg.prefix && !allocation;
    const announce = prefixFor(route.prefix, target);
    const badRoute = !!route.prefix && !announce;
    const analysis = IPReport.analyze(rows);
    const countries = unique(geo.map(r => country(r.data.country)));
    const voters = new Set(geo.filter(r => country(r.data.country)).map(r => r.id));
    const cc = country(reg.country);
    const conflict = countries.length > 1 || analysis.geo.conflict;
    const location = !conflict && voters.size >= 2 ? countries[0] : '';
    const native = { value: '待确认', detail: '需至少两个独立定位来源一致，并取得 RDAP 登记地区。' };
    if (!target || mismatch) native.detail = '无法核实登记网段与该地址的对应关系。';
    else if (conflict) native.detail = '定位来源存在分歧，无法判断登记地和使用地是否一致。';
    else if (location && cc) {
      native.value = location === cc ? '原生特征' : '跨区广播特征';
      native.detail = '登记地 ' + cc + '，' + voters.size + ' 个定位来源指向 ' + location + '。仅为地区比对推断，不能确定实际广播位置。';
    }

    const asn = analysis.asCompare.conflict ? '' : analysis.asCompare.best;
    const related = geo.filter(r => asn && r.data.asn === asn);
    const orgs = unique(related.map(r => clean(r.data.org)));
    const carriers = unique(related.map(r => clean(r.data.isp)));
    const isp = { value: '待确认', detail: '接入运营商和登记名称需分别匹配运营商特征。' };
    const hosting = /托管网络|公共基础设施/.test(analysis.network) ||
      /\b(?:hosting|data ?cent(?:er|re)|vps|cloud|ipxo|ip lease)\b/i.test([reg.org, ...orgs, ...carriers].join(' '));
    if (!target || mismatch || badRoute || analysis.asCompare.conflict) {
      isp.detail = '地址段或 ASN 归属未能一致核实。';
    } else if (hosting) {
      isp.detail = '存在托管或公共网络特征，暂不判定为双 ISP。';
    } else if (asn && analysis.signals[0]?.match === true && analysis.signals[1]?.match === true) {
      isp.value = '双 ISP 特征';
      isp.detail = '接入网络和 RDAP 登记名称均匹配常见运营商，仅凭此项不能确定住宅属性。';
    }

    const facts = [];
    const fact = (label, value, detail) => facts.push({ label, value: value || '未知', detail });
    const block = (label, data, provider, failed) => fact(label, data?.text, data ?
      provider + ' · ' + data.count.toLocaleString('en-US') + ' 个地址' : failed ? '网段无效或与所查地址不符' : provider + ' 未提供可核验网段');
    const age = years(clean(reg.registered));
    const zones = unique(geo.map(r => zone(r.data.timezone)));
    const noPTR = report?.rows?.some?.(r => r?.id === 'dns' && r.status === 'empty');
    fact('使用地区', countries.map(region).join(' / '), conflict ? '定位来源有分歧' :
      voters.size ? voters.size + ' 个定位来源 · ' + analysis.area : '缺少有效定位记录');
    fact('登记地区', mismatch ? '' : region(cc), mismatch ? '登记网段无法核实' : 'RDAP 登记资料，不参与定位表决');
    fact('接入运营商', carriers.join(' / '), carriers.length ? '来源提供的 ISP 名称' : '未提供独立的 ISP 名称');
    fact('ASN 组织', orgs.join(' / '), analysis.asCompare.conflict ? 'ASN 来源有分歧' :
      asn ? 'AS' + asn + ' · 同一 ASN 下的组织记录' : '缺少可核实的 ASN');
    fact('登记主体', mismatch ? '' : clean(reg.org), (clean(reg.registry) || 'RDAP') + ' 网络名称，实际持有人可能不同');
    block('公告网段', announce, 'RIPEstat', badRoute);
    block('登记网段', allocation, 'RDAP', mismatch);
    fact('登记年限', mismatch ? '' : age, !mismatch && age ? reg.registered + ' · 网段登记日期，不代表个人使用年限' : '缺少有效登记日期');
    fact('反向域名', clean(get('dns').ptr) || (noPTR ? '无 PTR 记录' : ''), '反向 DNS 查询');
    fact('地区时区', zones.join(' / '), zones.length > 1 ? '定位库返回多个时区名称' : '来自 IP 定位库，未读取本机时区');
    return { native, isp, prefix: announce?.text || '', facts };
  }

  globalThis.IPIdentity = Object.freeze({ describe });
})();
