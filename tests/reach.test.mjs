import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = name => readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8');
const context = {};
runInNewContext(read('checks'), context);
const publicPages = [...context.IPChecks.services].map(s => [s.name, s.url]);
const code = read('reach');
const tick = () => new Promise(resolve => setImmediate(resolve));

function setup(response, validPolicy = true) {
  const elements = new Map(), timers = new Map(), requests = [], frames = [];
  let changes = 0, serial = 0;
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.attributes = {};
      this.textContent = '';
      this.hidden = false;
    }
    set innerHTML(markup) {
      for (const [, tag, id, attrs] of markup.matchAll(/<(\w+) [^>]*?id="([^"]+)"([^>]*)>/g)) {
        const node = new Element(tag);
        node.hidden = attrs.includes('hidden');
        elements.set(id, node);
      }
    }
    setAttribute(key, value) { this.attributes[key] = value; }
    querySelector(selector) { return elements.get(selector.slice(1)); }
    replaceChildren() { this.children.length = 0; }
    append(...nodes) {
      for (const node of nodes) {
        this.children.push(node);
        if (node.tag !== 'iframe') continue;
        frames.push(node);
        const policy = node.srcdoc.match(/content="([^"]+)"/)?.[1];
        node.contentDocument = {
          URL: 'about:srcdoc',
          querySelector: () => validPolicy ? { content: policy } : null
        };
        node.contentWindow = {
          fetch: async (url, opts) => {
            const n = requests.length;
            requests.push({ url, opts, policy });
            return response(n);
          }
        };
        queueMicrotask(() => node.onload?.());
      }
    }
    remove() { this.removed = true; }
  }
  const host = new Element('article');
  elements.set('availability', host);
  const matrix = new Element('div');
  matrix.textContent = '未核验';
  host.append(matrix);
  const get = name => elements.get(name);
  const env = {
    AbortController, URL,
    document: { body: new Element('body'), createElement: tag => new Element(tag), getElementById: get },
    setTimeout: (cb, ms) => { timers.set(++serial, { cb, ms }); return serial; },
    clearTimeout: id => timers.delete(id),
    IPChecks: { services: [{ name: 'Fake', url: 'https://example.invalid/' }] }
  };
  runInNewContext(code, env);
  const api = env.IPReach.mount(() => changes++);
  const run = () => get('runReach').onclick();
  return {
    api, get, run, env, requests, frames, timers, host, matrix,
    changes: () => changes,
    labels: () => get('reachRows').children.map(row => row.children.map(cell => cell.textContent))
  };
}

test('仅手动触发，固定六站、独立来源限制、无凭据 HEAD，响应不写入解锁矩阵', async () => {
  const s = setup(() => ({ type: 'opaque', status: 0 }));
  assert.equal(s.env.IPReach.mount(), s.api);
  assert.equal(s.host.children.length, 2);
  assert.equal(s.api.hasData(), false);
  assert.equal(s.changes(), 0);
  assert.equal(s.requests.length, 0);
  await s.run();
  assert.equal(s.api.hasData(), true);
  assert.equal(s.requests.length, 6);
  assert.deepEqual(s.labels(), publicPages.map(([name]) => [name, '收到响应']));
  s.requests.forEach(({ url, opts, policy }, i) => {
    assert.equal(url, publicPages[i][1]);
    assert.equal(policy, "default-src 'none'; base-uri 'none'; connect-src " + new URL(url).origin);
    assert.equal(s.frames[i].attributes.sandbox, 'allow-same-origin');
    assert.equal(s.frames[i].hidden, true);
    assert.doesNotMatch(s.frames[i].srcdoc, /<script|<img|<link|<iframe/i);
    assert.deepEqual({ ...opts }, {
      method: 'HEAD', mode: 'no-cors', cache: 'no-store', redirect: 'follow',
      credentials: 'omit', referrerPolicy: 'no-referrer', signal: opts.signal
    });
  });
  assert.equal(s.timers.size, 0);
  assert.ok(s.frames.every(f => f.removed));
  assert.equal(s.matrix.textContent, '未核验');
  assert.equal(s.get('reachStatus').textContent, '6 / 6 个网页返回响应');
  assert.equal(s.changes(), 2);
  s.get('clearReach').onclick();
  assert.equal(s.api.hasData(), false);
  assert.deepEqual(s.labels(), []);
  assert.equal(s.changes(), 3);
});

test('错误页也可能返回响应，网络错误不确定，不展示底层异常或服务返回内容', async () => {
  const s = setup(i => {
    if (i === 1) throw new Error('不可显示的错误内容');
    if (i === 2) return { type: 'error', status: 0 };
    return { type: 'basic', status: i ? 403 : 200 };
  });
  await s.run();
  assert.deepEqual(s.labels().map(([, label]) => label),
    ['HTTP 200', '无法确认', '无法确认', 'HTTP 403', 'HTTP 403', 'HTTP 403']);
  assert.equal(s.get('reachStatus').textContent, '4 / 6 个网页返回响应');
  assert.equal(s.matrix.textContent, '未核验');
});

test('缺少来源限制策略时不发送请求', async () => {
  const s = setup(() => ({}), false);
  await s.run();
  assert.equal(s.requests.length, 0);
  assert.ok(s.labels().every(([, text]) => text === '无法确认'));
  assert.ok(s.frames.every(f => f.removed));
});

test('取消、清空、重新测试独立工作，忽略旧轮次的迟到响应', async () => {
  let late;
  const stalled = new Promise(resolve => { late = resolve; });
  const s = setup(i => i < 12 ? stalled : { type: 'opaque' });
  const initial = s.run();
  await tick();
  assert.equal(s.api.hasData(), true);
  await s.run();
  await initial;
  assert.ok(s.labels().every(([, text]) => text === '已取消'));
  assert.ok(s.requests.every(r => r.opts.signal.aborted));
  const retry = s.run();
  await tick();
  s.api.clear();
  assert.equal(s.timers.size, 0);
  assert.equal(s.get('reachStatus').textContent, '');
  assert.equal(s.api.hasData(), false);
  await s.run();
  late({ type: 'basic', status: 500 });
  await retry;
  await tick();
  assert.equal(s.requests.length, 18);
  assert.equal(s.get('reachStatus').textContent, '6 / 6 个网页返回响应');
  assert.ok(s.labels().every(([, text]) => text === '收到响应'));
});

test('超时释放未结束的请求和上下文，清除后无副作用', async () => {
  const s = setup(() => new Promise(() => {}));
  const pending = s.run();
  await tick();
  assert.equal(s.timers.size, 6);
  for (const { cb, ms } of [...s.timers.values()]) { assert.equal(ms, 6000); cb(); }
  await pending;
  assert.ok(s.labels().every(([, text]) => text === '请求超时'));
  assert.ok(s.requests.every(r => r.opts.signal.aborted));
  assert.ok(s.frames.every(f => f.removed));
  assert.equal(s.timers.size, 0);
  s.api.clear();
  assert.equal(s.api.hasData(), false);
});
