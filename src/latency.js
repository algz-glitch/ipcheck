(() => {
  'use strict';

  // Regional endpoints: https://docs.aws.amazon.com/general/latest/gr/ddb.html
  // Browser use of the public GET /ping: https://webdevtools.tech/cloud-ping
  // The names denote AWS regions. Neither user input nor redirects choose a host.
  const nodes = Object.freeze([
    ['ap-northeast-1', '东京', '日本'],
    ['ap-southeast-2', '悉尼', '澳大利亚'],
    ['eu-central-1', '法兰克福', '德国'],
    ['ca-west-1', '卡尔加里', '加拿大'],
    ['sa-east-1', '圣保罗', '巴西']
  ].map(([id, name, region]) => Object.freeze({
    id, name, region, url: 'https://dynamodb.' + id + '.amazonaws.com/ping'
  })));

  const timeoutMs = 3000;
  function check(signal) {
    if (signal?.aborted) throw new DOMException('已停止测速', 'AbortError');
  }

  // Elapsed HTTPS time includes browser scheduling and server processing,
  // plus DNS, TCP and TLS setup when a warm connection cannot be reused.
  async function measure(url, signal) {
    const start = performance.now();
    const response = await fetch(url, {
      method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
      cache: 'no-store', redirect: 'error', signal
    });
    if (response.type === 'opaque' || response.type === 'opaqueredirect' || response.redirected) {
      return { message: '无法确认响应状态' };
    }
    if (!response.ok || !(response.status >= 200 && response.status < 300)) {
      return {
        message: response.status ? 'HTTP ' + response.status : '无法确认响应状态',
        limited: response.status === 429
      };
    }
    // Drain the small text response so the next sample can reuse the connection.
    await response.arrayBuffer();
    return { ms: Math.round(performance.now() - start) };
  }

  async function probe(url, signal) {
    check(signal);
    const controller = new AbortController();
    const stop = () => controller.abort();
    const timer = setTimeout(stop, timeoutMs);
    signal.addEventListener('abort', stop, { once: true });
    // Cover body reads and transports that fail to reject on cancellation.
    const ended = new Promise(resolve => {
      controller.signal.addEventListener('abort', () => resolve({ timeout: true }), { once: true });
    });
    try {
      const result = await Promise.race([ended, measure(url, controller.signal)]);
      check(signal);
      return result;
    } catch {
      check(signal);
      if (controller.signal.aborted) return { timeout: true };
      return { message: '网络或跨域请求失败' };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      stop();
    }
  }

  async function sample({ id, name, region, url }, signal) {
    const samples = [null, null, null];
    let timeouts = 0, failure = '';
    for (let i = -1; i < samples.length; i++) {
      const result = await probe(url, signal);
      if (result.limited) {
        failure = '请求受限，请稍后重试';
        break;
      }
      if (i === -1) continue; // Discard the warm-up even when it failed.
      if (result.timeout) timeouts++;
      else if (result.message) failure = result.message;
      else samples[i] = result.ms;
    }
    const sorted = samples.filter(Number.isFinite).sort((a, b) => a - b);
    const count = sorted.length;
    const ms = count === 2 ? (sorted[0] + sorted[1]) / 2 : sorted[Math.floor(count / 2)] ?? null;
    const status = count === 3 ? 'ok' : count ? 'partial' : timeouts === 3 ? 'timeout' : 'error';
    const message = [count + '/3 次成功', timeouts ? timeouts + ' 次超时' : '', failure].filter(Boolean).join('，');
    return { id, name, region, ms, samples, status, message };
  }

  // Only the explicit UI action calls run(). Nodes run concurrently, with
  // a single request at a time per region. Preserve node order in the result.
  async function run({ signal, onRow } = {}) {
    check(signal);
    const group = new AbortController();
    const stop = () => group.abort();
    signal?.addEventListener('abort', stop, { once: true });
    try {
      return await Promise.all(nodes.map(async node => {
        const row = await sample(node, group.signal);
        check(group.signal);
        onRow?.(row);
        check(group.signal);
        return row;
      }));
    } finally {
      signal?.removeEventListener('abort', stop);
      stop();
    }
  }

  globalThis.IPLatency = Object.freeze({ nodes, run });
})();
