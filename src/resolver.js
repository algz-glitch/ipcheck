// Single user-initiated observation, as documented at https://upset.dev/edns
(() => {
  'use strict';
  const endpoint = 'https://edns.upset.dev/';
  const sampleURL = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.edns\.upset\.dev\/$/;
  const cancelled = () => new DOMException('已停止 DNS 检测', 'AbortError');
  const error = message => ({ status: 'error', ip: '', country: '', org: '', message });

  async function check({ signal } = {}) {
    if (signal?.aborted) throw cancelled();
    const controller = new AbortController();
    const stop = () => controller.abort();
    const stopped = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(cancelled()), { once: true });
    });
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, 9000);
    try {
      // The service redirects to a fresh subdomain so cached answers cannot
      // replace this observation. Never load a user-supplied hostname.
      const response = await Promise.race([stopped, fetch(endpoint, {
        signal: controller.signal, mode: 'cors', redirect: 'follow',
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/json' }
      })]);
      if (response.status === 429) return error('DNS 检测服务请求受限，请稍后重试。');
      if (response.status !== 200 || !response.redirected || !sampleURL.test(response.url) ||
          !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
        return error('未取得有效的 DNS 检测响应。');
      }
      const data = await Promise.race([stopped, response.json()]);
      if (signal?.aborted) throw cancelled();
      // edns.ip is a client subnet. Do not display it, retain it or send it to a lookup service.
      const raw = data?.dns?.ip;
      const resolver = typeof raw === 'string' && raw === raw.trim() && IPAddress.parse(raw);
      if (!resolver?.public || data.error) return error('未观测到有效的 DNS 解析器公网出口。');
      return {
        status: 'ok', ip: resolver.ip, country: '', org: '',
        message: '仅显示本次查询中权威 DNS 看到的一个递归解析器出口，无法据此判断 DNS 泄漏。'
      };
    } catch {
      if (signal?.aborted) throw cancelled();
      return error(controller.signal.aborted ? 'DNS 检测超时，请稍后重试。' : 'DNS 检测未完成，请检查网络或稍后重试。');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }
  globalThis.IPResolver = Object.freeze({ check });
})();
