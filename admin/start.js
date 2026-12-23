// Never collect credentials on the public GitHub Pages site.
const consoleOrigin = '';
if (location.origin==='https://ipck.top' || location.origin==='https://www.ipck.top') {
  const note = document.getElementById('loginNote');
  if (consoleOrigin) {
    note.textContent='仅限已授权的管理员。登录时由 Cloudflare Access 发送一次性验证码。';
    document.getElementById('loginForm').hidden=false;
    document.getElementById('login').onclick=()=>location.assign(consoleOrigin+'/admin/');
  } else note.textContent='尚未连接管理服务。';
} else {
  import('./admin.mjs').catch(()=>{document.getElementById('loginNote').textContent='后台未加载成功，请刷新页面。'});
}
