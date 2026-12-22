(() => {
  'use strict';
  // The caller supplies the transport. No DOM parsing, external scripts, or credentials.
  const paths=Object.freeze([
    'https://chatgpt.com/', 'https://claude.ai/', 'https://gemini.google.com/app',
    'https://www.netflix.com/', 'https://www.youtube.com/premium', 'https://www.spotify.com/premium/'
  ]);
  const authOrigins=['https://auth.openai.com',null,'https://accounts.google.com',null,
    'https://accounts.google.com','https://accounts.spotify.com'];
  const maxDoc=4*1024*1024;
  const validIndex=i=>Number.isInteger(i)&&i>=0&&i<paths.length;
  const regions=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames('en',{type:'region',fallback:'none'}):null;
  function regionOf(raw,re,market=''){
    const known=new Set();
    const add=code=>{
      const cc=code.toUpperCase();
      if(/^[A-Z]{2}$/.test(cc)&&!['ZZ','XX','EU','UN','AQ','EZ','QO'].includes(cc)&&regions?.of(cc))known.add(cc);
    };
    if(market)add(market);
    for(const match of raw.matchAll(re)){
      add(match[1]);
      if(known.size>1)return '';
    }
    return known.values().next().value||'';
  }
  function trustedPage(index,url){
    if(!validIndex(index)||typeof url!=='string'||url.length>2048)return null;
    try{
      const path=new URL(url);
      if(path.origin!==new URL(paths[index]).origin||path.username||path.password||path.search||path.hash)return null;
      if(!/^\/(?:(?:[a-z]{2}(?:-[a-z]+)?\/)?(?:premium|login|app|signin|signup)?\/?)?$/i.test(path.pathname))return null;
      return path;
    }catch{return null}
  }

  // Keep markup separate from embedded platform fields. Stop on an incomplete
  // element rather than interpreting the rest of an inline script as page text.
  function parts(doc,index){
    const open=/<!--|<(script|style|template|noscript|svg)\b[^<>]*>/gi;
    const visible=[],scripts=[],plans=[];
    let start=0,tag;
    while((tag=open.exec(doc))){
      if(visible.length>=8192)return null;
      visible.push(doc.slice(start,tag.index));
      const close=tag[1]?new RegExp('<\\/'+tag[1]+'\\s*>','ig'):/-->/g;
      close.lastIndex=open.lastIndex;
      const ending=close.exec(doc);
      if(!ending)return null;
      if(index>=3&&tag[1]?.toLowerCase()==='script'){
        const script=doc.slice(open.lastIndex,ending.index);
        scripts.push(script);
        if(index===4&&/\bytInitialData\s*=\s*\{/.test(script))plans.push(script);
      }
      start=open.lastIndex=close.lastIndex;
    }
    visible.push(doc.slice(start));
    const html=visible.join(' ');
    const text=html.replace(/<[^<>]+>/g,' ').replace(/&#39;|&apos;|’/gi,"'").replace(/\s+/g,' ').trim();
    const raw=index>=3?(html+' '+scripts.join(' ')).replace(/\\(?:x22|u0022|")/gi,'"'):'';
    return {html,text,raw,plans};
  }
  function activeComposer(html){
    for(const [tag] of html.matchAll(/<(?:textarea|div|p|input)\b[^<>]{0,4096}>/gi)){
      if(/\s(?:disabled|hidden|readonly)(?:\s|=|>)|\saria-(?:hidden|disabled)=["']true["']/i.test(tag))continue;
      if(/^<textarea\b/i.test(tag)&&/(?:placeholder|id|aria-label|name)=["'][^"']*(?:prompt|ask|message|提问|输入消息)/i.test(tag))return true;
      if(/\scontenteditable=["']true["']/i.test(tag)&&/\s(?:id=["']prompt-textarea["']|role=["']textbox["'])/i.test(tag))return true;
    }
    return false;
  }
  function classify(index,page){
    if(!validIndex(index)||!page)return ['unknown',''];
    const {code,doc='',challenge,url=paths[index]}=page;
    const location=trustedPage(index,url);
    if(!location)return ['redirect',''];
    if(challenge)return ['challenge',''];
    if(code===429)return ['limit',''];
    if(code>=500)return ['unavailable',''];
    if(code===401)return ['auth',''];
    if(typeof doc!=='string'||doc.length>maxDoc)return ['unknown',''];
    const content=parts(doc,index);
    if(!content)return ['unknown',''];
    const {text,html,raw,plans}=content;
    if(/^Just a moment\b|verify you are human|checking your browser|请验证您是真人/i.test(text.slice(0,400)))return ['challenge',''];
    // Regional rejection needs explicit copy. Generic HTTP errors, FAQ entries
    // and bundled translations do not establish that a country is blocked.
    const limited=/unsupported_country_region_territory|unsupported country, region,? or territory|(?:isn't|is not|not|currently not) (?:yet )?(?:available|supported) in your (?:country|location|region|area)|(?:do not|don't|doesn't) (?:currently )?support your (?:location|region|country)|不支持[你您]所在的地区|[你您]所在的地区(?:暂时)?无法使用/i;
    if([200,400,403,451].includes(code)&&text.slice(0,2200).split(/[.!?。！？]/).some(s=>
      limited.test(s)&&!/\b(?:if|when|why|whether)\b|如果|为何|为什么/i.test(s)))return ['blocked',''];
    if(code===403||code===451)return ['rejected',''];
    if(code!==200||!doc)return ['unknown',''];
    const fallback=/\bsign in\b|\blog in\b|continue with google|continue with email|登录/i.test(text)?'auth':'unknown';
    if(index===3){
      const region=regionOf(raw,/"country"\s*:\s*"([a-z]{2})"/gi);
      const sale=/"consumer_available"\s*:\s*true\b/.test(raw)&&/\bget started\b|立即开始/i.test(text)&&/\/month|sign up|membership|每月|注册/i.test(text);
      return [sale?'catalog':fallback,region];
    }
    if(index===4){
      const region=regionOf(raw,/"(?:GL|contentRegion)"\s*:\s*"([a-z]{2})"/gi);
      const offer=[text,...plans].some(s=>/\b(?:get|join|try) (?:YouTube )?Premium\b|(?:加入|试用|订阅)(?: YouTube)? Premium/i.test(s)&&
        /individual plan|family plan|个人方案|家庭方案/i.test(s)&&/\/month|per month|每月/i.test(s));
      return [offer?'offer':fallback,region];
    }
    if(index===5){
      const market=/^\/([a-z]{2})(?:-[a-z]+)?\/premium\/?$/i.exec(location.pathname)?.[1];
      const region=regionOf(raw,/"(?:market|country)"\s*:\s*"([a-z]{2})"/gi,market);
      const offer=/Premium (Individual|Family|Duo|Student|个人|家庭|双人|学生)/i.test(text)&&/per month|\/month|每月/i.test(text);
      return [offer?'offer':fallback,region];
    }
    return [activeComposer(html)?'chat':fallback,''];
  }
  async function check(index,request,signal){
    if(!validIndex(index)||typeof request!=='function')return ['unknown',''];
    if(signal?.aborted)return ['timeout',''];
    const base=new URL(paths[index]);
    let cancel;
    const stopped=new Promise((_,reject)=>{cancel=()=>reject(Error('cancelled'))});
    signal?.addEventListener('abort',cancel,{once:true});
    const read=url=>Promise.race([stopped,request(url,signal)]);
    try{
      let url=base.href;
      for(let n=0;n<=3;n++){
        const page=await read(url);
        if(signal?.aborted)return ['timeout',''];
        if(!page)return ['unknown',''];
        if(page.url!=null&&page.url!==url)return ['redirect',''];
        if(page.challenge)return ['challenge',''];
        if(page.code>=300&&page.code<400){
          if(![301,302,303,307,308].includes(page.code)||typeof page.to!=='string'||!page.to||page.to.length>2048)return ['redirect',''];
          let next;
          try{next=new URL(page.to,url)}catch{return ['redirect','']}
          if(next.username||next.password)return ['redirect',''];
          if(authOrigins[index]===next.origin)return ['auth',''];
          if(!trustedPage(index,next.href))return ['redirect',''];
          url=next.href;continue;
        }
        const result=classify(index,{...page,url});
        if(index<=1&&['chat','auth','unknown'].includes(result[0])&&page.code===200&&
           typeof page.doc==='string'&&page.doc.length>0&&page.doc.length<=maxDoc){
          // The edge reports the connection's location, never an account market.
          const trace=base.origin+'/cdn-cgi/trace';
          try{
            const edge=await read(trace);
            if(edge.code===200&&!edge.challenge&&(edge.url==null||edge.url===trace)&&
               typeof edge.doc==='string'&&edge.doc.length<=65536)
              result[1]=regionOf(edge.doc,/^loc=([A-Z]{2})\r?$/gm);
          }catch{}
        }
        return signal?.aborted?['timeout','']:result;
      }
      return ['redirect',''];
    }catch{return [signal?.aborted?'timeout':'offline','']}
    finally{signal?.removeEventListener('abort',cancel)}
  }
  const api=Object.freeze({paths,check,classify});
  if(typeof module==='object'&&module.exports)module.exports=api;
  else globalThis.IPPlatformCore=api;
})();
