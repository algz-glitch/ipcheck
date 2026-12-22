import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isIP } from 'node:net';

// Standalone browser mocks. No network, machine locale, local clock or actual IP is used.
const script = readFileSync(new URL('../src/checks.js', import.meta.url), 'utf8');
class FixedDate extends Date {
  constructor(...args) { super(...(args.length ? args : [Date.UTC(2025, 0, 15, 12)])); }
}
function load(mocks = {}) {
  const env = {
    AbortController, DOMException, Date: FixedDate,
    IPAddress: { parse(ip) { return isIP(ip) ? { ip, version: isIP(ip), public: true } : null; } },
    ...mocks
  };
  runInNewContext(script, env);
  return env.IPChecks;
}
const { services, availability, routeSummary, compareSTUN, environment } = load();
const flat = value => JSON.parse(JSON.stringify(value));
const policy = (name, country) => flat(availability(services.find(s => s.name === name), country));
const summary = rows => flat(routeSummary(rows));
const compare = (ips, rows) => flat(compareSTUN({ ips }, rows));
const v4 = '8.8.8.8', v6 = '2606:4700:4700::1111';
const row = (id, ip, status = 'ok') => ({ id, status, ip, version: isIP(ip) });
const geo = (country, timezone, status = 'ok') => ({ kind: 'geo', status, data: { country, timezone } });

test('地区矩阵将明确支持与未列入限制区分开，保留官方说明链接', () => {
  assert.deepEqual(services.map(s => s.name).sort().join('|'),
    ['ChatGPT', 'Claude', 'Gemini', 'Netflix', 'Spotify', 'YouTube Premium'].sort().join('|'));
  for (const service of services) {
    assert.equal(new URL(service.help).protocol, 'https:');
    assert.equal(new URL(service.url).protocol, 'https:');
    for (const code of ['US', 'JP', 'TW', 'SG', 'DE']) {
      const expected = service.name === 'Netflix' ? ['未列为受限', 'accent'] : ['列为支持', 'ok'];
      assert.deepEqual(policy(service.name, code), expected, service.name + ' ' + code);
    }
  }
});

test('英国和法国的标准地区码 GB、FR 可以匹配支持名单', () => {
  for (const code of ['GB', 'FR']) {
    for (const name of ['ChatGPT', 'Claude', 'Gemini', 'YouTube Premium', 'Spotify']) {
      assert.deepEqual(policy(name, code), ['列为支持', 'ok'], name + ' ' + code);
    }
  }
});

test('受限、特殊版本、暂停供应、部分地区例外分开显示', () => {
  for (const code of ['CN', 'KP', 'RU', 'SY']) {
    assert.deepEqual(policy('Netflix', code), ['地区受限', 'alert']);
  }
  for (const name of ['ChatGPT', 'Claude', 'Netflix']) {
    assert.deepEqual(policy(name, 'UA'), ['部分地区除外', 'alert']);
  }
  assert.deepEqual(policy('ChatGPT', 'CN'), ['未列为支持', 'alert']);
  assert.deepEqual(policy('Claude', 'HK'), ['未列为支持', 'alert']);
  assert.deepEqual(policy('Gemini', 'CN'), ['仅 Workspace', 'alert']);
  assert.deepEqual(policy('YouTube Premium', 'RU'), ['暂停供应', 'alert']);
  assert.deepEqual(policy('YouTube Premium', 'KR'), ['仅付费会员', 'alert']);
});

test('缺失、非地区标记或无效代码都不能按已支持处理', () => {
  for (const service of services) {
    for (const code of [null, undefined, '', 'ZZ', 'XX', 'EU', 'UN', 'AQ', 'USA', '1A']) {
      assert.deepEqual(policy(service.name, code), ['地区未知', ''], service.name + ' ' + code);
    }
  }
});

test('页面响应和地区支持互相独立，隔离请求凭证、来源和缓存', async () => {
  for (const [response, expected] of [
    [{ type: 'opaque', status: 0, ok: false }, '收到响应'],
    [{ type: 'basic', status: 200, ok: true }, '页面可达'],
    [{ type: 'basic', status: 403, ok: false }, 'HTTP 403'],
    [null, '未能连接']
  ]) {
    let request, cleared = false;
    const { reach } = load({
      fetch: async (url, options) => {
        request = { url, options };
        if (!response) throw Error('offline');
        return response;
      },
      setTimeout: () => 42,
      clearTimeout(id) { cleared = id === 42; }
    });
    const service = services.find(s => s.name === 'Netflix');
    assert.equal(await reach(service, new AbortController().signal), expected);
    assert.equal(request.url, service.url);
    assert.equal(request.options.method, 'HEAD');
    assert.equal(request.options.mode, 'no-cors');
    assert.equal(request.options.credentials, 'omit');
    assert.equal(request.options.referrerPolicy, 'no-referrer');
    assert.equal(request.options.cache, 'no-store');
    assert.equal(cleared, true);
    assert.deepEqual(policy('Netflix', 'CN'), ['地区受限', 'alert']);
  }
});

test('页面检测区分超时和主动中止，均释放定时器', async () => {
  for (const userAbort of [true, false]) {
    let expire, timer = false, requests = 0;
    const { reach } = load({
      setTimeout(fn) { timer = true; expire = fn; return 1; },
      clearTimeout() { timer = false; },
      fetch(url, { signal }) {
        requests++;
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      }
    });
    const controller = new AbortController();
    const result = reach(services[0], controller.signal);
    if (userAbort) {
      controller.abort();
      await assert.rejects(result, { name: 'AbortError' });
      await assert.rejects(reach(services[0], controller.signal), { name: 'AbortError' });
    } else {
      expire();
      assert.equal(await result, '请求超时');
    }
    assert.equal(timer, false);
    assert.equal(requests, 1);
  }
});

test('分流比较排除失败、无地址和跨协议，ipify 多个域名只算一个来源', () => {
  const absent = ['没有取得公网地址', 'alert'];
  const insufficient = ['独立来源不足，暂不能对比', ''];
  assert.deepEqual(summary([]), absent);
  assert.deepEqual(summary([row('ipify4', v4, 'timeout'), row('ipquery', '')]), absent);
  assert.deepEqual(summary([row('ipify4', v4), row('ipquery', v6)]), insufficient);
  assert.deepEqual(summary([row('ipify4', v4), row('ipify64', v4)]), insufficient);
  assert.deepEqual(summary([row('ipify6', v6), row('ipify64', v6), row('ipquery', v6, 'limited')]), insufficient);
});

test('同协议两家来源可以一致，任一协议存在不同地址时优先标记分流', () => {
  const same = ['可比的同协议出口一致', 'ok'];
  const split = ['同一协议出现不同出口', 'alert'];
  const dual = [row('ipify4', v4), row('ipquery', v4), row('ipify6', v6)];
  assert.deepEqual(summary(dual), same);
  assert.deepEqual(summary([...dual, row('ipify64', '1.1.1.1', 'error')]), same);
  assert.deepEqual(summary([row('ipify6', v6), row('ipquery', v6)]), same);
  assert.deepEqual(summary([...dual, row('ipify64', '2606:4700:4700::1001')]), split);
  assert.deepEqual(summary([row('ipify4', v4), row('ipify64', '1.1.1.1')]), split);
});

test('STUN 缺少地址或缺少同协议 HTTP 依据时保留未知', () => {
  const unknown = ['缺少同协议的 HTTP 出口，无法完整对比', ''];
  assert.deepEqual(compare([], [row('ipify4', v4)]), ['未取得公网候选，无法判断', '']);
  assert.deepEqual(compare([v4], []), unknown);
  assert.deepEqual(compare([v6], [row('ipify4', v4)]), unknown);
  assert.deepEqual(compare([v4], [row('ipify6', v6), row('ipify4', v4, 'error')]), unknown);
  assert.deepEqual(compare([v4, v6], [row('ipify4', v4)]), unknown);
});

test('STUN 同协议可匹配任一已知出口，不同公网候选优先于不完整结果', () => {
  const same = ['已返回的公网候选与已知出口相符', 'ok'];
  const different = ['发现不同的公网地址，可能有泄漏或分流', 'alert'];
  const known = [row('ipify4', v4), row('ipquery', '1.1.1.1'), row('ipify6', v6)];
  assert.deepEqual(compare(['1.1.1.1'], known), same);
  assert.deepEqual(compare([v4, v6], known), same);
  assert.deepEqual(compare([v4, '2606:4700:4700::1001'], known), different);
  assert.deepEqual(compare([v6, '8.8.4.4'], [row('ipify4', v4)]), different);
  assert.deepEqual(compare(['8.8.4.4'], [...known, row('other', '8.8.4.4', 'timeout')]), different);
});

test('环境比较仅使用成功的定位来源，国家需多源一致，兼容带文字体系的语言标签', () => {
  const rows = [
    geo('TW', 'Asia/Taipei'), geo('TW', 'Asia/Taipei'), geo('JP', 'Asia/Tokyo', 'error'),
    { kind: 'rdap', status: 'ok', data: { country: 'US', timezone: 'America/New_York' } },
    { kind: 'geo', status: 'ok', data: null }
  ];
  assert.deepEqual(flat(environment(rows, 'Asia/Taipei', 'zh-Hant-TW')), {
    country: 'TW', zones: ['Asia/Taipei'], clock: '时区相符', locale: '地区标签相符', tag: 'TW', countries: ['TW']
  });
  assert.equal(environment(rows, 'Asia/Taipei', 'en-US').locale, '地区标签不同');
  assert.equal(environment(rows, 'Asia/Taipei', 'zh').locale, '语言未指定地区');
  assert.equal(environment(rows, 'Asia/Taipei', 'invalid_locale').locale, '语言未指定地区');
});

test('季度时差相同、仅冬季相同、时区来源有分歧及无效时区分开处理', () => {
  const arizona = [geo('US', 'America/Phoenix'), geo('US', 'America/Phoenix')];
  assert.equal(environment(arizona, 'America/Denver', 'en-US').clock, '时区偏移不同');
  assert.equal(environment([geo('JP', 'Asia/Tokyo')], 'Asia/Seoul', 'ko-KR').clock, '季度时差一致');
  assert.equal(environment([...arizona, geo('US', 'America/Denver')], 'America/Phoenix', 'en-US').clock,
    '时区来源有分歧');
  assert.equal(environment(arizona, 'Bad/Zone', 'en-US').clock, '时区无法比较');
  assert.equal(environment([geo('US', 'Bad/Zone')], 'UTC', 'en-US').clock, '时区无法比较');
});

test('定位缺失、单一来源、国家分歧与本机时区缺失时不补造一致结论', () => {
  assert.deepEqual(flat(environment([], undefined, undefined)), {
    country: '', zones: [], clock: '没有可用时区', locale: '语言未指定地区', tag: '', countries: []
  });
  const one = environment([geo('US', 'UTC')], undefined, 'en-US');
  assert.equal(one.country, '');
  assert.equal(one.locale, '定位证据不足');
  assert.equal(one.clock, '没有可用时区');
  const split = environment([geo('US', ''), geo('JP', ''), geo('US', '')], 'UTC', 'en-US');
  assert.equal(split.country, '');
  assert.deepEqual([...split.countries], ['US', 'JP']);
  assert.equal(split.locale, '定位证据不足');
  assert.equal(split.clock, '没有可用时区');
});
