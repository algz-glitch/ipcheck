import { readFileSync } from 'node:fs';
import { renderPlacement } from './render-placement.mjs';
export { renderPlacement };

const css = name => readFileSync(new URL('../src/'+name+'.css', import.meta.url),'utf8').replaceAll('\r','').trim();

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

export function withHomeLayout(html, placements={}, options={}) {
  if (!html.includes('id="dashboard"') || !html.includes('ov-secondary')) throw Error('Missing IP dashboard');
  const active = placementBlock(
    renderPlacement(placements?.primary, 'primary', options),
    renderPlacement(placements?.footer, 'footer', options)
  );
  const style = css('home-layout') + (active ? '\n' + css('placements') : '');
  html = inject(html,'home-layout','</head>','<style>\n'+style+'\n</style>');
  if (placements?.feed) {
    if (active || !/^https:\/\/ipck-feed-71c4d\.[a-z0-9-]+\.workers\.dev$/.test(placements.feed))
      throw Error('Check the public placement feed');
    const loader = `<script type="module">
if(location.origin==='https://ipck.top'){
  import('/src/placement-feed.mjs?v=traffic1').then(m=>m.displayPublished('${placements.feed}')).catch(()=>{});
}
</script>`;
    return inject(html,'placements','</body>',loader);
  }
  return inject(html,'placements','</body>',active);
}
