import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const code = readFileSync(new URL('../src/environment.js', import.meta.url), 'utf8');
const setup = ({ zone = 'Asia/Kathmandu', offset = 345, language = 'zh-CN', date = '2025-07-15T22:45:00Z',
  globals = {}, nav = {} } = {}) => {
  class Clock extends Date {
    constructor() { super(date); }
    getTimezoneOffset() { return -offset; }
  }
  function DateTimeFormat(lang, options) {
    if (options) return new Intl.DateTimeFormat(lang, options);
    return { resolvedOptions: () => ({ timeZone: zone, locale: language }) };
  }
  const ctx = {
    Intl: { Locale: Intl.Locale, DateTimeFormat }, Date: Clock,
    navigator: nav, ...globals
  };
  runInNewContext(code, ctx);
  return ctx.IPEnvironment.collect;
};
const browser = () => ({
  userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0 Safari/537.36 Edg/131.0',
  userAgentData: { brands: [{ brand: 'Not;A=Brand', version: '99' }, { brand: 'Chromium', version: '130' },
    { brand: 'Microsoft Edge', version: '131' }], platform: 'Windows', mobile: false },
  platform: 'Win32', language: 'zh-CN', languages: ['zh-CN', 'en-US'],
  doNotTrack: '1', globalPrivacyControl: true, cookieEnabled: false,
  hardwareConcurrency: 8, deviceMemory: 4, maxTouchPoints: 0
});
const field = (result, label) => result.groups.flatMap(g => g.rows).find(r => r.label === label).value;
const check = (result, label) => result.checks.find(r => r.label === label).status;

test('五组展示信息完整，低熵主版本使用准确的产品品牌，时区计算跨日且支持非整点', async () => {
  const result = await setup({ nav: browser(), globals: {
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1040, colorDepth: 24 },
    innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1.25, visualViewport: { width: 920.4, height: 733.1 }
  } })();
  assert.equal(result.groups.length, 5);
  assert.equal(result.checks.length, 6);
  assert.ok(result.groups.every(g => g.title && g.rows.every(r => r.label && typeof r.value === 'string' && r.value)));
  assert.ok(result.checks.every(c => c.label && c.detail && c.status === 'pass'));
  assert.equal(field(result, '浏览器'), 'Edge 131');
  assert.equal(field(result, '当前 UTC 偏移'), 'UTC+05:45');
  assert.equal(field(result, '颜色深度'), '24 bit');
  assert.equal(field(result, '最大触控点数'), '0 点');
  assert.equal(field(result, '布局视口'), '1200 × 800 CSS px');
  assert.equal(field(result, '可视视口'), '920 × 733 CSS px');
  assert.equal(field(result, '设备像素比'), '1.25×');
  assert.equal(field(result, '逻辑处理器'), '8 个');
  assert.equal(field(result, '设备内存'), '4 GiB');
  assert.equal(field(result, 'Cookie'), '浏览器声明不可用');
  assert.equal(field(result, 'DNT'), '请求不跟踪');
  assert.equal(field(result, 'GPC'), '已声明');
});

test('两个明确值不一致才报告差异，语言与地区设置分开比较', async () => {
  const nav = browser();
  nav.userAgentData.mobile = true;
  nav.userAgentData.platform = 'Linux';
  nav.userAgentData.brands[2].version = '126';
  nav.languages = ['fr-FR'];
  const result = await setup({ nav, zone: 'UTC', offset: 60, language: 'zh-TW' })();
  assert.ok(result.checks.every(c => c.status === 'diff'));
});

test('缺失信息、受限属性和仅引擎品牌不会补造设备结论', async () => {
  const nav = browser();
  nav.userAgentData.brands.pop();
  nav.languages = ['zh'];
  const result = await setup({ nav, zone: 'Bad/Zone', language: 'not_a_locale' })();
  for (const name of ['首选语言', '区域格式', '时区偏移', '浏览器主版本']) {
    assert.equal(check(result, name), 'unknown');
  }
  const hidden = new Proxy({}, { get() { throw Error('unavailable'); } });
  const restricted = await setup({ nav: hidden, globals: { screen: hidden, Intl: undefined } })();
  assert.ok(restricted.checks.every(c => c.status === 'unknown'));
  assert.equal(field(restricted, '屏幕尺寸'), '未知');
  assert.equal(field(restricted, 'User-Agent'), '未知');
  assert.equal(field(restricted, 'GPC'), '未知');
});

test('平板兼容平台标记不判为不一致，夏令时使用同一瞬间', async () => {
  const nav = browser();
  nav.userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.1 Mobile/15E148 Safari/604.1';
  nav.userAgentData = { platform: 'iOS', mobile: false, brands: [] };
  const result = await setup({ nav, zone: 'America/New_York', offset: -240 })();
  assert.equal(check(result, '系统平台'), 'unknown');
  assert.equal(check(result, '移动提示'), 'unknown');
  assert.equal(check(result, '时区偏移'), 'pass');
  const winter = await setup({ nav, zone: 'America/New_York', offset: -300, date: '2025-01-01T02:30:00Z' })();
  assert.equal(check(winter, '时区偏移'), 'pass');
});

test('不触发存储内容、权限、高熵提示、网络或渲染接口，载入脚本时零读取', async () => {
  const attempts = [];
  const forbidden = name => { attempts.push(name); throw Error('unexpected call'); };
  const guarded = new Proxy({}, { get: (obj, key) => forbidden(key), set: (obj, key) => forbidden(key) });
  const nav = browser();
  for (const key of ['permissions', 'mediaDevices', 'geolocation', 'storage']) {
    Object.defineProperty(nav, key, { get: () => forbidden(key) });
  }
  Object.defineProperty(nav.userAgentData, 'getHighEntropyValues', { get: () => forbidden('high entropy') });
  nav.clipboard = nav.serviceWorker = guarded;
  let reads = 0;
  const collect = setup({ nav: new Proxy(nav, { get(obj, key) { reads++; return obj[key]; } }),
    globals: {
      localStorage: guarded, sessionStorage: guarded, indexedDB: guarded, document: guarded, caches: guarded,
      fetch: () => forbidden('network'), RTCPeerConnection: () => forbidden('WebRTC')
    } });
  assert.equal(reads, 0);
  const result = await collect();
  assert.ok(reads > 0);
  assert.deepEqual(attempts, []);
  for (const name of ['本地存储', '会话存储', 'IndexedDB', 'Cache API', 'Service Worker', '异步剪贴板']) {
    assert.equal(field(result, name), '接口可见');
  }
});
