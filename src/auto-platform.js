(() => {
  'use strict';
  // Only the fixed endpoints in platform-core can be queried. No user IP,
  // account credentials, current URL, or login cookies are sent to a provider.
  const max=4*1024*1024;
  async function readDocument(res,signal){
    if(Number(res.headers.get('content-length'))>max||!res.body){
      await res.body?.cancel();return '';
    }
    const reader=res.body.getReader(),decoder=new TextDecoder();
    let text='',size=0;
    try{
      while(!signal.aborted){
        const {done,value}=await reader.read();
        if(done)return text+decoder.decode();
        size+=value.byteLength;
        if(size>max)break;
        text+=decoder.decode(value,{stream:true});
      }
      await reader.cancel();
      return '';
    }finally{reader.releaseLock()}
  }
  async function web(index,outer){
    const ac=new AbortController();
    const stop=()=>ac.abort();
    const timeout=setTimeout(stop,14500);
    outer.addEventListener('abort',stop,{once:true});
    let unreadable=false,received=false;
    async function request(url,signal){
      let res;
      try{
        res=await fetch(url,{signal,mode:'cors',credentials:'omit',cache:'no-store',
          redirect:'manual',referrerPolicy:'no-referrer',headers:{Accept:'text/html,application/xhtml+xml,text/plain'}});
      }catch(e){if(!received)unreadable=true;throw e}
      if(res.type==='opaqueredirect')return {code:302,to:'',url};
      if(res.type==='opaque'||res.redirected||res.url!==url){
        if(!received)unreadable=true;
        await res.body?.cancel();
        throw Error('unreadable');
      }
      received=true;
      const page={code:res.status,url,challenge:res.headers.get('cf-mitigated')==='challenge',doc:''};
      if(page.challenge||![200,400,403,451].includes(page.code)){
        await res.body?.cancel();
        return page;
      }
      page.doc=await readDocument(res,signal);
      return page;
    }
    try{
      let [state,cc]=await IPPlatformCore.check(index,request,ac.signal);
      // An unreadable site can still publish its own edge region. It must
      // never be presented as the user's subscription or playback region.
      if(index<2&&unreadable&&!ac.signal.aborted){
        try{
          const ended=new Promise(resolve=>ac.signal.addEventListener('abort',()=>resolve(null),{once:true}));
          const trace=new URL('/cdn-cgi/trace',IPPlatformCore.paths[index]).href;
          const edge=await Promise.race([ended,request(trace,ac.signal)]);
          if(edge?.code===200&&!edge.challenge&&edge.doc.length<=65536){
            const codes=new Set([...edge.doc.matchAll(/^loc=([A-Z]{2})\r?$/gm)].map(m=>m[1]));
            const code=[...codes][0];
            if(codes.size===1&&!['ZZ','XX','EU','UN','AQ','EZ','QO'].includes(code)&&
               new Intl.DisplayNames('en',{type:'region',fallback:'none'}).of(code))cc=code;
          }
        }catch{}
      }
      if(ac.signal.aborted)return {state:'timeout',cc:'',via:'web'};
      return {state:unreadable?'unreadable':state,cc,via:'web'};
    }finally{
      clearTimeout(timeout);
      outer.removeEventListener('abort',stop);
    }
  }
  async function run({signal,onRow}){
    if(signal.aborted)return;
    await Promise.all(IPPlatformCore.paths.map(async(_,i)=>{
      let row;
      try{row=await web(i,signal)}
      catch{row={state:'unreadable',cc:'',via:'web'}}
      if(!signal.aborted)onRow(i,row);
    }));
  }
  globalThis.IPAutoPlatform=Object.freeze({run});
})();
