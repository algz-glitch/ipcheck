import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { withHomeLayout } from '../tools/home-layout.mjs';

const read = name => readFileSync(new URL('../'+name,import.meta.url),'utf8');
const ad = {brand:'Test', title:'Headline', description:'Details', url:'https://example.com/'};
const both = {primary:ad,footer:ad};
for (const file of ['index.html','blue/index.html']) {
  const page = read(file);
  const clean = withHomeLayout(page);
  test(file+' 未投放时不生成占位容器、素材、广告脚本或样式', () => {
    assert.doesNotMatch(clean,/pc-(?:placements|card|tail|row|globe|wave)|广告示例/);
    assert.equal(withHomeLayout(clean,{primary:null,footer:null}),clean);
    assert.equal(withHomeLayout(withHomeLayout(page,both)),clean);
    assert.equal(withHomeLayout(page,JSON.parse(read('src/placements.json')),{blue:file.startsWith('blue/')}),page);
  });
  test(file+' 两个位置相互独立，可重复构建和撤下', () => {
    const primary = withHomeLayout(clean,{primary:ad});
    assert.match(primary,/<aside class="pc-card"/);
    assert.doesNotMatch(primary,/<aside class="pc-tail"/);
    const tail = withHomeLayout(primary,{footer:ad});
    assert.doesNotMatch(tail,/<aside class="pc-card"/);
    assert.match(tail,/<aside class="pc-tail"/);
    const all = withHomeLayout(tail,both);
    assert.equal(withHomeLayout(all,both),all);
    assert.equal(all.match(/rel="sponsored noopener noreferrer"/g).length,2);
    assert.equal(all.match(/class="pc-disclosure">广告</g).length,2);
    assert.match(all,/@container overview \(max-width:800px\)[\s\S]*?\.pc-tail \{display:none\}/);
    for (const m of all.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(m[1]);
  });
}

const html = '<head></head><body><div id="dashboard"><div class="ov-secondary"></div></div></body>';
test('不完整素材和非 HTTPS 链接按空位处理，文字不能插入 HTML',()=>{
  for (const item of [{},null,{...ad,brand:' '},{...ad,description:''},{...ad,title:'a'.repeat(50)},
    ...['','http://example.com','javascript:void(0)','https://user@example.com','//example.com'].map(url=>({...ad,url}))]){
    assert.equal(withHomeLayout(html,{primary:item}),withHomeLayout(html));
  }
  const out=withHomeLayout(html,{primary:{...ad,title:'</template>',description:'<img src=x>'}});
  assert.ok(out.includes('&lt;/template&gt;') && out.includes('&lt;img src=x&gt;'));
  assert.doesNotMatch(out,/<img src=x>/);
});
test('注入区间缺损时拒绝覆盖原站',()=>{
  assert.throws(()=>withHomeLayout(html.replace('</head>','<!-- ipcheck:home-layout --></head>')));
  assert.throws(()=>withHomeLayout(html.replace('ov-secondary','other')));
});
