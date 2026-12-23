import { validateWebP } from '../admin/image.mjs';
import { renderPlacement } from '../tools/render-placement.mjs';

const stateKey = 'placements:state';
const slots = ['primary','footer'];
const imagePath = /^media\/placements\/[a-f0-9]{64}\.webp$/;
const chunkSize = 96 * 1024;
const maxSize = 512 * 1024;
function fail(message, status = 400) {
  throw Object.assign(new Error(message), {status});
}

export async function readState(storage) {
  return (await storage.get(stateKey)) ?? {
    revision:0, primary:{draft:null,live:null}, footer:{draft:null,live:null}
  };
}

export async function publicFeed(storage) {
  const state = await readState(storage);
  return {primary:state.primary.live,footer:state.footer.live};
}

function images(state, drafts = true) {
  const result = new Set();
  for (const slot of slots) {
    const {live,draft} = state[slot];
    if (live?.image) result.add(live.image);
    if (draft && drafts && draft.image) result.add(draft.image);
  }
  return result;
}

const key = (path,i) => 'placements:'+path+':'+i;
const parts = size => Array.from({length:Math.ceil(size/chunkSize)},(_,i)=>i);
async function readBytes(storage,path) {
  const size = await storage.get(key(path,'length'));
  if (!Number.isInteger(size) || size <= 0 || size > maxSize) return null;
  const chunks = await Promise.all(parts(size).map(i=>storage.get(key(path,i))));
  const bytes = new Uint8Array(size);
  for (const [i,chunk] of chunks.entries()) {
    const offset = i * chunkSize;
    if (!(chunk instanceof Uint8Array) || chunk.length !== Math.min(size-offset,chunkSize)) return null;
    bytes.set(chunk,offset);
  }
  return bytes;
}

export async function getImage(storage,path,privateAccess=false) {
  if (typeof path !== 'string') return null;
  path = path.replace(/^\//,'');
  if (!imagePath.test(path) || !images(await readState(storage),privateAccess===true).has(path)) return null;
  return readBytes(storage,path);
}

async function saveBytes(storage,path,bytes) {
  for (const i of parts(bytes.length)) {
    await storage.put(key(path,i),bytes.slice(i*chunkSize,(i+1)*chunkSize));
  }
  await storage.put(key(path,'length'),bytes.length);
}

// There are never more than six chunks. Also remove partial uploads without
// a length key, without listing the store or touching any other namespace.
async function removeBytes(storage,path) {
  await Promise.all([...parts(maxSize),'length'].map(i=>storage.delete(key(path,i))));
}

async function upload(data) {
  if (typeof data !== 'string' || data.length > Math.ceil(maxSize/3)*4 ||
      !data.length || data.length%4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) fail('图片编码无效或超过 512 KiB。');
  let raw;
  try { raw = atob(data) } catch { fail('图片编码无效，请重新上传。') }
  if (btoa(raw) !== data) fail('图片编码无效，请重新上传。');
  const bytes = new Uint8Array(raw.length);
  for (let i=0;i<raw.length;i++) bytes[i] = raw.charCodeAt(i);
  try { validateWebP(bytes) } catch (error) { fail(error.message) }
  const digest = await crypto.subtle.digest('SHA-256',bytes);
  const hex = Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  return {path:'media/placements/'+hex+'.webp',bytes};
}

function field(value,limit,label) {
  if (value == null) return '';
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) fail(label+'格式无效。');
  const text = value.trim();
  if (text.length > limit*2 || [...text].length > limit) fail(label+'不能超过 '+limit+' 个字符。');
  return text;
}

function normalize(item,slot) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) fail('请先填写广告内容。');
  const url = field(item.url,2048,'跳转链接');
  if (url) {
    let target;
    try { target = new URL(url) } catch { fail('请填写完整的 HTTPS 链接。') }
    if (!/^https:\/\//i.test(url) || target.protocol !== 'https:' || !target.hostname ||
        target.username || target.password || /[\\\s]/.test(url)) fail('请使用不带账号密码的 HTTPS 链接。');
  }
  const image = field(item.image,100,'图片路径');
  if (image && !imagePath.test(image)) fail('图片路径无效，请重新上传。');
  return {
    brand:field(item.brand,8,'品牌名称'),
    title:field(item.title,slot==='primary'?12:30,'广告标题'),
    description:field(item.description,18,'广告描述'),
    url,cta:field(item.cta,6,'按钮文字'),image,updatedAt:new Date().toISOString()
  };
}

// The Durable Object serializes calls. The state record is the publication
// point: staged bytes aren't accessible until referenced by a readable item.
export async function mutate(storage,command) {
  const {slot,action,revision,webp} = command ?? {};
  if (!slots.includes(slot) || !['save','publish','unpublish'].includes(action) ||
      !Number.isSafeInteger(revision) || revision<0) fail('操作、广告位或版本号无效。');
  const state = await readState(storage);
  if (revision !== state.revision) fail('广告已在其他设备更新，请刷新后再操作。',409);
  const existing = images(state);
  const next = {...state,revision:revision+1};
  let pending;
  if (action === 'unpublish') {
    next[slot] = {...state[slot],live:null};
  } else {
    const item = normalize(command.item === undefined && action==='publish' ? state[slot].draft : command.item,slot);
    if (webp != null && webp !== '') {
      pending = await upload(webp);
      if (item.image && item.image !== pending.path) fail('图片内容与文件名不符，请重新上传。');
      item.image = pending.path;
    } else if (item.image && (!existing.has(item.image) || !await readBytes(storage,item.image))) {
      fail('找不到这张图片，请重新上传。');
    }
    if (action === 'publish' && !renderPlacement(item,slot)) fail('请补全广告文案与跳转链接后再上架。');
    next[slot] = {draft:item,live:action==='publish' ? item : state[slot].live};
  }
  const added = pending && !existing.has(pending.path);
  try {
    if (added) await saveBytes(storage,pending.path,pending.bytes);
    await storage.put(stateKey,next);
  } catch (error) {
    if (added) await removeBytes(storage,pending.path);
    throw error;
  }
  const retained = images(next);
  for (const path of existing) if (!retained.has(path)) await removeBytes(storage,path);
  return next;
}
