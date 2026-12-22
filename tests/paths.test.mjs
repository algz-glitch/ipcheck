import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import verifier from '../local/verify.cjs';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8').replaceAll('\r', '');
const site = 'https://algz-glitch.github.io/ipcheck/';

test('原网址和 /blue/ 共用页面，下载链接都指向根目录的工具包', () => {
  const main = read('index.html'), blue = read('blue/index.html');
  const download = /href="([^"]*IPCheck-Local\.zip)"/;
  for (const [base, html] of [[site, main], [site + 'blue/', blue]]) {
    const link = html.match(download)?.[1];
    assert.ok(link);
    assert.equal(new URL(link, base).href, site + 'IPCheck-Local.zip');
  }
  assert.ok(blue.replaceAll('href="../IPCheck-Local.zip"', 'href="./IPCheck-Local.zip"') === main);
});

test('本机工具在原网址导入检测结果，跳过自动 IP 查询', () => {
  const code = verifier.encode(Array.from({ length: 6 }, () => ['offline', '']));
  assert.equal(verifier.resultUrl(code), site + '?auto=0#verify=' + code);
});
