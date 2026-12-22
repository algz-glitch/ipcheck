// Both checks are opt-in. Loading this file does not touch the network or graphics APIs.
(() => {
  'use strict';

  const abortError = () => new DOMException('自检已取消', 'AbortError');
  const checkAbort = signal => { if (signal?.aborted) throw abortError(); };

  // Public STUN endpoint documented at https://developers.cloudflare.com/realtime/turn/
  // No remote peer or signaling. Never parse candidate SDP or inspect host/related addresses.
  async function stun({ signal } = {}) {
    checkAbort(signal);
    let Peer;
    try { Peer = globalThis.RTCPeerConnection; } catch { /* access denied */ }
    if (typeof Peer !== 'function') {
      return { ips: [], status: 'unsupported', message: '浏览器不支持 WebRTC，或已禁用此功能。' };
    }
    return new Promise((resolve, reject) => {
      const ips = new Set();
      let pc, channel, timer, done = false, failed = false;

      function finish(status, message) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        if (pc) pc.onicecandidate = pc.onicegatheringstatechange = pc.onicecandidateerror = null;
        try { channel?.close(); } catch { /* already closed */ }
        try { pc?.close(); } catch { /* already closed */ }
        if (status === 'aborted') return reject(abortError());
        if (ips.size) {
          const partial = status === 'timeout' || status === 'error' || failed;
          return resolve({
            ips: [...ips], status: 'ok',
            message: partial ? '已取得公网地址，部分网络路径未返回结果。' : '已取得 STUN 返回的公网地址。'
          });
        }
        resolve({ ips: [], status, message });
      }
      const cancel = () => finish('aborted');
      const fail = () => finish('error', '无法完成 STUN 检测，请检查网络或浏览器的隐私设置。');
      const complete = () => failed ? fail() : finish('empty', '未取得公网映射地址，无法判断 WebRTC 出口。');
      signal?.addEventListener('abort', cancel, { once: true });
      timer = setTimeout(() => finish('timeout', '等待 STUN 响应超时，请稍后重试。'), 7000);
      try {
        pc = new Peer({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] });
        pc.onicecandidate = ({ candidate }) => {
          if (done) return;
          if (candidate === null) return complete();
          try {
            if (candidate?.type !== 'srflx') return;
            const item = globalThis.IPAddress.parse(candidate.address);
            if (item?.public) ips.add(item.ip);
          } catch { failed = true; }
        };
        pc.onicegatheringstatechange = () => {
          if (!done && pc.iceGatheringState === 'complete') complete();
        };
        // A single address family can fail while another still succeeds.
        pc.onicecandidateerror = () => { failed = true; };
        channel = pc.createDataChannel('ipcheck');
        pc.createOffer().then(offer => {
          if (!done) return pc.setLocalDescription(offer);
        }).catch(fail);
      } catch { fail(); }
    });
  }

  const width = 160, height = 64;
  function surface() {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  // Only a fixed geometric scene. No external resources, fonts or user content.
  function drawCanvas() {
    const canvas = surface();
    try {
      const ctx = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' });
      if (!ctx) return null;
      const sky = ctx.createLinearGradient(0, 0, width, height);
      sky.addColorStop(0, '#1766cf');
      sky.addColorStop(1, '#45eac4');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.beginPath();
      ctx.arc(109.5, 22.25, 14.75, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = 'rgba(47,32,133,0.65)';
      ctx.beginPath();
      ctx.moveTo(0, 38);
      ctx.bezierCurveTo(67, 4, 75, 80, width, 24);
      ctx.lineTo(width, height);
      ctx.lineTo(0, height);
      ctx.fill();
      return ctx.getImageData(0, 0, width, height).data;
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  function drawGL(gl) {
    // WebGL 1, a single full-screen triangle and a fixed gradient. No device-specific inputs.
    const program = gl.createProgram();
    const buffer = gl.createBuffer();
    const shaders = [];
    function attach(type, source) {
      const shader = gl.createShader(type);
      if (!shader) throw Error();
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error();
      gl.attachShader(program, shader);
    }
    try {
      if (!program || !buffer || gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) return null;
      attach(gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}');
      attach(gl.FRAGMENT_SHADER, [
        'precision mediump float;',
        'void main(){',
        '  vec2 uv=gl_FragCoord.xy/vec2(160.,64.);',
        '  vec2 d=(uv-vec2(.65,.6))*vec2(2.5,1.);',
        '  float k=smoothstep(.15,.32,length(d));',
        '  vec3 c=mix(vec3(.1,.35,.9),vec3(.1,.9,.72),.6*uv.x+.4*uv.y);',
        '  gl_FragColor=vec4(mix(vec3(.96),c,k),1.);',
        '}'
      ].join('\n'));
      gl.bindAttribLocation(program, 0, 'p');
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.viewport(0, 0, width, height);
      gl.disable(gl.DITHER);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const stride = width * 4;
      const pixels = new Uint8Array(stride * height);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) return null;
      // readPixels starts at the bottom left. Both digests use top-to-bottom RGBA8 rows.
      const result = new Uint8Array(pixels.length);
      for (let y = 0; y < height; y++) {
        result.set(pixels.subarray(y * stride, (y + 1) * stride), (height - 1 - y) * stride);
      }
      return result;
    } finally {
      gl.useProgram(null);
      shaders.forEach(shader => gl.deleteShader(shader));
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    }
  }

  function webgl(result) {
    const canvas = surface();
    let gl;
    try {
      gl = canvas.getContext('webgl', { alpha: false, depth: false, stencil: false, antialias: false });
      if (!gl || gl.isContextLost()) return null;
      // Use only the standard public strings, which may deliberately be generic.
      for (const key of ['renderer', 'vendor']) {
        try {
          const name = gl.getParameter(gl[key.toUpperCase()]);
          if (typeof name === 'string' && name.trim()) result[key] = name.trim();
        } catch { /* respect withheld values */ }
      }
      return drawGL(gl);
    } finally {
      try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* optional */ }
      canvas.width = canvas.height = 0;
    }
  }

  async function digest(pixels, signal) {
    checkAbort(signal);
    // A blank / uniform response is not a usable picture of either scene.
    if (pixels?.length !== width * height * 4 || !pixels.some((n, i) => n !== pixels[i % 4])) return null;
    const task = globalThis.crypto.subtle.digest('SHA-256', pixels);
    let cancel;
    try {
      const hash = signal ? await Promise.race([task, new Promise((_, reject) => {
        cancel = () => reject(abortError());
        signal.addEventListener('abort', cancel, { once: true });
        if (signal.aborted) cancel();
      })]) : await task;
      if (hash.byteLength !== 32) return null;
      return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    } finally {
      if (cancel) signal.removeEventListener('abort', cancel);
    }
  }

  async function fingerprint({ signal } = {}) {
    checkAbort(signal);
    const result = { canvas: '未知', webgl: '未知', renderer: '未知', vendor: '未知', notes: [] };
    if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
      result.notes.push('当前环境无法计算 SHA-256，请使用支持 Web Crypto 的浏览器并通过 HTTPS 打开。');
      return result;
    }
    for (const [key, label, draw] of [['canvas', 'Canvas', drawCanvas], ['webgl', 'WebGL', webgl]]) {
      checkAbort(signal);
      let hash;
      try { hash = await digest(draw(result), signal); } catch { /* do not expose browser error details */ }
      checkAbort(signal);
      if (hash) result[key] = hash;
      else result.notes.push(label + ' 未返回有效画面，可能不受支持或受到隐私保护限制。');
    }
    if (result.renderer === '未知' || result.vendor === '未知') {
      result.notes.push('浏览器未提供完整的 WebGL 渲染器或厂商信息。');
    }
    return result;
  }

  globalThis.IPDevice = Object.freeze({ stun, fingerprint });
})();
