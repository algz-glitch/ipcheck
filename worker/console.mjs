import { DurableObject } from 'cloudflare:workers';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { readState, getImage, mutate, publicFeed } from './store.mjs';

const image = /^\/media\/placements\/[a-f0-9]{64}\.webp$/;
const json = (data,status=200) => Response.json(data,{status,headers:{'cache-control':'no-store'}});
const error = (message,status) => json({error:message},status);
const maxBytes = 715000;

// HTTP/2 clients can omit Content-Length. Bound the bytes we actually read
// before passing the command to the object, even if a length was supplied.
async function commandBody(request) {
  const length=request.headers.get('Content-Length');
  const expected=length===null ? null : Number(length);
  if (!request.body || (expected!==null &&
      (!Number.isSafeInteger(expected) || expected<2 || expected>maxBytes))) return null;
  const reader=request.body.getReader();
  const bytes=new Uint8Array(expected??maxBytes);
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

// No internet-facing binding to the object. Only two read operations are
// reachable from the separate public worker.
export class Placements extends DurableObject {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const storage = this.ctx.storage;
    if (request.method==='GET') {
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

let keys, issuer;
async function authorized(request,env) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || !env.ADMIN_EMAIL || !env.ACCESS_AUD ||
      !/^https:\/\/[a-z\d-]+\.cloudflareaccess\.com$/.test(env.ACCESS_ISSUER)) return false;
  if (!keys || issuer!==env.ACCESS_ISSUER) {
    issuer=env.ACCESS_ISSUER;
    keys=createRemoteJWKSet(new URL(issuer+'/cdn-cgi/access/certs'));
  }
  try {
    const {payload}=await jwtVerify(token,keys,{issuer,audience:env.ACCESS_AUD,
      algorithms:['RS256'],requiredClaims:['exp','iat','email']});
    return payload.type==='app' && typeof payload.email==='string' &&
      payload.email.toLowerCase()===env.ADMIN_EMAIL.toLowerCase();
  } catch { return false }
}
function secure(response) {
  const out = new Response(response.body,response);
  const h = out.headers;
  h.set('Cache-Control','private, no-store');
  h.set('Referrer-Policy','no-referrer');
  h.set('X-Content-Type-Options','nosniff');
  h.set('X-Frame-Options','DENY');
  h.set('Content-Security-Policy',"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  return out;
}
async function route(request,env) {
  if (!await authorized(request,env)) return error('仅限指定的管理员邮箱访问。请通过 Cloudflare Access 登录。',403);
  const {pathname,origin}=new URL(request.url);
  const stub=env.PLACEMENTS.getByName('ipck-top');
  if (request.method==='POST' && pathname==='/api/change') {
    if (request.headers.get('Origin')!==origin ||
        request.headers.get('X-IPCheck-Admin')!=='1' ||
        !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||'')) return error('请从管理后台提交。',403);
    const body=await commandBody(request);
    if (!body) return error('提交的内容过大或不完整。',413);
    return stub.fetch('https://store/api/change',{method:'POST',body});
  }
  if (request.method!=='GET' && request.method!=='HEAD') return error('不支持此操作。',405);
  if (pathname==='/api/state' || (pathname.startsWith('/api/') && image.test(pathname.slice(4)))) {
    return stub.fetch('https://store'+pathname);
  }
  if (pathname==='/') return Response.redirect(origin+'/admin/',302);
  return env.ASSETS.fetch(request);
}
export default {
  async fetch(request,env){
    try { return secure(await route(request,env)) }
    catch { return secure(error('后台暂时无法访问。',503)) }
  }
};
