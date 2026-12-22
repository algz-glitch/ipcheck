(() => {
  'use strict';

  // Callers pass a validated public address for either the home report or a manual lookup.
  const names = Object.freeze([
    { id: 'ipquery', name: 'IPQuery', kind: 'geo' },
    { id: 'ipwho', name: 'IPWHO', kind: 'geo' },
    { id: 'ipinfo', name: 'IPinfo', kind: 'geo' },
    { id: 'ripe', name: 'RIPEstat', kind: 'asn' },
    { id: 'rdap', name: 'RDAP', kind: 'registry' },
    { id: 'dns', name: 'Google DNS', kind: 'ptr' }
  ].map(item => Object.freeze(item)));
  const messages = {
    error: '来源暂不可用，请稍后重试',
    limited: '查询次数受限，请稍后重试',
    timeout: '请求超时，请稍后重试',
    empty: '来源没有返回相关记录'
  };
  class SourceError extends Error {
    constructor(status, message = messages[status]) {
      super(message);
      this.status = status;
    }
  }
  const cancelled = () => new DOMException('已停止查询', 'AbortError');
  function check(signal) {
    if (signal?.aborted) throw cancelled();
  }

  // The shared queue bounds concurrent requests even when several reports run
  // together. A queued cancellation must not create any network traffic.
  const pending = [];
  let active = 0;
  function pump() {
    while (active < 6 && pending.length) {
      const task = pending.shift();
      task.signal?.removeEventListener('abort', task.cancel);
      active++;
      task.run().then(task.resolve, task.reject).finally(() => {
        active--;
        pump();
      });
    }
  }
  function schedule(signal, run) {
    check(signal);
    return new Promise((resolve, reject) => {
      const task = { signal, run, resolve, reject };
      task.cancel = () => {
        const idx = pending.indexOf(task);
        if (idx !== -1) pending.splice(idx, 1);
        reject(cancelled());
      };
      signal?.addEventListener('abort', task.cancel, { once: true });
      pending.push(task);
      pump();
    });
  }

  // Shared by a batch, never persisted. A rate-limited origin is not retried
  // for each IP. Retry-After can be hidden by the service's CORS policy.
  const cooldown = new Map();
  function rateLimit(host, response) {
    const raw = response.headers?.get('Retry-After') || '';
    const now = Date.now();
    const until = /^\d+$/.test(raw) ? now + Number(raw) * 1000 : Date.parse(raw);
    cooldown.set(host, Number.isFinite(until) && until > now ? until : now + 60000);
    return new SourceError('limited');
  }
  async function request(url, signal, timeout = 8000, accept = 'application/json') {
    check(signal);
    const host = new URL(url).hostname;
    if (cooldown.get(host) > Date.now()) throw new SourceError('limited');
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, timeout);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: accept },
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store'
      });
      if (res.status === 429) throw rateLimit(host, res);
      if (res.status === 404 || res.status === 204) throw new SourceError(['dns.google','cloudflare-dns.com'].includes(host)?'error':'empty');
      if (!res.ok) throw new SourceError('error', '服务返回 HTTP ' + res.status);
      const body = await res.json();
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new SourceError('error');
      if (body.success === false || body.error || body.status === 'error') {
        const limited = /rate limit|too many|quota|limit reached/i.test(body.message || body.error?.title);
        if (limited) throw rateLimit(host, res);
        throw new SourceError('error');
      }
      return { body, url: res.url || url };
    } catch (err) {
      check(signal);
      if (controller.signal.aborted) throw new SourceError('timeout');
      throw err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }

  const text = value => typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, 256)
    : '';
  const defined = obj => Object.fromEntries(Object.entries(obj).filter(([, value]) =>
    value !== undefined && value !== null && value !== ''));
  function asn(value) {
    const digits = /^(?:AS)?(\d{1,10})$/i.exec(String(value).trim())?.[1];
    return +digits > 0 && +digits <= 4294967295 ? String(+digits) : '';
  }
  function country(value) {
    const code = text(value).toUpperCase();
    return /^[A-Z]{2}$/.test(code) && !['ZZ', 'XX'].includes(code) ? code : '';
  }
  function timezone(value) {
    // Never turn an offset, an abbreviation or a missing field into the
    // browser's own time zone. Compare aliases using this browser's tzdata.
    const id = text(value);
    if (!/^(?:UTC|GMT|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(id)) return '';
    try {
      return new Intl.DateTimeFormat('en', { timeZone: id }).resolvedOptions().timeZone;
    } catch {
      return '';
    }
  }
  function coordinates(id, place) {
    const decimal = value => {
      if (typeof value === 'number') return value;
      if (typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value.trim())) return Number(value);
      return NaN;
    };
    const pair = id === 'ipinfo' && typeof place.loc === 'string'
      ? place.loc.split(',') : [place?.latitude, place?.longitude];
    if (pair.length !== 2) return {};
    const [latitude, longitude] = pair.map(decimal);
    return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : {};
  }
  function domain(value) {
    if (typeof value !== 'string') return '';
    const host = value.trim().replace(/\.$/, '').toLowerCase();
    if (host.length > 253 || !/^[a-z0-9.-]+$/.test(host)) return '';
    const labels = host.split('.');
    if (labels.length < 2 || !/^[a-z]/.test(labels.at(-1)) ||
      !labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return '';
    try { return new URL('https://' + host).hostname === host ? host : ''; }
    catch { return ''; }
  }
  function geoDetails(id, body, place, network) {
    const raw = place?.postal ?? place?.postal_code ?? place?.zipcode ?? place?.zip_code ?? place?.zip;
    const postal = Number.isSafeInteger(raw) && raw >= 0 ? String(raw) : text(raw);
    const company = body.company ?? network?.company;
    const name = text(company?.name ?? company);
    const privacy = {};
    // Keep source-specific indicators separate from the IPQuery scoring flags.
    for (const key of ['anycast','relay','satellite','anonymous','proxy','vpn','tor','hosting','mobile']) {
      const values = [body.privacy, body.security, body.risk, body]
        .flatMap(v => [v?.[key], v?.['is_' + key]]).filter(v => typeof v === 'boolean');
      if (values.length && values.every(v => v === values[0])) privacy[key] = values[0];
    }
    return defined({
      ...coordinates(id, place),
      postal: /^[a-z0-9][a-z0-9 .-]{0,31}$/i.test(postal) && !/^(nil|null|unknown|none|undefined)$/i.test(postal) ? postal : '',
      domain: domain(network?.domain ?? body.asn?.domain ?? body.as_domain ?? body.domain),
      company: /^(nil|null|unknown|none|undefined|n\/a|-)$/i.test(name) ? '' : name,
      privacy: Object.keys(privacy).length ? privacy : undefined
    });
  }
  function parseGeo(id, body, ip) {
    if (globalThis.IPAddress.parse(text(body.ip))?.ip !== ip) {
      throw new SourceError('error', '返回地址缺失或与本次查询不符');
    }
    if (id === 'geojs') {
      const field = value => /^(?:nil|null|unknown)$/i.test(text(value)) ? '' : text(value);
      return defined({
        ...geoDetails(id, body, body),
        country: country(body.country_code), region: field(body.region), city: field(body.city),
        timezone: timezone(body.timezone),
        asn: asn(body.asn), org: field(body.organization_name) || field(body.organization).replace(/^AS\d+\s+/i, '')
      });
    }
    const place = id === 'ipquery' ? body.location : body;
    const network = id === 'ipquery' ? body.isp : body.connection;
    const info = id === 'ipinfo' ? text(body.org).match(/^(AS\d+)\s+(.+)$/i) : null;
    const data = defined({
      ...geoDetails(id, body, place, network),
      country: country(id === 'ipinfo' ? place?.country : place?.country_code),
      region: text(place?.region || place?.state), city: text(place?.city),
      timezone: timezone(id === 'ipwho' ? body.timezone?.id : place?.timezone),
      asn: asn(network?.asn || info?.[1]),
      org: text(id === 'ipinfo' ? info?.[2] || body.org : network?.org),
      isp: text(network?.isp)
    });
    if (id === 'ipquery' && body.risk) {
      const r = body.risk;
      const flags = {};
      for (const [key, value] of Object.entries({
        proxy: r.is_proxy, vpn: r.is_vpn, hosting: r.is_datacenter,
        tor: r.is_tor, mobile: r.is_mobile
      })) {
        if (typeof value === 'boolean') flags[key] = value;
      }
      if (Object.keys(flags).length) data.flags = flags;
      if (Number.isFinite(r.risk_score) && r.risk_score >= 0 && r.risk_score <= 100) data.risk = r.risk_score;
    }
    return data;
  }

  function parseASN(body) {
    const info = body.data;
    if (!info || !Array.isArray(info.asns)) throw new SourceError('error');
    const ids = [...new Set(info.asns.map(asn).filter(Boolean))];
    const prefix = text(info.prefix);
    return defined({ asn: ids[0], prefix: /^[\da-f.:]+\/\d{1,3}$/i.test(prefix) ? prefix : '' });
  }
  const registries = {
    'rdap.arin.net': 'ARIN', 'rdap.apnic.net': 'APNIC', 'rdap.db.ripe.net': 'RIPE NCC',
    'rdap.lacnic.net': 'LACNIC', 'rdap.afrinic.net': 'AFRINIC'
  };
  function parseRegistry(body, url) {
    if (body.objectClassName !== 'ip network' || !body.startAddress || !body.endAddress) {
      throw new SourceError('empty');
    }
    const event = Array.isArray(body.events) && body.events.find(item => item?.eventAction === 'registration');
    const registered = text(event?.eventDate).match(/^\d{4}-\d\d-\d\d/)?.[0];
    const blocks = Array.isArray(body.cidr0_cidrs) ? body.cidr0_cidrs : [];
    const prefix = blocks.slice(0, 4).map(block => {
      const net = text(block?.v4prefix || block?.v6prefix);
      return net && Number.isInteger(block?.length) ? net + '/' + block.length : '';
    }).filter(Boolean).join(', ');
    // RDAP country belongs to the registration, not the geolocation vote.
    // Never include personal contacts or vCard data in the report.
    return defined({
      org: text(body.name), registered, country: country(body.country),
      prefix: prefix || text(body.startAddress) + ' – ' + text(body.endAddress),
      registry: registries[new URL(url).hostname] || 'RDAP'
    });
  }
  function reverseName(ip) {
    if (!ip.includes(':')) return ip.split('.').reverse().join('.') + '.in-addr.arpa';
    const [left, right = ''] = ip.split('::');
    const front = left ? left.split(':') : [];
    const back = right ? right.split(':') : [];
    const groups = [...front, ...Array(8 - front.length - back.length).fill('0'), ...back];
    return groups.map(g => g.padStart(4, '0')).join('').split('').reverse().join('.') + '.ip6.arpa';
  }
  function parsePTR(body) {
    if (body.Status === 3) throw new SourceError('empty', '该地址没有 PTR 记录');
    if (body.Status !== 0 || body.TC) throw new SourceError('error', 'DNS 暂时无法完成解析');
    const records = Array.isArray(body.Answer) ? body.Answer : [];
    const names = records.filter(item => item?.type === 12)
      .map(item => text(item.data).replace(/\.$/, '')).filter(Boolean);
    if (!names.length) throw new SourceError('empty', '该地址没有 PTR 记录');
    return { ptr: [...new Set(names)].slice(0, 3).join(', ') };
  }

  function urls(ip) {
    return {
      ipquery: 'https://api.ipquery.io/' + ip,
      ipwho: 'https://ipwho.is/' + ip,
      ipinfo: 'https://ipinfo.io/' + ip + '/json',
      ripe: 'https://stat.ripe.net/data/network-info/data.json?resource=' + encodeURIComponent(ip),
      rdap: 'https://rdap.arin.net/registry/ip/' + ip,
      dns: 'https://dns.google/resolve?name=' + reverseName(ip) + '&type=PTR'
    };
  }
  const backups = {
    ipwho: { id: 'geojs', name: 'GeoJS', url: ip => 'https://get.geojs.io/v1/ip/geo/' + ip + '.json' },
    dns: { id: 'cloudflare', name: 'Cloudflare DNS', accept: 'application/dns-json',
      url: ip => 'https://cloudflare-dns.com/dns-query?name=' + reverseName(ip) + '&type=PTR' }
  };
  const failure = { limited: '已限流', timeout: '已超时', error: '暂不可用' };
  async function attempt(source, ip, endpoint, signal, timeout, accept) {
    try {
      const { body, url } = await request(endpoint, signal, timeout, accept);
      const data = source.kind === 'geo' ? parseGeo(source.id, body, ip)
        : source.kind === 'asn' ? parseASN(body)
        : source.kind === 'registry' ? parseRegistry(body, url)
        : parsePTR(body);
      if (!Object.keys(data).length) throw new SourceError('empty');
      return { status: 'ok', data, message: '' };
    } catch (error) {
      check(signal);
      const err = error instanceof SourceError ? error : new SourceError('error');
      return { status: err.status, data: {}, message: err.message };
    }
  }
  async function read(source, ip, endpoint, signal) {
    const start = performance.now();
    const backup = backups[source.id];
    const primary = await attempt(source, ip, endpoint, signal, backup ? 4000 : 8000);
    const row = { ...source, ...primary };
    const remaining = Math.floor(8000 - (performance.now() - start));
    // A valid negative PTR response is complete. The fallback shares the
    // original budget and its result replaces the primary, never a second vote.
    if (backup && failure[primary.status] && remaining > 0) {
      const alt = await attempt({ id: backup.id, kind: source.kind }, ip,
        backup.url(ip), signal, remaining, backup.accept);
      const reason = source.name + ' ' + failure[primary.status];
      if (alt.status === 'ok' || alt.status === 'empty') {
        Object.assign(row, alt, { name: backup.name, fallback: reason + '，改用 ' + backup.name });
      } else {
        row.message = reason + '，' + backup.name + ' ' + failure[alt.status];
      }
    }
    row.ms = Math.round(performance.now() - start);
    return row;
  }
  async function detect(raw, { signal, onSource } = {}) {
    check(signal);
    const address = globalThis.IPAddress.parse(raw);
    if (!address?.public) throw new Error(address?.reason || '请输入有效的公网 IP 地址');
    const { ip } = address;
    const endpoints = urls(ip);
    const group = new AbortController();
    const stop = () => group.abort();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      const rows = await Promise.all(names.map(source => schedule(group.signal, async () => {
        const row = await read(source, ip, endpoints[source.id], group.signal);
        check(group.signal);
        onSource?.(row);
        return row;
      })));
      check(signal);
      return rows;
    } finally {
      stop();
      signal?.removeEventListener('abort', stop);
    }
  }
  async function myIP({ signal } = {}) {
    for (const url of ['https://api64.ipify.org?format=json', 'https://api.ipquery.io/?format=json']) {
      try {
        const { body } = await schedule(signal, () => request(url, signal, 4500));
        check(signal);
        const address = globalThis.IPAddress.parse(text(body.ip));
        if (address?.public) return address.ip;
      } catch {
        check(signal);
      }
    }
    throw new Error('暂时无法获取出口 IP，请手动输入或稍后重试');
  }
  globalThis.IPSources = Object.freeze({ names, detect, myIP });
})();
