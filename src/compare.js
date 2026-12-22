(() => {
  'use strict';
  const byId=id=>document.getElementById(id);
  const root=byId('homeCompare'), dialog=byId('scoreModal');
  const names={ipquery:'IPQuery',ipqs:'IPQualityScore',scamalytics:'Scamalytics'};
  const labels={low:'低风险',medium:'中风险',high:'高风险','very high':'极高风险',suspicious:'可疑',risky:'有风险',fraudulent:'欺诈风险'};
  const fields=[
    ['proxy','代理'],['vpn','VPN'],['tor','Tor'],['datacenter','数据中心'],['mobile','移动网络'],
    ['active_vpn','活跃 VPN'],['active_tor','活跃 Tor'],['public_proxy','公共代理'],['web_proxy','网页代理'],
    ['residential_proxy','住宅代理'],['server','服务器'],['is_crawler','搜索爬虫'],
    ['bot_status','自动化欺诈记录'],['recent_abuse','近期滥用'],['frequent_abuser','频繁滥用'],['high_risk_attacks','高风险攻击'],['is_blacklisted_external','外部名单']
  ];
  const feeds={
    ipsum:['IPsum · 至少 3 份名单','https://github.com/stamparm/ipsum'],
    gptbot:['GPTBot 网段','https://openai.com/gptbot.json'],
    searchbot:['OAI-SearchBot 网段','https://openai.com/searchbot.json']
  };
  const outcomes={pending:'比对中',hit:'命中',clear:'未命中',na:'不覆盖',error:'无法核实'};
  const external=(url,title)=>'<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+title+' ↗</a>';
  const official=(key,ip)=>key==='ipqs'?'https://www.ipqualityscore.com/ip-fraud-score-risk-checker/lookup/'+ip:'https://scamalytics.com/ip/'+ip;
  const state=value=>value===true?'是':value===false?'否':'未提供';
  let current=null,edit=null,fileRun=0;
  function card(key,row,ip){
    const local=key==='ipquery';
    const has=Number.isInteger(row?.score);
    const label=local?'风险分 · 自动':has?'欺诈分 · 本地导入':'欺诈分';
    const proof=local?'':has?(row.bound?'地址一致':'手动关联'):'';
    const level=labels[row?.risk]||'';
    const color=level==='高风险'||level==='极高风险'||(key==='ipqs'&&row?.score>=90)?' high':'';
    const badge=has&&(level||proof)?'<span class="fc-grade">'+(level||proof)+'</span>':'';
    return '<article class="fc-col'+color+'"><div class="fc-top"><h3>'+names[key]+'</h3>'+
      (local?'':external(official(key,ip),'官网查询'))+'</div><div class="fc-kind">'+label+(level&&proof?' · '+proof:'')+'</div>'+
      '<div class="fc-score">'+(has?'<strong>'+row.score+'</strong><span>/ 100</span>'+badge:
        '<span class="fc-empty">'+(local?'暂无数据':'待导入')+'</span>')+'</div>'+
      '<div class="fc-meter">'+(has?'<i style="width:'+row.score+'%"></i>':'')+'</div>'+
      '<div class="fc-bottom">'+(local?'<span>分数越高，风险越高</span>':
      '<button type="button" data-import="'+key+'" aria-label="'+(has?'更新':'导入')+names[key]+'结果">'+(has?'更新结果':'导入结果')+'</button>'+
      (has?'<button type="button" data-remove="'+key+'" aria-label="移除'+names[key]+'结果">移除</button>':''))+'</div></article>';
  }
  function drawSources(){
    const {ip,rows}=current;
    const keys=Object.keys(names);
    const imported=Boolean(rows.ipqs||rows.scamalytics);
    byId('clearScores').hidden=!imported;
    byId('scoreCards').innerHTML=keys.map(key=>card(key,rows[key],ip)).join('');
    const matrix=byId('scoreFlags');
    const compare=fields.filter(([key])=>typeof rows.ipqs?.signals[key]==='boolean'||typeof rows.scamalytics?.signals[key]==='boolean');
    let conflicts=0;
    matrix.hidden=!compare.length;
    matrix.innerHTML=compare.length?'<table aria-label="各来源风险标记"><thead><tr><th>风险标记</th><th>IPQuery</th><th>IPQS</th><th>Scamalytics</th></tr></thead><tbody>'+
      compare.map(([key,label])=>{
        const vals=keys.map(provider=>rows[provider]?.signals[key]);
        const mixed=vals.includes(true)&&vals.includes(false);
        if(mixed)conflicts++;
        return '<tr><th scope="row">'+label+(mixed?'<small>有分歧</small>':'')+'</th>'+
          vals.map(v=>'<td data-mark="'+(v===true?'hit':v===false?'no':'na')+'">'+state(v)+'</td>').join('')+'</tr>';
      }).join('')+'</tbody></table>':'';
    byId('scoreNote').textContent=imported?
      (conflicts?'有 '+conflicts+' 项标记存在分歧。':'')+'导入资料由你提供，本站未向厂商验证。未提供不代表安全。'+
      (rows.ipqs?.signals.bot_status!=null?'自动化欺诈记录反映该 IP 的近期历史，无法判定当前用户身份。':''):
      '从官网复制含 IP 和分数的结果，或导入 JSON / TXT 文件。两家官网不会自动收到待查地址。';
  }
  function renderFeeds(){
    byId('publicMatches').innerHTML=IPPublicLists.keys.map(key=>{
      const result=current.matches[key]||'pending';
      return '<div>'+external(feeds[key][1],feeds[key][0])+'<b data-match="'+result+'">'+outcomes[result]+'</b></div>';
    }).join('');
  }
  function checkLists(){
    const entry=current;
    entry.job?.abort();
    entry.matches={};
    const controller=entry.job=new AbortController();
    const stop=()=>controller.abort();
    entry.signal?.addEventListener('abort',stop,{once:true});
    byId('retryLists').disabled=true;
    renderFeeds();
    const active=()=>entry===current&&entry.job===controller&&!controller.signal.aborted;
    void IPPublicLists.check(entry.ip,{signal:controller.signal,onRow(key,status){
      if(!active()||!IPPublicLists.keys.includes(key)||!Object.hasOwn(outcomes,status))return;
      entry.matches[key]=status;renderFeeds();
    }}).catch(()=>{}).finally(()=>{
      entry.signal?.removeEventListener('abort',stop);
      if(!active())return;
      for(const key of IPPublicLists.keys)entry.matches[key]??='error';
      renderFeeds();byId('retryLists').disabled=false;
    });
  }
  function forget(){
    edit=null;fileRun++;byId('applyScore').disabled=false;
    byId('scoreInput').value='';byId('scoreFile').value='';
    byId('scoreConfirm').checked=false;byId('scoreConsent').hidden=true;
    for(const id of ['scoreError','scoreTarget','scoreProvider'])byId(id).textContent='';
  }
  function dismiss(){
    if(dialog.open)dialog.close();
    forget();
  }
  function clear(){
    current?.job?.abort();
    current=null;
    dismiss();
    root.hidden=true;root.replaceChildren();
  }
  function mount(report,signal){
    if(current?.report===report||signal?.aborted)return;
    clear();
    const addr=IPAddress.parse(report.ip);
    if(!addr?.public||report.demo)return;
    const q=report.rows.find(r=>r.id==='ipquery'&&r.status==='ok')?.data;
    const rows={ipquery:{score:q?.risk,signals:{...q?.flags,datacenter:q?.flags?.hosting}}};
    current={report,ip:addr.ip,signal,rows};
    root.innerHTML='<div class="fc-heading"><h2>欺诈风险对比</h2><span class="fc-ip">'+addr.ip+'</span>'+
      '<button type="button" id="clearScores" hidden>清空导入</button></div>'+
      '<p class="fc-summary">各来源单独计分，不取平均值，也不改变 IP 纯度。</p>'+
      '<div id="scoreCards"></div><div id="scoreFlags" hidden></div><p class="fc-note" id="scoreNote" role="status"></p>'+
      '<div class="fc-lists"><div class="fc-heading"><h3>公开名单比对</h3><button id="retryLists" type="button">重新比对</button></div>'+
      '<div id="publicMatches" aria-live="polite"></div>'+
      '<p class="fc-note">下载公开名单后在浏览器内比对。IPsum 只查至少被 3 份名单收录的 IPv4。爬虫网段可能重叠，命中无法证明当前请求由爬虫发出。</p></div>';
    root.hidden=false;
    drawSources();checkLists();
  }
  function open(key){
    forget();
    edit={key,entry:current};
    byId('scoreProvider').textContent=names[key];
    byId('scoreTarget').textContent=current.ip;
    byId('scoreInput').placeholder=key==='ipqs'?'粘贴 IPQS 报告中含评分的段落，或包含 fraud_score 的 JSON':'粘贴含 Fraud Score 的报告片段，或包含 score 的 JSON';
    dialog.showModal();byId('scoreInput').focus();
  }
  function resetConfirm(){
    fileRun++;
    byId('scoreConfirm').checked=false;
    byId('scoreConsent').hidden=true;byId('scoreError').textContent='';
    byId('applyScore').disabled=false;
  }
  root.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if(!button||!current)return;
    if(button.dataset.import)return open(button.dataset.import);
    if(button.id==='retryLists')return checkLists();
    if(button.id==='clearScores'){delete current.rows.ipqs;delete current.rows.scamalytics}
    else if(button.dataset.remove)delete current.rows[button.dataset.remove];
    else return;
    drawSources();
  });
  dialog.addEventListener('close',()=>{if(!dialog.open)forget()});
  byId('dismissScore').onclick=byId('cancelScore').onclick=dismiss;
  byId('scoreInput').oninput=()=>{resetConfirm();byId('scoreFile').value=''};
  byId('scoreFile').onchange=async event=>{
    const file=event.target.files?.[0];
    if(!file||!edit)return;
    resetConfirm();
    const id=fileRun;
    byId('scoreInput').value='';
    if(file.size>65536){byId('scoreError').textContent='文件超过 64 KB，请只复制一条结果。';return}
    byId('applyScore').disabled=true;
    try{
      const text=await file.text();
      if(id===fileRun)byId('scoreInput').value=text;
    }catch{if(id===fileRun)byId('scoreError').textContent='无法读取文件，请尝试粘贴文本。'}
    finally{if(id===fileRun)byId('applyScore').disabled=false}
  };
  byId('scoreForm').onsubmit=e=>{
    e.preventDefault();
    if(!edit||edit.entry!==current||byId('applyScore').disabled)return;
    const key=edit.key;
    try{
      const raw=byId('scoreInput').value;
      const confirmed=!byId('scoreConsent').hidden&&byId('scoreConfirm').checked;
      current.rows[key]=IPScoreImport.parse(key,raw,current.ip,confirmed);
    }catch(err){
      byId('scoreError').textContent=err.message;
      if(err.code==='CONFIRM_IP'){byId('scoreConsent').hidden=false;byId('scoreConfirm').focus()}
      return;
    }
    dismiss();drawSources();byId('clearScores').focus({preventScroll:true});
  };
  globalThis.IPCompare=Object.freeze({mount,clear});
})();
