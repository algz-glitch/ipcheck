import { test } from 'node:test';
import assert from 'node:assert/strict';
import verifier from '../local/verify.cjs';
import '../src/unlock.js';

const { decode, fresh, verdict } = globalThis.IPUnlock;
const now = 1_800_000_000;
function signals() {
  return [
    ['chat', 'US'], ['auth', 'DE'], ['chat', ''],
    ['catalog', 'GB'], ['offer', 'CA'], ['offer', 'JP']
  ];
}
const localCode = value => 'IPC2-' + Buffer.from(JSON.stringify(value)).toString('base64url');
const addonCode = (index, time = now) => 'IC1-' + index + '-' + time + '-OK';
const read = raw => decode(raw, now);
const imported = state => ({ kind: 'local', at: now, rows: signals().map(() => [state, '']) });

test('本地工具 IPC2 编解码往返只包含时间、六行状态和国家或地区代码', t => {
  t.mock.method(Date, 'now', () => now * 1000 + 999);
  const rows = signals();
  const code = verifier.encode(rows);
  assert.match(code, /^IPC2-[A-Za-z0-9_-]{20,600}$/);
  const decoded = read('  ' + code + '\n');
  assert.deepEqual(decoded, { kind: 'local', at: now, rows });
  assert.equal(verifier.encode(decoded.rows), code);
});

test('两类结果均限制 15 分钟有效期和 30 秒未来容差，时间要求为整秒', () => {
  for (const at of [now - 899, now, now + 30]) {
    assert.equal(fresh(at, now), true);
    assert.equal(read(addonCode(2, at)).at, at);
    assert.equal(read(localCode([at, signals()])).at, at);
  }
  for (const at of [now - 900, now + 31, now * 1000, now - 0.3, String(now), null, -1]) {
    assert.equal(fresh(at, now), false);
    assert.throws(() => read(localCode([at, signals()])));
  }
  for (const at of [now - 900, now + 31]) {
    assert.throws(() => read(addonCode(1, at)), /过期|时间/);
  }
  assert.equal(fresh(NaN, now), false);
  assert.equal(fresh(Infinity, now), false);
});

test('拒绝非字符串、伪造成功文字、非法序号、拼接或畸形结果码', () => {
  const code = addonCode(0);
  for (const raw of [undefined, null, {}, [], 1, '', '已解锁', 'OK', 'IC1-0-OK', 'IPC2-OK',
    addonCode(6), addonCode(-1), addonCode('00'), addonCode(1, now * 1000), code.toLowerCase(),
    code + '-OK', code + '\n' + code, code + '<script>', code.replace('OK', 'PASS'),
    'IPC2-' + 'x'.repeat(701), 'IPC2-' + 'A'.repeat(21), localCode([now, signals()]) + '=',
    localCode({ at: now, rows: signals() }), localCode([now, signals(), true]),
    localCode([now, signals().slice(1)]), localCode([now, [...signals(), ['auth', '']]])]) {
    assert.throws(() => read(raw));
  }
});

test('本地码只接受固定平台的匿名证据，拒绝伪造状态、类型、HTML 和越权地区字段', () => {
  for (const [index, bad] of [
    [0, ['ok', '']], [0, ['verified', 'US']], [0, ['__proto__', '']], [0, ['toString', '']],
    [0, ['chat', '<b>']], [0, ['chat', 'gb']], [0, ['chat', 'ZZ']], [1, ['auth', 'EU']],
    [2, ['chat', 'DE']], [2, ['auth', 'US']], [3, ['chat', 'US']], [3, ['offer', 'US']],
    [0, ['catalog', 'US']], [4, ['catalog', '']], [5, ['blocked', 'CA']], [5, ['limit', 'US']],
    [5, ['challenge', 'US']], [5, ['offline', 'US']], [0, ['chat', 'GB', true]],
    [0, ['chat', 123]], [0, [true, 'US']], [0, null], [0, { state: 'chat' }]
  ]) {
    const rows = signals();
    rows[index] = bad;
    assert.throws(() => read(localCode([now, rows])));
  }
});

test('边缘定位、内容地区、注册市场和套餐市场分开标注，Gemini 不推导地区', () => {
  const local = read(localCode([now, signals()]));
  const entries = local.rows.map((_, i) => verdict(i, local, undefined, now));
  assert.deepEqual(entries.map(r => r.source), ['站点边缘定位', '站点边缘定位', '', '注册市场', '内容地区', '套餐市场']);
  entries.forEach((r, i) => {
    const code = local.rows[i][1];
    if (code) assert.ok(r.region.endsWith(code));
    else assert.equal(r.region, '—');
    assert.notEqual(r.label, '已解锁');
  });
  assert.match(entries[0].detail, /未验证回复/);
  assert.match(entries[3].detail, /未验证正片/);
  assert.match(entries[4].detail, /未验证会员权益/);
});

test('匿名证据不能单独标为解锁，限流、失败、拒绝和人机验证也不等于地区被封', () => {
  for (const state of ['auth', 'challenge', 'unknown', 'timeout', 'limit', 'unavailable', 'offline', 'rejected', 'redirect']) {
    const local = read(localCode([now, imported(state).rows]));
    for (let i = 0; i < 6; i++) {
      const observation = verdict(i, local, null, now);
      assert.ok(!['已解锁', '未解锁'].includes(observation.label), state);
      assert.equal(observation.region, '—');
    }
  }
  assert.equal(verdict(0, imported('blocked'), null, now).label, '未解锁');
});

test('单项扩展结果分平台失效，明确地区限制与同时有效的功能证据显示冲突', () => {
  const results = [new RegExp('回复'), /回复/, /回复/, /正片/, /Premium/, /曲目/];
  for (let i = 0; i < 6; i++) {
    // The current format is a user-supplied observation, not proof of origin.
    const observation = read(addonCode(i));
    assert.deepEqual(observation, { kind: 'addon', index: i, at: now });
    const accepted = verdict(i, null, observation.at, now);
    assert.equal(accepted.label, '已解锁');
    assert.match(accepted.detail, results[i]);
    assert.equal(accepted.region, '—');
    const conflict = verdict(i, imported('blocked'), observation.at, now);
    assert.equal(conflict.label, '结果冲突');
    assert.equal(conflict.tone, 'alert');
    assert.equal(verdict(i, imported('blocked'), now - 900, now).label, '未解锁');
    assert.notEqual(verdict(i, null, observation.at, now + 900).label, '已解锁');
  }
});

test('旧匿名测量失效后不沿用地区、冲突或套餐提示', () => {
  const stale = { kind: 'local', at: now - 900, rows: signals() };
  const idle = verdict(5, stale, null, now);
  assert.equal(idle.region, '—');
  assert.equal(idle.source, '');
  assert.notEqual(idle.label, '套餐开放');
  const freshObservation = verdict(5, stale, now, now);
  assert.equal(freshObservation.region, '—');
  assert.equal(freshObservation.label, '已解锁');
});
