// Single user-initiated observation, as documented at https://upset.dev/edns
(() => {
  'use strict';
  const endpoint = 'https://edns.upset.dev/';
  const sampleURL = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.edns\.upset\.dev\/$/;
  const cancelled = () => new DOMException('已停止 DNS 检测', 'AbortError');
  const error = (message, ip = '') => ({ status: 'error', ip, country: '', org: '', message });
  const publicAddress = raw => {
    const item = typeof raw === 'string' && raw === raw.trim() && IPAddress.parse(raw);
    return item?.public ? item.ip : '';
  };
  function region(raw) {
    const code = typeof raw === 'string' && /^[a-z]{2}$/i.test(raw) ? raw.toUpperCase() : '';
    return ['ZZ', 'XX', 'AA', 'EU', 'AP', 'UN'].includes(code) ? '' : code;
  }
  function provider(raw) {
    if (typeof raw !== 'string') return '';
    const value = raw.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 160);
    return /^(?:null|nil|unknown|n\/a|-)$/i.test(value) ? '' : value;
  }

  // Share cancellation and privacy settings. Only the observation may redirect.
  async function request(url, signal, ip, parse) {
    if (signal?.aborted) throw cancelled();
    const name = ip ? '解析器定位' : 'DNS 检测';
    const controller = new AbortController();
    const stop = () => controller.abort();
    const stopped = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(cancelled()), { once: true });
    });
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, 9000);
    try {
      const response = await Promise.race([stopped, fetch(url, {
        signal: controller.signal, mode: 'cors', redirect: ip ? 'error' : 'follow',
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/json' }
      })]);
      if (response.status === 429) return error(name + '服务请求受限，请稍后重试。', ip);
      const validURL = ip ? !response.redirected && response.url === url :
        response.redirected && sampleURL.test(response.url);
      if (response.status !== 200 || !validURL ||
          !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
        return error('未取得有效的' + name + '响应。', ip);
      }
      const data = await Promise.race([stopped, response.json()]);
      if (signal?.aborted) throw cancelled();
      return parse(data);
    } catch {
      if (signal?.aborted) throw cancelled();
      return error(name + (controller.signal.aborted ? '超时，请稍后重试。' : '未完成，请检查网络或稍后重试。'), ip);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }
  function check({ signal } = {}) {
    // The service redirects to a fresh subdomain. Never retain edns.ip (a client subnet).
    return request(endpoint, signal, '', data => {
      const ip = publicAddress(data?.dns?.ip);
      if (!ip || data.error) return error('未观测到有效的 DNS 解析器公网出口。');
      return {
        status: 'ok', ip, country: '', org: '',
        message: '仅显示本次查询中权威 DNS 看到的一个递归解析器出口，无法据此判断 DNS 泄漏。'
      };
    });
  }

  // Only invoked after a separate explicit action, never as part of check().
  async function locate(raw, { signal } = {}) {
    if (signal?.aborted) throw cancelled();
    const ip = publicAddress(raw);
    if (!ip) return error('缺少有效的解析器公网地址。');
    return request('https://api.ipquery.io/' + ip, signal, ip, data => {
      if (publicAddress(data?.ip) !== ip || data.error || data.success === false)
        return error('IPQuery 返回的解析器地址缺失或与本次查询不符。', ip);
      const country = region(data.location?.country_code);
      const org = provider(data.isp?.isp) || provider(data.isp?.org);
      if (!country && !org) return error('IPQuery 没有可用的解析器归属资料。', ip);
      return {
        status: 'ok', ip, country, org,
        message: 'IPQuery 的定位可能受公共 DNS 多地部署影响，地区差异无法单独证明 DNS 泄漏。'
      };
    });
  }

  function compare(result, referenceCountry) {
    const country = result?.status === 'ok' && region(result.country);
    const reference = region(referenceCountry);
    if (!country || !reference) return { label: '国家或地区未判定', tone: '' };
    return country === reference ? { label: '国家或地区一致', tone: 'ok' }
      : { label: '国家或地区有差异', tone: 'alert' };
  }
  globalThis.IPResolver = Object.freeze({ check, locate, compare });
})();
