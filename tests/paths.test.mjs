import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import verifier from '../local/verify.cjs';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8').replaceAll('\r', '');
const site = 'https://ipck.top/';

test('主站和蓝版共用首页布局，保留各自功能与蓝版工具下载地址', () => {
  const main = read('index.html'), blue = read('blue/index.html');
  const download = /href="([^"]*IPCheck-Local\.zip)"/;
  for (const html of [main,blue]) {
    assert.ok(html.includes(read('src/home-layout.css').trim()));
    assert.match(html,/id="homeLocal"/);
    assert.match(html,/id="homeProfile"/);
    assert.match(html,/id="heroIP"/);
  }
  assert.doesNotMatch(main,/class="ov-apps"|id="runPlatforms"/);
  assert.match(main,/class="contact"/);
  assert.match(blue,/class="ov-apps"/);
  assert.match(blue,/id="runPlatforms"/);
  const link = blue.match(download)?.[1];
  assert.ok(link);
  assert.equal(new URL(link, site + 'blue/').href, site + 'IPCheck-Local.zip');
});

test('本机工具在 HTTPS 主域名导入检测结果，跳过自动 IP 查询', () => {
  const code = verifier.encode(Array.from({ length: 6 }, () => ['offline', '']));
  assert.equal(verifier.resultUrl(code), site + '?auto=0#verify=' + code);
});
