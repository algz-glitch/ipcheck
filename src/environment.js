// Read the browser's public settings only on demand. Never open a database,
// inspect stored values, request permissions, or persist a device identifier.
(() => {
  'use strict';

  const unknown = '未知';
  const read = fn => { try { return fn(); } catch { return undefined; } };
  const get = (obj, key) => read(() => obj?.[key]);
  const text = v => typeof v === 'string' ? v.trim().slice(0, 1024) : '';
  const yesNo = (v, yes = '是', no = '否') => v === true ? yes : v === false ? no : unknown;
  const numeric = (value, suffix = '', allowZero = false) =>
    Number.isFinite(value) && (value > 0 || (allowZero && value === 0)) ? value + suffix : unknown;
  function size(obj, width, height) {
    const x = get(obj, width), y = get(obj, height);
    return Number.isFinite(x) && x > 0 && Number.isFinite(y) && y > 0
      ? Math.round(x) + ' × ' + Math.round(y) + ' CSS px' : unknown;
  }
  function feature(obj, key) {
    if (!obj) return unknown;
    try {
      if (!(key in obj)) return '未提供';
      return obj[key] == null ? '未提供' : '接口可见';
    } catch { return '访问受限'; }
  }
  function platform(value) {
    // These labels describe broad OS families. Legacy navigator.platform
    // often reports Linux on Android/ChromeOS and MacIntel on iPad.
    if (/\bAndroid\b/i.test(value)) return 'Android';
    if (/\b(?:iPhone|iPad|iPod|iOS|iPadOS)\b/i.test(value)) return 'iOS';
    if (/\b(?:CrOS|Chrome OS|ChromeOS)\b/i.test(value)) return 'ChromeOS';
    if (/\b(?:Windows|Win32|Win64)\b/i.test(value)) return 'Windows';
    if (/\b(?:Macintosh|Mac OS X|macOS|MacIntel)\b/i.test(value)) return 'macOS';
    if (/\bLinux\b/i.test(value)) return 'Linux';
    return '';
  }
  const browsers = [
    ['Edge', /\b(?:EdgA?|EdgiOS|Edge)\/(\d+)/i, 'Microsoft Edge'],
    ['Opera', /\bOPR\/(\d+)/i, 'Opera'],
    ['Samsung Internet', /\bSamsungBrowser\/(\d+)/i, 'Samsung Internet'],
    ['Firefox', /\b(?:Firefox|FxiOS)\/(\d+)/i, 'Firefox'],
    ['Chrome', /\b(?:Chrome|CriOS)\/(\d+)/i, 'Google Chrome'],
    ['Safari', /\bVersion\/(\d+)(?:\.\d+)*.*\bSafari\//i, 'Safari']
  ];
  function browser(ua) {
    for (const [name, pattern, brand] of browsers) {
      const version = pattern.exec(ua)?.[1];
      if (version) return { name, brand, version };
    }
    return null;
  }
  function locale(tag) {
    if (!tag) return null;
    return read(() => new Intl.Locale(tag)) || null;
  }
  function localeCheck(a, b) {
    const x = locale(a), y = locale(b);
    if (!x || !y) return ['unknown', '未取得两份有效语言标签。'];
    const description = x.baseName + ' 与 ' + y.baseName;
    if (x.baseName === y.baseName) return ['pass', description + ' 相符。'];
    if (x.language !== y.language || (x.region && y.region && x.region !== y.region) ||
        (x.script && y.script && x.script !== y.script)) {
      return ['diff', description + ' 不同，语言偏好与区域设置可分别指定。'];
    }
    return ['unknown', description + ' 的标注精度不同。'];
  }
  function utcOffset(minutes) {
    if (!Number.isInteger(minutes) || Math.abs(minutes) > 14 * 60) return '';
    const n = Math.abs(minutes);
    return 'UTC' + (minutes < 0 ? '−' : '+') +
      String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  }
  function zoneOffset(zone, date) {
    if (!zone) return '';
    // Use the very same instant across the two APIs, including DST transitions.
    return read(() => {
      const fmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: zone, calendar: 'gregory', numberingSystem: 'latn', hourCycle: 'h23',
        year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });
      const p = Object.fromEntries(fmt.formatToParts(date).map(part => [part.type, part.value]));
      const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
      return utcOffset(wall / 60000 - Math.floor(date.getTime() / 60000));
    }) || '';
  }

  async function collect() {
    const groups = [], checks = [];
    const group = title => {
      const rows = [];
      groups.push({ title, rows });
      return (label, value, detail) => rows.push({ label, value: value || unknown, ...(detail ? { detail } : {}) });
    };
    const check = (label, status, detail) => checks.push({ label, status, detail });
    const compare = (label, a, b, fallback, diff) => {
      if (!a || !b) check(label, 'unknown', fallback);
      else if (a === b) check(label, 'pass', '两项均为 ' + a + '。');
      else check(label, 'diff', a + ' 与 ' + b + ' 不同。' + (diff || ''));
    };
    const root = globalThis, nav = get(root, 'navigator'), hints = get(nav, 'userAgentData');
    const ua = text(get(nav, 'userAgent')), product = browser(ua);
    const os = platform(ua), hinted = text(get(hints, 'platform')), mobile = get(hints, 'mobile');
    const brands = read(() => Array.from(get(hints, 'brands') || [], item => ({
      name: text(get(item, 'brand')), version: text(get(item, 'version')).match(/^\d+/)?.[0] || ''
    })).filter(item => item.name)) || [];
    const browserInfo = group('浏览器身份');
    browserInfo('浏览器', product ? product.name + ' ' + product.version : '', '按 UA 中的产品标记推断，仅显示主版本。');
    browserInfo('系统平台', os, '来自 User-Agent');
    browserInfo('传统平台标记', text(get(nav, 'platform')), '兼容性标记，可能与实际系统不同。');
    browserInfo('品牌与版本', brands.map(b => [b.name, b.version].filter(Boolean).join(' ')).join(' · '),
      '低熵 Client Hints，可包含兼容性占位品牌。');
    browserInfo('平台提示', hinted, 'Client Hints');
    browserInfo('移动端提示', yesNo(mobile), '仅表示浏览器声明的移动体验。');
    browserInfo('User-Agent', ua);
    const hintOS = platform(hinted);
    const mixedApple = (os === 'macOS' && hintOS === 'iOS') || (os === 'iOS' && hintOS === 'macOS');
    compare('系统平台', os, mixedApple ? '' : hintOS, '缺少可直接比较的 UA 与平台提示，或受桌面模式影响。');
    // Match the specific product, never a Chromium engine or a placeholder brand.
    const versions = new Set(brands.filter(b => b.name === product?.brand && b.version).map(b => b.version));
    compare('浏览器主版本', product?.version, versions.size === 1 ? [...versions][0] : '',
      '缺少与 UA 同一产品的唯一主版本提示。');
    const uaMobile = /\b(?:iPhone|iPod|Mobile)\b/i.test(ua) && !/\biPad\b/i.test(ua);
    const uaDesktop = ['Windows', 'Linux', 'macOS', 'ChromeOS'].includes(os);
    const mobileLabel = v => yesNo(v, '移动模式', '桌面模式');
    compare('移动提示', !mixedApple && (uaMobile || uaDesktop) ? mobileLabel(uaMobile) : '',
      typeof mobile === 'boolean' ? mobileLabel(mobile) : '', '缺少明确提示，平板或桌面模式不作推断。',
      '浏览器可单独请求桌面版网页。');

    const local = group('语言与时区');
    const lang = text(get(nav, 'language'));
    const languages = read(() => Array.from(get(nav, 'languages') || [], text).filter(Boolean)) || [];
    const fmt = read(() => new Intl.DateTimeFormat().resolvedOptions()) || {};
    const zone = text(fmt.timeZone), formatLocale = text(fmt.locale);
    const now = new Date();
    const offset = read(() => utcOffset(-now.getTimezoneOffset()));
    const zoneTime = zoneOffset(zone, now);
    local('首选语言', lang);
    local('语言顺序', languages.join(' · '));
    local('日期与时间格式', formatLocale, [fmt.calendar, fmt.numberingSystem].filter(Boolean).join(' · '));
    local('时区', zone, '浏览器报告的时区，与设备物理位置无必然联系。');
    local('当前 UTC 偏移', offset, zoneTime ? '时区规则换算为 ' + zoneTime : '缺少可用的时区规则。');
    check('首选语言', ...localeCheck(lang, languages[0]));
    check('区域格式', ...localeCheck(lang, formatLocale));
    compare('时区偏移', offset, zoneTime, '无法取得可比较的系统偏移和时区规则。');

    const screen = get(root, 'screen'), display = group('显示与设备');
    display('屏幕尺寸', size(screen, 'width', 'height'));
    display('可用屏幕', size(screen, 'availWidth', 'availHeight'), '可能扣除任务栏或系统保留区域。');
    display('布局视口', size(root, 'innerWidth', 'innerHeight'));
    display('可视视口', size(get(root, 'visualViewport'), 'width', 'height'), '页面缩放和软键盘可能改变可视范围。');
    display('设备像素比', numeric(get(root, 'devicePixelRatio'), '×'), '表示每个 CSS 像素对应的设备像素比例。');
    display('屏幕方向', text(get(get(screen, 'orientation'), 'type')));
    display('颜色深度', numeric(get(screen, 'colorDepth'), ' bit'));
    display('最大触控点数', numeric(get(nav, 'maxTouchPoints'), ' 点', true));
    display('逻辑处理器', numeric(get(nav, 'hardwareConcurrency'), ' 个'), '浏览器向网页公开的并发能力。');
    display('设备内存', numeric(get(nav, 'deviceMemory'), ' GiB'), '浏览器给出的粗略分档。');

    const privacy = group('隐私与存储');
    const dnt = get(nav, 'doNotTrack') ?? get(root, 'doNotTrack');
    privacy('Cookie', yesNo(get(nav, 'cookieEnabled'), '浏览器声明可用', '浏览器声明不可用'), '未试写 Cookie，实际规则可因站点而异。');
    privacy('DNT', dnt === '1' || dnt === 'yes' ? '请求不跟踪' : dnt === '0' ? '未请求' : '未声明',
      'Do Not Track 偏好，不代表网站实际处理方式。');
    privacy('GPC', yesNo(get(nav, 'globalPrivacyControl'), '已声明', '未声明'), 'Global Privacy Control 隐私偏好。');
    privacy('本地存储', feature(root, 'localStorage'), '仅检查接口可见性，不读取或写入内容。');
    privacy('会话存储', feature(root, 'sessionStorage'));
    privacy('IndexedDB', feature(root, 'indexedDB'), '未打开数据库。');
    privacy('Cache API', feature(root, 'caches'), '未访问任何缓存条目。');

    const support = group('现代 API');
    support('安全上下文', yesNo(get(root, 'isSecureContext')), '部分功能仅在安全上下文开放。');
    support('跨源隔离', yesNo(get(root, 'crossOriginIsolated')));
    for (const [name, obj, key] of [
      ['Service Worker', nav, 'serviceWorker'], ['Web Workers', root, 'Worker'],
      ['WebAssembly', root, 'WebAssembly'], ['Web Crypto', get(root, 'crypto'), 'subtle'],
      ['Fetch', root, 'fetch'], ['流式读取', root, 'ReadableStream'],
      ['请求取消', root, 'AbortController'], ['异步剪贴板', nav, 'clipboard']
    ]) support(name, feature(obj, key));
    return { groups, checks };
  }
  globalThis.IPEnvironment = Object.freeze({ collect });
})();
