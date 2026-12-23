// Staged next to the portable @jsquash/webp codec by tools/stage-workers.mjs.
import createEncoder from './webp_enc.js';
import { defaultOptions } from './meta.js';

let initialized;
export default async function encode({data,width,height},{quality}) {
  const encoder = await (initialized ??= createEncoder({noInitialRun:true}));
  const result = encoder.encode(data,width,height,{...defaultOptions,quality});
  if (!result?.byteLength) throw new Error('图片压缩失败，请换一张图片。');
  return result;
}
