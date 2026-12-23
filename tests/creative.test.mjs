import test from 'node:test';
import assert from 'node:assert/strict';
import {renderPlacement as preview} from '../tools/render-placement.mjs';
import {renderPlacement,withHomeLayout} from '../tools/home-layout.mjs';

const image = 'media/placements/' + 'f8'.repeat(32) + '.webp';
const text = {brand:'示例',title:'接入测试',description:'示例说明',url:'https://example.com/?a=1&b=2'};
const ad = {...text, image, cta:'查看服务'};
const html = '<head></head><body><div id="dashboard"><div class="ov-secondary"></div></div></body>';

test('前端预览与静态站使用同一组件，原文案广告无须修改',()=>{
  assert.equal(preview,renderPlacement);
  assert.match(preview(text,'primary'),/pc-globe[\s\S]*了解服务/);
  assert.match(preview({...text,description:null,cta:''},'footer'),/pc-wave[\s\S]*了解方案/);
  assert.equal(preview({...text,image:null},'primary'),preview(text,'primary'));
  assert.equal(preview(ad,'other'),'');
  assert.equal(preview({...ad,cta:'按钮文字超过六字'},'primary'),'');
  assert.equal(preview({...ad,cta:'一二三四五六'},'primary').includes('一二三四五六'),true);
});

for (const slot of ['primary','footer']) {
  test(slot+' 保留一个带明确广告标记的链接，图片与按钮一致',()=>{
    const card = preview(ad,slot);
    assert.ok(card.includes('src="'+image+'"'));
    assert.ok(card.includes('href="https://example.com/?a=1&amp;b=2"'));
    assert.ok(card.includes('class="pc-label">查看服务</span>'));
    assert.ok(card.includes('class="pc-disclosure">广告</span>'));
    assert.match(card,/target="_blank" rel="sponsored noopener noreferrer" referrerpolicy="no-referrer"/);
    assert.equal(card.match(/<a /g).length,1);
    assert.equal(card.match(/<img /g).length,1);
    assert.doesNotMatch(card,/pc-(globe|wave)|<script|onclick=/);
    const escaped = preview({...ad,cta:'"><a>'},slot);
    assert.match(escaped,/&quot;&gt;&lt;a&gt;/);
    assert.doesNotMatch(escaped,/<a>/);
  });
  test(slot+' 主站、蓝版和托管图片路径均可撤回',()=>{
    const site = withHomeLayout(html);
    const absolute = {blue:true,mediaOrigin:'https://cdn.example.com/'};
    const active = withHomeLayout(html,{[slot]:ad});
    assert.ok(active.includes(preview(ad,slot)));
    const blue = withHomeLayout(active,{[slot]:ad},{blue:true});
    assert.ok(blue.includes('src="../'+image+'"'));
    const remote = withHomeLayout(blue,{[slot]:ad},absolute);
    assert.ok(remote.includes('src="https://cdn.example.com/'+image+'"'));
    assert.equal(withHomeLayout(remote,{},absolute),site);
  });
}

test('图片只能指向指定路径下的 WebP 文件，素材本身不能指定图片来源',()=>{
  for (const invalid of [true,{},'../'+image,'/'+image,'https://example.org/'+image,
    image+'?track=1',image+'#1',image+'" onerror="alert(1)',image+'\n',image.slice(1),
    image.replace('f8','F8'),image.replace('f8',''),image.replace('webp','svg')]){
    assert.equal(preview({...ad,image:invalid},'primary'),'');
  }
  for (const mediaOrigin of ['http://cdn.example.com','//cdn.example.com','https://user@cdn.example.com',
    'https://cdn.example.com/path','https://cdn.example.com/?id=1','data:bad']){
    assert.equal(preview(ad,'primary',{mediaOrigin}),'');
  }
  assert.equal(preview({...ad,mediaOrigin:'https://example.org'},'primary'),preview(ad,'primary'));
});
