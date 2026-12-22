(() => {
  'use strict';

  // One explicit check, four independent HTTPS observations. No provider gets
  // an IP returned by another one. Family 0 lets the browser choose its route.
  const providers = Object.freeze([
    { id: 'ipify4', name: 'ipify IPv4', family: 4 },
    { id: 'ipify6', name: 'ipify IPv6', family: 6 },
    { id: 'ipify64', name: 'ipify 双栈', family: 0 },
    { id: 'ipquery', name: 'IPQuery 双栈', family: 0 }
  ].map(provider => Object.freeze(provider)));
  const endpoints = {
    ipify4: 'https://api.ipify.org?format=json',
    ipify6: 'https://api6.ipify.org?format=json',
    ipify64: 'https://api64.ipify.org?format=json',
    ipquery: 'https://api.ipquery.io/?format=json'
  };
  const cancelled = () => new DOMException('已停止检测', 'AbortError');

  async function observe(provider, signal) {
    const response = await fetch(endpoints[provider.id], {
      signal, headers: { Accept: 'application/json' },
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error'
    });
    if (response.status === 429) return { status: 'limited', message: '请求受限，请稍后重试' };
    if (!response.ok) return { status: 'error', message: '服务返回 HTTP ' + response.status };
    const payload = await response.json();
    const addr = !payload?.error && payload?.success !== false && globalThis.IPAddress.parse(payload?.ip);
    if (!addr?.public) return { status: 'error', message: '未返回有效的公网地址' };
    if (provider.family && provider.family !== addr.version) {
      return { status: 'error', message: '返回的地址与指定 IP 版本不符' };
    }
    return { status: 'ok', ip: addr.ip, version: addr.version };
  }

  async function check({ signal, onRow } = {}) {
    if (signal?.aborted) throw cancelled();
    const group = new AbortController();
    const start = performance.now();
    const stop = () => group.abort();
    const timer = setTimeout(stop, 7800);
    signal?.addEventListener('abort', stop, { once: true });
    // Also bound response parsing if a transport ignores its abort signal.
    const ended = new Promise(resolve => {
      group.signal.addEventListener('abort', () => resolve({ status: 'timeout', message: '等待超时' }), { once: true });
    });
    try {
      const rows = await Promise.all(providers.map(async provider => {
        const row = { ...provider, ip: '', version: 0, ms: 0, status: 'error', message: '' };
        try {
          Object.assign(row, await Promise.race([ended, observe(provider, group.signal)]));
        } catch {
          row.message = '未能取得结果，请检查网络或稍后重试';
        }
        if (signal?.aborted) throw cancelled();
        row.ms = Math.round(performance.now() - start);
        onRow?.(row);
        return row;
      }));
      if (signal?.aborted) throw cancelled();
      return rows;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      stop();
    }
  }

  // Lightweight homepage check. Resolve each family once. Unlike the optional
  // route comparison, no dual-stack request is needed when IPv4 is available.
  async function home({ signal, onFamily } = {}) {
    async function probe(id, budget) {
      if (signal?.aborted) throw cancelled();
      const controller = new AbortController();
      const stop = () => controller.abort();
      const limit = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(null), { once: true }));
      const timer = setTimeout(stop, budget);
      signal?.addEventListener('abort', stop, { once: true });
      try {
        const request = observe(providers.find(p => p.id === id), controller.signal);
        const result = await Promise.race([limit, request.catch(() => null)]);
        if (signal?.aborted) throw cancelled();
        return result?.status === 'ok' ? result : null;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        stop();
      }
    }
    const addresses = { 4: null, 6: null };
    const publish = (version, row) => {
      if (signal?.aborted) throw cancelled();
      addresses[version] = row?.version === version ? row.ip : null;
      onFamily?.(version, addresses[version]);
    };
    const primary = (async () => {
      const row = await probe('ipify4', 3200) || await probe('ipify64', 2200) || await probe('ipquery', 2200);
      publish(4, row);
      return row;
    })();
    const secondary = (async () => {
      const row = await probe('ipify6', 5500);
      publish(6, row || await primary);
    })();
    await Promise.all([primary, secondary]);
    if (signal?.aborted) throw cancelled();
    return addresses;
  }
  globalThis.IPEgress = Object.freeze({ providers, check, home });
})();
