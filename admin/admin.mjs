import { prepareImage } from './image.mjs';
import { renderPlacement } from '../tools/render-placement.mjs';
import { createTraffic } from './traffic.mjs';

const $ = id => document.getElementById(id);
const slots = [...document.querySelectorAll('.slot')];
const fields = ['brand','title','description','url','cta'];
const date = value => new Date(value).toLocaleString('zh-CN',{dateStyle:'short',timeStyle:'short'});
let state,slot='primary',currentImage='',upload,source='',blobURL='',phone=false,locked=false,timer;
const traffic=createTraffic($('traffic'),()=>window.dispatchEvent(new Event('login-required')));
function showSection(stats) {
  $('adWorkspace').hidden=stats;
  $('adsTab').setAttribute('aria-pressed',String(!stats));
  $('trafficTab').setAttribute('aria-pressed',String(stats));
  if (stats) traffic.show();
  else {
    traffic.hide();
    if (state) resizePreview();
  }
}
$('trafficTab').onclick=()=>{if (!locked && !$('adWorkspace').hidden) showSection(true)};
$('adsTab').onclick=()=>{if (!locked && $('adWorkspace').hidden) showSection(false)};
addEventListener('login-required',()=>traffic.clear());
const item = () => ({...Object.fromEntries(fields.map(k=>[k,$(k).value.trim()])),image:currentImage});
const same = (a,b) => [...fields,'image'].every(k=>(a?.[k]||'')===(b?.[k]||''));
const dirty = () => !!state && !same(item(),state[slot].draft || state[slot].live);
const message = text => {
  window.clearTimeout(timer);
  $('toast').textContent=text;
  $('toast').hidden=false;
  timer=setTimeout(()=>$('toast').hidden=true,3600);
};
function confirmAction(title,text,action) {
  const box=$('confirmBox');
  $('dialogTitle').textContent=title;
  $('dialogBody').textContent=text;
  $('proceed').textContent=action;
  box.returnValue='';
  box.showModal();
  return new Promise(resolve=>box.addEventListener('close',()=>resolve(box.returnValue==='yes'),{once:true}));
}
const canLeave = () => !dirty() || confirmAction('放弃未保存的修改？','已保存的草稿和线上广告不会改变。','放弃修改');
function lock(busy) {
  locked=busy;
  for (const el of [...slots,$('fields'),$('save'),$('publish'),$('unpublish'),$('refresh'),$('restore'),$('logout')]) el.disabled=busy;
  $('editor').setAttribute('aria-busy',String(busy));
}
async function request(command) {
  const res=await fetch(command?'/api/change':'/api/state',{
    method:command?'POST':'GET',credentials:'same-origin',redirect:'manual',cache:'no-store',
    headers:{'X-IPCheck-Admin':'1',...(command?{'Content-Type':'application/json'}:{})},
    body:command ? JSON.stringify(command):undefined,signal:AbortSignal.timeout(25000)
  }).catch(()=>{throw Error('连接失败，请检查网络，重新读取状态后再试。')});
  if ([0,401,403].includes(res.status)) {
    window.dispatchEvent(new Event('login-required'));
    throw Error('请重新验证后再操作。');
  }
  if (!(res.headers.get('content-type')||'').includes('application/json'))
    throw Error('未收到有效的后台响应，请刷新后再试。');
  const data=await res.json();
  if (!res.ok) throw Error(data.error||'无法完成操作，请刷新后检查。');
  if(!data.primary||!data.footer||!Number.isSafeInteger(data.revision))throw Error('状态读取失败。');
  return data;
}
function showImage(path='',uploaded=null){
  if(blobURL) URL.revokeObjectURL(blobURL);
  upload=uploaded;
  currentImage=path;
  blobURL=uploaded?URL.createObjectURL(uploaded.blob):'';
  source=blobURL || (path?'/api/'+path:'');
  $('thumb').querySelector('img')?.remove();
  $('thumb').querySelector('svg').style.display=path?'none':'';
  $('removeImage').hidden=!path;
  if(path){
    const img=new Image();
    img.alt='广告缩略图';
    img.src=source;
    $('thumb').append(img);
  }
  $('selectImage').textContent=path?'更换图片':'上传图片';
  $('imageDetail').textContent=uploaded?uploaded.width+' × '+uploaded.height+' · '+Math.ceil(uploaded.blob.size/1024)+' KB':
    path?'已保存 · WebP':'JPG、PNG 或 WebP，最大 8 MB';
}
function resizePreview(){
  if ($('adWorkspace').hidden) return;
  const width=$('stage').clientWidth;
  const footer=slot==='footer';
  const size=footer?960:phone?350:404;
  const factor=Math.min(1,Math.max(0.15,(width-28)/size));
  const canvas=$('dashboard');
  canvas.style.width=(phone&&!footer?350:footer?960:1120)+'px';
  canvas.style.transform='scale('+factor+')';
  $('scale').textContent=factor<.99?'缩放 '+Math.round(factor*100)+'%':'原始大小';
  $('stage').style.height=Math.ceil(canvas.offsetHeight*factor+46)+'px';
}
function preview(){
  const data=item(), primary=slot==='primary';
  $('titleCount').textContent=[...data.title].length+' / '+$('title').maxLength;
  $('descriptionCount').textContent=[...data.description].length+' / 18';
  $('changes').textContent=dirty()?'未保存':state[slot].draft?'已保存':'新广告';
  const p=primary&&phone;
  $('phoneView').disabled=!primary;
  $('desktopView').setAttribute('aria-pressed',String(!p));
  $('phoneView').setAttribute('aria-pressed',String(p));
  $('where').textContent=primary?(p?'手机 · 检测摘要下方':'桌面 · 全球延迟右侧'):'页尾 · 宽屏展示';
  const template=document.createElement('template');
  template.innerHTML=renderPlacement({...data,brand:data.brand||'品牌名称',
    title:data.title||'在这里展示广告标题',description:data.description||'这里是你的补充文案',
    url:'https://example.com/'},slot);
  const el=template.content.firstElementChild;
  const canvas=$('dashboard');
  if(!el){canvas.replaceChildren();return}
  const img=el.querySelector('img');
  if(img){img.src=source;img.loading='eager'}
  const a=el.querySelector('a');
  a.removeAttribute('href');
  a.removeAttribute('target');
  el.inert=true;
  if(primary&&!p){el.style.width='404px';el.style.minHeight='322px';el.style.margin='auto'}
  else el.style.margin='0';
  canvas.replaceChildren(el);
  resizePreview();
}
function display(data){
  for(const k of fields)$(k).value=data?.[k]||'';
  showImage(data?.image||'');
  $('editorProblem').textContent='';
  preview();
}
function select(){
  for(const b of slots){
    const live=!!state[b.dataset.slot].live;
    b.dataset.live=String(live);
    b.setAttribute('aria-pressed',String(slot===b.dataset.slot));
    b.querySelector('.state').textContent=live?'已上架':'未上架';
  }
  const {live,draft}=state[slot];
  $('descField').hidden=slot==='footer';
  $('title').maxLength=slot==='primary'?12:30;
  $('cta').placeholder=slot==='primary'?'了解服务':'了解方案';
  $('liveTitle').textContent=live?'已上架 · '+live.brand:'当前未上架';
  $('liveDetail').textContent=live?live.title+' · '+date(live.updatedAt)+' 发布':'访客看不到这个广告位，页面不会留白。';
  $('draftInfo').textContent=draft?'草稿保存于 '+date(draft.updatedAt)+'。保存草稿不会影响线上内容。':'未上传图片时使用默认插图。保存后，草稿可在其他设备继续编辑。';
  $('unpublish').hidden=!live;
  $('restore').hidden=!live;
  $('publish').querySelector('span').textContent=live?'更新上线':'上架';
  display(draft||live);
}
async function load(){
  if (locked || !await canLeave())return;
  lock(true);
  try {
    state=await request();
    $('gate').hidden=true;
    $('studio').hidden=$('logout').hidden=false;
    select();
  } catch(e) {
    if(state)$('editorProblem').textContent=e.message;
    else if ($('loginForm').hidden) {
      $('loginNote').textContent='暂时无法读取广告内容。';
      $('loginProblem').textContent=e.message;
      $('retry').hidden=false;
    }
  } finally {lock(false)}
}
async function change(action){
  if (!state||locked) return;
  const entry=item();
  $('editorProblem').textContent='';
  const live=state[slot].live;
  const label=slot==='primary'?'首页主广告':'页尾横幅';
  if(action==='publish'){
    if(!renderPlacement(entry,slot)){
      $('editorProblem').textContent='请填写品牌名、标题、'+(slot==='primary'?'补充文案和':'')+'完整的 HTTPS 跳转链接。';
      return;
    }
    if(!await confirmAction(live?'更新线上广告？':'确认上架？',label+'「'+entry.title+'」将向访客展示。跳转到 '+new URL(entry.url).href,live?'确认更新':'确认上架'))return;
  } else if(action==='unpublish'){
    if(!await confirmAction('下架'+label+'？','访客下次打开页面时将看不到这条广告。已保存的草稿会保留。'+(dirty()?'尚未保存的修改会留在当前页面。':''),'确认下架'))return;
  }
  lock(true);
  try{
    const command={slot,action,revision:state.revision};
    if(action!=='unpublish') {
      command.item=entry;
      if(upload){
        const bytes=new Uint8Array(await upload.blob.arrayBuffer());
        let raw='';
        for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
        command.webp=btoa(raw);
      }
    }
    const keep=action==='unpublish'&&dirty();
    const pending=upload;
    state=await request(command);
    select();
    if(keep){display(entry);if(pending)showImage(entry.image,pending);preview()}
    message(action==='publish'?'已发布，访客刷新后可见':action==='save'?'草稿已保存，线上内容未改变':'已下架，广告位已收起');
  }catch(e){$('editorProblem').textContent=e.message}
  finally{lock(false)}
}
async function handleUpload(file){
  if(!file||locked)return;
  lock(true);
  $('editorProblem').textContent='';
  $('selectImage').textContent='正在处理图片…';
  try{
    const next=await prepareImage(file);
    showImage(next.image,next);
    preview();
  }catch(e){$('editorProblem').textContent=e.message;$('selectImage').textContent=currentImage?'更换图片':'上传图片'}
  finally{lock(false);$('upload').value=''}
}
for(const button of slots)button.onclick=async()=>{
  if(slot===button.dataset.slot||!await canLeave())return;
  slot=button.dataset.slot;
  phone=false;
  select();
};
$('editor').oninput=e=>{if(fields.includes(e.target.id)){preview();$('editorProblem').textContent=''}};
$('editor').onsubmit=e=>{e.preventDefault();change('publish')};
$('save').onclick=()=>change('save');
$('unpublish').onclick=()=>change('unpublish');
$('restore').onclick=async()=>{if(await canLeave())display(state[slot].live)};
$('drop').onclick=()=>$('upload').click();
$('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('dragging')};
$('drop').ondragleave=()=>$('drop').classList.remove('dragging');
$('drop').ondrop=e=>{e.preventDefault();$('drop').classList.remove('dragging');handleUpload(e.dataTransfer.files[0])};
$('upload').onchange=e=>handleUpload(e.target.files[0]);
$('removeImage').onclick=()=>{showImage();preview()};
$('refresh').onclick=load;
$('phoneView').onclick=()=>{phone=true;preview()};
$('desktopView').onclick=()=>{phone=false;preview()};
$('tone').onclick=()=>{
  const dark=document.documentElement.dataset.theme!=='dark';
  document.documentElement.dataset.theme=$('stage').dataset.theme=dark?'dark':'light';
  $('tone').querySelector('use').setAttribute('href',dark?'#sun':'#moon');
  $('tone').setAttribute('aria-label',dark?'浅色预览':'深色预览');
};
function conceal(){
  document.body.hidden=true;
  traffic.clear();
  $('confirmBox').close();
  state=upload=null;
  for(const k of fields)$(k).value='';
  if(blobURL) URL.revokeObjectURL(blobURL);
}
let sessions;
try {
  sessions=new BroadcastChannel('ipcheck-admin-session');
  sessions.onmessage=e=>{if(e.data==='logout'){conceal();location.reload()}};
} catch { /* Some browsers disable messaging between tabs. */ }
$('logout').onclick=async()=>{
  if(locked || !await canLeave())return;
  lock(true);
  try {
    const res=await fetch('/api/logout',{method:'POST',credentials:'same-origin',redirect:'error',
      headers:{'Content-Type':'application/json','X-IPCheck-Admin':'1'},body:'{}',
      cache:'no-store',signal:AbortSignal.timeout(15000)});
    if(res.status!==401 && (!res.ok || (await res.json()).authenticated!==false)) throw Error();
    conceal();
    sessions?.postMessage('logout');
    location.replace(location.pathname);
  } catch {
    lock(false);
    message('未能确认退出。请检查网络并重新退出。');
  }
};
addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue=''}});
addEventListener('pagehide',conceal);
new ResizeObserver(()=>{if(state)resizePreview()}).observe($('stage'));
export async function enterEditor(){
  if(!state)return load();
  // After re-authentication keep unsaved edits and let the user retry explicitly.
  $('gate').hidden=true;
  $('studio').hidden=$('logout').hidden=false;
  if ($('adWorkspace').hidden) return showSection(true);
  $('editorProblem').textContent='已重新登录。请检查内容后再次操作。';
  resizePreview();
}
