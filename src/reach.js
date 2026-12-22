(() => {
  'use strict';

  // Deliberately closed list. Never use a form, report, import or URL parameter as a target.
  const pages = [
    ['ChatGPT', 'https://chatgpt.com/'],
    ['Claude', 'https://claude.ai/'],
    ['Gemini', 'https://gemini.google.com/'],
    ['Netflix', 'https://www.netflix.com/'],
    ['YouTube Premium', 'https://www.youtube.com/premium'],
    ['Spotify', 'https://open.spotify.com/']
  ];

  // Browser no-cors requests require redirect:"follow". Give each HEAD its own
  // empty, scriptless document whose CSP rejects even redirects to other origins.
  // No platform page is ever placed in the frame. Never read the response body.
  function probe(url, signal) {
    if (signal.aborted) return Promise.resolve('已取消');
    return new Promise(resolve => {
      const frame = document.createElement('iframe');
      const ac = new AbortController();
      const policy = "default-src 'none'; base-uri 'none'; connect-src " + new URL(url).origin;
      const cancel = () => finish('已取消');
      const timer = setTimeout(() => finish('请求超时'), 6000);
      function finish(label) {
        if (ac.signal.aborted) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        frame.onload = frame.onerror = null;
        ac.abort();
        frame.remove();
        resolve(label);
      }
      signal.addEventListener('abort', cancel, { once: true });
      frame.hidden = true;
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.onerror = () => finish('无法确认');
      frame.onload = async () => {
        frame.onload = null;
        try {
          const doc = frame.contentDocument;
          if (doc?.URL !== 'about:srcdoc' ||
              doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content !== policy) {
            return finish('无法确认');
          }
          const response = await frame.contentWindow.fetch(url, {
            method: 'HEAD', mode: 'no-cors', cache: 'no-store', redirect: 'follow',
            credentials: 'omit', referrerPolicy: 'no-referrer', signal: ac.signal
          });
          if (response.type === 'opaque') finish('收到响应');
          else if (response.status >= 100 && response.status <= 599) finish('HTTP ' + response.status);
          else finish('无法确认');
        } catch {
          finish('无法确认');
        }
      };
      try {
        frame.srcdoc = '<!doctype html><meta http-equiv="Content-Security-Policy" content="' + policy + '">';
        document.body.append(frame);
      } catch {
        finish('无法确认');
      }
    });
  }

  const mounted = new WeakMap();
  function mount(onChange) {
    const host = document.getElementById('availability');
    if (mounted.has(host)) return mounted.get(host);
    const section = document.createElement('section');
    section.id = 'pageReach';
    section.className = 'how-verify';
    section.setAttribute('aria-labelledby', 'reachTitle');
    section.innerHTML =
      '<div class="section-head"><h3 id="reachTitle">网页连通性</h3>' +
      '<div class="verify-actions"><button type="button" class="minor" id="runReach">检测网页连通性</button>' +
      '<button type="button" class="link" id="clearReach" hidden>清空连通性结果</button></div></div>' +
      '<p class="policy">点击后，浏览器会匿名请求上方六个平台的公开网址。平台能看到来源 IP。响应可能来自错误页，无法确认解锁、地区或会员权限。浏览器限制或跨站跳转也可能导致无法确认。</p>' +
      '<div class="hint" id="reachStatus" role="status"></div>' +
      '<div id="reachRows" hidden style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,255px),1fr));gap:0 24px"></div>';
    host.append(section);
    const start = section.querySelector('#runReach');
    const wipe = section.querySelector('#clearReach');
    const status = section.querySelector('#reachStatus');
    const rows = section.querySelector('#reachRows');
    let current = null;
    const hasData = () => !rows.hidden;
    function clear() {
      if (!hasData()) return;
      const old = current;
      current = null;
      old?.abort();
      rows.replaceChildren();
      rows.hidden = wipe.hidden = true;
      status.textContent = '';
      start.textContent = '检测网页连通性';
      onChange?.();
    }
    start.onclick = async () => {
      if (current) { current.abort(); return; }
      current = new AbortController();
      const job = current;
      let finished = 0, received = 0;
      rows.replaceChildren();
      rows.hidden = wipe.hidden = false;
      start.textContent = '取消检测';
      status.textContent = '正在检测 0 / 6';
      onChange?.();
      await Promise.all(pages.map(async ([name, url]) => {
        const row = document.createElement('div');
        row.className = 'h-row';
        const title = document.createElement('span');
        title.textContent = name;
        const state = document.createElement('span');
        state.className = 'tag';
        state.textContent = '连接中';
        row.append(title, state);
        rows.append(row);
        const label = await probe(url, job.signal);
        if (current !== job) return;
        const answered = label === '收到响应' || label.startsWith('HTTP ');
        if (answered) received++;
        state.className = answered ? 'tag accent' : label === '已取消' ? 'tag' : 'tag alert';
        state.textContent = label;
        status.textContent = '正在检测 ' + (++finished) + ' / 6';
      }));
      if (current !== job) return;
      current = null;
      start.textContent = '重新检测连通性';
      status.textContent = (job.signal.aborted ? '检测已取消，' : '') + received + ' / 6 个网页返回响应';
      onChange?.();
    };
    wipe.onclick = clear;
    const api = Object.freeze({ clear, hasData });
    mounted.set(host, api);
    return api;
  }

  globalThis.IPReach = Object.freeze({ mount });
})();
