import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { prepareImage, validateWebP } from '../admin/image.mjs';

// 3x2 pixel WebP fixtures, with and without an alpha plane and ancillary data.
const fixture = s => Buffer.from(s,'base64');
const lossy = fixture('UklGRjgAAABXRUJQVlA4ICwAAADQAQCdASoDAAIAAUAmJaACdLoB+AADsAD++X2//zNDPJR5cP/FnIxHZeAAAA==');
const lossless = fixture('UklGRhwAAABXRUJQVlA4TBAAAAAvAkAAAAfQm6xe/wMR0f8A');
const alpha = fixture('UklGRloAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAWlpaWlpaAFZQOCAsAAAA0AEAnQEqAwACAAFAJiWgAnS6AfgAA7AA/vl9v/8zQzyUeXD/xZyMR2XgAAA=');
const exif = fixture('UklGRlYAAABXRUJQVlA4WAoAAAAIAAAAAgAAAQAAVlA4ICwAAADQAQCdASoDAAIAAUAmJaACdLoB+AADsAD++X2//zNDPJR5cP/FnIxHZeAAAEVYSUYEAAAAdGVzdA==');
const asFile = (data,type='image/webp') => new Blob([data],{type});

test('广告图允许静态有损、无损和透明 WebP，兼容带偏移量的数组',()=>{
  for (const original of [lossy,lossless,alpha]) {
    const offset = Buffer.concat([Buffer.alloc(8),original]).subarray(8);
    for (const bytes of [offset, Uint8Array.from(original).buffer]) {
      assert.deepEqual(validateWebP(bytes),{width:3,height:2});
    }
  }
});

test('拒绝伪造的 WebP、截断、未清理的 EXIF 和重复帧',()=>{
  for (const file of [null, Buffer.from('<svg/>'),exif,new Uint8Array(524289)]) {
    assert.throws(()=>validateWebP(file));
  }
  for (const file of [lossy,lossless,alpha]) {
    for (let n=0; n<file.length; n++) {
      const truncated = Buffer.from(file.subarray(0,n));
      if (n>=12) truncated.writeUInt32LE(n-8,4);
      assert.throws(()=>validateWebP(truncated));
    }
  }
  for (const tail of [lossless.subarray(12),Buffer.from('ANIM\x02\0\0\0\0\0'),Buffer.from('ipcheck')]) {
    const modified = Buffer.concat([lossy,tail]);
    modified.writeUInt32LE(modified.length-8,4);
    assert.throws(()=>validateWebP(modified));
  }
});

test('拒绝超宽、动画、画布与帧尺寸不一致等异常编码',()=>{
  for (const [file,at,v] of [[alpha,20,18],[alpha,24,9],[alpha,38,255],
                             [lossy,20,1],[lossy,23,0],[lossy,27,64],
                             [lossless,20,0],[lossless,22,255],[lossless,24,224]]) {
    const bytes = Buffer.from(file);
    bytes[at]=v;
    assert.throws(()=>validateWebP(bytes));
  }
});

test('在解码前拦截伪造 MIME、非图片、过大的原始文件及高像素图',async()=>{
  await assert.rejects(prepareImage(asFile(lossy,'image/png')),/类型/);
  await assert.rejects(prepareImage(asFile('<svg/>','image/png')),/仅支持/);
  await assert.rejects(prepareImage(asFile(new Uint8Array(8388609))),/8 MiB/);
  const jpeg = Buffer.from('ffd8ffc0000b081388138801011100ffd9','hex');
  await assert.rejects(prepareImage(asFile(jpeg,'image/jpeg')),/2400 万/);
  const png = Buffer.alloc(33);
  png.write('89504e470d0a1a0a0000000d49484452','hex');
  png.writeUInt32BE(10000,16);
  png.writeUInt32BE(1,20);
  await assert.rejects(prepareImage(asFile(png,'image/png')),/8192/);
});

test('画布压缩会重试，清理元数据并使用实际 WebP 内容生成名称',async()=>{
  const bitmap = {width:3,height:2,close(){this.closed=true}};
  let attempts = 0;
  const canvas = {
    getContext(){return {drawImage(){}}},
    toBlob(done,type){
      assert.equal(type,'image/webp');
      done(asFile(++attempts===1 ? new Uint8Array(524289) : exif));
    }
  };
  globalThis.document={createElement:()=>canvas};
  globalThis.createImageBitmap=async()=>bitmap;
  try {
    const result = await prepareImage(asFile(exif));
    assert.equal(bitmap.closed,true);
    assert.equal(attempts,2);
    assert.equal(result.blob.type,'image/webp');
    assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()),lossy);
    assert.equal(result.image,'media/placements/'+createHash('sha256').update(lossy).digest('hex')+'.webp');
    assert.equal(result.width,3);
    assert.equal(result.height,2);
    canvas.toBlob=done=>done(asFile(alpha));
    assert.deepEqual(Buffer.from(await (await prepareImage(asFile(alpha))).blob.arrayBuffer()),alpha);
    canvas.toBlob=done=>done(asFile('','image/png'));
    await assert.rejects(prepareImage(asFile(lossless)),/浏览器无法导出/);
  } finally {
    delete globalThis.document;
    delete globalThis.createImageBitmap;
  }
});
