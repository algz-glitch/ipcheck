// Loaded into the extension's isolated world for the top frame only.
(() => {
  'use strict';
  if (globalThis.__ipcheckLocalV1) return;
  const hosts = ['chatgpt.com', 'claude.ai', 'gemini.google.com', 'www.netflix.com', 'www.youtube.com', 'open.spotify.com'];
  const index = location.protocol === 'https:' && !location.port ? hosts.indexOf(location.hostname) : -1;
  const correctPage = () => {
    if (index === 3) return /^\/watch\/\d+\/?$/.test(location.pathname);
    if (index === 4) return /^\/paid_memberships\/?$/.test(location.pathname);
    return index >= 0;
  };
  const visible = node => {
    if (!node || !node.isConnected || node.closest('[hidden],[aria-hidden="true"]')) return false;
    if (node.checkVisibility && !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  };
  const find = (selector, root = document) => Array.from(root.querySelectorAll(selector)).find(visible);
  const chats = [
    {
      send: 'button[data-testid="send-button"],button[aria-label="Send prompt"],button[aria-label="发送提示"]',
      stop: 'button[data-testid="stop-button"],button[aria-label="Stop streaming"],button[aria-label="停止流式传输"]',
      reply: '[data-message-author-role="assistant"]',
      body: '.markdown',
      turn: 'article,[data-turn="assistant"]',
      done: 'button[data-testid="copy-turn-action-button"]'
    },
    {
      send: 'button[data-testid="send-button"],button[aria-label="Send message"],button[aria-label="发送消息"]',
      stop: 'button[aria-label="Stop response"],button[aria-label="Stop generating"],button[aria-label="停止回复"],button[data-testid="stop-button"]',
      reply: '.font-claude-response,[data-testid="assistant-message"]',
      body: '.standard-markdown,.progressive-markdown,[data-is-streaming]',
      turn: '[data-testid="assistant-message"],[data-test-render-count],.group',
      done: 'button[data-testid="action-bar-copy"],button[aria-label="Copy"],button[aria-label="复制"]'
    },
    {
      send: 'button.send-button,button[aria-label="Send message"],button[aria-label="发送消息"]',
      stop: 'button[aria-label="Stop response"],button[aria-label="停止回答"],button[aria-label="停止生成"],button.stop,button .stop-icon',
      reply: 'model-response',
      body: 'message-content,.model-response-text,.markdown',
      turn: 'model-response',
      done: 'button[data-test-id="copy-button"],button.copy-button,button[aria-label="Copy response"],button[aria-label="复制回答"]'
    }
  ];

  // Text.length measures growth locally without reading or serializing the text.
  // Only inspect the newest assistant node created after the actual send click.
  function renderedSize(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let size = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.parentElement?.closest('button,script,style,textarea,[hidden],[aria-hidden="true"]')) size += n.length;
    }
    return size;
  }

  function observeChat(job) {
    const rules = chats[index];
    let before, candidate, size = 0, grew = false, settled = 0;
    const click = event => {
      if (!event.isTrusted || !event.target?.closest) return;
      const button = event.target.closest('button');
      if (before) {
        if (button?.matches(rules.stop) || button?.matches(rules.send) || event.target.closest('a')) finish(job, 'interrupted');
        return;
      }
      if (!button?.matches(rules.send) || !visible(button) || button.disabled || find(rules.stop)) return;
      before = new WeakSet(document.querySelectorAll(rules.reply));
      job.reason = 'reply';
    };
    document.addEventListener('click', click, true);
    job.cleanup = () => document.removeEventListener('click', click, true);
    return now => {
      if (!before) return false;
      const root = Array.from(document.querySelectorAll(rules.reply)).at(-1);
      if (!root || before.has(root) || !visible(root)) return false;
      const turn = root.closest(rules.turn);
      const body = find(rules.body, root);
      if (!turn || !body) return false;
      if (find('[role="alert"],[data-testid*="error"],button[data-testid="retry-button"]', turn)) {
        finish(job, 'interrupted');
        return false;
      }
      const length = renderedSize(body);
      const generating = find(rules.stop);
      if (candidate !== root) {
        candidate = root;
        grew = false;
        size = 0;
        settled = 0;
      }
      if (generating && length > size && size > 0) grew = true;
      if (generating || length !== size) settled = 0;
      size = length;
      if (generating || !grew || !length || !turn.querySelector(rules.done)) return false;
      if (!settled) settled = now;
      return now - settled >= 1200;
    };
  }

  function netflixVideo() {
    const video = find('.watch-video video, .nf-player-container video, [data-uia="video-canvas"] video');
    if (!video || video.duration < 1200 || !video.videoWidth || !video.videoHeight) return null;
    const rect = video.getBoundingClientRect();
    const width = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
    const height = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
    return width * height >= innerWidth * innerHeight * 0.45 ? video : null;
  }

  function spotifyTrack() {
    const bar = find('[data-testid="now-playing-bar"]');
    if (!bar || find('[data-testid*="preview"],[data-testid*="advertisement"]', bar)) return null;
    if (!find('[data-testid="now-playing-widget"] a[href^="/track/"]', bar) ||
        !find('[data-testid="control-button-playpause"][aria-label="Pause"],[data-testid="control-button-playpause"][aria-label="暂停"]', bar)) return null;
    // Detached, encrypted or remote players may expose no usable audio element.
    // Never substitute a moving progress bar or a preview for the actual media.
    const audio = Array.from(document.querySelectorAll('audio')).filter(a => !a.paused && !a.ended);
    if (audio.length !== 1 || audio[0].duration < 120 || audio[0].currentTime < 60) return null;
    const range = bar.querySelector('[data-testid="progress-bar"] input[type="range"]');
    if (!range || !(Number(range.max) > 0)) return null;
    const ratio = range.valueAsNumber / Number(range.max);
    return Math.abs(ratio * audio[0].duration - audio[0].currentTime) < 2 ? audio[0] : null;
  }

  function observeMedia(job) {
    let media, start, previous, position, initial;
    const reset = () => { start = null; };
    const events = ['pause', 'seeking', 'waiting', 'ended', 'emptied', 'ratechange'];
    job.cleanup = () => {
      if (media) for (const e of events) media.removeEventListener(e, reset);
    };
    return now => {
      const player = index === 3 ? netflixVideo() : spotifyTrack();
      if (player !== media) {
        job.cleanup();
        media = player;
        reset();
        if (media) for (const e of events) media.addEventListener(e, reset);
      }
      if (!media || media.paused || media.ended || media.seeking || media.readyState < 3 ||
          !Number.isFinite(media.duration) || !Number.isFinite(media.currentTime) ||
          media.playbackRate < 0.75 || media.playbackRate > 1.5) {
        reset();
        return false;
      }
      const elapsed = (now - previous) / 1000;
      const delta = media.currentTime - position;
      if (start == null || elapsed > 1 || delta <= 0 || Math.abs(delta - elapsed * media.playbackRate) > 0.2) {
        start = now;
        initial = media.currentTime;
      }
      previous = now;
      position = media.currentTime;
      return now - start >= 8000 && Math.abs(position - initial - (now - start) * media.playbackRate / 1000) < 0.75;
    };
  }

  // Match only fixed product/status labels in the same membership card. No
  // account information, plan details, renewal dates or payment data are read.
  function hasLabel(card, selector, labels) {
    return Array.from(card.querySelectorAll(selector)).some(n =>
      visible(n) && n.childNodes.length === 1 && n.firstChild.nodeType === Node.TEXT_NODE &&
      labels.includes(n.firstChild.data.trim()));
  }
  function premiumActive() {
    const cards = document.querySelectorAll('ytd-membership-item-renderer,ytd-paid-membership-renderer');
    return Array.from(cards).some(card => visible(card) &&
      hasLabel(card, '#product-name,#membership-name,[data-testid="membership-product"]', ['YouTube Premium']) &&
      hasLabel(card, '#membership-status,#status,[data-testid="membership-status"]', ['Active', '有效', '已激活', '生效中']));
  }

  // An in-page indicator keeps cancellation available when focus closes the
  // extension popup. No detection result or code is placed in the page.
  function indicator(job) {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    host.style.cssText = 'all:initial!important;position:fixed!important;right:14px!important;top:14px!important;z-index:2147483647!important';
    const label = document.createElement('span');
    label.style.cssText = 'display:flex;align-items:center;gap:12px;padding:9px 12px;background:#103249;color:white;border:1px solid #6a91ac;border-radius:10px;font:14px/1.4 system-ui,sans-serif';
    const text = document.createElement('span');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.style.cssText = 'border:0;background:#fff;color:#15364a;font:inherit;cursor:pointer;border-radius:6px;padding:4px 10px';
    cancel.textContent = '取消';
    cancel.addEventListener('click', e => { if (e.isTrusted) finish(job, 'cancelled'); });
    label.append(text, cancel);
    shadow.append(label);
    document.documentElement.append(host);
    job.host = host;
    job.label = text;
  }

  let active, last = { index, state: 'idle' };
  const seconds = job => Math.max(0, Math.ceil((job.end - performance.now()) / 1000));
  function finish(job, reason) {
    if (active !== job) return;
    active = null;
    clearTimeout(job.limit);
    clearInterval(job.timer);
    document.removeEventListener('visibilitychange', job.visibility);
    job.cleanup?.();
    job.host?.remove();
    last = reason === 'ok' ? { index, state: 'ok', at: Math.floor(Date.now() / 1000) } :
      { index, state: 'unknown', reason };
  }
  function begin() {
    const job = { end: performance.now() + 45000, reason: index < 3 ? 'send' : index === 4 ? 'membership' : 'playing' };
    active = job;
    job.visibility = () => { if (document.visibilityState !== 'visible') finish(job, 'hidden'); };
    if (!correctPage()) return finish(job, 'path');
    try {
      indicator(job);
      const observe = index < 3 ? observeChat(job) : index === 4 ? premiumActive : observeMedia(job);
      const tick = () => {
        if (active !== job) return;
        try {
          const now = performance.now();
          if (now >= job.end) return finish(job, 'timeout');
          if (!job.host.isConnected || document.visibilityState !== 'visible' || document.fullscreenElement) return finish(job, 'hidden');
          if (!correctPage()) return finish(job, 'path');
          const label = 'IPCheck 本机核验 · ' + seconds(job) + ' 秒';
          if (job.label.textContent !== label) job.label.textContent = label;
          if (observe(now)) finish(job, 'ok');
        } catch { finish(job, 'unavailable'); }
      };
      document.addEventListener('visibilitychange', job.visibility);
      job.limit = setTimeout(() => finish(job, 'timeout'), 45000);
      job.timer = setInterval(tick, 200);
      tick();
    } catch { finish(job, 'unavailable'); }
  }
  if (index >= 0) {
    globalThis.addEventListener('pagehide', () => {
      if (active) finish(active, 'cancelled');
      last = { index, state: 'idle' };
    });
  }
  globalThis.__ipcheckLocalV1 = op => {
    if (index < 0) return { index, state: 'unsupported' };
    if (last.state === 'ok' && Math.floor(Date.now() / 1000) - last.at >= 900) {
      last = { index, state: 'unknown', reason: 'expired' };
    }
    if (op === 'start' && !active) begin();
    if (op === 'cancel' && active) finish(active, 'cancelled');
    return active ? { index, state: 'running', reason: active.reason, seconds: seconds(active) } : last;
  };
})();
