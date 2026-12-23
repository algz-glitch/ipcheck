import { globe, wave } from './placement-art.mjs';

const escape = text => text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const field = (value, max) => {
  if (typeof value !== 'string') return '';
  const clean = value.trim();
  return [...clean].length <= max ? escape(clean) : '';
};
const label = '<span class="pc-disclosure">广告</span>';
const primaryMark = '<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="none" stroke-width="4.3" stroke-linecap="round"><path d="M3 22 11 8" stroke="#69dfff"/><path d="M11 22 19 8" stroke="#b7efff"/><path d="M19 22 24 14 29 22" stroke="white" stroke-linejoin="round"/></g></svg>';
const tailMark = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2v21H1Z" fill="#009caa"/><path d="m19 7 11 16H19Z" fill="#45d2c2"/><path d="M3 25h26l-4 5H7Z" fill="#007e90"/></svg>';

// The caller controls the media host. A placement can only reference the uploader's WebP files.
const creativePath = /^media\/placements\/[a-f0-9]{64}\.webp$/;
function imageURL(image, blue, mediaOrigin) {
  if (typeof image !== 'string' || !creativePath.test(image)) return '';
  if (!mediaOrigin) return (blue ? '../' : '') + image;
  try {
    const base = new URL(mediaOrigin);
    if (base.protocol !== 'https:' || base.href !== base.origin + '/') return '';
    return base.href + image;
  } catch { return '' }
}
export function renderPlacement(item, slot, {blue=false,mediaOrigin=''}={}) {
  if (!['primary','footer'].includes(slot) || !item || typeof item.url !== 'string') return '';
  const primary = slot === 'primary';
  let url;
  try { url = new URL(item.url) } catch { return '' }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return '';
  const brand = field(item.brand, 8);
  const title = field(item.title, primary ? 12 : 30);
  const description = field(item.description, 18);
  const cta = item.cta == null || (typeof item.cta === 'string' && !item.cta.trim())
    ? (primary ? '了解服务' : '了解方案') : field(item.cta, 6);
  if (!brand || !title || !cta || (primary && !description)) return '';
  const image = item.image ?? '';
  const src = imageURL(image, blue, mediaOrigin);
  if (image !== '' && !src) return '';
  const photo = src ? '<img class="pc-photo" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="'+escape(src)+'">' : '';
  const mark = primary ? primaryMark : tailMark;
  const name = '<div class="pc-brand">'+(photo?'':mark)+brand+'</div>';
  const action = '<a class="pc-action" href="'+escape(url.href)+'" target="_blank" rel="sponsored noopener noreferrer" referrerpolicy="no-referrer" aria-label="'+cta+' · '+brand+'（广告，新窗口）">'+
    '<span class="pc-label">'+cta+'</span>'+
    '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="m4 14 10-10M5 4h9v9"/></svg></a>';
  const body = primary
    ? (photo || globe)+'<div class="pc-top">'+name+label+'</div><div class="pc-copy"><b>'+title+'</b><span>'+description+'</span></div>'
    : (photo || wave)+name+label+'<span class="pc-line">'+title+'</span>';
  const cls = (primary ? 'pc-card' : 'pc-tail') + (photo ? ' pc-with-photo' : '');
  return '<aside class="'+cls+'" aria-label="广告">'+body+action+'</aside>';
}
