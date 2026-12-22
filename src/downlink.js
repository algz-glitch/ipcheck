(() => {
  'use strict';

  const bytes = 25_000_000;
  const endpoint = 'https://speed.cloudflare.com/__down?bytes=' + bytes;
  const timeoutMs = 60_000;
  const timeout = () => new DOMException('下行测速超时。', 'TimeoutError');
  let running = false;

  // One fixed-size GET per explicit test. Count chunks without retaining them.
  async function measure(signal, onProgress) {
    const start = performance.now();
    const response = await fetch(endpoint, {
      method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
      cache: 'no-store', redirect: 'error', signal
    });
    signal.throwIfAborted();
    if (response.status === 429) throw new Error('测速请求受限，请稍后重试。');
    if (!response.ok || response.status !== 200 || response.redirected || !response.body ||
        response.type === 'opaque' || response.type === 'opaqueredirect' ||
        /html|json|xml/i.test(response.headers.get('content-type') || '')) {
      throw new Error('未取得有效的测速响应。');
    }
    const length = response.headers.get('content-length');
    if (length !== null && length !== String(bytes)) throw new Error('测速响应长度不符。');

    const reader = response.body.getReader();
    const cancel = () => reader.cancel().catch(() => {});
    signal.addEventListener('abort', cancel, { once: true });
    let received = 0, next = 0, done = false;
    try {
      while (!done) {
        const part = await reader.read();
        signal.throwIfAborted();
        done = part.done;
        if (done) break;
        received += part.value.byteLength;
        if (received > bytes) throw new Error('测速响应超出大小限制。');
        if (received >= next || received === bytes) {
          next = received + bytes / 100;
          onProgress?.(received);
          signal.throwIfAborted();
        }
      }
      const ms = performance.now() - start;
      if (received !== bytes) throw new Error('测速数据不完整。');
      if (ms >= timeoutMs) throw timeout();
      if (!Number.isFinite(ms) || ms <= 0) throw new Error('测速耗时无效。');
      return { bytes, ms, mbps: bytes * 8 / ms / 1000 };
    } finally {
      signal.removeEventListener('abort', cancel);
      if (!done && !signal.aborted) cancel();
      reader.releaseLock();
    }
  }

  async function run({ signal, onProgress } = {}) {
    signal?.throwIfAborted();
    if (running) throw new Error('正在进行下行测速。');
    const controller = new AbortController();
    const stop = () => controller.abort(new DOMException('已取消测速', 'AbortError'));
    const timer = setTimeout(() => controller.abort(timeout()), timeoutMs);
    signal?.addEventListener('abort', stop, { once: true });
    // Cover the entire transfer, including a stalled fetch or body read.
    const stopped = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    running = true;
    try {
      return await Promise.race([stopped, measure(controller.signal, onProgress)]);
    } finally {
      running = false;
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      stop();
    }
  }

  globalThis.IPDownlink = Object.freeze({ bytes, run });
})();
