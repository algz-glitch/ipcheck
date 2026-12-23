import { readFileSync } from 'node:fs';
import { globe, wave } from './placement-art.mjs';

const css = name => readFileSync(new URL('../src/'+name+'.css', import.meta.url),'utf8').replaceAll('\r','').trim();
const escape = text => text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const field = (value, max) => {
  if (typeof value !== 'string') return '';
  const clean = value.trim();
  return [...clean].length <= max ? escape(clean) : '';
};
const label = '<span class="pc-disclosure">广告</span>';
const primaryMark = '<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="none" stroke-width="4.3" stroke-linecap="round"><path d="M3 22 11 8" stroke="#69dfff"/><path d="M11 22 19 8" stroke="#b7efff"/><path d="M19 22 24 14 29 22" stroke="white" stroke-linejoin="round"/></g></svg>';
const tailMark = '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2v21H1Z" fill="#009caa"/><path d="m19 7 11 16H19Z" fill="#45d2c2"/><path d="M3 25h26l-4 5H7Z" fill="#007e90"/></svg>';

// Plain text and a single user-initiated HTTPS link. Never embed an ad script, pixel or remote asset.
function render(item, primary) {
  if (!item || typeof item.url !== 'string') return '';
  let url;
  try { url = new URL(item.url) } catch { return '' }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return '';
  const brand = field(item.brand, 8);
  const title = field(item.title, primary ? 12 : 30);
  const description = field(item.description, 18);
  if (!brand || !title || (primary && !description)) return '';
  const name = '<div class="pc-brand">'+(primary ? primaryMark : tailMark)+brand+'</div>';
  const action = '<a class="pc-action" href="'+escape(url.href)+'" target="_blank" rel="sponsored noopener noreferrer" referrerpolicy="no-referrer" aria-label="了解'+brand+'（广告，新窗口）">'+
    '<span class="pc-label">'+(primary ? '了解服务' : '了解方案')+'</span>'+
    '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="m4 14 10-10M5 4h9v9"/></svg></a>';
  const body = primary
    ? globe+'<div class="pc-top">'+name+label+'</div><div class="pc-copy"><b>'+title+'</b><span>'+description+'</span></div>'
    : wave+name+label+'<span class="pc-line">'+title+'</span>';
  return '<aside class="'+(primary ? 'pc-card' : 'pc-tail')+'" aria-label="广告">'+body+action+'</aside>';
}

function placementBlock(primary, footer) {
  if (!primary && !footer) return '';
  return `<template id="pc-placements">${primary}${footer}</template>
<script>
(() => {
  const template = document.getElementById('pc-placements');
  const root = document.getElementById('dashboard');
  const card = template.content.querySelector('.pc-card');
  const end = template.content.querySelector('.pc-tail');
  const secondary = root.querySelector('.ov-secondary');
  if (card && secondary) {
    if (secondary.querySelector('.ov-apps')) {
      card.classList.add('pc-strip');
      secondary.before(card);
    } else {
      const row = document.createElement('div');
      row.className = 'pc-row';
      secondary.before(row);
      row.append(secondary,card);
    }
  }
  if (end) root.append(end);
  template.remove();
})();
</script>`;
}

// The live homepage is maintained as a standalone file. Only replace our two bounded sections.
function inject(html, key, anchor, markup) {
  const start = '<!-- ipcheck:'+key+' -->';
  const end = '<!-- /ipcheck:'+key+' -->';
  const at = html.indexOf(start);
  if (at !== -1) {
    const until = html.indexOf(end,at);
    if (until < 0 || html.slice(at,until).includes(anchor)) throw Error('Damaged '+key+' section');
    html = html.slice(0,at) + html.slice(until + end.length).replace(/^\n/,'');
  }
  if (html.includes(start) || html.includes(end) || html.split(anchor).length !== 2) throw Error('Check '+key+' markers');
  const block = markup ? [start,markup,end,''].join('\n') : '';
  return html.replace(anchor, () => block + anchor);
}

export function withHomeLayout(html, placements={}) {
  if (!html.includes('id="dashboard"') || !html.includes('ov-secondary')) throw Error('Missing IP dashboard');
  const active = placementBlock(render(placements?.primary, true), render(placements?.footer, false));
  const style = css('home-layout') + (active ? '\n' + css('placements') : '');
  html = inject(html,'home-layout','</head>','<style>\n'+style+'\n</style>');
  return inject(html,'placements','</body>',active);
}
