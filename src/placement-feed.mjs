import { pageView, privacyControl } from './traffic-client.mjs';

// One request serves both published placements and optional aggregate counts.
// No report data, address, full URL, referrer or cookies are included.
export async function published(origin,win) {
  if (!/^https:\/\/ipck-feed-71c4d\.[a-z0-9-]+\.workers\.dev$/.test(origin)) return null;
  const view=win?pageView(win):null;
  const options={
    credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',
    redirect:'error',signal:AbortSignal.timeout(4500)
  };
  let r;
  if(view) {
    try { r=await fetch(origin+'/v1/overview',{...options,method:'POST',body:view}) }
    catch { /* If metrics are blocked, keep the existing read-only route. */ }
  }
  if(!r?.ok) r=await fetch(origin+'/v1/placements',{...options,method:'GET'});
  if (!r.ok || !r.headers.get('Content-Type')?.includes('application/json')) return null;
  const data=await r.json();
  if(!data || !(data.primary || data.footer))return null;
  return data;
}
function sheet(){
  return new Promise((resolve,reject)=>{
    const link=document.createElement('link');
    link.rel='stylesheet';
    link.href=new URL('./placements.css',import.meta.url);
    link.onload=resolve;
    link.onerror=reject;
    document.head.append(link);
  });
}
export async function displayPublished(origin) {
  privacyControl(window);
  const root=document.getElementById('dashboard');
  const secondary=root?.querySelector('.ov-secondary');
  if(!secondary || root.querySelector('.pc-card,.pc-tail'))return;
  const data=await published(origin,window);
  if(!data)return;
  const [{renderPlacement}]=await Promise.all([import('../tools/render-placement.mjs'),sheet()]);
  const make=slot=>{
    const template=document.createElement('template');
    template.innerHTML=renderPlacement(data[slot],slot,{mediaOrigin:origin});
    const card=template.content.firstElementChild;
    const photo=card?.querySelector('img');
    if(photo)photo.addEventListener('error',()=>{
      const fallback=renderPlacement({...data[slot],image:''},slot);
      template.innerHTML=fallback;
      const replacement=template.content.firstElementChild;
      if(card.classList.contains('pc-strip'))replacement.classList.add('pc-strip');
      card.replaceWith(replacement);
    },{once:true});
    return card;
  };
  const primary=make('primary'),footer=make('footer');
  if(primary){
    if(secondary.querySelector('.ov-apps')){
      primary.classList.add('pc-strip');
      secondary.before(primary);
    }else{
      const row=document.createElement('div');
      row.className='pc-row';
      secondary.before(row);
      row.append(secondary,primary);
    }
  }
  if(footer)root.append(footer);
}
