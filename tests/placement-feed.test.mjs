import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { withHomeLayout } from '../tools/home-layout.mjs';
import { published } from '../src/placement-feed.mjs';
const feed='https://ipck-feed-71c4d.example.workers.dev';
const root=readFileSync(new URL('../index.html',import.meta.url),'utf8');
test('后台启用后只加载本站模块，重复构建不会留下旧广告或重复加载',()=>{
  const clean=withHomeLayout(root);
  const page=withHomeLayout(clean,{feed});
  assert.equal(withHomeLayout(page,{feed}),page);
  assert.equal(withHomeLayout(page),clean);
  assert.ok(page.includes(feed));
  assert.equal(page.split("import('/src/placement-feed.mjs?v=traffic1')").length,2);
  assert.doesNotMatch(page,/id="pc-placements"|pc-card|data-ad-slot|\/api\/state/);
  assert.throws(()=>withHomeLayout(clean,{feed:'https://untrusted.example/'}));
});
test('广告接口只读，禁止发送网页来源、Cookie 和查询内容',async t=>{
  const get=t.mock.method(globalThis,'fetch',async()=>Response.json({primary:null,footer:null}));
  assert.equal(await published('https://other.example'),null);
  assert.equal(get.mock.calls.length,0);
  assert.equal(await published(feed),null);
  const [url,init]=get.mock.calls[0].arguments;
  assert.equal(url,feed+'/v1/placements');
  assert.equal(init.credentials,'omit');
  assert.equal(init.referrerPolicy,'no-referrer');
  assert.equal(init.redirect,'error');
  assert.equal(init.body,undefined);
});
test('接口返回非广告时自动收起，已上架的内容能被读取',async t=>{
  const value={primary:{title:'试用'},footer:null};
  const get=t.mock.method(globalThis,'fetch',async()=>new Response('unknown',{status:503}));
  assert.equal(await published(feed),null);
  get.mock.mockImplementation(async()=>Response.json(value));
  assert.deepEqual(await published(feed),value);
});
test('编辑器的表单按钮与图标不会共用 ID',()=>{
  const html=readFileSync(new URL('../admin/index.html',import.meta.url),'utf8');
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  for(const id of ['publish','save','unpublish','upload','brand','cta','description','title','url'])assert.ok(ids.includes(id));
});
