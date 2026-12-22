// RIPE RIS observations for one announced prefix. Loaded only on request.
(() => {
  'use strict';
  const endpoint = 'https://stat.ripe.net/data/routing-history/data.json';
  const note = '多个起源 ASN 可能同时公告，观测缺口不代表停用或归属变更。';
  const abort = () => new DOMException('已取消查询', 'AbortError');
  const day = seconds => new Date(seconds * 1000).toISOString().slice(0, 10);
  const fail = message => ({ status: 'error', message, entries: [], total: 0, asnCount: 0, truncated: false });

  // IPAddress.parse validates literals and normalises IPv4 and IPv6 before comparison.
  function bits(address) {
    if (address.version === 4) {
      return address.ip.split('.').map(o => Number(o).toString(2).padStart(8, '0')).join('');
    }
    const [left, right] = address.ip.split('::');
    const a = left ? left.split(':') : [], b = right ? right.split(':') : [];
    return [...a, ...Array(8 - a.length - b.length).fill('0'), ...b]
      .map(w => parseInt(w, 16).toString(2).padStart(16, '0')).join('');
  }
  function network(raw, ip) {
    if (typeof raw !== 'string' || raw.length > 49) return '';
    const match = /^([a-f\d:.]+)\/([1-9]\d{0,2})$/i.exec(raw);
    if (!match) return '';
    const base = IPAddress.parse(match[1]), length = Number(match[2]);
    if (!base?.public || (match[1].includes(':') && base.version !== 6)) return '';
    const binary = bits(base);
    if (length > binary.length || binary.slice(length).includes('1')) return '';
    if (ip !== undefined) {
      const target = IPAddress.parse(ip);
      if (!target?.public || target.version !== base.version || !bits(target).startsWith(binary.slice(0, length))) return '';
    }
    return base.ip + '/' + length;
  }
  function timestamp(value) {
    // RIPEstat timestamps without a timezone are UTC, including on non-UTC clients.
    const match = typeof value === 'string' &&
      /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?(?:Z|\+00:00)?$/.exec(value);
    if (!match) return NaN;
    const ms = Date.parse(match[1] + 'Z');
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === match[1] ? ms / 1000 : NaN;
  }
  function summarize(body, prefix, first, last) {
    const data = body?.data;
    if (body?.status !== 'ok' || !Array.isArray(data?.by_origin)) return fail('RIPEstat 未返回有效的路由历史。');
    if (network(data.resource) !== prefix) return fail('返回的公告前缀与本次查询不符。');
    const from = Math.max(first, timestamp(data.query_starttime));
    const until = Math.min(last, timestamp(data.query_endtime));
    if (!(from <= until)) return fail('路由历史时间范围无效。');
    const groups = new Map();
    let matched = false;
    for (const origin of data.by_origin) {
      if (!Array.isArray(origin?.prefixes)) return fail('路由历史格式不完整。');
      for (const route of origin.prefixes) {
        // Do not count covering networks, more-specific routes or neighbouring blocks.
        if (network(route?.prefix) !== prefix) continue;
        matched = true;
        const id = origin.origin;
        if (!['string', 'number'].includes(typeof id) || !/^[1-9]\d{0,9}$/.test(id) ||
            Number(id) >= 4294967295 || !Array.isArray(route.timelines)) return fail('起源 ASN 或时间段格式无效。');
        const asn = 'AS' + id;
        for (const interval of route.timelines) {
          const start = timestamp(interval?.starttime), end = timestamp(interval?.endtime);
          if (!(start <= end)) return fail('路由历史时间段无效。');
          if (start > until || end < from) continue;
          if (!groups.has(asn)) groups.set(asn, []);
          groups.get(asn).push({ start: Math.max(start, from), end: Math.min(end, until) });
        }
      }
    }
    if (!matched && data.by_origin.length) return fail('返回的路由记录与查询前缀不符。');
    const periods = [];
    for (const [asn, intervals] of groups) {
      // RIS also splits intervals when the peer count changes. Coalesce before rounding to days.
      let previous;
      for (const { start, end } of intervals.sort((a, b) => a.start - b.start)) {
        if (previous && start <= previous.end + 1) previous.end = Math.max(previous.end, end);
        else {
          previous = { asn, start, end };
          periods.push(previous);
        }
      }
    }
    periods.sort((a, b) => b.end - a.end || b.start - a.start || a.asn.localeCompare(b.asn));
    const entries = periods.slice(0, 12).map(p => ({ asn: p.asn, start: day(p.start), end: day(p.end) }));
    return {
      status: entries.length ? 'ok' : 'empty', prefix, entries, total: periods.length,
      asnCount: groups.size, truncated: periods.length > entries.length, start: day(from), end: day(until),
      message: (entries.length ? '仅统计 RIS 至少 10 个全表对等体可见的公告。' : '近 90 天未取得符合条件的观测记录。') + note
    };
  }

  async function load(raw, { signal, ip } = {}) {
    if (signal?.aborted) throw abort();
    const prefix = network(raw, ip);
    if (!prefix) return fail('请使用该公网 IP 对应的有效公告前缀。');
    const last = Math.floor(Date.now() / 1000), first = last - 90 * 86400;
    const query = new URLSearchParams({
      resource: prefix, starttime: first, endtime: last, include_first_hop: 'false', min_peers: '10'
    });
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, 10000);
    const stopped = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(abort()), { once: true });
    });
    try {
      const request = fetch(endpoint + '?' + query, {
        signal: controller.signal, redirect: 'error', credentials: 'omit',
        referrerPolicy: 'no-referrer', cache: 'no-store', headers: { Accept: 'application/json' }
      });
      const response = await Promise.race([request, stopped]);
      if (response.status === 429) return fail('RIPEstat 请求受限，请稍后重试。');
      if (!response.ok || response.redirected) return fail('未能获取 RIPEstat 路由历史。');
      const body = await Promise.race([response.json(), stopped]);
      if (signal?.aborted) throw abort();
      return summarize(body, prefix, first, last);
    } catch {
      if (signal?.aborted) throw abort();
      return fail(controller.signal.aborted ? '查询路由历史超时，请稍后重试。' : '路由历史暂不可用，请稍后重试。');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }
  globalThis.IPTimeline = Object.freeze({ load });
})();
