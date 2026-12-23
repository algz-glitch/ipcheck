import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readState, mutate, getImage, publicFeed } from '../worker/store.mjs';

function db() {
  const data = new Map();
  return {
    data,
    async get(k){return structuredClone(data.get(k))},
    async put(k,v){
      if (v instanceof Uint8Array) assert.ok(v.byteLength<=96*1024);
      data.set(k,structuredClone(v));
    },
    async delete(k){return data.delete(k)}
  };
}

const ad = {brand:'测试',title:'标题',description:'描述',url:'https://example.com'};
const webp = 'UklGRhwAAABXRUJQVlA4TBAAAAAvAkAAAAfQm6xe/wMR0f8A';
const file = Buffer.from(webp,'base64');
const path = 'media/placements/'+createHash('sha256').update(file).digest('hex')+'.webp';
const cmd = (revision,action,item,slot='primary') => ({revision,action,item,slot});
const invalid = {status:400};
const empty = {primary:null,footer:null};

test('发布和下架各自保留独立的草稿与公开版本',async()=>{
  const storage=db();
  assert.deepEqual(await readState(storage),{revision:0,primary:{draft:null,live:null},footer:{draft:null,live:null}});
  const draft=await mutate(storage,cmd(0,'save',{brand:' 测试 '}));
  assert.equal(draft.primary.draft.brand,'测试');
  assert.equal(draft.primary.draft.cta,'');
  assert.equal(draft.primary.draft.image,'');
  assert.equal(draft.primary.draft.title,'');
  assert.equal(draft.revision,1);
  assert.deepEqual(await publicFeed(storage),empty);
  await assert.rejects(mutate(storage,cmd(1,'publish')),invalid);
  const live=await mutate(storage,cmd(1,'publish',ad));
  assert.deepEqual(live.primary.draft,live.primary.live);
  assert.equal(live.primary.live.updatedAt,new Date(live.primary.live.updatedAt).toISOString());
  const partial=await mutate(storage,cmd(2,'save',{title:'新草稿'}));
  assert.deepEqual(await publicFeed(storage),{primary:live.primary.live,footer:null});
  const offline=await mutate(storage,cmd(3,'unpublish'));
  assert.equal(offline.primary.live,null);
  assert.deepEqual(offline.primary.draft,partial.primary.draft);
  assert.deepEqual(await publicFeed(storage),empty);
  const footer=await mutate(storage,cmd(4,'publish',{...ad,description:'',title:'超出主广告位的字数但在页尾可用'},'footer'));
  assert.deepEqual(await publicFeed(storage),{primary:null,footer:footer.footer.live});
});

test('版本冲突、空广告、危险链接和非法字段不会改变已保存的状态',async()=>{
  const storage=db();
  const state=await mutate(storage,cmd(0,'publish',ad));
  await assert.rejects(mutate(storage,cmd(0,'unpublish')),{status:409});
  for(const bad of [null,cmd(1,'save',ad,'__proto__'),cmd(1,'remove',ad),cmd(1,'publish',{}),
    ...[{title:'x'.repeat(13)},{brand:'x'.repeat(9)},{description:'y'.repeat(19)},{cta:'a'.repeat(7)},
        {url:42},{url:'javascript:void(0)'},{url:'//example.com'},{url:'http://example.com'},
        {url:'https://u:p@example.com'},{image:'https://example.com/a.png'},{image:path}].map(item=>cmd(1,'save',item)),
    ...['AA','<svg>','data:image/webp;base64,'+webp,'dGVzdA==','A'.repeat(700000)].map(webp=>({...cmd(1,'save',ad),webp})),
    {...cmd(1,'save',{...ad,image:path.replace(/[0-9a-f]{64}/,'0'.repeat(64))}),webp}
  ]) await assert.rejects(mutate(storage,bad),invalid);
  assert.deepEqual(await readState(storage),state);
  assert.equal(storage.data.size,1);
});

test('私有草稿素材仅在上架时公开，跨广告位复用直到最后一个引用被移除',async()=>{
  const storage=db();
  const draft=await mutate(storage,{...cmd(0,'save',ad),webp});
  assert.equal(draft.primary.draft.image,path);
  assert.equal(await getImage(storage,path),null);
  assert.deepEqual(Buffer.from(await getImage(storage,path,true)),file);
  await mutate(storage,cmd(1,'publish'));
  assert.deepEqual(Buffer.from(await getImage(storage,'/'+path)),file);
  await mutate(storage,cmd(2,'save',ad));
  assert.ok(await getImage(storage,path));
  await mutate(storage,cmd(3,'save',{...ad,image:path},'footer'));
  await mutate(storage,cmd(4,'unpublish'));
  assert.equal(await getImage(storage,path),null);
  assert.equal(await getImage(storage,path,'false'),null);
  assert.ok(await getImage(storage,path,true));
  await mutate(storage,cmd(5,'publish',undefined,'footer'));
  assert.ok(await getImage(storage,path));
  await mutate(storage,cmd(6,'publish',ad,'footer'));
  assert.equal(await getImage(storage,path,true),null);
  assert.equal(storage.data.size,1);
});

// Add a 512x256 uncompressed alpha plane to a small solid-colour VP8 image.
function largeFile() {
  const vp8=Buffer.from('UklGRjwBAABXRUJQVlA4IDABAADQHgCdASoAAgABPqlUp08mJKOiIAgAwBUJaW7hd2EbQA8AonIe+2TkPfbJyHvtk5KTD32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIe+2TkPfbHAAA/v+7WP+rSaRef6D4sqVqbgec67wlpwMGskknCWnA2hswK0gQAAAAAAAAAAAAAAAA','base64');
  const head=Buffer.from('524946460000000057454250565038580a00000010000000ff0100ff0000414c50480100020000','hex');
  const result=Buffer.concat([head,Buffer.alloc(512*256,170),Buffer.alloc(1),vp8.subarray(12)]);
  result.writeUInt32LE(result.length-8,4);
  return result;
}

test('大图分块写入和读取，写入途中失败不会发布不完整的素材',async()=>{
  const storage=db(), big=largeFile();
  const update={...cmd(0,'publish',ad),webp:big.toString('base64')};
  const put=storage.put;
  let count=0;
  storage.put=async (k,v)=>{
    if (++count===2) throw new Error('存储空间不足');
    return put(k,v);
  };
  await assert.rejects(mutate(storage,update),/存储空间不足/);
  assert.deepEqual(await publicFeed(storage),empty);
  assert.equal(storage.data.size,0);
  storage.put=put;
  const after=await mutate(storage,update);
  const image=after.primary.live.image;
  assert.deepEqual(Buffer.from(await getImage(storage,image)),big);
  const chunks=[...storage.data].filter(([,v])=>v instanceof Uint8Array);
  assert.equal(chunks.length,2);
  storage.data.delete(chunks[1][0]);
  assert.equal(await getImage(storage,image),null);
  await assert.rejects(mutate(storage,cmd(1,'save',{...ad,image})),invalid);
});
