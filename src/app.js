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
  const host=$('homeDialog')?.open?$('homeDialog'):document.body;
  if($('toast').parentElement!==host)host.append($('toast'));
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
  network:['网络属性','RIPEstat 提供网络公告前缀与自治系统号（ASN），RDAP 提供 IP 段登记信息，Google DNS（备用 Cloudflare DNS）提供该地址的反向域名（PTR）。登记地不参与实际定位表决。','网络类型是依据常见 ASN、运营商品牌、宽带域名和数据中心标记作出的推断。来源不足时说明缺少的依据，不对住址或账号可用性作保证。'],
  risk:['风险标记','代理、VPN、数据中心、Tor、移动网络与风险分取自 IPQuery。数值按其原始结果展示，分数越高代表该来源提示的风险越高。移动网络不计入风险项。','未提供的字段显示未知。未见标记不代表线路安全，也不能排除代理。工具不探测目标设备的端口或服务。']
};
const privacy='<h3>什么时候会发出请求？</h3><p>打开首页时自动查询本机 IP 并检测环境，向 ipify 和 IPQuery 获取 IPv4、IPv6 和双栈出口。优先查询 IPv4 的归属和特征，获取不到时使用 IPv6。当前出口不会自动写入查询历史。可用 <a href="?auto=0">关闭自动查询的入口</a>。</p><p>手动输入时只在本机核对格式。自动或手动检测会把被查的公网 IP 发往下列数据源，对方也可看到请求的出口地址。私网、保留地址与非法输入不会送出。</p><h3>哪些服务会收到地址？</h3><p>IPQuery、IPWHO、IPinfo、RIPEstat、区域互联网注册机构的 RDAP 和 Google DNS。当 IPWHO 或 Google DNS 不可用时，分别尝试 GeoJS 和 Cloudflare DNS。分流和双栈网络可能有多个出口。</p><h3>补充检测</h3><p>打开首页或提交公网地址后，补充检测与基础查询同时开始。IPv4 会通过 Google DNS 查询同段少量反向域名和邮件信誉名单（Spamhaus、Barracuda、SpamCop），只保留汇总结果。本机报告还会经 ipify 复核当前出口，再将同一公网地址发送给 Shodan InternetDB，仅读取历史端口数量。</p><h3>环境检测</h3><p>首页自动检测和「重新检测」会在本机核对浏览器信息、语言、时区和渲染稳定性，联网比较多源出口、查询参考出口归属并访问五个区域节点。Cloudflare STUN 可能看到另一条网络出口。DNS 检测服务 upset.dev 可见网页出口、递归解析器和可能附带的客户端子网。只有点击查询解析器归属，才将解析器地址发给 IPQuery。单独点击下行测速会从 Cloudflare 下载 25 MB 数据。时区、语言和渲染摘要仅在当前页面处理，不加入查询报告。</p><h3>平台实测</h3><p>打开首页会从当前浏览器匿名访问六个平台的公开页面，并按需读取 ChatGPT、Claude 的站点边缘地区。每个平台可以看到请求来源。请求不带登录凭据，不发送对话或启动播放。页面无法读取数据时会显示无法核实。单独检测网页连通性只表示能否收到响应。本机工具只访问六个平台的公开页面和可用的站点边缘定位服务。电脑端的结果只含检测时间、状态和地区码，通过网址片段或手动导入在本页处理。浏览器可能将链接保存在历史中。功能核验扩展只在用户启动时检查当前标签页，网站不读取会话、密码、聊天内容或播放记录。</p><h3>保留哪些记录？</h3><p>最多 30 份报告临时保存在页面内存，刷新或关闭后清除。主题偏好保存在浏览器。本站没有查询后台，网站托管和数据服务方可能各自保留访问日志。导出的报告由你保管。</p><p>归属档案仅使用公开记录。如另行查询 BGP 历史，仅把公告前缀发给 RIPEstat。资料不足时不估算共享人数。IPCheck 在本机按公开滥用名单、邮件信誉与代理特征计算欺诈风险。浏览器会从 GitHub 和 OpenAI 下载 IPsum、GPTBot 和 OAI-SearchBot 名单，服务方能看到请求来源，名单请求不包含待查地址。点击地图会将表中的经纬度发往 OpenStreetMap。保存图片仅在本机生成表格图片。</p>';
const explain=([title,...ps])=>'<h3>'+title+'</h3>'+ps.map(p=>'<p>'+p+'</p>').join('');
$('guide').onclick=()=>showModal('检测说明',rules+'<h3>单个与批量</h3><p>输入一个 IPv4 或 IPv6，按回车开始。批量模式可用空格、逗号或换行分隔，最多 10 个不同公网地址，按 Ctrl / ⌘ + Enter 提交。点击批量结果中的任意一行查看详情。</p>'+Object.values(guides).map(explain).join('')+'<h3>结果不完整？</h3><p>每个来源单独计时，8 秒后停止等待。限流、网络阻断或跨域限制只影响对应来源。可稍后重新检测。</p>');
$('privacy').onclick=()=>showModal('数据来源与隐私',privacy);
document.querySelectorAll('[data-topic]').forEach(b=>b.onclick=()=>{
  const [title,...ps]=guides[b.dataset.topic];
  showModal(title,ps.map(p=>'<p>'+p+'</p>').join(''));
});

function sourceHTML(r) {
  const [full,details]=IPReport.evidence(r);
  const value=full?.startsWith(r.name+' ')?full.slice(r.name.length+1):full;
  const detail=[details,r.fallback].filter(Boolean).join(' · ');
  const state=r.status==='ok'?'received':r.status==='empty'?'empty':'failed';
  return '<div class="source"><strong>'+esc(r.name)+'</strong><div>'+esc(value)+(detail?'<small>'+esc(detail)+'</small>':'')+'</div>'+
    '<span class="response '+state+'">'+esc(IPReport.status[r.status])+'</span><small>'+(r.ms==null?'':esc(r.ms)+' ms')+'</small></div>';
}
function diagnostics(a,rows) {
  const values=[a.org||a.asn,rows.find(r=>r.id==='rdap')?.data?.org,rows.find(r=>r.id==='dns')?.data?.ptr];
  const traits=a.signals.map((s,i)=>{
    const state=s.match===null?'unknown':s.match?'match':'miss';
    return '<li class="'+state+'"><span>'+esc(s.label)+'</span><small>'+esc(s.match===null?'—':values[i])+'</small><b>'+
      icon(s.match?'check':s.match===null?'info':'dash')+esc(s.text)+'</b></li>';
  }).join('');
  const matched=a.signals.filter(s=>s.match).length;
  const known=a.signals.filter(s=>s.match!=null).length;
  const flags=a.flags.map(x=>{
    const yes=x.value===true,no=x.value===false;
    const state=yes?(x.key==='mobile'?'mobile':'flagged'):no?'clear':'unknown';
    return '<li class="'+state+'"><span>'+icon(x.key)+'</span><b>'+esc(x.name)+'</b><small>'+(yes?'已标记':no?'未标记':'未知')+'</small></li>';
  }).join('');
  return '<div class="diagnostics">'+
    '<section><div class="diag-head"><h3>'+icon('home')+'住宅特征</h3><small>'+(known?'已匹配 <b>'+matched+'</b> / '+a.signals.length:'资料不足')+'</small></div>'+
    '<ul class="traits">'+traits+'</ul><p>'+(known<a.signals.length?'有 '+(a.signals.length-known)+' 项缺少资料。':'')+'仅比对常见运营商和宽带域名，未匹配也可能是家宽。</p></section>'+
    '<section><div class="diag-head"><h3>'+icon('shield')+'风险明细</h3><small>IPQuery</small></div>'+
    '<ul class="flagbox">'+flags+'</ul><p>移动网络单独列示。缺失的标记显示为未知。</p></section></div>';
}
function sourceGroup(type,name,summary,rows,conflict) {
  const errors=rows.filter(r=>!['ok','empty'].includes(r.status)).length;
  const attention=conflict||errors>0;
  return '<details class="sources"'+(attention?' open':'')+'><summary>'+icon(type)+'<strong>'+name+'</strong>'+
    '<small class="'+(attention?'caution':'')+'">'+esc(summary)+(errors?' · '+errors+' 个来源异常':'')+'</small>'+icon('next')+'</summary>'+
    '<div class="source-list">'+rows.map(sourceHTML).join('')+'</div></details>';
}
function concise(rating){
  return (rating.score==null?'未评分':(rating.partial?'暂计 ':'')+rating.score+' 分')+' · '+(['是','否'].includes(rating.verdict)?'住宅 '+rating.verdict:rating.verdict);
}
function scoreDetail(rating) {
  const {score,partial,verdict,reason,deductions,missing,total}=rating;
  const color=score==null?'var(--muted)':rating.excellent?'var(--green)':score<55?'var(--red)':'var(--blue)';
  const label=score==null?'未评分':(partial?'暂计 ':'')+score+' 分';
  const ring='<div class="ring" style="color:'+color+'" role="img" aria-label="IP 纯度 '+label+'">'+
    '<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" fill="none" stroke="var(--line)" stroke-width="9"/>'+
    '<circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" pathLength="100" stroke-dasharray="'+(score||0)+' 100" stroke-width="9" stroke-linecap="'+(score?'round':'butt')+'" transform="rotate(-90 60 60)"/></svg>'+
    '<div><b>'+(score??'—')+'</b><small>'+(score==null?'未评分':partial?'暂计 / 100':'满分 100')+'</small></div></div>';
  const items=deductions.map(d=>'<li><b>'+(score==null?'参考':'−'+d.points)+'</b><span>'+esc(d.reason)+' <small>'+esc(d.source)+'</small></span></li>').join('');
  return '<section class="score-box"><div class="score-main"><div>'+ring+'<strong>IP 纯度</strong>'+(rating.excellent?'<span class="pr-good">纯度优秀</span>':'')+'</div><div><small>是否住宅 IP</small>'+
    '<h2 class="grade-'+(verdict==='是'?'yes':verdict==='否'?'no':'unknown')+'">'+(verdict==='是'?'<span class="pr-good">住宅 IP</span>':verdict)+'<small> · 公开数据推断</small></h2><p>'+esc(reason)+'</p></div></div>'+
    '<div class="score-list"><div class="section-head"><h3>'+(score==null?'参考信息':'扣分明细')+'</h3><small>'+(score==null?'未达到评分条件':total>100?'累计扣 '+total+' 分，按 0 分计':'100 − '+total+' = '+score)+'</small></div>'+
    (items?'<ul>'+items+'</ul>':'<p>'+(score==null?'没有足够的有效数据。':'未发现符合规则的扣分项。')+'</p>')+
    (missing.length?'<p class="policy">未核实 '+esc(missing.join('、'))+'。缺失项不扣分'+(partial?'，当前分数仅为上限':'')+'。</p>':'')+
    '<button class="link" data-rules>查看评分规则'+icon('next')+'</button></div></section>';
}
const rules='<h3>IP 纯度 · 100 分制</h3><p>从 100 分开始，最低 0 分。纯度表示与常见固定住宅接入特征的相似程度。IPQuery 风险分来自第三方，数值方向相反。</p>'+
  '<h3>逐项扣分</h3><p>国家或地区冲突扣 25 分，同一国家内一级地区有差异扣 10 分，两者不叠加。只出现城市差异不扣分。</p>'+
  '<p>登记名称有明确托管、机构或租赁特征扣 20 分。登记不足两年扣 10 分。确认没有 PTR 记录扣 10 分。路由公告比登记网段细分至少 6 位扣 5 分。</p>'+
  '<p>ASN 冲突、已知公共基础设施或托管网络特征合计最多扣 15 分。代理、VPN、数据中心或 Tor 标记合计最多扣 20 分。移动网络标记扣 15 分。IPQuery 风险分大于 25 再扣 15 分。</p>'+
  '<p>若同一 /24 的全部抽样均完成，且没有一个住宅宽带反解特征，扣 10 分。部分返回、未检测与不适用均不扣分。端口历史与邮件黑名单只作提示。</p>'+
  '<h3>绿色标记</h3><p>住宅 IP 表示符合固定住宅特征。纯度优秀要求分数达到 85，评分资料齐全，定位和 ASN 一致，风险分不超过 25，未见代理、机房、移动网络或邮件名单命中等风险。两项分别判断。</p><h3>怎么判断住宅 IP？</h3><p>住宅判断综合纯度和接入特征。多源定位和 ASN 一致、运营商与宽带反解相符、风险数据齐全且没有相关标记、风险分不超过 25、纯度至少 75 分时，才可能判为住宅。已知云网络、公共基础设施、机房或移动网络倾向非固定住宅，其余情况说明未达住宅标准或检测失败的原因。</p>'+
  '<p>至少两个来源有效，且有 ASN、定位或登记资料及可交叉检查的标记或网络信息，才给分。缺少关键资料时仅显示暂计上限。超时不会当作没有反解。浏览器自检不影响任何 IP 的评分。</p>';
const fraudRules='<h3>IPCheck 欺诈风险 · 100 分制</h3><p>本机从 0 分起算，分数越高，已发现的风险信号越多。模型使用公开记录，未经真实交易样本校准，不能推断个人行为。第三方风险分和住宅纯度分均不参与计算。</p>'+
  '<h3>计分依据</h3><p>IPsum 第三级名单命中加 55 分。此名单汇总至少 3 份公开来源，可能包含过期记录。</p>'+
  '<p>邮件信誉名单核实命中 1 份加 12 分，2 份以上共加 25 分。仅限制直发邮件的策略记录不加分。</p>'+
  '<p>Tor 加 20 分，代理加 12 分，VPN 加 6 分。多项只取最高分。来源有分歧的标记不计分。机房、移动网络、地理位置与设备信息均不加分。</p>'+
  '<h3>怎么看结果？</h3><p>0–9 分为低风险，10–29 分需留意，30–54 分为中风险，55 分及以上为高风险。只按核实项计分。记录不全且低于 10 分时只报告命中情况。IPv6 只查代理标记。缺少记录不能排除风险，所有项目都失败时显示检测失败。</p>';
const extraCache=new WeakMap(), pendingExtra=new Map();
function stopExtra(root){
  const job=pendingExtra.get(root);
  if(job){job.abort();pendingExtra.delete(root)}
}
function recordsOf(result){
  if(!result)return '';
  return (result.status==='ok'?'<p><b>'+result.asnCount+' 个起源 ASN · '+result.total+' 段公告</b>　'+esc(result.start)+' — '+esc(result.end)+' UTC</p>'+
    result.entries.map(e=>'<div class="observation"><b>'+esc(e.asn)+'</b><span>'+esc(e.start)+' — '+esc(e.end)+'</span></div>').join('')+
    (result.truncated?'<p>显示最近 12 段。</p>':''):'')+'<p>'+esc(result.message)+'</p>';
}
function identitySummary({native,isp}){
  const rows=[native,isp].map((x,i)=>'<div><small>'+(i?'双 ISP 判断':'原生 IP 判断')+'</small><h3>'+esc(x.value)+'</h3><p>'+esc(x.detail)+'</p></div>').join('');
  return '<div class="insight">'+rows+'</div>';
}
function evidencePlus(r) {
  const identity=IPIdentity.describe(r);
  const {facts,prefix}=identity;
  const extra=r.demo?'离线样例不查询路由历史。':!prefix?'缺少已核实的公告前缀。':
    '<button type="button" class="minor" data-route'+(r.checking||active&&reports.includes(r)?' disabled':'')+'>查询近 90 天</button>';
  return '<section class="identity">'+identitySummary(identity)+
    '<details><summary>归属与网络档案 <small>运营商、登记地、网段、反向域名</small></summary><dl>'+
    facts.map(f=>'<div><dt>'+esc(f.label)+'</dt><dd>'+esc(f.value)+'<small>'+esc(f.detail)+'</small></dd></div>').join('')+
    '</dl></details>'+
    '<div class="route-head"><h3>BGP 公告历史 <small>'+esc(prefix)+'</small></h3>'+extra+'</div>'+
    '<p>点击查询会把公告网段发给 RIPEstat。多个 ASN 可同时宣告同一网段，记录变化不能证明持有人变更。</p>'+
    '<div aria-live="polite" data-observations>'+recordsOf(extraCache.get(r))+'</div></section>';
}
async function requestRoute(event,report,root){
  const button=event.target.closest('[data-route]');
  if(!button||!report||report.demo)return;
  if(pendingExtra.has(root)){stopExtra(root);button.textContent='查询近 90 天';return}
  const {prefix}=IPIdentity.describe(report);
  if(!prefix)return;
  const controller=new AbortController();
  pendingExtra.set(root,controller);
  button.textContent='停止查询';
  try{
    const result=await IPTimeline.load(prefix,{ip:report.ip,signal:controller.signal});
    if(controller.signal.aborted)return;
    if(result.status==='ok')extraCache.set(report,result);
    root.querySelector('[data-observations]').innerHTML=recordsOf(result);
  }catch{
    if(!controller.signal.aborted)root.querySelector('[data-observations]').textContent='路由历史暂不可用。';
  }finally{
    if(pendingExtra.get(root)===controller){pendingExtra.delete(root);button.textContent='重新查询'}
  }
}
// Tie all automatic checks to the query, independently of any report dialog.
async function autoSupplement(report,signal,notify){
  const pending=()=>({status:'pending',text:'正在检测…'});
  const v4=report.version===4;
  report.extra={
    neighbors:v4?pending():{status:'na',text:'仅适用于 IPv4 /24 网段。'},
    dnsbl:v4?pending():{status:'na',text:'本页只校验 IPv4 邮件名单。'},
    shodan:report.localEgress?pending():{status:'na',text:'仅核验本机出口的历史记录。'}
  };
  report.checking=true;
  function finish(){
    for(const row of Object.values(report.extra)){
      if(row.status==='pending'){
        row.status='error';
        row.text=signal.aborted?'已停止检测。':'本次未取得数据，请稍后重试。';
      }
    }
    report.checking=false;
    if(signal.aborted&&reports[selected]===report&&!active)showReports();
  }
  signal.addEventListener('abort',finish,{once:true});
  notify();
  try{
    const result=await IPReputation.inspect(report,{signal,onRow(key,row){
      if(signal.aborted||!report.checking||report.extra[key]?.status!=='pending')return;
      report.extra[key]=row;
      notify();
    }});
    if(!signal.aborted)report.extra=result;
  }catch{
    // Keep completed rows and the independent base report on network errors.
  }finally{
    signal.removeEventListener('abort',finish);
    if(!signal.aborted){finish();notify()}
  }
}
function homeSupplement(report,rating){
  const root=$('homeSupplement');
  root.hidden=!report;
  if(!report){root.replaceChildren();return}
  const {neighbors:n,dnsbl:m,shodan:p}=report.extra;
  const pending=Object.values(report.extra).some(r=>r.status==='pending');
  const complete=rating?.completeness;
  const progress=complete?'数据完整度 '+complete.x+' / '+complete.y:'';
  const summary=(title,key,row,outcome,detail,tone='')=>{
    const state={na:row===p?'仅本机出口':report.version===6?'仅 IPv4':'不适用',empty:'暂无记录',pending:'检测中',error:'未核实'};
    const value=state[row.status]||outcome;
    const color=row.status==='pending'?'live':row.status==='error'?'warn':state[row.status]?'muted':tone;
    return '<div class="supp-item"><div class="supp-result">'+icon(key)+'<b>'+title+'</b>'+
      '<strong class="'+color+'">'+esc(value)+'</strong></div>'+
      '<div class="supp-note">'+(detail||esc(row.text))+'</div></div>';
  };
  const cut=rating?.deductions.some(d=>d.source==='邻居采样')&&rating.score!=null;
  const items=m.items||[];
  const verified=items.filter(i=>i.status!=='unknown').length;
  const listed=m.hits?.length||0;
  const mailStatus=listed?'命中 '+listed+' 项':verified===items.length?'未见列入':'仅核实 '+verified+' / '+items.length+' 项';
  const mail=items.map(i=>'<span class="'+(i.status==='listed'?'warn':'')+'">'+esc(i.name)+' · '+esc(i.reason)+'</span>').join('');
  root.innerHTML='<div class="supp-head"><h2>补充检测</h2>'+
    '<span>'+(pending?'检测中'+(progress?' · ':''):'')+progress+'</span></div><div class="supp-grid">'+
    summary('邻居采样','stack',n,n.resi+' / '+n.completed+' 有住宅特征',
      n.total?'<span>同段已核实 '+esc(n.completed)+' / '+esc(n.total)+'，其中 '+esc(n.ptr)+' 项有反解</span>'+
        (cut?'<span class="warn">未见住宅特征，纯度 −10 分</span>':n.status!=='ok'?'<span>样本不全，未扣分</span>':''):null,
      cut||n.status==='partial'?'warn':'')+
    summary('邮件黑名单','shield',m,mailStatus,mail,listed||m.status==='partial'?'warn':'good')+
    summary('历史端口','history',p,p.count+' 个',null)+
    '</div>';
}
const repJobs=new Map();
function stopRep(root){
  repJobs.get(root)?.abort();
  repJobs.delete(root);
}
function supplemental(report,rating){
  const result=report.extra;
  const {x,y,missing}=rating.completeness;
  const labels={pending:'检测中',ok:'已完成',error:'未核实',empty:'无记录',partial:'部分返回',na:'不适用'};
  function row(title,v) {
    const meta=v.ms==null?'':v.ms+' ms';
    const tone=v.hits?.length?'bad':v.status==='ok'?'accent':['partial','error'].includes(v.status)?'alert':'';
    const details=(v.items||[]).map(i=>tag(i.name+' · '+i.reason,i.status==='listed'?'bad':i.status==='clear'?'ok':'')).join('');
    return '<div class="rep-row"><b>'+title+'</b><div>'+esc(v.text)+(details?'<div class="mail-sources">'+details+'</div>':'')+'</div>'+
      '<div>'+tag(v.hits?.length?'有记录':labels[v.status],tone)+'<small>'+meta+'</small></div></div>';
  }
  const info=report.demo?'离线示例不发送请求。':report.checking?'正在自动补充检测，结果将逐项更新。':result?'数据完整度统计已明确返回的适用项目，无记录也计入。':[
    report.version===4?'通过 Google DNS 抽样同网段住宅特征，核对邮件黑名单。':'IPv6 不适用 IPv4 网段抽样和本页的邮件黑名单。',
    report.localEgress?'ipify 复核当前出口后，向 Shodan 查询历史端口暴露。':'端口暴露仅在本机出口报告中提供。'
  ].join('');
  return '<section class="rep-box" aria-label="补充检测"><div class="rep-head"><div><h3>'+icon('shield')+
    (result?'数据完整度':'基础数据完整度')+' <b>'+x+' / '+y+'</b></h3>'+
    '<div class="rep-meter" aria-hidden="true">'+Array.from({length:y},(_,i)=>'<i'+(i<x?' class="answered"':'')+'></i>').join('')+'</div></div>'+
    (!report.demo&&!report.checking&&(report.localEgress||report.version===4)?'<button class="minor" data-supplement type="button"'+(active&&reports.includes(report)?' disabled':'')+'>'+
      (result?'重新补充检测':'补充检测')+'</button>':'')+'</div>'+
    '<p class="rep-info">'+info+'</p>'+
    '<div data-rep-state role="status"></div>'+
    (missing.length?'<p class="rep-missing">未完整返回　'+esc(missing.join('、'))+'</p>':'')+

    (result?row('邻居采样',result.neighbors)+row('端口暴露',result.shodan)+row('邮件黑名单',result.dnsbl)+
    '<p class="rep-info">名单反映邮件策略或信誉。未列入不代表线路安全，受限或无效响应不算命中。</p>':'')+'</section>';
}
async function requestSupplement(event,r,root,render){
  const button=event.target.closest('[data-supplement]');
  if(!button||!r||r.demo||r.checking)return;
  const note=root.querySelector('[data-rep-state]');
  const label=()=>r.extra?'重新补充检测':'补充检测';
  if(repJobs.has(root)){
    stopRep(root);button.textContent=label();note.textContent='已停止，原有结果保留。';return;
  }
  const controller=new AbortController();
  repJobs.set(root,controller);
  stopExtra(root);
  const route=root.querySelector('[data-route]');
  if(route){route.textContent=extraCache.has(r)?'重新查询':'查询近 90 天';route.disabled=true}
  button.textContent='停止补充检测';
  note.textContent='正在核对公开记录，检测完成后更新本报告。';
  try {
    const result=await IPReputation.inspect(r,{signal:controller.signal});
    if(controller.signal.aborted||repJobs.get(root)!==controller)return;
    r.extra=result;
    repJobs.delete(root);
    render();
    const state=root.querySelector('[data-rep-state]');
    if(state)state.textContent='补充检测已结束，评分与导出已更新。';
  } catch {
    if(!controller.signal.aborted)note.textContent='本次查询未完成，请稍后重试。';
  } finally {
    if(repJobs.get(root)===controller)repJobs.delete(root);
    if(route&&!repJobs.has(root))route.disabled=false;
    if(!repJobs.has(root))button.textContent=label();
  }
}
window.addEventListener('pagehide',()=>{for(const root of repJobs.keys())stopRep(root)});
function detailedText(r){
  const {native,isp,facts}=IPIdentity.describe(r);
  const extra=extraCache.get(r);
  const fraud=IPFraud.evaluate(r);
  return [IPReport.plain(r),'IPCheck 欺诈风险　'+fraud.summary+'　'+fraud.detail+' 仅供参考，分数不代表欺诈概率。','原生 IP　'+native.value+'　'+native.detail,'双 ISP　'+isp.value+'　'+isp.detail,
    ...facts.map(f=>f.label+'　'+f.value+'　'+f.detail),
    ...(extra?['RIPEstat BGP 公告观测 · UTC　'+extra.prefix+'　最近 '+extra.entries.length+' 段',
      ...extra.entries.map(e=>e.asn+'　'+e.start+' — '+e.end)]:[])].join('\n');
}
function renderReport(r) {
  const a=IPReport.analyze(r.rows,r.extra);
  const pair=v=>v.conflict?'多源有分歧':v.n>1?v.n+' 源一致':v.n?'单一来源':'资料不足';
  const fraud=IPFraud.evaluate(r);
  const score=a.risk==null?'暂无分数':'风险分 '+a.risk+' / 100';
  const records=r.rows.filter(x=>x.kind!=='geo');
  const regSummary=records.filter(x=>x.status==='ok').length+' / '+records.length+' 份有效记录';
  const riskTitle=!a.hits.length&&a.count===4?'未见标记':a.hits.length?a.hits.length+' 项标记':a.flagLabel;
  return '<article class="panel report"><div class="summary-top"><div class="ip-title"><b class="mono">'+esc(r.ip)+'</b>'+
    tag('IPv'+r.version,'accent')+'<button class="icon" data-copy-ip title="复制 IP" aria-label="复制 IP">'+icon('copy')+'</button></div><small>'+
    (r.demo?'模拟数据 · 不发送查询':esc(r.time))+'　'+a.received+' / '+r.rows.length+' 个有效来源</small></div>'+
    scoreDetail(a.rating)+'<div class="summary">'+stat('地理位置',a.place,a.area)+stat('网络归属',a.asn,a.org||'机构未知')+
    stat('网络类型',a.network,'ASN '+pair(a.asCompare))+stat('风险标记',riskTitle,score)+'</div>'+
    '<div class="interpretation '+a.tone+'"><b>'+(a.received<2?'证据不足':a.conflict?'来源有分歧':a.hits.length?'留意标记':'综合判断')+'</b>'+esc(a.summary)+'</div>'+
    '<div class="interpretation"><b>IPCheck 欺诈风险　'+esc(fraud.summary)+'</b>'+esc(fraud.detail)+' 分数不代表欺诈概率。</div>'+
    (r.extra?.dnsbl?.hits?.length?'<div class="interpretation bad"><b>邮件黑名单命中</b>'+esc(r.extra.dnsbl.hits.join('、'))+'。仅限制发信的策略名单不计入欺诈风险。</div>':'')+
    supplemental(r,a.rating)+diagnostics(a,r.rows)+evidencePlus(r)+
    '<div class="evidence-head"><h3>数据来源</h3><small>响应时间仅供接口对比</small></div><div class="evidence">'+
    sourceGroup('pin','定位对比','国家或地区 '+pair(a.geo),r.rows.filter(x=>x.kind==='geo'),a.geo.conflict||a.rating.deductions.some(d=>d.source==='定位比对'))+
    sourceGroup('stack','网络与登记',regSummary,records,a.asCompare.conflict)+'</div>'+
    '<details><summary>如何理解这份报告？</summary><p>类别根据常见网络归属、运营商、PTR 和公开标记推断，不足以证明住宅身份。登记机构所在国与出口使用地可能不同。来源旁的毫秒数是接口响应时间，不是目标 IP 延迟。</p></details></article>';
}
function showReports() {
  stopRep($('report'));
  stopExtra($('report'));
  const exists=reports.length>0;
  $('results').hidden=!exists&&!active;
  $('intro').hidden=exists||!!active;
  const r=reports[selected];
  $('resultTitle').textContent=r?.demo?'示例报告':(scope||'检测报告');
  $('overview').innerHTML=reports.length>1?'<div class="panel batches" aria-label="批量结果">'+reports.map((x,i)=>{
    const a=IPReport.analyze(x.rows,x.extra);
    return '<button class="batchrow" data-index="'+i+'" aria-pressed="'+(i===selected)+'"><span class="mono">'+esc(x.ip)+'</span><span>'+esc(a.place)+'</span><span>'+esc(a.asn)+'</span><span>'+esc(concise(a.rating))+'</span>'+icon('next')+'</button>';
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
$('report').onclick=e=>{requestSupplement(e,reports[selected],$('report'),()=>{showReports();window.IPHome?.redraw(reports[selected])});requestRoute(e,reports[selected],$('report'));if(e.target.closest('[data-rules]'))showModal('评分规则',rules);if(e.target.closest('[data-copy-ip]'))copy(reports[selected].ip,'已复制 IP')};
function reveal() {
  if($('ipSpace').hidden)return;
  $('results').focus({preventScroll:true});
  $('results').scrollIntoView({block:'start'});
}
function browseHistory(){
  showModal('查询历史',history.length?'<p>仅限当前页面，点击记录查看当时的报告。</p>'+history.map((r,i)=>{
    const a=IPReport.analyze(r.rows,r.extra);
    return '<div class="h-row"><button data-hist="'+i+'"><b class="mono">'+esc(r.ip)+'</b><small>'+esc(r.time+' · '+a.place+' · '+concise(a.rating))+'</small></button><button class="icon" data-remove="'+i+'" aria-label="移除 '+esc(r.ip)+'">'+icon('x')+'</button></div>';
  }).join('')+'<button class="link" id="forget">清空历史</button>':'<p>暂无查询记录。完成检测后，最近 30 份报告会出现在这里。刷新或关闭页面后自动清除。</p>');
}
$('hist').onclick=browseHistory;
$('body').onclick=e=>{
  const button=e.target.closest('button');if(!button)return;
  if(button.dataset.hist!=null){
    const r=history[+button.dataset.hist];
    if(!r||active)return;
    $('modal').close();$('queryPage').click();reports=[r];selected=0;scope='历史报告';lastRun=null;
    setMode(false);field().value=r.ip;changed();$('progress').textContent='';showReports();reveal();
  } else if(button.dataset.remove!=null){
    history.splice(+button.dataset.remove,1);updateButtons();browseHistory();
  } else if(button.id==='forget'){
    history.length=0;updateButtons();browseHistory();
  }
};

function validate() {
  const raw=field().value.trim();
  if(!raw){note('请先输入要检测的 IPv4 或 IPv6 地址。');return}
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
window.addEventListener('pagehide',stop);
function stop(){
  if(!active)return;
  active.abort();active=null;
  $('progress').textContent='已停止，保留已返回的 '+reports.length+' 份报告。';
  if(!reports.length)note('已停止检测。',true);
  showReports();
}
// Keep foreground and homepage consumers independent, even when they want
// the same report. Share in-flight work only; a later refresh is always fresh.
const runningLookups=new Map();
function queryRows(ip,signal,onSource) {
  const cancelled=()=>new DOMException('已取消','AbortError');
  if(signal.aborted)return Promise.reject(cancelled());
  let job=runningLookups.get(ip);
  if(!job){
    job={controller:new AbortController(),listeners:new Map(),partial:[]};
    runningLookups.set(ip,job);
    job.promise=IPSources.detect(ip,{signal:job.controller.signal,onSource:row=>{
      job.partial.push(row);
      for(const notify of job.listeners.values())notify?.(row);
    }}).finally(()=>{if(runningLookups.get(ip)===job)runningLookups.delete(ip)});
  }
  return new Promise((resolve,reject)=>{
    const release=()=>{
      signal.removeEventListener('abort',stop);
      job.listeners.delete(signal);
    };
    const stop=()=>{
      release();
      if(!job.listeners.size){
        if(runningLookups.get(ip)===job)runningLookups.delete(ip);
        job.controller.abort();
      }
      reject(cancelled());
    };
    job.listeners.set(signal,onSource);
    signal.addEventListener('abort',stop,{once:true});
    for(const row of job.partial)onSource?.(row);
    job.promise.then(rows=>{release();resolve(rows)},err=>{release();reject(err)});
  });
}
async function batchIpsum(report,signal,update) {
  if(report.version!==4||!window.IPPublicLists)return;
  report.ipsum='pending';
  const finishList=()=>{if(report.ipsum==='pending')report.ipsum='error'};
  signal.addEventListener('abort',finishList,{once:true});
  try {
    await IPPublicLists.check(report.ip,{signal,onlyIPsum:true,onRow(key,status){
      if(!signal.aborted&&key==='ipsum')report.ipsum=status;
    }});
  }catch{ /* Unavailable lists must not count as clean. */ }
  finally{
    signal.removeEventListener('abort',finishList);
    finishList();
    if(!signal.aborted)update(); // Do not restart a stopped batch.
  }
}
async function run(items){
  if(active)return;
  const token=new AbortController();
  active=token;
  lastRun={items};
  reports=[];selected=0;scope=items.length>1?'批量结果':'检测报告';
  $('progress').textContent='正在连接数据源…';
  showReports();
  try{
    const completed=Array(items.length);
    let responses=0, cursor=0;
    const progress=()=>{
      if(active!==token)return;
      const prefix=items.length===1?'正在检测 '+items[0].ip:'已完成 '+reports.filter(r=>!r.checking&&r.ipsum!=='pending').length+' / '+items.length+' 个 IP';
      $('progress').textContent=prefix+'　基础来源 '+responses+' / '+(items.length*IPSources.names.length)+(reports.some(r=>r.checking||r.ipsum==='pending')?'　补充检测中':'');
    };
    async function worker(){
      while(cursor<items.length && token===active) {
        const i=cursor++,item=items[i];
        const report={ip:item.ip,version:item.version,localEgress:false};
        const update=()=>{if(active===token&&reports[selected]===report)showReports()};
        const extra=Promise.all([batchIpsum(report,token.signal,update),autoSupplement(report,token.signal,update)]);
        const rows=await queryRows(item.ip,token.signal,()=>{responses++;progress()});
        if(active!==token)return;
        Object.assign(report,{rows,time:new Date().toLocaleString('zh-CN',{hour12:false})});
        const viewing=reports[selected];
        completed[i]=report;
        reports=completed.filter(Boolean);
        selected=viewing?reports.indexOf(viewing):0;
        history.unshift(report);if(history.length>30)history.pop();
        showReports();progress();
        await extra;
        progress();
      }
    }
    progress();
    // Bound both base and supplementary lookups to three concurrent reports.
    await Promise.all([worker(),worker(),worker()]);
    if(active!==token)return;
    $('progress').textContent=items.length>1?'已完成 '+reports.length+' 个 IP。选择下方任意一行查看详情。':'';
  } catch(err){
    if(token===active){token.abort();$('progress').textContent='';note('本次检测没有完成，请稍后重试。')}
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
  if(!items)return field().focus();
  if(batch)return run(items);
  // A single address belongs on the homepage. Reuse that same report if the
  // user returns to the query tab, unless a new operation has replaced it.
  const empty=[];
  reports=empty;
  selected=0;lastRun=null;scope='';$('progress').textContent='';showReports();
  $('lookupPage').click();
  return window.IPHome.lookupTarget(items[0]).then(report=>{
    if(!report||reports!==empty)return;
    reports=[report];showReports();
  });
};
$('retry').onclick=()=>{
  if(active||reports[0]?.demo)return;
  const items=lastRun?.items||reports.map(r=>IPAddress.parse(r.ip));
  setMode(items.length>1);field().value=items.map(x=>x.ip).join('\n');changed();
  run(items);
};
$('dismiss').onclick=()=>{
  if(active)return;
  lastRun=null;
  reports=[];selected=0;scope='';$('progress').textContent='';
  $('list').value='';$('address').value='';changed();showReports();field().focus();
};
const plain=items=>items.map(detailedText).join('\n\n────────────────────\n\n');
async function copy(text,success) {
  try{await navigator.clipboard.writeText(text);toast(success)}
  catch{
    showModal('手动复制','<p>浏览器未允许自动复制。请按 Ctrl + C、⌘ + C 或长按选中文字。</p><textarea readonly rows="6" aria-label="复制内容" id="manual"></textarea>');
    $('manual').value=text;$('manual').focus();$('manual').select();
  }
}
$('copy').onclick=()=>copy(plain(reports),'已复制 '+reports.length+' 份报告');
function download(items) {
  const blob=new Blob(['\ufeffIPCheck · IP 成色鉴定\n\n',plain(items)+'\n'],{type:'text/plain;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download='IPCheck-'+(items[0]?.demo?'demo-':'')+new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')+'.txt';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  toast('已生成 TXT 报告');
}
$('export').onclick=()=>download(reports);
$('sample').onclick=()=>{
  if(active)return;
  const base={country:'US',region:'California',city:'San Francisco',asn:'64500',org:'Example Network'};
  const values={
    ipquery:{...base,flags:{proxy:false,vpn:false,hosting:true,tor:false,mobile:false},risk:36},
    ipwho:{...base,city:'Oakland'},ipinfo:{...base},ripe:{asn:'64500',prefix:'192.0.2.0/24'},
    rdap:{registry:'示例登记',org:'EXAMPLE-NET',registered:'2010-06-01',prefix:'192.0.2.0/24'},dns:{ptr:'node.example.org'}
  };
  const rows=IPSources.names.map(r=>({...r,status:'ok',data:values[r.id]}));
  lastRun=null;
  reports=[{ip:'192.0.2.1',version:4,rows,time:'模拟数据',demo:true}];selected=0;scope='';
  $('progress').textContent='以下为离线演示，使用文档专用地址与模拟数据，不代表真实查询结果。';
  showReports();reveal();
};
window.IPLookup = {inspect(raw){
  if(active)return toast('请先完成或停止当前 IP 检测。');
  const item=IPAddress.parse(raw);
  if(!item?.public)return;
  $('queryPage').click();setMode(false);field().value=item.ip;changed();run([item]);
}};
function mountHome() {
  const original=$('heading').parentElement,hero=original.parentElement;
  const panel=document.createElement('section');
  panel.id='homePanel';
  panel.setAttribute('aria-labelledby','homeHeading');
  panel.innerHTML='<div class="home-head"><h1 id="homeHeading">'+icon('globe')+'我的公网 IP</h1>'+
    '<button id="refreshHome" title="重新获取本机出口" aria-label="刷新本机出口">'+icon('retry')+'刷新</button>'+
    '<button id="clearHome" title="清空当前出口和本机报告" aria-label="清空本机出口、报告、环境和平台结果">'+icon('x')+'清空</button></div>'+
    '<form id="homeEdit" novalidate>'+
      '<div class="hero-value"><span id="heroMeasure" aria-hidden="true"></span><input id="heroIP" type="text" maxlength="160" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search" aria-label="输入要检测的 IP" aria-describedby="editHelp" title="点击输入 IPv4 或 IPv6，回车检测" placeholder="输入 IPv4 或 IPv6"></div>'+
      '<button type="button" class="icon" id="editTarget" title="输入要检测的 IP" aria-label="编辑 IP">'+icon('edit')+'</button>'+
      '<button type="button" class="icon" id="copyTarget" title="复制 IP" aria-label="复制当前 IP">'+icon('copy')+'</button>'+
      '<button type="submit" id="testTarget">检测</button><button type="button" class="icon" id="undoTarget" title="取消编辑" aria-label="取消编辑">'+icon('x')+'</button>'+
    '</form><div id="editHelp" role="status" hidden></div>'+
    '<div id="homeAddresses" aria-live="polite">'+[4,6].map(v=>
      '<div class="home-address" id="homeRow'+v+'"><span>IPv'+v+'</span><strong id="homeIP'+v+'"></strong>'+
      '<button class="icon" id="copyHome'+v+'" title="复制 IPv'+v+'" aria-label="复制本机 IPv'+v+'" hidden>'+icon('copy')+'</button></div>'
    ).join('')+'</div>'+
    '<div class="home-info" id="homeInfo" role="status"></div>'+
    '<div class="home-rating"><div id="homeScore"></div><button class="link" id="homeDetails" disabled>查看 IP 报告'+icon('arrow')+'</button><button class="env-launch" id="homeEnv">'+icon('target')+'环境检测</button></div>';
  hero.append(panel);
  const dialog=document.createElement('dialog');
  dialog.id='homeDialog';
  dialog.setAttribute('aria-labelledby','homeTitle');
  dialog.innerHTML='<div class="modal-head"><h2 id="homeTitle">本机出口报告</h2><div class="actions">'+
    '<button id="copyHomeReport">'+icon('copy')+'复制报告</button><button id="exportHome">'+icon('download')+'导出 TXT</button>'+
    '<button class="icon" id="closeHome" aria-label="关闭本机报告">'+icon('x')+'</button></div></div>'+
    '<div id="homeBody"></div>';
  document.body.append(dialog);
  let visible=true,session=null,editing=false,family=4;
  const editor=$('heroIP');
  function syncInput(){
    const ip=session?.[family]||'';
    $('heroMeasure').textContent=ip||'输入 IPv4 或 IPv6';
    $('copyTarget').hidden=!ip;
    $('homeEdit').dataset.size=!ip?'empty':ip.length>24?'long':ip.length>15?'v6':ip.length>12?'wide':'normal';
    if(!editing)editor.value=ip;
  }
  function edit(on){
    editing=on;
    $('homeEdit').classList.toggle('editing',on);
    $('editHelp').hidden=!on;
    $('editHelp').textContent=on?'输入公网 IPv4 或 IPv6，按回车检测。':'';
    editor.setAttribute('aria-invalid','false');
    if(!on)syncInput();
  }
  function cancelEdit(){edit(false);editor.blur?.()}
  editor.onfocus=()=>{if(!editing){edit(true);editor.select?.()}};
  editor.oninput=()=>{
    edit(true);
    if(session?.report)$('editHelp').textContent='尚未提交。下方仍显示 '+session.report.ip+' 的结果。';
  };
  editor.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();cancelEdit()}};
  $('editTarget').onclick=()=>{editor.focus();editor.select?.()};
  $('undoTarget').onclick=cancelEdit;
  $('copyTarget').onclick=()=>{if(session?.[family])copy(session[family],'已复制 IP')};
  function validateTarget(input,help){
    const item=IPAddress.parse(input.value);
    if(item?.public)return item;
    input.focus();
    input.setAttribute('aria-invalid','true');
    help.hidden=false;
    help.textContent=item?'仅支持公网 IP，私网或保留地址不会发送。':'请输入有效的 IPv4 或 IPv6 地址。';
    return null;
  }
  async function lookupTarget(item){
    if(!item?.public)return;
    resetBlank();session?.controller.abort();
    const s=session={controller:new AbortController(),target:true,busy:true,[item.version]:item.ip};
    resetReport();
    cancelEdit();
    for(const v of [4,6])address(v,s[v]||null);
    $('refreshHome').disabled=false;
    setVisible(visible);
    try{
      await inspect(s,item.version);
      if(isCurrent(s))return s.report;
    }finally{if(isCurrent(s))s.busy=false}
  }
  $('homeEdit').onsubmit=e=>{
    e.preventDefault();
    const item=validateTarget(editor,$('editHelp'));
    if(item)return lookupTarget(item);
  };
  $('blankForm').onsubmit=e=>{
    e.preventDefault();
    const item=validateTarget($('blankIP'),$('blankError'));
    if(item)return lookupTarget(item);
  };
  function resetBlank(){
    $('blankIP').value='';
    $('blankIP').setAttribute('aria-invalid','false');
    $('blankError').hidden=true;
    $('blankError').textContent='';
  }
  $('blankIP').oninput=()=>{$('blankError').hidden=true;$('blankIP').setAttribute('aria-invalid','false')};
  function setVisible(value){
    visible=value;
    const show=visible&&!!session;
    original.hidden=show;
    panel.hidden=!show;
    hero.classList.toggle('home-active',show);
    $('mine').hidden=!!session&&!session.target;
    if(!show&&dialog.open)dialog.close();
  }
  const isCurrent=s=>session===s&&!s.controller.signal.aborted;
  function address(version,ip){
    const value=$('homeIP'+version);
    value.textContent=ip===undefined?'正在获取…':ip||'未检测到';
    value.classList.toggle('mono',!!ip);
    $('copyHome'+version).hidden=!ip;
    if(version===family)syncInput();
  }
  function primary(version){
    family=version;
    const manual=!!session?.target;
    $('homeHeading').textContent=(manual?'查询目标':'当前公网地址')+' · IPv'+version;
    $('homeTitle').textContent=manual?'IP 检测报告':'本机出口报告';
    $('closeHome').setAttribute('aria-label',manual?'关闭 IP 报告':'关闭本机报告');
    $('clearHome').setAttribute('aria-label',manual?'清空查询目标、报告、环境和平台结果':'清空本机出口、报告、环境和平台结果');
    $('clearHome').title=manual?'清空查询目标、报告、环境和平台结果':'清空本机出口、报告、环境和平台结果';
    $('refreshHome').innerHTML=icon(manual?'home':'retry')+(manual?'返回我的 IP':'刷新');
    $('refreshHome').title=manual?'返回我的 IP':'重新获取本机出口';
    $('refreshHome').setAttribute('aria-label',manual?'返回我的 IP':'刷新本机出口');
    for(const v of [4,6])$('homeRow'+v).hidden=manual||v===version;
    syncInput();
  }
  function resetReport(){
    homeSupplement(null);
    window.IPCompare?.clear();
    $('homeProfile').hidden=true;
    $('homeProfile').replaceChildren();
    $('homeEvidence').hidden=true;
    $('homeEvidence').replaceChildren();
    stopRep($('homeBody'));
    stopExtra($('homeBody'));
    if(dialog.open)dialog.close();
    $('homeBody').replaceChildren();
    $('homeDetails').disabled=true;
    $('homeInfo').textContent='';
    $('homeScore').replaceChildren();
    window.IPOverview?.home(null);
    $('layerSignal').textContent='多源定位';$('layerNetwork').textContent='网络归属';
  }
  function clear(){
    const old=session;
    session=null;
    old?.controller.abort();
    cancelEdit();resetBlank();
    resetReport();
    for(const v of [4,6])address(v,null);
    setVisible(visible);
  }
  function showSummary(report){
    const info=IPReport.analyze(report.rows,report.extra);
    const identity=IPIdentity.describe(report);
    homeSupplement(report,info.rating);
    const fraud=IPFraud.evaluate(report);
    window.IPOverview?.home(info,identity,report.rows.length,fraud);
    const evidence=$('homeEvidence');
    const profile=$('homeProfile');
    const profileKey=[info.network,info.rating.verdict,info.rating.excellent,fraud.summary,fraud.detail].join('|');
    if(profile.hidden||profile.dataset.network!==profileKey){
      profile.innerHTML=IPProfile.render(report,info,identity,fraud);
      profile.dataset.network=profileKey;profile.hidden=false;
    }
    if(evidence.hidden){
      evidence.innerHTML=diagnostics(info,report.rows)+identitySummary(identity);
      evidence.hidden=false;
    }
    const {area,place,org,asn,rating,geo,asCompare}=info;
    $('layerSignal').textContent=geo.conflict?'定位有分歧':geo.n>1?'定位 '+geo.n+' 源一致':geo.n?'单一定位源':'未取得定位';
    $('layerNetwork').textContent=asCompare.conflict?'网络归属有分歧':asn;
    const location=geo.conflict?'定位有分歧':!geo.n?'暂无定位':
      [place,area&&!/来源|一致|定位源|分歧|差异/.test(area)?area:''].filter(Boolean).join(' · ');
    const network=asCompare.conflict?'网络归属有分歧':org||(!asCompare.n?'运营商未知':asn);
    const fact=(key,value)=>'<span title="'+esc(value)+'">'+icon(key)+'<span>'+esc(value)+'</span></span>';
    $('homeInfo').innerHTML=fact('pin',location)+fact('stack',network)+(asCompare.n&&!asCompare.conflict&&network!==asn?fact('globe',asn):'');
    const {verdict,score,partial}=rating;
    if(verdict==='是'||rating.excellent)$('homeInfo').innerHTML+='<div class="hero-tags">'+
      (verdict==='是'?'<span class="pr-good">住宅 IP</span>':'')+
      (rating.excellent?'<span class="pr-good">纯度优秀</span>':'')+'</div>';
    $('homeScore').innerHTML='<span>住宅 IP <b>'+esc(verdict)+'</b></span><span>纯度 <b>'+
      (score==null?'未评分':(partial?'暂计 ':'')+esc(score)+' 分')+'</b></span>';
    $('homeDetails').disabled=false;
  }
  async function inspect(s,version){
    const ip=s[version];
    primary(version);
    $('homeInfo').textContent='正在核对地区和运营商…';
    try{
      const report={ip,version,localEgress:!s.target};
      void autoSupplement(report,s.controller.signal,()=>{
        if(!isCurrent(s))return;
        if(!s.report){homeSupplement(report);return}
        redraw(report);
        if(reports.includes(report))showReports();
      });
      const rows=await queryRows(ip,s.controller.signal);
      if(!isCurrent(s))return;
      s.report=Object.assign(report,{rows,time:new Date().toLocaleString('zh-CN',{hour12:false})});
      window.IPCompare?.mount(report,s.controller.signal,status=>{
        if(!isCurrent(s))return;
        report.ipsum=status;
        redraw(report);
        if(reports[selected]===report)showReports();
      });
      s.controller.signal.addEventListener('abort',()=>{
        if(report.ipsum==='pending'){
          report.ipsum='error';
          if(reports[selected]===report&&!active)showReports();
        }
      },{once:true});
      showSummary(s.report);
      if(s.target){history.unshift(s.report);if(history.length>30)history.pop();updateButtons()}
    }catch{
      if(isCurrent(s))$('homeInfo').textContent='未取得归属资料，请稍后刷新。';
    }
  }
  async function refresh(){
    if(session?.busy&&!session.target)return;
    cancelEdit();resetBlank();
    session?.controller.abort();
    const s=session={controller:new AbortController(),busy:true};
    resetReport();
    primary(4);
    for(const v of [4,6])address(v,undefined);
    $('refreshHome').disabled=true;
    $('homeInfo').textContent='正在获取当前网络的公网出口…';
    setVisible(visible);
    let lookup;
    try {
      await IPEgress.home({signal:s.controller.signal,onFamily:(version,ip)=>{
        if(!isCurrent(s))return;
        s[version]=ip;
        address(version,ip);
        // Do not wait for a slow IPv6 path once an IPv4 address is available.
        if(!lookup&&s[4]!==undefined&&(s[4]||s[6]))lookup=inspect(s,s[4]?4:6);
      }});
      if(!isCurrent(s))return;
      if(lookup)await lookup;
      else $('homeInfo').textContent='未取得公网地址，请检查网络后刷新。';
    }catch{
      if(!isCurrent(s))return;
      for(const v of [4,6])if(!s[v])address(v,null);
      if(lookup)await lookup;
      else $('homeInfo').textContent='当前无法取得本机出口，请稍后刷新。';
    }finally{
      if(isCurrent(s)){s.busy=false;$('refreshHome').disabled=false}
    }
  }
  for(const v of [4,6])$('copyHome'+v).onclick=()=>{
    if(session?.[v])copy(session[v],'已复制 IPv'+v);
  };
  function redraw(report){
    if(!report||report!==session?.report)return;
    showSummary(report);
    if(dialog.open)showBody();
  }
  function showBody(){
    $('homeBody').innerHTML=renderReport(session.report)+
      (session.target?'<p class="policy">此报告针对手动输入的地址。环境检测和平台实测仍使用本机网络。</p>':'<p class="policy">报告优先使用 IPv4。分流和双栈网络访问不同网站时，出口可能不同。</p>');
  }
  $('homeDetails').onclick=()=>{
    if(!session?.report)return;
    showBody();
    dialog.showModal();
    dialog.scrollTop=0;
  };
  $('homeBody').onclick=e=>{
    requestSupplement(e,session?.report,$('homeBody'),()=>{
      redraw(session?.report);
      if(reports.includes(session?.report))showReports();
    });
    requestRoute(e,session?.report,$('homeBody'));
    if(e.target.closest('[data-rules]'))showModal('评分规则',rules);
    if(e.target.closest('[data-copy-ip]')&&session?.report)copy(session.report.ip,'已复制 IP');
  };
  $('homeProfile').onclick=async e=>{
    const report=session?.report;
    if(!report)return;
    if(e.target.closest('[data-copy-ip]'))return copy(report.ip,'已复制 IP');
    if(e.target.closest('[data-fraud-rules]'))return showModal('欺诈风险计分规则',fraudRules);
    const button=e.target.closest('[data-save-ip]');
    if(!button||button.disabled)return;
    button.disabled=true;
    try{
      const image=await IPProfile.imageBlob($('homeProfile'),report.time);
      if(session?.report!==report)return;
      const a=document.createElement('a');
      a.href=URL.createObjectURL(image);
      a.download='IPCheck-'+new Date().toISOString().slice(0,19).replace(/[:T]/g,'-')+'.png';
      document.body.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      toast('已生成 IP 信息图片，分享前请检查地址');
    }catch{toast('无法生成图片，请使用浏览器截图功能')}
    finally{button.disabled=false}
  };
  $('copyHomeReport').onclick=()=>{if(session?.report)copy(detailedText(session.report),'已复制 IP 报告')};
  $('exportHome').onclick=()=>{if(session?.report)download([session.report])};
  $('closeHome').onclick=()=>dialog.close();
  dialog.onclose=()=>{stopRep($('homeBody'));stopExtra($('homeBody'));$('homeBody').replaceChildren()};
  $('clearHome').onclick=()=>{clear();window.IPLab?.clear()};
  $('refreshHome').onclick=()=>{const task=refresh();window.IPLab?.refresh();return task};
  $('mine').onclick=()=>{if($('lookupPage').click)$('lookupPage').click();return refresh()};
  window.addEventListener('pagehide',clear);
  setVisible(true);
  if(!['0','platforms'].includes(new URLSearchParams(location.search).get('auto'))&&!location.hash?.startsWith('#verify='))refresh();
  return Object.freeze({setVisible,redraw,lookupTarget,queryRows});
}
changed();showReports();
window.IPHome=mountHome();
})();
