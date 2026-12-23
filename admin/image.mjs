const maxSource = 8 * 1024 * 1024;
const maxOutput = 512 * 1024;
const maxEdge = 1600;
const bad = () => { throw new Error('图片格式无效或文件已损坏，请重新导出后上传。') };
const animated = () => { throw new Error('请上传静态图片，不支持动图。') };
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const tag = (bytes, at) => String.fromCharCode(...bytes.subarray(at, at + 4));
const u24 = (bytes, at) => bytes[at] | bytes[at+1] << 8 | bytes[at+2] << 16;

// Check the RIFF envelope, chunk ordering and encoded frame dimensions. Decoding
// the pixels is the browser's job. Uploaded media must never be served as HTML.
function parseWebP(bytes, allowMetadata) {
  const view = viewOf(bytes);
  if (bytes.length < 20 || tag(bytes,0) !== 'RIFF' || tag(bytes,8) !== 'WEBP' ||
      view.getUint32(4,true) !== bytes.length - 8) bad();
  let canvas, alpha, frame, width, height;
  for (let at = 12; at < bytes.length;) {
    if (at + 8 > bytes.length) bad();
    const kind = tag(bytes,at);
    const size = view.getUint32(at+4,true);
    const start = at + 8, end = start + size + (size & 1);
    if (end > bytes.length || !size || (size & 1 && bytes[end-1] !== 0)) bad();
    const data = bytes.subarray(start,start+size);
    if (kind === 'ANIM' || kind === 'ANMF') animated();
    if (kind === 'VP8X') {
      if (at !== 12 || size !== 10 || (data[0] & 0xc1) || u24(data,1)) bad();
      if (data[0] & 2) animated();
      if (!allowMetadata && (data[0] & 0x2c)) bad();
      canvas = {width:u24(data,4)+1,height:u24(data,7)+1,flags:data[0]};
    } else if (kind === 'ALPH') {
      if (!canvas || !(canvas.flags & 16) || alpha || frame || size < 2 ||
          (data[0] & 0xc0) || (data[0] & 3) > 1 || (data[0] & 48) > 16) bad();
      if (!(data[0] & 3) && size !== 1 + canvas.width * canvas.height) bad();
      alpha = bytes.subarray(at,end);
    } else if (kind === 'VP8 ' || kind === 'VP8L') {
      if (frame) bad();
      frame = bytes.subarray(at,end);
      if (kind === 'VP8 ') {
        const partition = u24(data,0) >>> 5;
        if (size <= 10 || !partition || partition >= size-10 || (data[0] & 25) !== 16 ||
            u24(data,3) !== 0x2a019d || !!(canvas?.flags & 16) !== !!alpha) bad();
        width = view.getUint16(start+6,true);
        height = view.getUint16(start+8,true);
      } else {
        if (alpha || size < 10 || data[0] !== 0x2f || (data[4] & 0xe0)) bad();
        const bits = view.getUint32(start+1,true);
        width = (bits & 0x3fff)+1;
        height = ((bits >>> 14) & 0x3fff)+1;
      }
    } else if (!allowMetadata || !['ICCP','EXIF','XMP '].includes(kind)) bad();
    at = end;
  }
  if (!frame || !width || !height || (canvas && (canvas.width !== width || canvas.height !== height))) bad();
  return {width,height,alpha,frame};
}

export function validateWebP(bytes) {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array)) bad();
  if (bytes.byteLength > maxOutput) throw new Error('广告图片不能超过 512 KiB。');
  const {width,height} = parseWebP(bytes,false);
  if (Math.max(width,height) > maxEdge) throw new Error('广告图片最长边不能超过 1600 像素。');
  return {width,height};
}

function sourceInfo(bytes) {
  const view = viewOf(bytes);
  if (tag(bytes,0) === 'RIFF') {
    const {width,height} = parseWebP(bytes,true);
    return {type:'image/webp',width,height};
  }
  if (bytes.length > 32 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
      view.getUint32(8) === 13 && tag(bytes,12) === 'IHDR') {
    for (let at = 33; at + 12 <= bytes.length; at += 12 + view.getUint32(at)) {
      if (tag(bytes,at+4) === 'acTL') animated();
      if (tag(bytes,at+4) === 'IDAT') break;
    }
    return {type:'image/png',width:view.getUint32(16),height:view.getUint32(20)};
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 4 <= bytes.length && bytes[at] === 0xff) {
      while (bytes[at] === 0xff) at++;
      const marker = bytes[at++];
      if (at+2 > bytes.length || marker === 0xda || marker === 0xd9) bad();
      const size = view.getUint16(at);
      if (size < 2 || at + size > bytes.length) bad();
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4,0xc8,0xcc].includes(marker)) {
        if (size < 8) bad();
        return {type:'image/jpeg',width:view.getUint16(at+5),height:view.getUint16(at+3)};
      }
      at += size;
    }
    bad();
  }
  throw new Error('仅支持 PNG、JPEG 和 WebP 图片。');
}

function checkSize({width,height}) {
  if (!width || !height) bad();
  if (Math.max(width,height) > 8192 || width * height > 24000000) {
    throw new Error('原图最长边请控制在 8192 像素内，总像素不超过 2400 万。');
  }
}

async function decode(file) {
  try {
    if (typeof createImageBitmap === 'function') return await createImageBitmap(file);
    const img = new Image();
    const url = URL.createObjectURL(file);
    try { img.src = url; await img.decode(); return img }
    finally { URL.revokeObjectURL(url) }
  } catch { throw new Error('无法解码图片，请换一张图片再试。') }
}

// Keep only the new canvas frame, including its alpha plane when present.
// This also drops any color profile or ancillary chunks emitted by the encoder.
async function finish(blob, width, height) {
  const raw = new Uint8Array(await blob.arrayBuffer());
  const {frame,alpha} = parseWebP(raw,true);
  const header = raw.slice(0,alpha ? 30 : 12);
  if (alpha) header[20] = 16;
  viewOf(header).setUint32(4,header.length + (alpha?.length || 0) + frame.length - 8,true);
  const clean = new Blob(alpha ? [header,alpha,frame] : [header,frame],{type:'image/webp'});
  const bytes = new Uint8Array(await clean.arrayBuffer());
  const size = validateWebP(bytes);
  if (width !== size.width || height !== size.height) bad();
  const hash = await crypto.subtle.digest('SHA-256',bytes);
  const hex = Array.from(new Uint8Array(hash),b => b.toString(16).padStart(2,'0')).join('');
  return {image:'media/placements/'+hex+'.webp',blob:clean,width,height};
}

// The codec is served alongside the protected console. Only browsers without
// native WebP export pay for it. Pixels stay in the browser in both cases.
const loadWebP = () => import(new URL('../vendor/webp/encode.js',import.meta.url).href);

export async function prepareImage(file, loadEncoder = loadWebP) {
  if (!file?.size || typeof file.arrayBuffer !== 'function') throw new Error('请选择一张非空图片。');
  if (file.size > maxSource) throw new Error('原图不能超过 8 MiB，请压缩后重试。');
  const info = sourceInfo(new Uint8Array(await file.arrayBuffer()));
  if (file.type && file.type.toLowerCase().replace('image/jpg','image/jpeg') !== info.type) {
    throw new Error('图片类型与文件内容不符，请重新导出后上传。');
  }
  checkSize(info);
  if (!globalThis.crypto?.subtle) throw new Error('请使用 HTTPS 打开广告后台后上传。');
  const bitmap = await decode(file);
  let canvas;
  try {
    checkSize(bitmap);
    canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器无法处理图片，请换用新版浏览器。');
    const longest = Math.max(bitmap.width,bitmap.height);
    let edge = Math.min(longest,maxEdge), encode;
    while (edge) {
      canvas.width = Math.max(1,Math.round(bitmap.width * edge / longest));
      canvas.height = Math.max(1,Math.round(bitmap.height * edge / longest));
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      let pixels;
      for (const quality of [0.9,0.74]) {
        let blob;
        if (!encode && typeof canvas.toBlob === 'function') {
          blob = await new Promise(resolve => canvas.toBlob(resolve,'image/webp',quality)).catch(()=>null);
        }
        if (blob?.type !== 'image/webp' || !blob.size) {
          try {
            encode ??= (await loadEncoder()).default;
            pixels ??= ctx.getImageData(0,0,canvas.width,canvas.height);
            const bytes = await encode(pixels,{quality:Math.round(quality*100)});
            blob = new Blob([bytes],{type:'image/webp'});
          } catch {
            throw new Error('当前浏览器无法导出 WebP，请刷新后台重试或换用其他浏览器。');
          }
        }
        if (blob.size <= maxOutput) return await finish(blob,canvas.width,canvas.height);
      }
      edge = edge <= 320 ? 0 : Math.max(320,Math.floor(edge * 0.75));
    }
    throw new Error('图片压缩后仍超过 512 KiB，请缩小原图后重试。');
  } finally {
    bitmap.close?.();
    if (canvas) canvas.width = canvas.height = 0;
  }
}
