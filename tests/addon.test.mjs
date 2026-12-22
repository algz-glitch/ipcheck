import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const read = file => readFileSync(new URL('../verify-addon/' + file, import.meta.url), 'utf8');
const probe = read('probe.js');
const popup = read('popup.js');
const hosts = ['chatgpt.com', 'claude.ai', 'gemini.google.com', 'www.netflix.com', 'www.youtube.com', 'open.spotify.com'];
const stamp = 1800000000;

function element(props = {}) {
  const handlers = new Map();
  return {
    style: {}, dataset: {}, isConnected: true, children: [], handlers,
    addEventListener(name, f) { handlers.set(name, f); },
    removeEventListener(name, f) { if (handlers.get(name) === f) handlers.delete(name); },
    fire(name, e = {}) { return handlers.get(name)?.(e); },
    append(...nodes) { this.children.push(...nodes); },
    remove() { this.isConnected = false; },
    attachShadow({ mode }) { assert.equal(mode, 'closed'); return this.shadow = element(); },
    closest: () => null, querySelector: () => null, querySelectorAll: () => [],
    getBoundingClientRect: () => ({ width: 900, height: 700, top: 0, left: 0, right: 900, bottom: 700 }),
    ...props
  };
}

function fixture(index, path = '/') {
  let now = 0;
  const timers = new Map();
  const interval = (fn, ms) => { timers.set(fn, { ms, due: now + ms }); return fn; };
  const document = element({
    visibilityState: 'visible', documentElement: element(), createElement: () => element()
  });
  const location = { protocol: 'https:', port: '', hostname: hosts[index] || 'chatgpt.com.example.invalid', pathname: path };
  const context = createContext({
    document, location, NodeFilter: { SHOW_TEXT: 4 }, Node: { TEXT_NODE: 3 },
    innerWidth: 1000, innerHeight: 700, performance: { now: () => now },
    Date: { now: () => stamp * 1000 + now },
    addEventListener() {}, setInterval: interval, setTimeout: interval,
    clearInterval: fn => timers.delete(fn), clearTimeout: fn => timers.delete(fn)
  });
  const load = () => runInContext(probe, context);
  load();
  const call = (op = 'read') => ({ ...context.__ipcheckLocalV1(op) });
  const tick = (ms, advance) => {
    for (let i = 0; i < ms; i += 200) {
      now += 200;
      advance?.();
      for (const [fn, t] of timers) {
        if (t.due <= now) { t.due = now + t.ms; fn(); }
      }
    }
  };
  return { document, location, load, call, tick, timers };
}

test('仅在主动授权的当前页运行，无自动脚本、持久化、网络或页面消息通道', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.permissions, ['activeTab', 'scripting']);
  for (const key of ['host_permissions', 'background', 'content_scripts', 'externally_connectable']) {
    assert.equal(m[key], undefined);
  }
  assert.match(m.content_security_policy.extension_pages, /connect-src 'none'/);
  assert.doesNotMatch(probe + popup, /fetch\s*\(|XMLHttpRequest|WebSocket|postMessage|chrome\.storage|localStorage|sessionStorage|document\.(cookie|title|URL)|location\.href|innerHTML|innerText|outerHTML|keydown|clipboard\.read/);
  const page = fixture(-1);
  assert.equal(page.call('start').state, 'unsupported');
  assert.equal(page.timers.size, 0);
  assert.equal(page.document.documentElement.children.length, 0);
});

for (const [index, marker] of ['data-message-author-role', 'font-claude-response', 'model-response'].entries()) {
  test(hosts[index] + ' 只认可点击发送后新增、增长、完成且稳定的回复', () => {
    const { document, load, call, tick, timers } = fixture(index);
    let streaming = false, completed = false, size = 1;
    const stop = element();
    const body = element();
    const turn = element({ querySelector: sel => completed && /copy/i.test(sel) ? element() : null });
    const reply = () => element({
      closest: sel => sel.includes('hidden') ? null : turn,
      querySelectorAll: () => [body]
    });
    const replies = [reply()];
    document.querySelectorAll = sel => sel.includes(marker) ? replies : streaming && /stop/i.test(sel) ? [stop] : [];
    document.createTreeWalker = () => {
      let returned = false;
      return { nextNode() {
        if (returned) return null;
        returned = true;
        return { parentElement: body, length: size, get data() { throw Error('must not read reply text'); } };
      } };
    };
    const send = element({ matches: s => /send/i.test(s) });
    const click = isTrusted => document.fire('click', { isTrusted, target: element({ closest: () => send }) });
    assert.equal(call().state, 'idle');
    assert.equal(timers.size, 0);
    assert.equal(call('start').seconds, 45);
    click(false);
    assert.equal(call().reason, 'send');
    click(true);
    assert.equal(call().reason, 'reply');
    streaming = true;
    tick(1000, () => size++);
    streaming = false;
    completed = true;
    tick(1800);
    assert.equal(call().state, 'running', 'history cannot count');
    replies.push(reply());
    streaming = true;
    tick(600);
    streaming = false;
    tick(1800);
    assert.equal(call().state, 'running', 'static text cannot count');
    completed = false;
    streaming = true;
    tick(600, () => size++);
    streaming = false;
    tick(1800);
    assert.equal(call().state, 'running', 'must observe completed reply controls');
    completed = true;
    tick(1600);
    load(); // Reopen the popup in the original document.
    assert.deepEqual(call(), { index, state: 'ok', at: stamp + 9 });
    assert.equal(timers.size, 0);
    assert.equal(document.handlers.size, 0);
    assert.equal(document.documentElement.children[0].isConnected, false);
    tick(900000);
    assert.equal(call().reason, 'expired');
  });
}

test('切到后台、超时、手动取消均移除浮条、计时器和发送按钮监听', () => {
  for (const reason of ['hidden', 'timeout', 'cancelled']) {
    const { call, document, tick, timers } = fixture(0);
    call('start');
    const host = document.documentElement.children[0];
    if (reason === 'timeout') tick(45000);
    if (reason === 'hidden') {
      document.visibilityState = 'hidden';
      document.fire('visibilitychange');
    }
    if (reason === 'cancelled') host.shadow.children[0].children[1].fire('click', { isTrusted: true });
    assert.deepEqual(call(), { index: 0, state: 'unknown', reason });
    assert.equal(host.isConnected, false);
    assert.equal(document.handlers.size, 0);
    assert.equal(timers.size, 0);
  }
});

function player() {
  return element({ paused: false, ended: false, seeking: false, readyState: 4, playbackRate: 1,
    duration: 3600, currentTime: 70, videoWidth: 1920, videoHeight: 1080 });
}

test('Netflix 浏览页、短片、拖动和静止画面均不能通过，需要正片连续播放', () => {
  assert.equal(fixture(3, '/browse').call('start').reason, 'path');
  const { document, call, tick } = fixture(3, '/watch/1234');
  const media = player();
  document.querySelectorAll = sel => sel.includes('video') ? [media] : [];
  const play = () => { media.currentTime += 0.2; };
  media.duration = 90;
  call('start');
  tick(9000, play);
  assert.equal(call().state, 'running');
  media.duration = 3600;
  tick(9000);
  tick(6000, play);
  media.currentTime += 30;
  tick(4000, play);
  assert.equal(call().state, 'running');
  media.fire('waiting');
  tick(6400, play);
  assert.equal(call().state, 'running');
  tick(2000, play);
  assert.equal(call().state, 'ok');
  assert.equal(media.handlers.size, 0);
});

test('Spotify 仅有控件、试听或不匹配进度均无效', () => {
  const { document, call, tick } = fixture(5);
  const audio = player();
  audio.duration = 30;
  const range = { max: '100', valueAsNumber: 0 };
  const bar = element({ querySelector: () => range, querySelectorAll: s => s.includes('preview') ? [] : [element()] });
  let active = false;
  document.querySelectorAll = s => s === 'audio' ? (active ? [audio] : []) : [bar];
  const play = () => { audio.currentTime += 0.2; };
  call('start');
  tick(9000);
  active = true;
  tick(9000, play);
  audio.duration = 230;
  tick(9000, play);
  assert.equal(call().state, 'running');
  tick(9000, () => { play(); range.valueAsNumber = 100 * audio.currentTime / audio.duration; });
  assert.equal(call().state, 'ok');
});

test('YouTube 仅会员页同一张卡片同时具有 Premium 产品与有效标记时通过', () => {
  assert.equal(fixture(4, '/watch').call('start').reason, 'path');
  const { document, call, tick } = fixture(4, '/paid_memberships');
  function card(product, status) {
    return element({ querySelectorAll: sel => [element({
      childNodes: [{}], firstChild: { nodeType: 3, data: sel.includes('product') ? product : status }
    })] });
  }
  const cards = [card('YouTube Premium', 'Ended'), card('YouTube Music Premium', 'Active')];
  document.querySelectorAll = () => cards;
  call('start');
  tick(1000);
  assert.equal(call().state, 'running');
  cards.push(card('YouTube Premium', '有效'));
  tick(200);
  assert.deepEqual(call(), { index: 4, state: 'ok', at: stamp + 1 });
});

test('弹窗只用本机隔离环境，复制须用户点击，核验码仅包含序号、时间和 OK', async () => {
  const fields = {};
  const get = id => fields[id] ??= element();
  const copies = [], commands = [];
  const context = createContext({
    document: { getElementById: get },
    navigator: { clipboard: { writeText: async code => copies.push(code) } },
    chrome: {
      tabs: { query: async () => [{ id: 31 }] },
      scripting: { executeScript: async options => {
        assert.equal(options.world, 'ISOLATED');
        assert.equal(options.target.tabId, 31);
        if (options.files) return [{ documentId: 'doc' }];
        assert.equal(options.target.documentIds[0], 'doc');
        commands.push(options.args[0]);
        return [{ result: options.func(...options.args) }];
      } }
    },
    __ipcheckLocalV1: op => op === 'read' ? { index: 2, state: 'idle' } : { index: 2, state: 'ok', at: stamp },
    setTimeout() {}, clearTimeout() {}
  });
  runInContext(popup, context);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(commands, ['read']);
  await get('action').fire('click');
  assert.deepEqual(commands, ['read', 'start']);
  assert.deepEqual(copies, []);
  await get('copy').fire('click');
  assert.deepEqual(copies, ['IC1-2-1800000000-OK']);
});
