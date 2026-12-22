(() => {
'use strict';
const $ = id => document.getElementById(id);
const esc = x => String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = n => '<svg aria-hidden="true" class="ico"><use href="#i-'+n+'"/></svg>';
const tag = (text,tone='') => '<span class="tag '+tone+'">'+esc(text)+'</span>';
const stat = (label,value,detail) => '<div class="stat"><small>'+esc(label)+'</small><b>'+esc(value)+'</b><span>'+esc(detail)+'</span></div>';
const history = [];
let reports=[], selected=0, active=null, batch=false, toastTimer, scope='', lastRun=null;
const field=()=>batch?$('list'):$('address');
function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent=text;
  $('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,2700);
}
function note(text='',inform=false) {
  $('feedback').textContent=text;
  $('feedback').className=inform?'note':'';
  $('feedback').hidden=!text;
  $('address').parentElement.classList.toggle('error',Boolean(text&&!inform));
  field().setAttribute('aria-invalid',String(Boolean(text&&!inform)));
}
function changed() {
  note(); $('erase').hidden=!field().value;
  $('paste').hidden=!!field().value;
  if(batch) {
    const {items}=IPAddress.parseList(field().value);
    $('hint').textContent=items.length?items.length+'/10 · Ctrl + Enter 提交':'点击添加';
  } else $('hint').textContent='试试这些';
}
function setMode(multi) {
  batch=multi;
  $('single').setAttribute('aria-pressed',String(!batch));
  $('batch').setAttribute('aria-pressed',String(batch));
  $('list').hidden=!batch; $('address').hidden=batch;
  changed();
}
function updateButtons() {
  const busy=!!active;
  for(const id of ['single','batch','address','list','paste','erase','mine','sample']) $(id).disabled=busy;
  document.querySelectorAll('.examples button').forEach(b=>b.disabled=busy);
  $('submit').classList.toggle('stop',busy);
  $('submit').innerHTML=busy?icon('stop')+'停止检测':'开始检测'+icon('arrow');
  $('retry').hidden=reports.some(r=>r.demo);
  $('retry').disabled=busy||!reports.length;
  $('copy').disabled=$('export').disabled=busy||!reports.length;
  $('dismiss').disabled=busy;
  $('count').textContent=history.length;$('count').hidden=!history.length;
  $('hist').disabled=busy;
}
function theme(mode) {
  document.documentElement.classList.add('changing');
  document.documentElement.dataset.theme=mode;
  requestAnimationFrame(()=>requestAnimationFrame(()=>document.documentElement.classList.remove('changing')));
  const dark=mode==='dark';
  $('theme').innerHTML=icon(dark?'sun':'moon');
  $('theme').title=dark?'切换浅色模式':'切换深色模式';
  $('theme').setAttribute('aria-label',$('theme').title);
}
theme(document.documentElement.dataset.theme||'light');
$('theme').onclick=()=>{
  const mode=document.documentElement.dataset.theme==='dark'?'light':'dark';
  theme(mode);try{localStorage.setItem('ipcheck.theme',mode)}catch{}
};
$('single').onclick=()=>{setMode(false);field().focus()};
$('batch').onclick=()=>{setMode(true);field().focus()};
$('erase').onclick=()=>{field().value='';changed();field().focus()};
for(const input of [$('list'),$('address')]) {
  input.oninput=changed;
  input.onkeydown=e=>{
    if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();$('form').requestSubmit()}
  };
}
function pasteText(value) {
  if(active)return;
  if(!value?.trim())return note('剪贴板没有文字，请直接输入 IP 地址。');
  if(value.length>1800)return note('粘贴内容过长，请每次最多输入 10 个 IP。');
  if(!batch&&value.trim().split(/[\s,;，；、]+/u).filter(Boolean).length>1){
    if($('list').value.trim())return note('批量输入区已有内容，请切到批量检测后再粘贴。');
    setMode(true);
  }
  field().value=value.trim();changed();field().focus();
}
$('address').onpaste=e=>{
  const text=e.clipboardData?.getData('text');
  if(text&&/[\s,;，；、]/u.test(text.trim())){e.preventDefault();pasteText(text)}
};
$('paste').onclick=async()=>{
  try{pasteText(await navigator.clipboard.readText())}
  catch{note('无法读取剪贴板，请用 Ctrl + V、⌘ + V 或长按输入框粘贴。',true);field().focus()}
};
document.querySelectorAll('.examples button').forEach(b=>{
  b.onclick=()=>{
    const input=field();
    input.value=(batch&&input.value.trim()?input.value.trim()+'\n':'')+b.textContent;
    changed();input.focus();
  };
});

function showModal(title,html) {
  $('modalTitle').textContent=title;
  $('body').innerHTML=html;
  if(!$('modal').open)$('modal').showModal();
  $('modal').scrollTop=0;
}
$('close').onclick=()=>$('modal').close();
$('modal').onclick=e=>{
  if(e.target!==$('modal'))return;
  const r=$('modal').getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('modal').close();
};
const guides={
  location:['地理位置','对比 IPQuery、IPWHO（备用 GeoJS）和 IPinfo 的国家或地区记录。只有一个来源时会注明。两地名称不同也可能源于语言、行政区划或更新时间差异。','IP 定位是网络服务的大致位置。全球分布式节点、移动网络、代理和共享出口都可能与实际所在地相距很远。'],
  network:['网络属性','RIPEstat 提供网络公告前缀与自治系统号（ASN），RDAP 提供 IP 段登记信息，Google DNS（备用 Cloudflare DNS）提供该地址的反向域名（PTR）。登记地不参与实际定位表决。','网络类型是依据常见 ASN、运营商品牌、宽带域名和数据中心标记作出的推断。来源不足时显示待确认，不对住址或账号可用性作保证。'],
  risk:['风险标记','代理、VPN、数据中心、Tor、移动网络与风险分取自 IPQuery。数值按其原始结果展示，分数越高代表该来源提示的风险越高。移动网络不计入风险项。','未提供的字段显示未知。未见标记不代表线路安全，也不能排除代理。工具不探测目标设备的端口或服务。']
};
const privacy='<h3>什么时候会发出请求？</h3><p>输入时只在本地核对格式。开始检测后，浏览器会把所查的公网 IP 发往下列服务，服务方也能看到请求使用的出口 IP。私网、保留地址与非法输入不会送出。</p><h3>哪些服务会收到地址？</h3><p>IPQuery、IPWHO、IPinfo、RIPEstat、区域互联网注册机构的 RDAP 和 Google DNS。当 IPWHO 或 Google DNS 不可用时，分别尝试 GeoJS 和 Cloudflare DNS。只有点击「检测我的 IP」时才先向 ipify 或 IPQuery 获取这次请求的公网地址。分流和双栈网络可能有多个出口。</p><h3>保留哪些记录？</h3><p>最多 30 份报告临时保存在页面内存，刷新或关闭后清除。主题偏好保存在浏览器。本站没有查询后台，网站托管和数据服务方可能各自保留访问日志。导出的报告由你保管。</p><p>装饰地图基于 <a href="https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/" target="_blank" rel="noopener noreferrer">Natural Earth</a> 陆地数据绘制，不代表检测结果。</p>';
const explain=([title,...ps])=>'<h3>'+title+'</h3>'+ps.map(p=>'<p>'+p+'</p>').join('');
$('guide').onclick=()=>showModal('检测说明','<h3>单个与批量</h3><p>输入一个 IPv4 或 IPv6，按回车开始。批量模式可用空格、逗号或换行分隔，最多 10 个不同公网地址，按 Ctrl / ⌘ + Enter 提交。点击批量结果中的任意一行查看详情。</p>'+Object.values(guides).map(explain).join('')+'<h3>结果不完整？</h3><p>每个来源单独计时，8 秒后停止等待。限流、网络阻断或跨域限制只影响对应来源。可稍后重新检测。</p>');
$('privacy').onclick=()=>showModal('数据来源与隐私',privacy);
document.querySelectorAll('[data-topic]').forEach(b=>b.onclick=()=>{
  const [title,...ps]=guides[b.dataset.topic];
  showModal(title,ps.map(p=>'<p>'+p+'</p>').join(''));
});

function sourceHTML(r) {
  const [full,details]=IPReport.evidence(r);
  const value=full?.startsWith(r.name+' ')?full.slice(r.name.length+1):full;
  const detail=[details,r.fallback].filter(Boolean).join(' · ');
  const tone=r.status==='ok'?'ok':r.status==='empty'?'':'alert';
  return '<div class="source"><strong>'+esc(r.name)+'</strong><div>'+esc(value)+(detail?'<small>'+esc(detail)+'</small>':'')+'</div>'+
    tag(IPReport.status[r.status],tone)+'<small>'+(r.ms==null?'':esc(r.ms)+' ms')+'</small></div>';
}
function renderReport(r) {
  const a=IPReport.analyze(r.rows);
  const pair=v=>v.conflict?'多源有分歧':v.n>1?v.n+' 源一致':v.n?'单一来源':'资料不足';
  const labels=a.flags.map(x=>tag(x.name+' · '+(x.value===true?'是':x.value===false?'否':'未知'),x.value===true&&x.key!=='mobile'?'alert':x.value===false?'ok':'')).join('');
  const score=a.risk==null?'暂无分数':'风险分 '+a.risk+' / 100';
  const traits=a.signals.map(s=>'<span>'+esc(s.label)+' '+tag(s.text,s.match?'accent':'')+'</span>').join('');
  const riskTitle=!a.hits.length&&a.count===4?'未见标记':a.hits.length?a.hits.length+' 项标记':a.flagLabel;
  return '<article class="panel report"><div class="summary-top"><div class="ip-title"><b class="mono">'+esc(r.ip)+'</b>'+
    tag('IPv'+r.version,'accent')+'<button class="icon" data-copy-ip title="复制 IP" aria-label="复制 IP">'+icon('copy')+'</button></div><small>'+
    (r.demo?'模拟数据 · 不发送查询':esc(r.time))+'　'+a.received+' / '+r.rows.length+' 个有效来源</small></div>'+
    '<div class="summary">'+stat('地理位置',a.place,a.area)+stat('网络归属',a.asn,a.org||'机构未知')+
    stat('网络类型',a.network,'ASN '+pair(a.asCompare))+stat('风险标记',riskTitle,score)+'</div>'+
    '<div class="interpretation '+a.tone+'"><b>'+(a.received<2?'证据不足':a.conflict?'来源有分歧':a.hits.length?'留意标记':'综合判断')+'</b>'+esc(a.summary)+'</div>'+
    '<div class="source-section"><h3>住宅特征比对</h3><div class="traits">'+traits+'</div><p class="policy">仅对照常见运营商与反向域名特征。部分运营商未收录，未匹配也可能是家庭宽带。</p></div>'+
    '<div class="source-section"><h3>风险明细 <small>· IPQuery</small></h3><div class="flagbox">'+labels+'</div><p class="policy">标记与分值仅反映该来源的记录，缺失字段不计为低风险。</p></div>'+
    '<div class="source-section"><h3>定位对比 <small>· 国家或地区 '+pair(a.geo)+'</small></h3>'+r.rows.filter(x=>x.kind==='geo').map(sourceHTML).join('')+'</div>'+
    '<div class="source-section"><h3>网络与登记</h3>'+r.rows.filter(x=>x.kind!=='geo').map(sourceHTML).join('')+'</div>'+
    '<details><summary>如何理解这份报告？</summary><p>类别根据常见网络归属、运营商、PTR 和公开标记推断，不足以证明住宅身份。登记机构所在国与出口使用地可能不同。来源旁的毫秒数是接口响应时间，不是目标 IP 延迟。</p></details></article>';
}
function showReports() {
  const exists=reports.length>0;
  $('results').hidden=!exists&&!active;
  $('intro').hidden=exists||!!active;
  const r=reports[selected];
  $('resultTitle').textContent=r?.demo?'示例报告':(scope||'检测报告');
  $('overview').innerHTML=reports.length>1?'<div class="panel batches" aria-label="批量结果">'+reports.map((x,i)=>{
    const a=IPReport.analyze(x.rows);
    return '<button class="batchrow" data-index="'+i+'" aria-pressed="'+(i===selected)+'"><span class="mono">'+esc(x.ip)+'</span><span>'+esc(a.place)+'</span><span>'+esc(a.asn)+'</span><span>'+esc(a.flagLabel+(a.risk==null?'':' · 风险分 '+a.risk))+'</span>'+icon('next')+'</button>';
  }).join('')+'</div>':'';
  $('report').innerHTML=r?renderReport(r):'';
  updateButtons();
}
$('overview').onclick=e=>{
  const b=e.target.closest('[data-index]');
  if(!b)return;
  selected=Number(b.dataset.index);showReports();
  $('overview').querySelectorAll('button')[selected].focus({preventScroll:true});
  $('report').scrollIntoView({block:'start'});
};
$('report').onclick=e=>{if(e.target.closest('[data-copy-ip]'))copy(reports[selected].ip,'已复制 IP')};
function reveal() {
  $('results').focus({preventScroll:true});
  $('results').scrollIntoView({block:'start'});
}
function browseHistory(){
  showModal('查询历史',history.length?'<p>仅限当前页面，点击记录查看当时的报告。</p>'+history.map((r,i)=>{
    const a=IPReport.analyze(r.rows);
    return '<div class="h-row"><button data-hist="'+i+'"><b class="mono">'+esc(r.ip)+'</b><small>'+esc(r.time+' · '+a.place+' · '+a.asn)+'</small></button><button class="icon" data-remove="'+i+'" aria-label="移除 '+esc(r.ip)+'">'+icon('x')+'</button></div>';
  }).join('')+'<button class="link" id="forget">清空历史</button>':'<p>暂无查询记录。完成检测后，最近 30 份报告会出现在这里。刷新或关闭页面后自动清除。</p>');
}
$('hist').onclick=browseHistory;
$('body').onclick=e=>{
  const button=e.target.closest('button');if(!button)return;
  if(button.dataset.hist!=null){
    const r=history[+button.dataset.hist];
    if(!r||active)return;
    $('modal').close();reports=[r];selected=0;scope='历史报告';lastRun=null;
    setMode(false);field().value=r.ip;changed();$('progress').textContent='';showReports();reveal();
  } else if(button.dataset.remove!=null){
    history.splice(+button.dataset.remove,1);updateButtons();browseHistory();
  } else if(button.id==='forget'){
    history.length=0;updateButtons();browseHistory();
  }
};

function validate() {
  const raw=field().value.trim();
  if(!raw){note('请先输入 IPv4 或 IPv6 地址，或点击「检测我的 IP」。');return}
  if(!batch){
    const one=IPAddress.parse(raw);
    if(!one){note('地址格式有误。请输入单个 IPv4 或 IPv6，多个地址请用批量检测。');return}
    if(!one.public){note('这是'+one.reason+'，无法查询公网归属。地址未发送。');return}
    return [one];
  }
  const {items,invalid,duplicates}=IPAddress.parseList(raw);
  const local=items.filter(x=>!x.public);
  if(invalid.length||local.length) {
    const invalidText=invalid.length?'格式有误 '+invalid.slice(0,3).map(s=>s.slice(0,46)).join('、'):'';
    const localText=local.length?'非公网地址 '+local.slice(0,3).map(s=>s.ip+'（'+s.reason+'）').join('、'):'';
    note([invalidText,localText,'请修正后再检测，本批尚未发送。'].filter(Boolean).join('。'));return;
  }
  if(!items.length||items.length>10){note('请每次输入 1 到 10 个不同的公网地址。');return}
  if(duplicates) note('已自动合并 '+duplicates+' 个重复地址。',true);
  return items;
}
function stop(){
  if(!active)return;
  active.abort();active=null;
  $('progress').textContent='已停止，保留已完成的 '+reports.length+' 份报告。';
  if(!reports.length)note('已停止检测。',true);
  showReports();
}
async function run(items,mine=false){
  if(active)return;
  const token=new AbortController();
  active=token;
  lastRun={items,mine};
  reports=[];selected=0;scope=mine?'本机出口':items.length>1?'批量结果':'检测报告';
  $('progress').textContent=mine?'正在获取本次请求的公网出口…':'正在连接数据源…';
  showReports();
  try{
    if(mine){
      const ip=await IPSources.myIP({signal:token.signal});
      if(active!==token)return;
      const parsed=IPAddress.parse(ip);
      if(!parsed?.public)throw Error('未能识别本机公网地址，请直接输入 IP。');
      setMode(false);field().value=ip;changed();items=[parsed];
    }
    const completed=Array(items.length);
    let responses=0, cursor=0;
    const progress=()=>{
      if(active!==token)return;
      const prefix=items.length===1?'正在检测 '+items[0].ip:'已完成 '+reports.length+' / '+items.length+' 个 IP';
      $('progress').textContent=prefix+'　来源进度 '+responses+' / '+(items.length*IPSources.names.length);
    };
    async function worker(){
      while(cursor<items.length && token===active) {
        const i=cursor++,item=items[i];
        const rows=await IPSources.detect(item.ip,{signal:token.signal,onSource:()=>{responses++;progress()}});
        if(active!==token)return;
        const report={ip:item.ip,version:item.version,rows,time:new Date().toLocaleString('zh-CN',{hour12:false})};
        const viewing=reports[selected];
        completed[i]=report;
        reports=completed.filter(Boolean);
        selected=viewing?reports.indexOf(viewing):0;
        history.unshift(report);if(history.length>30)history.pop();
        showReports();progress();
      }
    }
    progress();
    // Two reports share the six-request scheduler. One slow resolver need
    // not stall all later queries. Late responses cannot mutate a new run.
    await Promise.all([worker(),worker()]);
    if(active!==token)return;
    $('progress').textContent=mine?'这是获取公网地址时使用的出口。分流或双栈网络访问不同网站时，出口可能不同。':
      items.length>1?'已完成 '+reports.length+' 个 IP。选择下方任意一行查看详情。':'';
  } catch(err){
    if(token===active){token.abort();$('progress').textContent='';note(mine?'未能获取本机出口，请检查网络后重试或输入 IP。':'本次检测没有完成，请稍后重试。')}
  } finally {
    if(active===token){
      active=null;showReports();
      if(reports.length&&items.length===1&&!$('modal').open)reveal();
    }
  }
}
$('form').onsubmit=e=>{
  e.preventDefault();if(active)return stop();
  note();const items=validate();
  if(items)run(items);else field().focus();
};
$('mine').onclick=()=>{note();run([],true)};
$('retry').onclick=()=>{
  if(active||reports[0]?.demo)return;
  const mine=!!lastRun?.mine;
  const items=mine?[]:(lastRun?.items||reports.map(r=>IPAddress.parse(r.ip)));
  if(!mine){setMode(items.length>1);field().value=items.map(x=>x.ip).join('\n');changed()}
  run(items,mine);
};
$('dismiss').onclick=()=>{
  if(active)return;
  lastRun=null;
  reports=[];selected=0;scope='';$('progress').textContent='';
  $('list').value='';$('address').value='';changed();showReports();field().focus();
};
const plain=()=>reports.map(IPReport.plain).join('\n\n────────────────────\n\n');
async function copy(text,success) {
  try{await navigator.clipboard.writeText(text);toast(success)}
  catch{
    showModal('手动复制','<p>浏览器未允许自动复制。请按 Ctrl + C、⌘ + C 或长按选中文字。</p><textarea readonly rows="6" aria-label="复制内容" id="manual"></textarea>');
    $('manual').value=text;$('manual').focus();$('manual').select();
  }
}
$('copy').onclick=()=>copy(plain(),'已复制 '+reports.length+' 份报告');
$('export').onclick=()=>{
  const blob=new Blob(['\ufeffIPCheck · IP 成色鉴定\n\n',plain()+'\n'],{type:'text/plain;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download='IPCheck-'+(reports[0]?.demo?'demo-':'')+new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')+'.txt';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  toast('已生成 TXT 报告');
};
$('sample').onclick=()=>{
  if(active)return;
  const base={country:'US',region:'California',city:'San Francisco',asn:'64500',org:'Example Network'};
  const values={
    ipquery:{...base,flags:{proxy:false,vpn:false,hosting:true,tor:false,mobile:false},risk:36},
    ipwho:{...base,city:'Oakland'},ipinfo:{...base},ripe:{asn:'64500',prefix:'192.0.2.0/24'},
    rdap:{registry:'示例登记',org:'EXAMPLE-NET',prefix:'192.0.2.0/24'},dns:{ptr:'node.example.org'}
  };
  const rows=IPSources.names.map(r=>({...r,status:'ok',data:values[r.id]}));
  lastRun=null;
  reports=[{ip:'192.0.2.1',version:4,rows,time:'模拟数据',demo:true}];selected=0;scope='';
  $('progress').textContent='以下为离线演示，使用文档专用地址与模拟数据，不代表真实查询结果。';
  showReports();reveal();
};
changed();showReports();
})();
