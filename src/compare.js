(() => {
  'use strict';
  const byId=id=>document.getElementById(id);
  const root=byId('homeCompare');
  const feeds={
    ipsum:['IPsum · 至少 3 份名单','https://github.com/stamparm/ipsum'],
    gptbot:['GPTBot 网段','https://openai.com/gptbot.json'],
    searchbot:['OAI-SearchBot 网段','https://openai.com/searchbot.json']
  };
  const outcomes={pending:'比对中',hit:'命中',clear:'未命中',na:'不覆盖',error:'无法核实'};
  const external=(url,title)=>'<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+title+' ↗</a>';
  let current=null;
  function renderFeeds(){
    byId('publicMatches').innerHTML=IPPublicLists.keys.map(key=>{
      const result=current.matches[key]||'pending';
      return '<div>'+external(feeds[key][1],feeds[key][0])+'<b data-match="'+result+'">'+outcomes[result]+'</b></div>';
    }).join('');
  }
  function checkLists(){
    const entry=current;
    if(!entry||entry.signal?.aborted)return;
    entry.job?.abort();
    entry.matches={};
    const controller=entry.job=new AbortController();
    const stop=()=>controller.abort();
    entry.signal?.addEventListener('abort',stop,{once:true});
    byId('retryLists').disabled=true;
    const active=()=>entry===current&&entry.job===controller&&!controller.signal.aborted;
    let previous;
    function publish(){
      if(!active())return;
      renderFeeds();
      const status=entry.matches.ipsum??'pending';
      if(status===previous)return;
      previous=status;
      entry.onIpsum?.(status);
    }
    publish();
    void IPPublicLists.check(entry.ip,{signal:controller.signal,onRow(key,status){
      if(!active()||!IPPublicLists.keys.includes(key)||!Object.hasOwn(outcomes,status))return;
      entry.matches[key]=status;publish();
    }}).catch(()=>{}).finally(()=>{
      entry.signal?.removeEventListener('abort',stop);
      if(!active())return;
      for(const key of IPPublicLists.keys)entry.matches[key]??='error';
      byId('retryLists').disabled=false;
      publish();
    });
  }
  function clear(){
    current?.job?.abort();
    current=null;
    root.hidden=true;root.replaceChildren();
  }
  function mount(report,signal,onIpsum){
    if(current?.report===report||signal?.aborted)return;
    clear();
    const addr=IPAddress.parse(report.ip);
    if(!addr?.public||report.demo)return;
    current={report,ip:addr.ip,signal,onIpsum};
    root.innerHTML='<div class="fc-heading"><h2>公开名单比对</h2><span class="fc-ip">'+addr.ip+'</span>'+
      '<button id="retryLists" type="button">重新比对</button></div>'+
      '<div id="publicMatches" aria-live="polite"></div>'+
      '<p class="fc-note">下载公开名单后在浏览器内比对。IPsum 只查至少被 3 份名单收录的 IPv4。爬虫网段可能重叠，命中无法证明当前请求由爬虫发出。</p>';
    root.hidden=false;
    byId('retryLists').onclick=checkLists;
    checkLists();
  }
  globalThis.IPCompare=Object.freeze({mount,clear});
})();
