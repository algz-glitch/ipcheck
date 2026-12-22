// Fetch the same public snapshots for everyone. Only the in-memory lookup
// sees the target IP. No per-address requests, persistence or active probes.
(() => {
  'use strict';
  const sources = {
    ipsum: 'https://raw.githubusercontent.com/stamparm/ipsum/master/levels/3.txt',
    gptbot: 'https://openai.com/gptbot.json',
    searchbot: 'https://openai.com/searchbot.json'
  };
  const keys = Object.freeze(Object.keys(sources));
  const cache = new Map();
  const invalid = () => { throw Error('Invalid public list'); };

  function parseIPsum(text) {
    // The level-3 file contains one IPv4 per line, including a final LF.
    // Reject partial files, tiny samples and duplicate padding.
    if (!text.endsWith('\n') || text.length < 8000) invalid();
    const lines = text.split(/\r?\n/);
    lines.pop();
    if (lines.length < 1000 || lines.length > 100000) invalid();
    const addresses = new Set();
    for (const line of lines) {
      const item = IPAddress.parse(line);
      if (!item?.public || item.version !== 4 || item.ip !== line || addresses.has(line)) invalid();
      addresses.add(line);
    }
    return item => addresses.has(item.ip) ? 'hit' : 'clear';
  }

  // The input is always a validated canonical literal from IPAddress.parse.
  function bits({ ip, version }) {
    if (version === 4) return ip.split('.').map(n => Number(n).toString(2).padStart(8, '0')).join('');
    const [left, right] = ip.split('::');
    const a = left ? left.split(':') : [], b = right ? right.split(':') : [];
    return [...a, ...Array(8 - a.length - b.length).fill('0'), ...b]
      .map(n => parseInt(n, 16).toString(2).padStart(16, '0')).join('');
  }

  function parseBot(text) {
    const data = JSON.parse(text);
    if (typeof data?.creationTime !== 'string' || !Number.isFinite(Date.parse(data.creationTime)) ||
        !Array.isArray(data.prefixes) || data.prefixes.length < 4 || data.prefixes.length > 1024) invalid();
    const groups = { 4: new Set(), 6: new Set() };
    for (const row of data.prefixes) {
      const version = row?.ipv4Prefix !== undefined ? 4 : 6;
      const cidr = row?.['ipv' + version + 'Prefix'];
      if (typeof cidr !== 'string' || cidr.length > 49 || (version === 4 && row.ipv6Prefix !== undefined)) invalid();
      const match = /^([0-9a-f:.]+)\/([1-9]\d{0,2})$/i.exec(cidr);
      const item = match && IPAddress.parse(match[1]);
      if (!item?.public || item.version !== version || (version === 4 && match[1].includes(':'))) invalid();
      const binary = bits(item), length = Number(match[2]);
      if (length < (version === 4 ? 16 : 24) || length > binary.length || binary.slice(length).includes('1')) invalid();
      const prefix = binary.slice(0, length);
      if (groups[version].has(prefix)) invalid();
      groups[version].add(prefix);
    }
    return item => {
      const group = groups[item.version];
      if (!group.size) return 'na';
      const target = bits(item);
      for (const prefix of group) if (target.startsWith(prefix)) return 'hit';
      return 'clear';
    };
  }

  async function read(res, max, signal) {
    const reader = res.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0, text = '';
    const stop = () => reader.cancel().catch(() => {});
    signal.addEventListener('abort', stop, { once: true });
    try {
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done && !signal.aborted) return text + decoder.decode();
        if (signal.aborted || (size += value.byteLength) > max) invalid();
        text += decoder.decode(value, { stream: true });
      }
      invalid();
    } catch (error) {
      stop();
      throw error;
    } finally {
      signal.removeEventListener('abort', stop);
      reader.releaseLock();
    }
  }

  async function download(key, signal) {
    const url = sources[key], ipsum = key === 'ipsum';
    const max = ipsum ? 1600000 : 128 * 1024;
    // Retry one transient failure within the same overall deadline. Never
    // retry throttling, rejected content or a server-specified backoff.
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
      let res;
      try {
        res = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
          redirect: 'error', cache: 'no-store', signal });
      } catch (error) {
        if (!attempt && !signal.aborted) continue;
        throw error;
      }
      const mime = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      if (signal.aborted || res.status !== 200 || res.redirected || res.url !== url ||
          mime !== (ipsum ? 'text/plain' : 'application/json') || !res.body ||
          Number(res.headers.get('content-length')) > max) {
        res.body?.cancel().catch(() => {});
        if (!attempt && [500, 502, 503, 504].includes(res.status) && !res.headers.has('retry-after')) continue;
        invalid();
      }
      const text = await read(res, max, signal);
      return ipsum ? parseIPsum(text) : parseBot(text);
    }
    invalid();
  }

  function start(key) {
    const controller = new AbortController();
    const entry = { controller, users: 0, expires: 0 };
    const timer = setTimeout(() => controller.abort(), 9000);
    const stopped = new Promise((_, reject) =>
      controller.signal.addEventListener('abort', () => reject(Error('List cancelled')), { once: true }));
    entry.ready = Promise.race([download(key, controller.signal), stopped])
      .then(lookup => {
        entry.expires = Date.now() + 5 * 60 * 1000;
        return lookup;
      }).finally(() => {
        clearTimeout(timer);
        if (!entry.expires && cache.get(key) === entry) cache.delete(key);
      });
    cache.set(key, entry);
    return entry;
  }

  // Share an in-flight download across lookups. Cancelling one caller must
  // not abort another; the last departing caller stops unfinished work.
  async function acquire(key, signal) {
    let entry = cache.get(key);
    if (!entry || (entry.expires && entry.expires <= Date.now())) entry = start(key);
    entry.users++;
    let stop;
    try {
      if (!signal) return await entry.ready;
      const stopped = new Promise((_, reject) => {
        stop = () => reject(Error('Lookup cancelled'));
        signal.addEventListener('abort', stop, { once: true });
      });
      return await Promise.race([entry.ready, stopped]);
    } finally {
      signal?.removeEventListener('abort', stop);
      if (!--entry.users && !entry.expires && cache.get(key) === entry) {
        cache.delete(key);
        entry.controller.abort();
      }
    }
  }

  async function check(ip, { signal, onRow, onlyIPsum=false } = {}) {
    if (signal?.aborted) return;
    const item = IPAddress.parse(ip);
    await Promise.all((onlyIPsum?['ipsum']:keys).map(async key => {
      let status = 'na';
      if (item?.public && (key !== 'ipsum' || item.version === 4)) {
        try {
          const lookup = await acquire(key, signal);
          status = lookup(item);
        } catch { status = 'error'; }
      } else await Promise.resolve();
      if (!signal?.aborted) onRow?.(key, status);
    }));
  }

  globalThis.IPPublicLists = Object.freeze({ keys, check });
})();
