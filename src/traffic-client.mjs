// Keep the value deliberately small: many browsers can share a counter bit.
// Never derive it from an address, a report, a fingerprint or a device ID.
const key='ipcheck.traffic.day';
const disabled='ipcheck.traffic.off';
const dayOf=now=>Math.floor((now+28800000)/86400000);
const optOut=nav=>nav.globalPrivacyControl===true || nav.doNotTrack==='1' || nav.doNotTrack==='yes';

export function pageView(win,now=Date.now()) {
  const {origin,pathname,search}=win.location;
  if (origin!=='https://ipck.top' || win.top!==win || win.document.prerendering ||
      new URLSearchParams(search).get('auto')==='0' || optOut(win.navigator)) return null;
  const page=pathname==='/'||pathname==='/index.html'?'home':
    pathname==='/blue/'||pathname==='/blue/index.html'?'blue':null;
  if (!page) return null;
  try {
    const storage=win.localStorage;
    if (storage.getItem(disabled)==='1') return null;
    const day=dayOf(now);
    const cached=storage.getItem(key)||'';
    const match=/^(\d+)\.(\d{1,5})$/.exec(cached);
    if(match && Number(match[1])===day && Number(match[2])<65536) return page+'.'+match[2];
    const bucket=win.crypto.getRandomValues(new Uint16Array(1))[0];
    storage.setItem(key,day+'.'+bucket);
    return page+'.'+bucket;
  } catch { return page } // No persistent storage: count only a page load.
}

export function privacyControl(win) {
  const button=win.document.getElementById('privacy');
  if(!button)return;
  button.addEventListener('click',()=>queueMicrotask(()=>{
    const panel=win.document.getElementById('body');
    if(!panel || panel.querySelector('[data-traffic-info]'))return;
    const section=win.document.createElement('section');
    section.dataset.trafficInfo='';
    section.innerHTML='<h3>访客统计</h3><p>首页和蓝色版在加载广告时一并统计浏览量、页面版本、设备类别和国家或地区。浏览器保存一个随机数，按北京时间每天首次访问时更新，用于估算当天的独立浏览器数。统计库只保留汇总，不保存原始 IP、查询内容、指纹或个人访问记录。Cloudflare 处理请求时能看到连接 IP。后台显示最近 30 天的数据。</p><p role="status"></p><button type="button">关闭访客统计</button>';
    const control=section.querySelector('button');
    const status=section.querySelector('[role="status"]');
    const render=()=>{
      try {
        if(optOut(win.navigator)) {
          status.textContent='已遵循浏览器的隐私设置，跳过统计。';
          control.hidden=true;
          return;
        }
        const off=win.localStorage.getItem(disabled)==='1';
        control.textContent=off?'允许访客统计':'关闭访客统计';
        status.textContent=off?'此浏览器已关闭统计。':
          new URLSearchParams(win.location.search).get('auto')==='0'?'当前使用免统计入口。':'设置从下次加载生效。';
      } catch { unavailable() }
    };
    function unavailable() {
      status.textContent='浏览器无法保存设置。使用关闭自动查询的入口可跳过统计。';
      control.hidden=true;
    }
    control.onclick=()=>{
      try {
        const storage=win.localStorage;
        if(storage.getItem(disabled)==='1')storage.removeItem(disabled);
        else { storage.setItem(disabled,'1'); storage.removeItem(key) }
        render();
      } catch { unavailable() }
    };
    render();
    panel.prepend(section);
  }));
}
