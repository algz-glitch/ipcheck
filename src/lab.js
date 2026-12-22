(() => {
'use strict';
const $=id=>document.getElementById(id);
const html=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const tag=(s,style='')=>'<span class="tag '+style+'">'+html(s)+'</span>';
const text=(id,s)=>{$(id).textContent=s};
const badge=(id,pair)=>{$(id).innerHTML=tag(...pair)};
const {services,environment,routeSummary,availability,compareSTUN}=IPChecks;
const idle='环境检测包含本地检查、WebRTC、DNS 出口和五地延迟。下行测速单独启动。';
const modeButtons=['lookupPage','queryPage','selfPage','matrixPage'];
function mode(i) {
  $('homeSpace').hidden=i!==0;
  $('ipSpace').hidden=i!==1;
  $('selfSpace').hidden=i!==2;
  $('matrixSpace').hidden=i!==3;
  $('topHero').classList.toggle('compact',i!==0);
  $('resetActions').hidden=i!==0;
  modeButtons.forEach((id,j)=>$(id).setAttribute('aria-pressed',String(j===i)));
  text('heading',['我的公网 IP','IP 查询','环境检测','平台解锁'][i]);
  text('introText',['查看本机出口、网络归属和住宅特征。','查 IP 纯度、住宅属性和每一项扣分原因。','查看这台设备的出口、浏览器环境和连接质量。','分开核验站点地区、访问限制和登录后的实际功能。'][i]);
  if(location.hash)try{history.replaceState(null,'',location.pathname+location.search)}catch{}
  window.IPHome?.setVisible(i===0);
  window.scrollTo(0,0);
}
$('lookupPage').onclick=$('brand').onclick=()=>mode(0);
$('matrixPage').onclick=()=>mode(3);
$('queryPage').onclick=()=>mode(1);
$('selfPage').onclick=$('jumpSelf').onclick=()=>mode(2);
$('homeEnv').onclick=$('emptyEnv').onclick=()=>window.IPGo('environment');
$('openHome').onclick=()=>$('mine').click();
$('openSample').onclick=()=>{mode(1);$('sample').click()};
$('quick').onsubmit=e=>{
  e.preventDefault();
  const item=IPAddress.parse($('quickValue').value);
  if(item?.public){
    $('quickValue').value='';
    mode(0);
    return window.IPHome.lookupTarget(item);
  }
  mode(1);
  if($('single').disabled)return;
  $('single').click();$('address').value=$('quickValue').value;
  $('address').dispatchEvent(new Event('input'));$('quickValue').value='';$('form').requestSubmit();
};
window.IPGo=target=>{
  if(target==='profile'&&!$('homeProfile').hidden){
    $('homeProfile').focus({preventScroll:true});
    $('homeProfile').scrollIntoView({block:'start'});
    return;
  }
  if(target==='report'||target==='profile'){
    if($('homeDetails').disabled)$('mine').click();else $('homeDetails').click();
    return;
  }
  if(target==='environment'){
    if(!data.env&&!data.status&&!jobs.size&&!$('homeRunEnv').disabled)startNetwork();
    $('homeLocal').scrollIntoView({block:'start'});
    return;
  }
  if(target==='availability'){mode(3);return}
  mode(2);
  if(target==='speed'&&!$('runSpeed').disabled&&!jobs.has('speed')&&!Object.keys(data.speed).length)$('runSpeed').click();
  $(target).scrollIntoView({block:'start'});
};
const initial=()=>({r:[],ref:null,geo:null,rtc:null,dns:null,env:null,gpu:null,down:null,speed:{},status:''});
let data=initial();
const jobs=new Map();
function bindings(){
  const downloading=jobs.has('down');
  $('runDown').disabled=jobs.has('speed')||jobs.has('network');
  text('runDown',downloading?'取消下行测速':data.down?'重新测速':'开始测速');
  const busy=jobs.has('network');
  $('homeRunEnv').disabled=$('runNetwork').disabled=!busy&&(downloading||jobs.has('speed')||jobs.has('env'));
  text('homeRunEnv',busy?'停止检测':data.status?'重新检测':'开始检测');
  $('homeClearEnv').hidden=!busy&&!data.status&&!data.env&&!data.dns&&!data.rtc&&!data.gpu;
  $('runEnv').disabled=jobs.has('network')||jobs.has('env');
  $('runDns').disabled=busy||jobs.has('locate');
  $('runRTC').disabled=$('runGPU').disabled=$('locateDNS').disabled=busy;
  $('locateDNS').hidden=jobs.has('dns')||!data.dns?.ip;
  text('locateDNS',jobs.has('locate')?'取消归属查询':data.dns?.located?'重新查询解析器归属':'查询解析器归属并对比地区');
  text('runDns',jobs.has('dns')?'取消检测':data.dns?'重测 DNS':'检测 DNS');
  $('clearVerify').hidden=$('homeClearPlatforms').hidden=!hasVerification()&&!reach.hasData();
  const platformAction=platformJob?'停止检测':hasVerification()?'重新检测':'开始实测';
  text('homeRunPlatforms',platformAction);text('runPlatforms',platformAction);
  $('runSpeed').disabled=downloading||jobs.has('network');
  text('runNetwork',jobs.has('network')?'停止自检':data.status?'重新检测':'开始环境检测');
  text('runRTC',jobs.has('rtc')?'停止检测':data.rtc?'重测 STUN':'检测 STUN');
  text('runGPU',jobs.has('gpu')?'取消计算':data.gpu?'重新计算':'本机计算');
  text('runSpeed',jobs.has('speed')?'取消测速':'单独测速');
  $('clearNetwork').hidden=!data.down&&!data.env&&!data.dns&&!jobs.size&&!data.status&&!data.rtc&&!data.gpu&&!Object.keys(data.speed).length;
}
const status=s=>{data.status=s;text('networkStatus',s||idle)};
function pair(name,value,sub=''){
  return '<div class="kv"><span>'+html(name)+'</span><div>'+html(value)+(sub?'<small>'+html(sub)+'</small>':'')+'</div></div>';
}
function renderAddresses(){
  const pending=jobs.has('route');
  const arrived=data.r.filter(r=>r?.ip);
  const primary=family=>arrived.find(r=>r.family===family)||arrived.find(r=>r.version===family);
  $('dual').innerHTML=[4,6].map(v=>{
    const best=primary(v),value=best?.ip||(pending?'正在获取…':data.r.length?'未检测到':'等待自检');
    return '<div class="address-box"><div><span>公网 IPv'+v+'</span><strong class="mono">'+html(value)+'</strong></div>'+
      (best?'<button class="link" data-ip="'+html(best.ip)+'">查纯度</button>':'')+'</div>';
  }).join('');
  $('egressRows').innerHTML=IPEgress.providers.map(p=>{
    const row=data.r.find(r=>r.id===p.id);
    const label=row?.status==='ok'?'IPv'+row.version:row?'未取得':pending?'查询中':'未开始';
    return '<div class="observed"><b>'+html(p.name)+'</b><span class="'+(row?.ip?'mono':'')+'">'+html(row?.ip||row?.message||'—')+'</span>'+
      tag(label,row?.ip?'ok':row?'alert':'')+'<small>'+(row?row.ms+' ms':'—')+'</small></div>';
  }).join('');
  badge('routeState',data.r.length===4?routeSummary(data.r):[pending?'对比中':'独立对比 IPv4 / IPv6','']);
}
$('dual').onclick=e=>{
  const b=e.target.closest('[data-ip]');if(b)IPLookup.inspect(b.dataset.ip);
};
function local(){
  const ref=data.ref,info=data.geo;
  if(!info){
    $('localRows').innerHTML='<p class="hint">'+(jobs.has('route')?'正在校验参考出口…':data.status?'未能取得有效参考出口。':'开始环境检测后，将浏览器设置与本机参考出口的定位结果对比。')+'</p>';
    return;
  }
  $('localRows').innerHTML=pair('参考出口',ref.ip,ref.name)+
    pair('出口定位',info.countries.join(' / ')||'未知',info.zones.join('、')||'时区未知')+
    pair('本机时区',info.tz||'未知',info.clock)+pair('首选语言',info.language||'未知',info.locale);
}
function renderRtc(){
  if(jobs.has('rtc')){text('rtcRows','正在收集公网映射候选…');return}
  if(!data.rtc){text('rtcRows','运行环境检测即可比较 WebRTC 和 HTTP 出口。');return}
  const r=data.rtc;
  const [label,tone]=jobs.has('route')&&data.r.length<4&&r.ips.length?['正在等待同协议的 HTTP 出口…','accent']:compareSTUN(r,data.r);
  $('rtcRows').innerHTML='<p class="interpretation '+(tone||'accent')+'">'+html(label)+'</p>'+
    r.ips.map(ip=>pair('公网候选',ip)).join('')+
    (r.message?'<p class="hint">'+html(r.message)+'</p>':'')+
    '<p class="hint">无公网候选不能证明没有泄漏。只比较相同协议的地址，不同出口也可能由分流引起。</p>';
}
let packet=null,verified={},expiry,autoResults=null,platformJob=null;
const hasVerification=()=>!!packet||!!autoResults||Object.keys(verified).length>0;
function stopPlatforms(){
  const old=platformJob;
  platformJob=null;
  old?.abort();
}
function clearVerification(){
  stopPlatforms();autoResults=null;
  packet=null;verified={};clearTimeout(expiry);
  $('verifyForm').hidden=true;$('verifyCode').value='';text('verifyMessage','');
}
function platformVerdict(i,now=Math.floor(Date.now()/1000)){
  if(packet||!autoResults||!IPUnlock.fresh(autoResults.at,now)){
    const result=IPUnlock.verdict(i,packet,verified[i],now);
    if(!packet&&autoResults&&result.label==='待实测')return {...result,label:'已过期',detail:'请重新实测当前网络'};
    return result;
  }
  const row=autoResults.rows[i];
  const passed=IPUnlock.fresh(verified[i],now);
  if(!row&&!passed)return {label:platformJob?'检测中':'未完成',region:'—',tone:'',detail:platformJob?'正在读取平台公开信息':'本次未收到有效结果'};
  const unsupported=row?.state==='unreadable';
  const observation=row&&!unsupported?{at:autoResults.at,rows:{[i]:[row.state,row.cc]}}:null;
  const result=IPUnlock.verdict(i,observation,verified[i],now);
  if(passed)return result;
  if(unsupported){
    const edge=i<2&&row.cc?IPUnlock.verdict(i,{at:autoResults.at,rows:{[i]:['unknown',row.cc]}},null,now):{};
    return {label:'无法核实',tone:'',region:edge.region||'—',source:edge.source||'',detail:'浏览器未能读取平台的功能信息'};
  }
  return result;
}
function platformStatus(){
  const done=autoResults?.rows.filter(Boolean).length||0;
  const current=autoResults&&IPUnlock.fresh(autoResults.at);
  const limited=autoResults?.rows.filter(r=>r?.state==='unreadable').length||0;
  if(platformJob)return '正在实测 '+done+' / 6';
  if(current)return '已检测 '+done+' / 6'+(limited?' · '+limited+' 项无法核实':'');
  if(autoResults)return '结果已过期';
  return '';
}
async function startPlatforms(){
  if(platformJob){stopPlatforms();matrix();bindings();return}
  if(!window.IPAutoPlatform)return;
  clearVerification();
  const controller=platformJob=new AbortController();
  autoResults={at:Math.floor(Date.now()/1000),rows:Array(6).fill(null)};
  matrix();bindings();
  try{
    await IPAutoPlatform.run({signal:controller.signal,onRow(i,row){
      if(controller!==platformJob||!Number.isInteger(i)||i<0||i>5||!row)return;
      autoResults.rows[i]=row;
      matrix();
    }});
  }catch{
    if(controller===platformJob)text('verifyMessage','部分检测未完成，请稍后重试。');
  }finally{
    if(controller===platformJob){platformJob=null;matrix();bindings()}
  }
}
function matrix(){
  const cc=data.geo?.country;
  const now=Math.floor(Date.now()/1000);
  const time=ts=>new Date(ts*1000).toLocaleTimeString('zh-CN',{hour12:false});
  const valid=packet&&IPUnlock.fresh(packet.at,now);
  const passes=Object.values(verified).filter(ts=>IPUnlock.fresh(ts,now));
  const msg=platformStatus()||(valid?'本机报告 · '+time(packet.at):passes.length?'已导入 '+passes.length+' 项功能核验':hasVerification()?'结果已过期，请重测':'等待实测');
  text('homePlatformStatus',msg);
  badge('reference',[msg,valid||passes.length?'accent':'']);
  $('serviceRows').innerHTML='<div class="service-grid service-title"><span>平台</span><span>解锁状态</span><span>站点地区</span><span>核验依据</span></div>'+
    services.map((s,i)=>{
      const result=platformVerdict(i,now);
      const [policy]=availability(s,cc);
      const verifiedAt=IPUnlock.fresh(verified[i],now)?' · '+time(verified[i]):'';
      return '<div class="service-grid"><a class="service-name" href="'+s.url+'" rel="noopener noreferrer" target="_blank">'+html(s.name)+' ↗<small>'+s.group+'</small></a>'+
        '<div>'+tag(result.label,result.tone)+'</div><div class="service-region">'+html(result.region)+'<small>'+html(result.source)+'</small></div>'+
        '<div class="service-proof">'+html(result.detail+verifiedAt)+'<small>'+(cc?'参考出口 '+html(cc)+' · '+html(policy)+' · ':'')+
        '<a href="'+s.help+'" target="_blank" rel="noopener noreferrer" aria-label="'+s.name+' 官方地区说明">官方说明 ↗</a></small></div></div>';
    }).join('');
  overview();
  const dates=valid?[packet.at,...passes]:passes;
  if(autoResults&&IPUnlock.fresh(autoResults.at,now))dates.push(autoResults.at);
  clearTimeout(expiry);
  if(dates.length)expiry=setTimeout(matrix,Math.max(1,(Math.min(...dates)+900)*1000-Date.now()+50));
}
function importCode(raw,link=false){
  try {
    if(link&&!raw.startsWith('IPC2-'))throw Error('功能核验码需手动导入。');
    const result=IPUnlock.decode(raw);
    if(result.kind==='local'){stopPlatforms();autoResults=null;packet=result;verified={}}
    else verified[result.index]=result.at;
    $('verifyForm').hidden=true;
    text('verifyMessage','已导入'+(link?'链接中的匿名检测数据':result.kind==='addon'?'本机扩展结果':'匿名检测数据')+'。仅供本人核对，未经签名，15 分钟后失效。');
    $('verifyMessage').classList.remove('caution');
    bindings();matrix();
  }catch(err){text('verifyMessage',err.message);$('verifyMessage').classList.add('caution')}
  $('verifyCode').value='';
}
$('openImport').onclick=()=>{$('verifyForm').hidden=false;$('verifyCode').focus()};
$('cancelImport').onclick=()=>{$('verifyForm').hidden=true;$('verifyCode').value='';text('verifyMessage','')};
$('verifyForm').onsubmit=e=>{e.preventDefault();importCode($('verifyCode').value)};
function overview(){
  const seen=services.map((s,i)=>({name:s.name,...platformVerdict(i)}));
  const speed=IPLatency.nodes.map(n=>({name:n.name,ms:data.speed[n.id]?.ms??null,
    state:data.speed[n.id]?'done':data.testing?'pending':'idle'}));
  IPOverview.lab({services:seen,speed});
}
function speed(){
  overview();
  const measured=Object.values(data.speed).filter(r=>r.ms!=null);
  const best=measured.length?Math.min(...measured.map(r=>r.ms)):null;
  const max=Math.max(100,...measured.map(r=>r.ms));
  $('speedRows').innerHTML=IPLatency.nodes.map(n=>{
    const row=data.speed[n.id],ms=row?.ms,got=ms!=null;
    const samples=row?.samples?.map(x=>x==null?'—':Math.round(x)).join(' / ');
    return '<div class="speed-row"><div><b>'+html(n.name)+'</b><small>'+html(n.region)+'</small></div>'+
      '<div class="track"><i style="width:'+(got?Math.min(100,Math.max(2,ms*100/max)):0)+'%"></i></div>'+
      '<span class="mono">'+html(got?Math.round(ms)+' ms':row?'未测得':data.testing?'测速中':'—')+'</span>'+
      '<small>'+html(row?(got?samples:row.message||'无可用样本'):'等待采样')+'</small><div>'+
      (got&&ms===best&&!data.testing?tag('最快','ok'):row?.status==='partial'?tag('部分成功','alert'):row&&!got?tag('不可用','alert'):'')+'</div></div>';
  }).join('');
}
function stability(v){return v==null?'样本不足':v?'三次渲染一致':'三次结果有差异'}
function gpu(){
  const result=data.gpu;
  $('gpuRows').innerHTML=jobs.has('gpu')?'<p class="hint">正在本机计算…</p>':result?
    pair('厂商',result.vendor)+pair('渲染器',result.renderer)+pair('WebGL',result.webgl,stability(result.stable?.webgl))+pair('Canvas',result.canvas,stability(result.stable?.canvas))+
    (result.notes.length?'<p class="hint">'+html(result.notes.join(' '))+'</p>':''):'';
}
function drawEnv(){
  const info=data.env;
  IPOverview.environment(data,jobs);
  const previouslyOpen=new Set(Array.from($('envGroups').querySelectorAll('details[open]'),el=>el.dataset.index));
  if(!info&&!data.geo&&!data.rtc&&!data.gpu&&!data.r.length){
    $('envGroups').innerHTML='';
    text('envScore',jobs.has('env')?'正在检查浏览器公开信息…':'未检测。可在本地检查浏览器身份、语言、时区、屏幕、隐私设置与 API 支持。');
    return;
  }
  const {score,count,checks,match,diff,unknown}=IPConsistency.review(data,jobs);
  const fields=info?.groups.reduce((s,g)=>s+g.rows.length,0)||0;
  $('envScore').innerHTML='<div class="env-total"><div><b>'+(score??'—')+'</b> / 100</div>'+
    '<div><strong>'+(count?'可比较 '+count+' / '+checks.length+' 项':'暂无足够的比较数据')+'</strong><p>相符 '+match+' 项　·　有差异 '+diff+' 项　·　未判定 '+unknown+' 项</p></div>'+
    (fields?'<small>'+fields+' 项本机信息</small>':'')+'</div>';
  const rows=checks.map(c=>'<div class="criteria"><div>'+html(c.label)+'<small>'+html(c.detail)+'</small></div>'+
    (c.status==='diff'?tag('有差异','alert'):c.status==='pass'?tag('相符','ok'):tag('未判定'))+'</div>').join('');
  $('envGroups').innerHTML='<div class="criteria-grid">'+rows+'</div>'+
    (info?.groups||[]).map((g,i)=>'<details data-index="'+i+'"'+(previouslyOpen.has(String(i))?' open':'')+'><summary>'+html(g.title)+' <small>'+g.rows.length+' 项</small></summary>'+
      '<div class="env-data">'+g.rows.map(r=>pair(r.label,r.value,r.detail||'')).join('')+'</div></details>').join('');
}
async function collectEnv(signal){
  const info=await IPEnvironment.collect();
  if(signal.aborted)return;
  data.env=info;drawEnv();
}
$('runEnv').onclick=()=>execute('env',collectEnv);
function resolver(){
  const result=data.dns;
  if(jobs.has('dns'))text('dnsRows','正在查询递归解析器…');
  else if(!result)text('dnsRows','尚未检测 DNS 出口');
  else {
    const loc=result.located;
    const cc=data.geo?.country||'';
    const verdict=loc?IPResolver.compare(loc,cc):null;
    $('dnsRows').innerHTML=(result.ip?pair('解析器出口',result.ip,loc?.org||''):'')+
      (data.ref?pair('浏览器出口',data.ref.ip,cc||'地区未确认'):'')+
      (loc?pair('解析器地区',loc.country||'未取得',loc.message||'IPQuery')+
        (cc?tag(verdict.label,verdict.tone):'<p class="hint">运行环境检测取得一致的出口地区后再比较。</p>'):'')+
      '<p>'+html(result.message)+'</p>';
  }
}
$('locateDNS').onclick=()=>execute('locate',async signal=>{
  const r=data.dns;
  if(!r?.ip)return;
  const located=await IPResolver.locate(r.ip,{signal});
  if(!signal.aborted&&data.dns===r)r.located=located;
});
async function probeDNS(signal){
  data.dns=null;resolver();
  const result=await IPResolver.check({signal});
  if(!signal.aborted)data.dns=result;
}
$('runDns').onclick=()=>execute('dns',probeDNS);
$('runPlatforms').onclick=$('homeRunPlatforms').onclick=startPlatforms;
$('clearVerify').onclick=$('homeClearPlatforms').onclick=()=>{reach.clear();clearVerification();matrix();bindings()};
function downlink(){
  const r=data.down;
  text('downRows',r?.mbps!=null?r.mbps.toFixed(2)+' Mbps　·　'+(r.bytes/1e6).toFixed(1)+' MB　·　'+(r.ms/1000).toFixed(2)+' 秒':r?.message||'等待手动测速');
}
$('runDown').onclick=()=>execute('down',async signal=>{
  data.down={message:'正在连接 Cloudflare…'};downlink();
  let last=-1;
  const result=await IPDownlink.run({signal,onProgress:n=>{
    const current=Math.floor(n*100/IPDownlink.bytes);
    if(signal.aborted||last===current)return;
    last=current;
    data.down={message:'已下载 '+(n/1e6).toFixed(1)+' / 25 MB　·　'+current+'%'};
    downlink();
  }});
  if(!signal.aborted)data.down=result;
});
function draw(){downlink();resolver();drawEnv();renderAddresses();local();renderRtc();speed();matrix();gpu();bindings()}
function clear(){
  for(const job of jobs.values())job.abort();
  jobs.clear();data=initial();status('');draw();
}
$('clearNetwork').onclick=clear;
addEventListener('pagehide',()=>{reach.clear();clearVerification();clear()});
async function execute(key,action,parent){
  if(parent?.aborted)return;
  if(jobs.has(key)){
    jobs.get(key).abort();
    if(key==='network'){
      for(const [k,job] of jobs)if(job.signal.aborted)jobs.delete(k);
      data.testing=false;status('已停止环境检测');draw();
    }
    return;
  }
  const controller=new AbortController();jobs.set(key,controller);
  const {signal}=controller;
  const cancel=()=>controller.abort();
  parent?.addEventListener('abort',cancel,{once:true});
  bindings();
  try {await action(signal)}
  catch{
    if(jobs.get(key)!==controller)return;
    const msg=signal.aborted?'已取消':'本项检测未完成，请稍后重试。';
    if(key==='down')data.down={message:signal.aborted?'已取消下行测速':'未能完整下载测试数据，请稍后重试。'};
    if(key==='dns')data.dns={status:'error',message:msg};
    if(key==='env')status(msg);
    if(key==='rtc')data.rtc={ips:[],message:msg};
    if(key==='gpu')data.gpu={webgl:'未知',canvas:'未知',vendor:'未知',renderer:'未知',notes:[msg]};
    if(key==='network')status(msg)
    if(key==='speed'&&signal.aborted&&!parent)status('已取消单独测速');
  }
  finally{
    parent?.removeEventListener('abort',cancel);
    if(jobs.get(key)===controller){
      jobs.delete(key);
      if(['network','speed'].includes(key))data.testing=false;
      draw();
    }
  }
}
async function probeSpeed(signal){
  data.speed={};data.testing=true;speed();drawEnv();
  await IPLatency.run({signal,onRow:r=>{if(!signal.aborted){data.speed[r.id]=r;speed()}}});
}
$('runSpeed').onclick=()=>execute('speed',probeSpeed);
async function probeGPU(signal){
  data.gpu=null;gpu();
  const result=await IPConsistency.repeat(signal);
  if(!signal.aborted)data.gpu=result;
}
async function probeRTC(signal){
  data.rtc=null;renderRtc();
  const result=await IPDevice.stun({signal});
  if(!signal.aborted)data.rtc=result;
}
$('runGPU').onclick=()=>execute('gpu',probeGPU);
$('runRTC').onclick=()=>execute('rtc',probeRTC);

async function observe(signal) {
  // Use the local dual-stack observation even if a manual IP search is open.
  async function locate(pick){
    data.ref=pick;drawEnv();
    const geo=await (window.IPHome?.queryRows
      ?IPHome.queryRows(pick.ip,signal)
      :IPSources.detect(pick.ip,{signal}));
    if(signal.aborted)return;
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone,language=navigator.language;
    data.geo={...environment(geo,tz,language),tz,language};
    local();matrix();drawEnv();
  }
  let locating;
  const rows=await IPEgress.check({signal,onRow:r=>{
    if(signal.aborted)return;
    data.r.push(r);renderAddresses();drawEnv();
    if(r.id==='ipify64'&&r.ip)locating=locate(r).catch(()=>null);
  }});
  if(signal.aborted)return;
  data.r=rows;renderAddresses();renderRtc();drawEnv();
  if(locating)return locating;
  const pick=['ipify64','ipquery','ipify4','ipify6'].map(id=>rows.find(r=>r.id===id&&r.ip)).find(Boolean);
  if(pick)await locate(pick);
}
async function network(signal){
  for(const k of ['rtc','gpu','dns','locate']){
    jobs.get(k)?.abort();jobs.delete(k);
  }
  data={...initial(),down:data.down};
  status('正在核对本机环境和网络出口…');
  // Each result publishes independently. An unavailable service must not
  // prevent the remaining checks from finishing or block a manual search.
  const route=execute('route',observe,signal);
  const tasks=[execute('env',collectEnv,signal),execute('dns',probeDNS,signal),
    execute('rtc',probeRTC,signal),execute('gpu',probeGPU,signal)];
  draw();
  await route;
  if(signal.aborted)return;
  status('正在测量五个区域的 HTTP 往返时间…');
  await Promise.all([...tasks,execute('speed',probeSpeed,signal)]);
  if(signal.aborted)return;
  const count=Object.values(data.speed).filter(r=>r.ms!=null).length;
  status('自检结束 · '+new Date().toLocaleTimeString('zh-CN',{hour12:false})+' · '+data.r.filter(r=>r.ip).length+'/4 个出口来源返回地址 · '+count+'/5 个区域测得延迟');
}
function startNetwork(){return execute('network',network)}
$('runNetwork').onclick=$('homeRunEnv').onclick=startNetwork;
$('homeClearEnv').onclick=clear;
const reach=IPReach.mount(bindings);
status('');draw();
const launch=new URLSearchParams(location.search).get('auto');
const auto=launch!=='0'&&!location.hash.startsWith('#verify=');
window.IPLab=Object.freeze({
  clear(){reach.clear();clearVerification();clear()},
  refresh(){
    if(!auto)return;
    if(!platformJob)void startPlatforms();
    if(launch!=='platforms'&&!jobs.has('network')&&!$('runNetwork').disabled)void startNetwork();
  }
});
if(location.hash.startsWith('#verify=')){
  const raw=location.hash.slice(8);
  mode(3);importCode(raw,true);
  window.scrollTo(0,0);
}else if(auto){if(launch!=='platforms')void startNetwork();void startPlatforms()}
})();
