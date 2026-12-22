'use strict';
// IPCheck local. Only fixed, anonymous HTTPS requests. No cookies or saved results.
const https = require('node:https');
const { spawn } = require('node:child_process');
const paths = ['https://chatgpt.com/','https://claude.ai/','https://gemini.google.com/app',
  'https://www.netflix.com/','https://www.youtube.com/premium','https://www.spotify.com/premium/'];
const names = ['ChatGPT','Claude','Gemini','Netflix','YouTube Premium','Spotify'];
const labels = {
  blocked:'未解锁 · 站点明确限制地区', challenge:'待人机验证', auth:'需要登录',
  limit:'平台限流', rejected:'访问被拒，原因未确认', offline:'连接失败', timeout:'连接超时',
  unknown:'缺少可验证的功能信号', chat:'提供对话入口', catalog:'提供当地注册与订阅', offer:'提供 Premium 套餐',
  redirect:'跳转待核实', unavailable:'服务异常'
};
function get(url, signal) {
  return new Promise((resolve,reject)=>{
    const req=https.get(url,{signal,agent:false,maxHeaderSize:131072,
      headers:{'Accept':'text/html,application/xhtml+xml,text/plain','Accept-Language':'en-US,en;q=0.8',
        'Accept-Encoding':'identity','Cache-Control':'no-cache'}},res=>{
      const {statusCode:code,headers}=res;
      const response={code,doc:'',challenge:headers['cf-mitigated']==='challenge',to:headers.location||'',url};
      if(response.challenge||code>=300&&code<400){
        resolve(response);res.destroy();return;
      }
      let size=0;const chunks=[];
      res.on('error',reject);
      res.on('data',chunk=>{
        size+=chunk.length;
        if(size>4*1024*1024){reject(Error('size'));res.destroy();return}
        chunks.push(chunk);
      });
      res.on('end',()=>resolve({...response,doc:Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error',reject);
  });
}
function cc(code){
  const value=(code||'').toUpperCase();
  return /^[A-Z]{2}$/.test(value)&&!['ZZ','XX','EU','UN','AQ','T1','A1'].includes(value)&&
    new Intl.DisplayNames('en',{type:'region',fallback:'none'}).of(value)?value:'';
}
function only(...codes){
  const known=[...new Set(codes.map(cc).filter(Boolean))];
  return known.length===1?known[0]:'';
}
const unescapeField=s=>s.replace(/\\(?:x22|u0022|")/gi,'"');
function classify(index,{code,doc='',challenge,url=paths[index]}) {
  const html=doc.replace(/<(script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
  const text=html.replace(/<[^>]+>/g,' ').replace(/&#39;|&apos;|’/gi,"'").replace(/\s+/g,' ').trim();
  const result=(state,region='')=>[state,region];
  if(challenge||/^Just a moment\b|verify you are human|checking your browser/i.test(text.slice(0,400)))return result('challenge');
  if(code===429)return result('limit');
  if(code>=500)return result('unavailable');
  if(code===401)return result('auth');
  // Only match explicit restrictions in rendered copy, never a bundled translation or a generic 403.
  if(/unsupported_country_region_territory|unsupported country, region,? or territory|(?:isn't|is not|not|currently not) (?:yet )?(?:available|supported) in your (?:country|location|region|area)|(?:do not|don't|doesn't) (?:currently )?support your (?:location|region|country)|(?:目前|尚|暂)?不支持你所在的地区|您所在的地区(?:暂时)?无法使用/i.test(text.slice(0,2200)))return result('blocked');
  if(code===403||code===451)return result('rejected');
  if(code!==200||!doc)return result('unknown');
  const raw=unescapeField(doc);
  const fields=re=>[...raw.matchAll(re)].map(m=>m[1]);
  const path=new URL(url).pathname;
  if(index===3){
    const region=only(...fields(/"country"\s*:\s*"([a-z]{2})"/gi));
    const sale=/"consumer_available"\s*:\s*true/.test(raw)&&/\bget started\b/i.test(text)&&/\/month|sign up|membership/i.test(text);
    return result(sale?'catalog':/sign in/i.test(text)?'auth':'unknown',region);
  }
  if(index===4){
    const region=only(...fields(/"(?:GL|contentRegion)"\s*:\s*"([a-z]{2})"/gi));
    // The public Premium offer page is client-rendered. Require a CTA and real plan information.
    const plans=[...raw.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
      .map(m=>m[1]).filter(s=>/\bytInitialData\s*=\s*\{/.test(s)).join(' ');
    const offer=[text,plans].some(s=>/\b(?:get|join|try) (?:YouTube )?Premium\b/i.test(s)&&/individual plan|family plan/i.test(s)&&/\/month|per month/i.test(s));
    return result(offer?'offer':/sign in/i.test(text)?'auth':'unknown',region);
  }
  if(index===5){
    const market=/^\/([a-z]{2})(?:-[a-z]+)?\/premium\/?$/i.exec(path)?.[1];
    const region=only(market,...fields(/"(?:market|country)"\s*:\s*"([a-z]{2})"/gi));
    return result(/Premium (Individual|Family|Duo|Student)/i.test(text)&&/per month|\/month/i.test(text)?'offer':'unknown',region);
  }
  if(/<textarea\b[^>]*(?:prompt|ask|message)|(?:id="prompt-textarea"|role="textbox"[^>]*contenteditable="true")/i.test(html)||
     (index===0&&/ChatGPT/i.test(text)&&/\bAsk anything\b/i.test(text)))return result('chat');
  return result(/sign in|log in|continue with google|continue with email/i.test(text)?'auth':'unknown');
}
async function check(index,request=get){
  const signal=AbortSignal.timeout(14500);
  const base=new URL(paths[index]);
  try{
    let url=base.href;
    for(let n=0;n<=3;n++){
      const page=await request(url,signal);
      if(page.challenge)return ['challenge',''];
      if(page.code>=300&&page.code<400){
        if(!page.to)return ['redirect',''];
        const next=new URL(page.to,url);
        if(['https://accounts.google.com','https://auth.openai.com','https://accounts.spotify.com'].includes(next.origin))return ['auth',''];
        if(next.origin!==base.origin||next.username||next.password||next.search||next.hash||
           !/^\/(?:(?:[a-z]{2}(?:-[a-z]+)?\/)?(?:premium|login|app|signin|signup)?\/?)?$/i.test(next.pathname))return ['redirect',''];
        url=next.href;continue;
      }
      const result=classify(index,page);
      if(index<=1&&['chat','auth','unknown'].includes(result[0])&&page.code===200){
        // This request only reports the edge location attributed to this connection.
        // Never report colo, IP, TLS attributes or the response text.
        try{
          const edge=await request(base.origin+'/cdn-cgi/trace',signal);
          if(edge.code===200&&!edge.challenge)result[1]=only(...[...edge.doc.matchAll(/^loc=([A-Z]{2})\r?$/gm)].map(m=>m[1]));
        }catch{}
      }
      return result;
    }
    return ['redirect',''];
  }catch{return [signal.aborted?'timeout':'offline','']}
}
function encode(rows){
  return 'IPC2-'+Buffer.from(JSON.stringify([Math.floor(Date.now()/1000),rows])).toString('base64url');
}
function resultUrl(code){
  return 'https://algz-glitch.github.io/ipcheck/?auto=0#verify='+code;
}
async function main(){
  console.log('IPCheck | 匿名检测 6 个平台。只检查当前设备的网络，不使用浏览器登录状态。');
  const rows=await Promise.all(paths.map((_,i)=>check(i)));
  rows.forEach(([state,country],i)=>console.log(names[i].padEnd(18),country||'--',labels[state]));
  console.log('地区与套餐入口不保证账号可用。登录后的使用或会员状态需另行核验。');
  const code=encode(rows);
  if(process.argv.includes('--open')&&process.platform==='win32'){
    const dest=resultUrl(code);
    const path=require('node:path');
    const file=path.join(process.env.SystemRoot,'explorer.exe');
    spawn(file,[dest],{windowsHide:true,stdio:'ignore',detached:true}).on('error',()=>console.error('请在本机自检页导入下面的结果码。')).unref();
  }
  if(!process.argv.includes('--summary'))console.log('\nIPCheck · 本机自检 · 导入结果码\n'+code);
}
if(require.main===module)main().catch(()=>{console.error('无法完成检测。');process.exitCode=1});
module.exports={paths,labels,check,classify,encode,resultUrl};
