import { DurableObject } from 'cloudflare:workers';
import { authRequest } from './auth.mjs';
import { readState, getImage, mutate, publicFeed } from './store.mjs';
import { recordTraffic, readTraffic } from './traffic.mjs';

const image = /^\/media\/placements\/[a-f0-9]{64}\.webp$/;
const json = (data,status=200) => Response.json(data,{status,headers:{'cache-control':'no-store'}});
const error = (message,status) => json({error:message},status);
const maxBytes = 715000;

// HTTP/2 clients can omit Content-Length. Bound the bytes we actually read
// before passing the command to the object, even if a length was supplied.
async function commandBody(request,limit=maxBytes) {
  const length=request.headers.get('Content-Length');
  const expected=length===null ? null : Number(length);
  if (!request.body || (expected!==null &&
      (!Number.isSafeInteger(expected) || expected<2 || expected>limit))) return null;
  const reader=request.body.getReader();
  const bytes=new Uint8Array(expected??limit);
  let read=0;
  try {
    while(true) {
      const {value,done}=await reader.read();
      if (done) break;
      if (value.length>bytes.length-read) {
        await reader.cancel();
        return null;
      }
      bytes.set(value,read);
      read+=value.length;
    }
  } finally { reader.releaseLock() }
  return read<2 || (expected!==null && expected!==read) ? null : bytes.subarray(0,read);
}

// The public worker can request published content and submit a single
// reduced page-view event. It cannot read reports, drafts or sessions.
export class Placements extends DurableObject {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const storage = this.ctx.storage;
    if(path==='/api/session' && request.method==='GET') {
      return authRequest(request,storage,this.env.TOTP_SECRET);
    }
    if((path==='/api/login' || path==='/api/logout') && request.method==='POST') {
      return this.ctx.blockConcurrencyWhile(()=>authRequest(request,storage,this.env.TOTP_SECRET));
    }
    if (request.method==='POST' && path==='/internal/overview') {
      const event=await request.json();
      // A failure to update counters must not suppress published ads.
      const counted=await this.ctx.blockConcurrencyWhile(async()=>{
        try { return await recordTraffic(storage,event) } catch { return false }
      });
      const response=json(await publicFeed(storage));
      response.headers.set('X-IPCheck-View',counted?'counted':'skipped');
      return response;
    }
    if (request.method==='GET') {
      if (path==='/api/traffic') return json(await readTraffic(storage,true));
      if (path==='/api/state') return json(await readState(storage));
      if (path==='/v1/placements') return json(await publicFeed(storage));
      const privateMedia = path.startsWith('/api/media/');
      const resource = privateMedia ? path.slice(4) : path;
      if (image.test(resource)) {
        const bytes = await getImage(storage,resource,privateMedia);
        if (bytes) return new Response(bytes,{headers:{'Content-Type':'image/webp','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
      }
    } else if (request.method==='POST' && path==='/api/change') {
      let command;
      try { command=await request.json() } catch { return error('请求格式不正确。',400) }
      return this.ctx.blockConcurrencyWhile(async()=>{
        try { return json(await mutate(storage,command)) }
        catch(e) {
          return [400,409].includes(e.status) ? error(e.message,e.status) : error('保存失败，请刷新后再试。',500);
        }
      });
    }
    return error('无此内容。',404);
  }
}

const loginAssets=new Set(['/admin/','/admin/index.html','/admin/start.js','/admin/admin.css','/admin/traffic.css',
  '/src/placements.css','/blue/ipcheck.svg','/blue/ipcheck-mark.svg']);
function secure(response) {
  const out = new Response(response.body,response);
  const h = out.headers;
  h.set('Cache-Control','private, no-store');
  h.set('Referrer-Policy','no-referrer');
  h.set('X-Content-Type-Options','nosniff');
  h.set('X-Frame-Options','DENY');
  h.set('X-Robots-Tag','noindex, noarchive, nofollow');
  h.set('Cross-Origin-Resource-Policy','same-origin');
  h.set('Content-Security-Policy',"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  return out;
}
async function route(request,env) {
  const {pathname,origin}=new URL(request.url);
  const read=request.method==='GET' || request.method==='HEAD';
  if(read && (pathname==='/' || pathname==='/admin')) return Response.redirect(origin+'/admin/',302);
  if(read && loginAssets.has(pathname)) return env.ASSETS.fetch(request);
  const stub=env.PLACEMENTS.getByName('ipck-top');
  const headers={Cookie:request.headers.get('Cookie')||''};
  const session=()=>stub.fetch('https://store/api/session',{headers});
  if (pathname==='/api/session' && request.method==='GET') return session();
  const signing=pathname==='/api/login'||pathname==='/api/logout';
  if(!signing && (!headers.Cookie || !(await (await session()).json()).authenticated))
    return error('请使用手机验证器登录。',401);
  if (request.method==='POST' && (pathname==='/api/change'||signing)) {
    if (request.headers.get('Origin')!==origin ||
        request.headers.get('X-IPCheck-Admin')!=='1' ||
        !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||'')) return error('请从管理后台提交。',403);
    const body=await commandBody(request,signing?256:maxBytes);
    if (!body) return error('提交的内容过大或不完整。',413);
    if(signing) {
      headers['CF-Connecting-IP']=request.headers.get('CF-Connecting-IP')||'local';
      return stub.fetch('https://store'+pathname,{method:'POST',headers,body});
    }
    return stub.fetch('https://store/api/change',{method:'POST',body});
  }
  if (!read||signing) return error('不支持此操作。',405);
  if (pathname==='/api/state' || pathname==='/api/traffic' ||
      (pathname.startsWith('/api/') && image.test(pathname.slice(4)))) {
    return stub.fetch('https://store'+pathname);
  }
  if (pathname.startsWith('/api/')) return error('无此内容。',404);
  return env.ASSETS.fetch(request);
}
export default {
  async fetch(request,env){
    try { return secure(await route(request,env)) }
    catch { return secure(error('后台暂时无法访问。',503)) }
  }
};
