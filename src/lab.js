(() => {
'use strict';
const $=id=>document.getElementById(id);
const html=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const tag=(s,style='')=>'<span class="tag '+style+'">'+html(s)+'</span>';
const text=(id,s)=>{$(id).textContent=s};
const badge=(id,pair)=>{$(id).innerHTML=tag(...pair)};
const {services,environment,routeSummary,availability,compareSTUN}=IPChecks;
const idle='点击后连接公开检测服务。WebRTC 和渲染指纹需另行点击。';
const modeButtons=['lookupPage','selfPage'];
function mode(local) {
  $('ipSpace').hidden=local;
  $('selfSpace').hidden=!local;
  modeButtons.forEach((id,i)=>$(id).setAttribute('aria-pressed',String(i===+local)));
  text('heading',local?'本机网络自检':'IP 成色鉴定');
  text('introText',local?'查看这台设备的出口、浏览器环境和连接质量。':'查 IP 纯度、住宅属性和每一项扣分原因。');
  if(location.hash)try{history.replaceState(null,'',location.pathname+location.search)}catch{}
  window.IPHome?.setVisible(!local);
  window.scrollTo(0,0);
}
$('lookupPage').onclick=()=>mode(false);
$('selfPage').onclick=$('jumpSelf').onclick=()=>mode(true);
const initial=()=>({r:[],ref:null,geo:null,rtc:null,gpu:null,speed:{},status:''});
let data=initial();
const jobs=new Map();
function bindings(){
  $('runNetwork').disabled=jobs.has('speed');
  $('runSpeed').disabled=jobs.has('network');
  text('runNetwork',jobs.has('network')?'停止自检':data.status?'重新自检':'开始自检');
  text('runRTC',jobs.has('rtc')?'停止检测':data.rtc?'重测 STUN':'检测 STUN');
  text('runGPU',jobs.has('gpu')?'取消计算':data.gpu?'重新计算':'本机计算');
  text('runSpeed',jobs.has('speed')?'取消测速':'单独测速');
  $('clearNetwork').hidden=!hasVerification()&&!jobs.size&&!data.status&&!data.rtc&&!data.gpu&&!Object.keys(data.speed).length;
}
const status=s=>{data.status=s;text('networkStatus',s||idle)};
function pair(name,value,sub=''){
  return '<div class="kv"><span>'+html(name)+'</span><div>'+html(value)+(sub?'<small>'+html(sub)+'</small>':'')+'</div></div>';
}
function renderAddresses(){
  const pending=jobs.has('network');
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
    $('localRows').innerHTML='<p class="hint">'+(jobs.has('network')?'正在校验参考出口…':data.status?'未能取得有效参考出口。':'开始自检后，将浏览器设置与本机参考出口的定位结果对比。')+'</p>';
    return;
  }
  $('localRows').innerHTML=pair('参考出口',ref.ip,ref.name)+
    pair('出口定位',info.countries.join(' / ')||'未知',info.zones.join('、')||'时区未知')+
    pair('本机时区',info.tz||'未知',info.clock)+pair('首选语言',info.language||'未知',info.locale);
}
function renderRtc(){
  if(jobs.has('rtc')){text('rtcRows','正在收集公网映射候选…');return}
  if(!data.rtc){text('rtcRows','先运行网络自检，再点击「检测 STUN」比较两种出口。');return}
  const r=data.rtc;
  const [label,tone]=compareSTUN(r,data.r);
  $('rtcRows').innerHTML='<p class="interpretation '+(tone||'accent')+'">'+html(label)+'</p>'+
    r.ips.map(ip=>pair('公网候选',ip)).join('')+
    (r.message?'<p class="hint">'+html(r.message)+'</p>':'')+
    '<p class="hint">无公网候选不能证明没有泄漏。只比较相同协议的地址，不同出口也可能由分流引起。</p>';
}
let packet=null,verified={},expiry;
const hasVerification=()=>!!packet||Object.keys(verified).length>0;
function clearVerification(){
  packet=null;verified={};clearTimeout(expiry);
  $('verifyForm').hidden=true;$('verifyCode').value='';text('verifyMessage','');
}
function matrix(){
  const cc=data.geo?.country;
  const now=Math.floor(Date.now()/1000);
  const time=ts=>new Date(ts*1000).toLocaleTimeString('zh-CN',{hour12:false});
  const valid=packet&&IPUnlock.fresh(packet.at,now);
  const passes=Object.values(verified).filter(ts=>IPUnlock.fresh(ts,now));
  const msg=valid?'本机报告 · '+time(packet.at):passes.length?'已导入 '+passes.length+' 项功能核验':hasVerification()?'结果已过期，请重测':'等待实测';
  badge('reference',[msg,valid||passes.length?'accent':'']);
  $('serviceRows').innerHTML='<div class="service-grid service-title"><span>平台</span><span>解锁状态</span><span>站点地区</span><span>核验依据</span></div>'+
    services.map((s,i)=>{
      const result=IPUnlock.verdict(i,packet,verified[i],now);
      const [policy]=availability(s,cc);
      const verifiedAt=IPUnlock.fresh(verified[i],now)?' · '+time(verified[i]):'';
      return '<div class="service-grid"><a class="service-name" href="'+s.url+'" rel="noopener noreferrer" target="_blank">'+html(s.name)+' ↗<small>'+s.group+'</small></a>'+
        '<div>'+tag(result.label,result.tone)+'</div><div class="service-region">'+html(result.region)+'<small>'+html(result.source)+'</small></div>'+
        '<div class="service-proof">'+html(result.detail+verifiedAt)+'<small>'+(cc?'参考出口 '+html(cc)+' · '+html(policy)+' · ':'')+
        '<a href="'+s.help+'" target="_blank" rel="noopener noreferrer" aria-label="'+s.name+' 官方地区说明">官方说明 ↗</a></small></div></div>';
    }).join('');
  const dates=valid?[packet.at,...passes]:passes;
  clearTimeout(expiry);
  if(dates.length)expiry=setTimeout(matrix,Math.max(1,(Math.min(...dates)+900)*1000-Date.now()+50));
}
function importCode(raw,link=false){
  try {
    if(link&&!raw.startsWith('IPC2-'))throw Error('功能核验码需手动导入。');
    const result=IPUnlock.decode(raw);
    if(result.kind==='local'){packet=result;verified={}}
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
function speed(){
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
function gpu(){
  const result=data.gpu;
  $('gpuRows').innerHTML=jobs.has('gpu')?'<p class="hint">正在本机计算…</p>':result?
    pair('厂商',result.vendor)+pair('渲染器',result.renderer)+pair('WebGL',result.webgl)+pair('Canvas',result.canvas)+
    (result.notes.length?'<p class="hint">'+html(result.notes.join(' '))+'</p>':''):'';
}
function draw(){renderAddresses();local();renderRtc();speed();matrix();gpu();bindings()}
function clear(){
  for(const job of jobs.values())job.abort();
  jobs.clear();clearVerification();data=initial();status('');draw();
}
$('clearNetwork').onclick=clear;
addEventListener('pagehide',clear);
async function execute(key,action){
  if(jobs.has(key)){jobs.get(key).abort();return}
  const controller=new AbortController();jobs.set(key,controller);
  const {signal}=controller;
  bindings();
  try {await action(signal)}
  catch{
    if(jobs.get(key)!==controller)return;
    const msg=signal.aborted?'已取消':'本项检测未完成，请稍后重试。';
    if(key==='rtc')data.rtc={ips:[],message:msg};
    if(key==='gpu')data.gpu={webgl:'未知',canvas:'未知',vendor:'未知',renderer:'未知',notes:[msg]};
    if(key==='network')status(msg)
    if(key==='speed'&&signal.aborted)status('已取消单独测速');
  }
  finally{
    if(jobs.get(key)===controller){
      jobs.delete(key);
      if(['network','speed'].includes(key))data.testing=false;
      draw();
    }
  }
}
async function probeSpeed(signal){
  data.speed={};data.testing=true;speed();
  await IPLatency.run({signal,onRow:r=>{if(!signal.aborted){data.speed[r.id]=r;speed()}}});
}
$('runSpeed').onclick=()=>execute('speed',probeSpeed);
$('runGPU').onclick=()=>execute('gpu',async signal=>{
  data.gpu=null;gpu();
  const result=await IPDevice.fingerprint({signal});
  if(!signal.aborted)data.gpu=result;
});
$('runRTC').onclick=()=>execute('rtc',async signal=>{
  data.rtc=null;renderRtc();
  const result=await IPDevice.stun({signal});
  if(!signal.aborted)data.rtc=result;
});
async function observe(signal) {
  const rows=await IPEgress.check({signal,onRow:r=>{
    if(signal.aborted)return;
    data.r.push(r);renderAddresses();
  }});
  if(signal.aborted)return;
  data.r=rows;renderAddresses();renderRtc();
  const pick=['ipify64','ipquery','ipify4','ipify6'].map(id=>rows.find(r=>r.id===id&&r.ip)).find(Boolean);
  if(!pick)return;
  data.ref=pick;status('正在交叉核对参考出口的地区与时区…');
  const geo=await IPSources.detect(pick.ip,{signal});
  if(signal.aborted)return;
  const tz=Intl.DateTimeFormat().resolvedOptions().timeZone,language=navigator.language;
  data.geo={...environment(geo,tz,language),tz,language};
  local();matrix();
}
$('runNetwork').onclick=()=>execute('network',async signal=>{
  if(jobs.has('rtc')){jobs.get('rtc').abort();jobs.delete('rtc')}
  data={...initial(),gpu:data.gpu};
  status('正在获取双栈出口并比较分流…');draw();
  await observe(signal);
  if(signal.aborted)throw new DOMException('已取消','AbortError');
  matrix();
  status('正在测量五个区域的 HTTP 往返时间…');
  await probeSpeed(signal);
  if(signal.aborted)throw new DOMException('已取消','AbortError');
  const count=Object.values(data.speed).filter(r=>r.ms!=null).length;
  status('自检结束 · '+new Date().toLocaleTimeString('zh-CN',{hour12:false})+' · '+data.r.filter(r=>r.ip).length+'/4 个出口来源返回地址 · '+count+'/5 个区域测得延迟');
});
status('');draw();
if(location.hash.startsWith('#verify=')){
  const raw=location.hash.slice(8);
  mode(true);importCode(raw,true);
  $('availability').scrollIntoView({block:'start'});
}
})();
