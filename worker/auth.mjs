// Single-administrator TOTP. The seed lives in a Worker secret, never in the
// site or in the object. Only digests of random browser sessions are stored.
const cookieName='__Host-ipck';
const lifetime=8*60*60;
const record='admin:auth:v1';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const hash=async text=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))));
const reply=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
const cookie=(token,age)=>({'Set-Cookie':cookieName+'='+token+'; Path=/; Max-Age='+age+'; HttpOnly; Secure; SameSite=Strict'});

function decodeSeed(seed) {
  if(typeof seed!=='string' || !/^[A-Z2-7]{32}$/.test(seed)) return null;
  const bytes=new Uint8Array(20);
  let acc=0,bits=0,j=0;
  for(const char of seed) {
    acc=(acc<<5)|alphabet.indexOf(char);
    bits+=5;
    if(bits>=8) { bits-=8; bytes[j++]=acc>>>bits }
  }
  return bytes;
}

// RFC 6238, SHA-1, six decimal digits and a 30-second period. Check the
// adjacent steps for clock drift. Always compute all three results.
async function matchedStep(seed,code,now) {
  const key=await crypto.subtle.importKey('raw',seed,{name:'HMAC',hash:'SHA-1'},false,['sign']);
  const step=Math.floor(now/30000);
  let matched=-1;
  for (const t of [step-1,step,step+1]) {
    const counter=new DataView(new ArrayBuffer(8));
    counter.setBigUint64(0,BigInt(t));
    const mac=new Uint8Array(await crypto.subtle.sign('HMAC',key,counter));
    const offset=mac[mac.length-1]&15;
    const number=(new DataView(mac.buffer).getUint32(offset)&0x7fffffff)%1000000;
    if (number===Number(code)) matched=t;
  }
  return matched;
}

// Mutations run under the object's concurrency lock so parallel requests
// cannot use the same time step twice or race the attempt counter.
export async function authRequest(request,storage,secret) {
  const path=new URL(request.url).pathname;
  const login=path==='/api/login', logout=path==='/api/logout';
  const seed=decodeSeed(secret);
  if(!seed) return login ? reply({error:'验证器尚未配置，请稍后再试。'},503) : reply({authenticated:false});
  const token=request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-ipck=([0-9a-f]{64})(?:;|$)/)?.[1];
  if(!login && !token) return reply({authenticated:false},200,logout?cookie('',0):{});
  const now=Date.now();
  const revision=await hash('generation:'+secret);
  let state=await storage.get(record);
  if(state?.revision!==revision) state={revision,last:-1,sessions:[],failures:[]};
  state.sessions=state.sessions.filter(s=>s.until>now);
  const id=token ? await hash('session:'+token) : null;
  if(!login && !logout) return reply({authenticated:state.sessions.some(s=>s.id===id)});
  if(logout) {
    if(state.sessions.some(s=>s.id===id)) {
      state.sessions=state.sessions.filter(s=>s.id!==id);
      await storage.put(record,state);
    }
    return reply({authenticated:false},200,cookie('',0));
  }
  const source=await hash('source:'+secret+':'+(request.headers.get('CF-Connecting-IP')||'local'));
  state.failures=state.failures.filter(f=>now-f.at<600000);
  const recent=state.failures.filter(f=>f.source===source && now-f.at<300000);
  const until=Math.max(recent.length>=5 ? recent[0].at+300000 : 0,
    state.failures.length>=12 ? state.failures[0].at+600000 : 0);
  if(until>now) {
    const seconds=Math.ceil((until-now)/1000);
    return reply({error:'尝试次数过多，请在 '+Math.ceil(seconds/60)+' 分钟后重试。'},429,{'Retry-After':String(seconds)});
  }
  let code;
  try { code=(await request.json())?.code } catch {}
  if(typeof code!=='string' || !/^[0-9]{6}$/.test(code)) return reply({error:'请输入六位数字。'},400);
  const step=await matchedStep(seed,code,now);
  if(step<=state.last) {
    state.failures.push({source,at:now});
    await storage.put(record,state);
    return reply({error:'动态码不正确或已使用，请等验证器显示新码后再试。'},401);
  }
  const fresh=hex(crypto.getRandomValues(new Uint8Array(32)));
  state.sessions=state.sessions.filter(s=>s.id!==id).slice(-7);
  state.sessions.push({id:await hash('session:'+fresh),until:now+lifetime*1000});
  state.last=step;
  state.failures=[];
  await storage.put(record,state);
  return reply({authenticated:true},200,cookie(fresh,lifetime));
}
