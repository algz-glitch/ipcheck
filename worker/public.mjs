const site='https://ipck.top';
function device(ua) {
  if(/iPad|tablet|Android(?!.*Mobile)|Kindle|Silk\//i.test(ua))return 'tablet';
  if(/Mobi|iPhone|iPod|Windows Phone/i.test(ua))return 'mobile';
  if(/Windows|Macintosh|Linux|CrOS/i.test(ua))return 'desktop';
  return 'other';
}
async function viewEvent(request) {
  if(request.headers.get('Origin')!==site ||
      !/^text\/plain(?:;|$)/i.test(request.headers.get('Content-Type')||'') ||
      !request.body || Number(request.headers.get('Content-Length'))>10)return null;
  const reader=request.body.getReader();
  const bytes=new Uint8Array(10);
  let size=0;
  try {
    while(true) {
      const {value,done}=await reader.read();
      if(done)break;
      if(value.length+size>bytes.length) { await reader.cancel(); return null }
      bytes.set(value,size);
      size+=value.length;
    }
  } finally { reader.releaseLock() }
  const match=/^(home|blue)(?:\.(\d{1,5}))?$/.exec(new TextDecoder().decode(bytes.subarray(0,size)));
  if(!match || Number(match[2])>65535)return null;
  const ua=request.headers.get('User-Agent')||'';
  const region=request.cf?.country;
  if(request.headers.get('DNT')==='1'||request.headers.get('Sec-GPC')==='1'||
      /bot\b|spider|crawler|headless|preview|uptime|slurp/i.test(ua)||
      /prefetch|prerender/i.test(request.headers.get('Sec-Purpose')||request.headers.get('Purpose')||''))return null;
  return {page:match[1],bucket:match[2]===undefined?null:Number(match[2]),
    device:device(ua),country:/^[A-Z]{2}$/.test(region||'') && region!=='XX'?region:'ZZ'};
}

// The opt-out path is the original read-only feed. The overview route
// returns the same ad payload and never exposes aggregate counts.
export default {
  async fetch(request,env) {
    const {pathname,search}=new URL(request.url);
    const overview=pathname==='/v1/overview' && !search && request.method==='POST' &&
      request.headers.get('Origin')===site;
    const feed=pathname==='/v1/placements';
    if (!overview && (request.method!=='GET' || (!feed && !/^\/media\/placements\/[0-9a-f]{64}\.webp$/.test(pathname))))
      return new Response(null,{status:404});
    const stub=env.PLACEMENTS.getByName('ipck-top');
    const event=overview?await viewEvent(request):null;
    const res=event ? await stub.fetch('https://store/internal/overview',{method:'POST',body:JSON.stringify(event)}) :
      await stub.fetch('https://store'+(overview?'/v1/placements':pathname));
    const out=new Response(res.body,res);
    if(overview&&!event) out.headers.set('X-IPCheck-View','skipped');
    out.headers.set('Access-Control-Allow-Origin',site);
    out.headers.set('X-Content-Type-Options','nosniff');
    out.headers.set('Cache-Control','no-store');
    return out;
  }
};
