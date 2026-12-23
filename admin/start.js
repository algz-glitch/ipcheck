// Only mount the code input on the dedicated console, never on GitHub Pages.
const consoleOrigin = 'https://ipck-console-71c4d.algz10086.workers.dev';
const $ = id => document.getElementById(id);
const note = $('loginNote'), problem = $('loginProblem'), retry = $('retry');
const local = ['127.0.0.1','localhost','[::1]'].includes(location.hostname);
if (location.origin===consoleOrigin || local) {
  start();
} else if (consoleOrigin) {
  note.textContent='仅限站点管理员。请准备好手机验证器，进入管理后台后输入动态验证码。';
  $('login').hidden=false;
  $('login').onclick=()=>location.assign(consoleOrigin+'/admin/');
} else note.textContent='尚未连接管理服务。';

function start() {
  problem.before($('codeEntry').content.cloneNode(true));
  const form=$('loginForm'), input=$('otp'), verify=$('verify');
  const instructions='打开手机验证器，输入 IPCheck 当前的 6 位动态验证码。';
  function promptCode(expired=false) {
    $('studio').hidden=$('logout').hidden=$('toast').hidden=true;
    $('gate').hidden=false;
    retry.hidden=true;
    form.hidden=false;
    input.value='';
    input.removeAttribute('aria-invalid');
    note.textContent=expired?'登录已过期，请重新验证。'+instructions:instructions;
    problem.textContent='';
  }
  function showRetry(text) {
    form.hidden=true;
    note.textContent='暂时无法打开管理后台。';
    problem.textContent=text;
    retry.hidden=false;
  }
  async function openEditor() {
    form.hidden=retry.hidden=true;
    note.textContent='正在读取广告内容…';
    problem.textContent='';
    try {
      const editor=await import('./admin.mjs');
      await editor.enterEditor();
    } catch {
      showRetry('加载失败，请检查网络后刷新页面。');
    }
  }
  async function check() {
    retry.hidden=true;
    note.textContent='正在检查登录状态…';
    problem.textContent='';
    try {
      const res=await fetch('/api/session',{credentials:'same-origin',redirect:'error',
        cache:'no-store',signal:AbortSignal.timeout(12000)});
      if (!res.ok) throw Error();
      const data=await res.json();
      if (data.authenticated===true) return openEditor();
      if (data.authenticated!==false) throw Error();
      promptCode();
    } catch { showRetry('未能确认登录状态，请检查网络后重试。') }
  }
  const digits=value=>value.normalize('NFKC').replace(/\s/g,'');
  input.onpaste=e=>{
    if (!e.clipboardData) return;
    e.preventDefault();
    const code=digits(e.clipboardData.getData('text'));
    input.value=/^[0-9]{1,6}$/.test(code)?code:'';
    input.oninput();
    if (!input.value) problem.textContent='请粘贴 6 位数字。';
  };
  input.oninput=()=>{
    const cleaned=digits(input.value).replace(/[^0-9]/g,'');
    if (cleaned!==input.value) input.value=cleaned;
    input.removeAttribute('aria-invalid');
    problem.textContent='';
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if (verify.disabled || form.hidden) return;
    const code=digits(input.value);
    if (!/^[0-9]{6}$/.test(code)) {
      problem.textContent='请输入完整的 6 位数字。';
      input.setAttribute('aria-invalid','true');
      input.focus();
      return;
    }
    input.value='';
    verify.disabled=input.disabled=true;
    verify.textContent='正在验证…';
    problem.textContent='';
    try {
      const res=await fetch('/api/login',{method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/json','X-IPCheck-Admin':'1'},
        redirect:'error',cache:'no-store',body:JSON.stringify({code}),signal:AbortSignal.timeout(15000)});
      if (res.ok && (await res.json()).authenticated===true) return openEditor();
      if (res.status===429) {
        const seconds=Number(res.headers.get('Retry-After'));
        const wait=seconds>0 && Number.isFinite(seconds)?Math.ceil(seconds/60)+' 分钟后':'稍后';
        problem.textContent='尝试次数过多，请'+wait+'使用新的验证码登录。';
      } else if ([400,401,403].includes(res.status)) {
        input.setAttribute('aria-invalid','true');
        problem.textContent='验证码有误、过期或已使用。请等下一组验证码出现后再试。';
      } else showRetry('登录服务暂时不可用，请稍后重试。');
    } catch { showRetry('未收到登录结果，请重试以确认登录状态。') }
    finally {
      verify.disabled=input.disabled=false;
      verify.textContent='登录后台';
      if (!form.hidden) input.focus();
    }
  };
  retry.onclick=check;
  addEventListener('login-required',()=>promptCode(true));
  addEventListener('pagehide',()=>{
    input.value='';
    document.body.hidden=true;
  });
  addEventListener('pageshow',e=>{if (e.persisted) location.reload()});
  check();
}
