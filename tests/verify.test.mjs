import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import verifier from '../local/verify.cjs';

const { paths, check, classify, labels } = verifier;
const samples = [
  '<main>ChatGPT</main><textarea id="prompt-textarea" placeholder="Ask anything"></textarea>',
  '<main>Claude</main><div role="textbox" contenteditable="true"></div>',
  '<main>Gemini</main><textarea placeholder="Ask Gemini"></textarea>',
  '<script>{"country":"CA","consumer_available":true}</script><button>Get Started</button><p>Membership</p>',
  '<script>{"GL":"DE"}</script><button>Try YouTube Premium</button><p>Individual plan, 10 per month</p>',
  '<script>{"market":"gb"}</script><h1>Premium Individual</h1><p>10/month</p>'
];
const expected = [
  ['chat', ''], ['chat', ''], ['chat', ''], ['catalog', 'CA'], ['offer', 'DE'], ['offer', 'GB']
];
const page = (i, doc = samples[i], code = 200, url = paths[i]) => ({ code, doc, url });
const checked = async (i, responses) => {
  const calls = [];
  const value = await check(i, async (url, signal) => {
    const response = responses[calls.length];
    calls.push({ url, signal });
    if (!response || response instanceof Error) throw response || Error('unexpected request');
    return { url, ...response };
  });
  return { value, urls: calls.map(call => call.url), calls };
};

test('六平台匿名功能信号分别指向对话入口、当地注册或套餐，不等于已验证订阅或播放', () => {
  assert.deepEqual(paths.map(url => new URL(url).hostname), [
    'chatgpt.com', 'claude.ai', 'gemini.google.com', 'www.netflix.com', 'www.youtube.com', 'www.spotify.com'
  ]);
  for (const [i, html] of samples.entries()) {
    assert.equal(new URL(paths[i]).protocol, 'https:');
    const row = classify(i, page(i, html));
    assert.deepEqual(row, expected[i]);
    assert.doesNotMatch(labels[row[0]], /已解锁|会员有效|正片可播/);
    assert.deepEqual(classify(i, page(i, '<p>Welcome</p>')), ['unknown', '']);
    assert.deepEqual(classify(i, page(i, '')), ['unknown', '']);
  }
});

test('明确地区限制可识别，通用 403、451 和浏览器验证不能误报为地理限制', () => {
  for (let i = 0; i < paths.length; i++) {
    for (const [code, text] of [
      [403, 'Unsupported country, region, or territory'],
      [451, 'Service isn&#39;t available in your country'],
      [200, 'This service is not yet supported in your area'],
      [200, '您所在的地区暂时无法使用']
    ]) assert.deepEqual(classify(i, page(i, text, code)), ['blocked', '']);
    for (const [code, state] of [[403, 'rejected'], [451, 'rejected'], [401, 'auth'],
      [429, 'limit'], [502, 'unavailable'], [404, 'unknown']]) {
      assert.deepEqual(classify(i, page(i, samples[i], code)), [state, '']);
    }
    for (const challenge of ['Just a moment…', 'Verify you are human', 'Checking your browser']) {
      assert.deepEqual(classify(i, page(i, challenge + ' ' + samples[i])), ['challenge', '']);
    }
    assert.deepEqual(classify(i, { ...page(i), challenge: true }), ['challenge', '']);
  }
});

test('不把脚本里的地区翻译当作可见限制，不接受单独的登录文案或不完整广告', () => {
  for (const element of ['template', 'script', 'style', 'noscript', 'svg']) {
    const code = '<' + element + '>Unsupported country, region, or territory</' + element + '>';
    for (let i = 0; i < paths.length; i++)
      assert.deepEqual(classify(i, page(i, code + samples[i])), expected[i]);
  }
  for (const i of [0, 1, 2, 3, 4]) assert.deepEqual(classify(i, page(i, 'Sign in')), ['auth', '']);
  for (const [i, text] of [
    [0, '<script>Ask anything</script> ChatGPT'], [1, 'Message'], [2, '<template><textarea id="message"></textarea></template>'],
    [3, 'Get started. Membership'], [3, '<script>{"consumer_available":true}</script>'],
    [4, 'Get Premium. Individual plan.'], [4, 'Family plan, 10 per month'], [5, 'Premium Family'], [5, '10/month']
  ]) assert.deepEqual(classify(i, page(i, text)), ['unknown', '']);
});

test('市场字段按平台解释，冲突、占位、错误格式和无关平台字段不提供地区', () => {
  assert.deepEqual(classify(3, page(3, samples[3] + '<script>{"country":"JP"}</script>')), ['catalog', '']);
  assert.deepEqual(classify(4, page(4, samples[4] + '<script>{"contentRegion":"US"}</script>')), ['offer', '']);
  assert.deepEqual(classify(5, page(5, samples[5], 200, 'https://www.spotify.com/us/premium/')), ['offer', '']);
  for (const code of ['EU', 'XX', 'AQ', 'ZZ', 'UN', 'USA', '51']) {
    assert.deepEqual(classify(4, page(4, samples[4].replace('DE', code))), ['offer', '']);
  }
  assert.deepEqual(classify(4, page(4, samples[4].replace('"GL"', '"country"'))), ['offer', '']);
  assert.deepEqual(classify(2, page(2, samples[2] + '<script>{"country":"FR"}</script>')), ['chat', '']);
  assert.deepEqual(classify(5, page(5, 'Premium Duo 10/month', 200, 'https://www.spotify.com/gb-en/premium/')), ['offer', 'GB']);
});

test('固定同站跳转仅接受受限路径，使用同一超时信号，循环最多跟随三次', async () => {
  const same = await checked(5, [
    { code: 302, to: '/gb-en/premium/' }, { code: 200, doc: 'Premium Duo 10/month' }
  ]);
  assert.deepEqual(same.value, ['offer', 'GB']);
  assert.deepEqual(same.urls, [paths[5], 'https://www.spotify.com/gb-en/premium/']);
  assert.ok(same.calls[0].signal instanceof AbortSignal);
  assert.equal(same.calls[0].signal, same.calls[1].signal);
  const loop = await checked(4, Array(5).fill({ code: 302, to: '/premium' }));
  assert.deepEqual(loop.value, ['redirect', '']);
  assert.ok(loop.urls.length <= 4);
});

test('拒绝跨站、伪相似域名、明文、非标准端口、用户信息、片段、查询及未授权路径', async () => {
  for (const to of ['', 'https://example.org/premium', '//example.org/premium',
    'https://www.spotify.com.example.org/premium', 'http://www.spotify.com/premium',
    'https://www.spotify.com:4443/premium/', 'https://example@www.spotify.com/premium/',
    '/premium?mode=test', '/premium#example', '/account/', '/gb/%70remium/', 'data:text/plain,test']) {
    const { value, urls } = await checked(5, [{ code: 302, to }]);
    assert.deepEqual(value, ['redirect', ''], to);
    assert.deepEqual(urls, [paths[5]]);
  }
  for (const [index, to] of [[0, 'https://auth.openai.com/'], [2, 'https://accounts.google.com/'],
    [5, 'https://accounts.spotify.com/']]) {
    const { value, urls } = await checked(index, [{ code: 303, to }]);
    assert.deepEqual(value, ['auth', '']);
    assert.deepEqual(urls, [paths[index]]);
  }
});

test('仅 ChatGPT、Claude 通过同源边缘响应取 loc，忽略其他数据和非成功响应', async () => {
  for (const i of [0, 1]) {
    const trace = new URL('/cdn-cgi/trace', paths[i]).href;
    const { value, urls } = await checked(i, [page(i), { code: 200, doc: 'ip=hidden\r\ncolo=XXX\r\nloc=SG\r\n' }]);
    assert.deepEqual(value, ['chat', 'SG']);
    assert.deepEqual(urls, [paths[i], trace]);
    for (const response of [{ code: 200, doc: 'loc=ZZ' }, { code: 200, doc: 'loc=XX' },
      { code: 200, doc: 'other=loc=JP' }, { code: 200, doc: 'loc=FR', challenge: true },
      { code: 302, to: 'https://example.org/', doc: 'loc=CA' }, { code: 403, doc: 'loc=CA' },
      Error('failed')]) {
      const r = await checked(i, [page(i), response]);
      assert.deepEqual(r.value, ['chat', '']);
      assert.deepEqual(r.urls, [paths[i], trace]);
    }
    const blocked = await checked(i, [page(i, 'Not available in your country')]);
    assert.deepEqual(blocked.value, ['blocked', '']);
    assert.deepEqual(blocked.urls, [paths[i]]);
  }
  for (const i of [2, 3, 4, 5]) {
    const { urls } = await checked(i, [page(i)]);
    assert.deepEqual(urls, [paths[i]]);
  }
});

test('优先处理人机验证，网络错误和超时状态互异且不泄漏异常文本', async t => {
  const challenge = await checked(2, [{ code: 302, to: '/app', challenge: true }]);
  assert.deepEqual(challenge.value, ['challenge', '']);
  assert.deepEqual(challenge.urls, [paths[2]]);
  assert.deepEqual((await checked(0, [Error('sensitive error text')])).value, ['offline', '']);
  t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
  assert.deepEqual((await checked(4, [Error('ignored details')])).value, ['timeout', '']);
});

test('离线模拟底层 HTTPS，保持无凭据请求，遇到 cf-mitigated 立即停止读正文', async t => {
  const calls = [];
  let destroyed = false;
  t.mock.method(https, 'get', (url, options, callback) => {
    calls.push({ url, options });
    const res = Object.assign(new EventEmitter(), {
      statusCode: 403, headers: { 'cf-mitigated': 'challenge' }, destroy: () => { destroyed = true; }
    });
    queueMicrotask(() => callback(res));
    return new EventEmitter();
  });
  assert.deepEqual(await check(4), ['challenge', '']);
  assert.equal(destroyed, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, paths[4]);
  const headers = Object.keys(calls[0].options.headers).map(s => s.toLowerCase());
  assert.ok(!headers.some(h => ['cookie', 'referer', 'authorization', 'proxy-authorization'].includes(h)));
});

test('浏览器脚本和本机工具共用同一判定，不依赖 DOM 或 Node 传输层', async () => {
  const context={URL};
  runInNewContext(readFileSync(new URL('../src/platform-core.js',import.meta.url),'utf8'),context);
  const core=context.IPPlatformCore;
  assert.ok(Object.isFrozen(core)&&Object.isFrozen(core.paths));
  assert.deepEqual(Array.from(core.paths),paths);
  for(const [index,doc] of samples.entries()){
    const state=await core.check(index,async url=>({code:200,url,doc}),new AbortController().signal);
    assert.deepEqual(Array.from(state),expected[index]);
  }
});

test('缺失、超限或不可信的文档和跳转无法贡献结果',async()=>{
  const huge=' '.repeat(4*1024*1024);
  for(const doc of [null,{},huge+samples[0],'<script>'+samples[0],'<'.repeat(200)+'<!--'+samples[0]]){
    assert.deepEqual(classify(0,page(0,doc)),['unknown','']);
  }
  const trace=await checked(1,[page(1),{code:200,doc:'loc=CA\n'+' '.repeat(65536)}]);
  assert.deepEqual(trace.value,['chat','']);
  const wrong=await checked(5,[page(5,samples[5],200,'https://example.org/us/premium/')]);
  assert.deepEqual(wrong.value,['redirect','']);
  const hidden=await checked(5,[{code:302,to:'http://['}]);
  assert.deepEqual(hidden.value,['redirect','']);
  const auth=await checked(4,[{code:302,to:'https://accounts.spotify.com/'}]);
  assert.deepEqual(auth.value,['redirect','']);
  for(const index of [0.5,-1,6,null,'0']){
    const result=await checked(index,[page(2)]);
    assert.deepEqual(result.calls,[]);
    assert.deepEqual(result.value,['unknown','']);
  }
});

test('跳过隐藏文案、FAQ 与禁用的对话输入框，明确的地区拒绝优先于入口信号',()=>{
  for(const doc of [
    'ChatGPT Ask anything',
    'Why is the service not available in your area?',
    'If the service is not available in your area, try again later.',
    '<!--Unsupported country, region, or territory-->',
    '<textarea name="message" disabled></textarea>',
    '<div role="textbox" aria-hidden="true" contenteditable="true"></div>',
    '<textarea placeholder="Tell us what happened"></textarea>',
    '<input id="prompt-textarea" type="hidden">'
  ])assert.deepEqual(classify(0,page(0,doc)),['unknown','']);
  assert.deepEqual(classify(2,page(2,'不支持您所在的地区'+samples[2])),['blocked','']);
  assert.deepEqual(classify(0,page(0,'<div contenteditable="true" id="prompt-textarea"></div>')),['chat','']);
});

test('取消后不开始请求，传输层不响应取消时立即结束且不继续跳转',async()=>{
  let calls=0,resolve;
  const request=()=>{calls++;return new Promise(done=>{resolve=done})};
  assert.deepEqual(await check(1,request,AbortSignal.abort()),['timeout','']);
  assert.equal(calls,0);
  const job=new AbortController();
  const result=check(1,request,job.signal);
  job.abort();
  assert.deepEqual(await result,['timeout','']);
  resolve({code:302,to:'/login'});
  await Promise.resolve();
  assert.equal(calls,1);
});
