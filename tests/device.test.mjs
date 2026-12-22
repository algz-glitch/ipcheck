import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHash, webcrypto } from 'node:crypto';

// Every browser surface is a fake. No real networking, WebRTC, display or storage.
const script = ['address', 'device'].map(name =>
  readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8')).join('\n');

function load(extra = {}) {
  const context = { DOMException, ...extra };
  runInNewContext(script, context);
  return context.IPDevice;
}

test('loading the module is inert and unsupported APIs have explicit outcomes', async () => {
  let calls = 0;
  const forbidden = () => { calls++; throw Error('unexpected call'); };
  load({ document: { createElement: forbidden }, fetch: forbidden, RTCPeerConnection: forbidden,
    localStorage: { setItem: forbidden }, crypto: { subtle: { digest: forbidden } } });
  assert.equal(calls, 0);
  const device = load();
  assert.equal((await device.stun()).status, 'unsupported');
  const result = await device.fingerprint();
  for (const key of ['canvas', 'webgl', 'renderer', 'vendor']) assert.equal(result[key], '未知');
  assert.match(result.notes.join(' '), /SHA-256/);
});

function rtc(start, offer = () => Promise.resolve({ type: 'offer' })) {
  const state = { pcClosed: 0, channelClosed: 0, cleared: 0, created: 0 };
  const device = load({
    setTimeout(cb, ms) { state.fire = cb; state.timeout = ms; return 123; },
    clearTimeout(id) { assert.equal(id, 123); state.cleared++; },
    RTCPeerConnection: class {
      constructor(config) { state.config = config; state.pc = this; state.created++; }
      createDataChannel() { return { close() { state.channelClosed++; } }; }
      createOffer() { return offer(); }
      setLocalDescription() { return start(this); }
      close() { state.pcClosed++; }
    }
  });
  state.verify = () => {
    assert.equal(state.config.iceServers.length, 1);
    assert.equal(state.config.iceServers[0].urls, 'stun:stun.cloudflare.com:3478');
    assert.ok(state.timeout > 0 && state.timeout <= 8000);
    for (const key of ['pcClosed', 'channelClosed', 'cleared']) assert.equal(state[key], 1, key);
    for (const key of ['onicecandidate', 'onicegatheringstatechange', 'onicecandidateerror']) {
      assert.equal(state.pc[key], null);
    }
  };
  return { device, state };
}

test('only public srflx data is read, normalized and deduplicated', async () => {
  let touched = false;
  const { device, state } = rtc(pc => {
    for (const type of ['host', 'relay', 'prflx', null]) {
      pc.onicecandidate({ candidate: { type, get address() { touched = true; } } });
    }
    for (const address of ['::1', '::ffff:10.0.0.1', 'fc00::4', '192.168.1.1', '100.64.1.1',
      '192.0.2.1', 'example.invalid', null, '8.8.8.8', '::ffff:8.8.8.8', '2606:4700:4700:0::1111']) {
      pc.onicecandidate({ candidate: {
        type: 'srflx', address,
        get relatedAddress() { touched = true; }, get candidate() { touched = true; }
      } });
    }
    pc.onicecandidate({ candidate: null });
  });
  const result = await device.stun();
  assert.equal(touched, false);
  assert.equal(result.status, 'ok');
  assert.deepEqual([...result.ips], ['8.8.8.8', '2606:4700:4700::1111']);
  state.verify();
});

test('empty, STUN failure and denied offers have distinct results and always close', async () => {
  for (const fail of [false, true]) {
    const { device, state } = rtc(pc => {
      if (fail) pc.onicecandidateerror({ errorCode: 701 });
      pc.iceGatheringState = 'complete';
      pc.onicegatheringstatechange();
    });
    const result = await device.stun();
    assert.equal(result.status, fail ? 'error' : 'empty');
    assert.equal(result.ips.length, 0);
    state.verify();
  }
  const { device, state } = rtc(null, () => Promise.reject(Error('REDACT')));
  const result = await device.stun();
  assert.equal(result.status, 'error');
  assert.doesNotMatch(result.message, /REDACT/);
  state.verify();
});

test('RTC timeout preserves partial facts and abort cancels uncompleted offers', async () => {
  for (const partial of [false, true]) {
    const { device, state } = rtc(() => {});
    const task = device.stun();
    if (partial) state.pc.onicecandidate({ candidate: { type: 'srflx', address: '1.1.1.1' } });
    state.fire();
    const result = await task;
    assert.equal(result.status, partial ? 'ok' : 'timeout');
    assert.equal(result.ips.length, partial ? 1 : 0);
    state.verify();
  }
  const { device, state } = rtc(() => assert.fail('already cancelled'), () => new Promise(() => {}));
  const controller = new AbortController();
  const task = device.stun({ signal: controller.signal });
  controller.abort();
  await assert.rejects(task, { name: 'AbortError' });
  await assert.rejects(device.stun({ signal: controller.signal }), { name: 'AbortError' });
  assert.equal(state.created, 1);
  state.verify();
});

const width = 160, height = 64, count = width * height * 4;
const picture = Uint8Array.from({ length: count }, (_, i) => (i * 17 + Math.floor(i / (width * 4))) % 256);
const sha256 = data => createHash('sha256').update(data).digest('hex');
const noop = () => {};
function graphics({ deny = false, masked = false, blank = false, lost = false, crypto = webcrypto } = {}) {
  const state = { sheets: [], extensions: [], disposed: 0, deleted: 0 };
  const ctx = {
    createLinearGradient: () => ({ addColorStop: noop }), fillRect: noop, beginPath: noop, arc: noop,
    fill: noop, moveTo: noop, bezierCurveTo: noop, lineTo: noop,
    getImageData() {
      if (deny) throw Error('REDACT');
      return { data: blank ? new Uint8ClampedArray(count) : new Uint8ClampedArray(picture) };
    }
  };
  const gl = {
    drawingBufferWidth: width, drawingBufferHeight: height,
    NO_ERROR: 0, RENDERER: 1, VENDOR: 2,
    createProgram: () => ({}), createBuffer: () => ({}), createShader: () => ({}),
    getShaderParameter: () => true, getProgramParameter: () => true, getError: () => 0,
    shaderSource: noop, compileShader: noop, attachShader: noop, bindAttribLocation: noop, linkProgram: noop,
    useProgram: noop, bindBuffer: noop, bufferData: noop, enableVertexAttribArray: noop, vertexAttribPointer: noop,
    viewport: noop, disable: noop, drawArrays: noop, deleteBuffer: noop, deleteProgram: noop,
    deleteShader() { state.deleted++; },
    isContextLost: () => lost,
    getParameter(k) {
      if (masked) throw Error('REDACT');
      return ({ 1: 'Mock renderer', 2: 'Mock vendor' })[k];
    },
    getExtension(name) {
      state.extensions.push(name);
      return { loseContext() { state.disposed++; } };
    },
    readPixels(x, y, w, h, format, type, array) {
      assert.equal(w, width);
      assert.equal(h, height);
      if (!blank) array.set(picture);
    }
  };
  const document = { createElement(name) {
    assert.equal(name, 'canvas');
    const canvas = { getContext: type => ({ '2d': ctx, webgl: gl })[type] };
    state.sheets.push(canvas);
    return canvas;
  } };
  return { device: load({ document, crypto }), state };
}

test('SHA-256 over fixed RGBA8 bytes with WebGL rows normalized, no unmasking or retained context', async () => {
  const { device, state } = graphics();
  const result = await device.fingerprint({ signal: new AbortController().signal });
  const reversedRows = Buffer.concat(Array.from({ length: height }, (_, y) =>
    picture.subarray((height - y - 1) * width * 4, (height - y) * width * 4)));
  assert.equal(result.canvas, sha256(picture));
  assert.equal(result.webgl, sha256(reversedRows));
  assert.equal(result.renderer, 'Mock renderer');
  assert.equal(result.vendor, 'Mock vendor');
  assert.equal(result.notes.length, 0);
  assert.deepEqual(state.extensions, ['WEBGL_lose_context']);
  assert.equal(state.disposed, 1);
  assert.equal(state.deleted, 2);
  assert.ok(state.sheets.every(canvas => canvas.width === 0 && canvas.height === 0));
});

test('denial, blank pixels and lost contexts do not produce misleading digests', async () => {
  const restricted = await graphics({ deny: true, masked: true }).device.fingerprint();
  assert.equal(restricted.canvas, '未知');
  assert.match(restricted.webgl, /^[0-9a-f]{64}$/);
  assert.equal(restricted.vendor, '未知');
  assert.equal(restricted.renderer, '未知');
  assert.doesNotMatch(restricted.notes.join(' '), /REDACT/);
  assert.ok(restricted.notes.length >= 2);
  const blank = await graphics({ blank: true }).device.fingerprint();
  assert.equal(blank.canvas, '未知');
  assert.equal(blank.webgl, '未知');
  const lost = await graphics({ lost: true }).device.fingerprint();
  assert.equal(lost.webgl, '未知');
  assert.equal(lost.canvas, sha256(picture));
});

test('abort stops in-flight digest and skips subsequent graphics work', async () => {
  const { device, state } = graphics({ crypto: { subtle: { digest: () => new Promise(() => {}) } } });
  const controller = new AbortController();
  const task = device.fingerprint({ signal: controller.signal });
  controller.abort();
  await assert.rejects(task, { name: 'AbortError' });
  await assert.rejects(device.fingerprint({ signal: controller.signal }), { name: 'AbortError' });
  assert.equal(state.sheets.length, 1);
});
