(() => {
  'use strict';
  const root = document.getElementById('dashboard');
  const marks = [
    '<g fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round">' +
      Array.from({length:6}, (_,i) => '<path d="M9 13.73V6.8l4.45-2.57a5.34 5.34 0 0 1 7.3 7.3" transform="rotate(' + i*60 + ' 12 12)"/>').join('') + '</g>',
    Array.from({length:13}, (_,i) => '<path d="M10.7 12 10.5 ' + (i%2?2:1) + 'l2.3-.4L13.4 12 12 13Z" transform="rotate(' + (i*360/13+8) + ' 12 12)"/>').join(''),
    '<defs><linearGradient id="ov-spark" x1=".2" x2=".75" y2="1"><stop stop-color="#eb6458"/><stop offset=".32" stop-color="#8673ed"/><stop offset=".64" stop-color="#3579ef"/><stop offset="1" stop-color="#24aaae"/></linearGradient></defs><path fill="url(#ov-spark)" d="M12 .25C12 6.45 6.45 12 .25 12 6.45 12 12 17.55 12 23.75 12 17.55 17.55 12 23.75 12 17.55 12 12 6.45 12 .25Z"/>',
    '<path fill="#b20710" d="M5.7 1.5h4.45v20.4l-4.45.6Zm8.15 0h4.45v21l-4.45-.6Z"/><path fill="#ec1524" d="M5.7 1.5h4.45l8.15 21-4.45-.6Z"/>',
    '<path fill-rule="evenodd" d="M12 4c-3.3 0-8.5.15-9.5.8C.8 5.65.55 9 .55 12s.25 6.35 1.95 7.2c1 .65 6.2.8 9.5.8s8.5-.15 9.5-.8c1.7-.85 1.95-4.2 1.95-7.2s-.25-6.35-1.95-7.2C20.5 4.15 15.3 4 12 4Zm-2.3 4.4v7.2l6.2-3.6Z"/>',
    '<circle cx="12" cy="12" r="11.4"/><g fill="none" stroke="white" stroke-linecap="round"><path stroke-width="2.15" d="M5 8.5q8.5-2.4 15.1 1.5"/><path stroke-width="1.7" d="M5.8 12q7.1-2 12.9 1.4"/><path stroke-width="1.5" d="M6.6 15.5q6.15-1.75 11 1.1"/></g>'
  ];
  const arrow = '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const heading = (name, target) => '<h2><button type="button" data-go="' + target + '"><span>' + name +
    '</span><span class="ov-action"><span></span>' + arrow + '</span></button></h2>';

  const facts=['网络类型','原生 IP 判断','风险标记','有效来源'];
  const checks=[['target','环境一致性','env'],['globe','WebRTC 出口','rtc'],['stack','DNS 解析出口','resolver'],['shield','渲染稳定性','gpu']];
  // Only static UI and SVG go into the template. Observations are text nodes.
  root.innerHTML = '<div class="ov-panel">' +
    '<button type="button" class="ov-quality" data-go="report">' +
    '<span class="ov-ring"><strong></strong><span></span></span>' +
    '<span class="ov-summary"><b></b><span class="pr-good" hidden>纯度优秀</span><span class="ov-action"><span></span>' + arrow + '</span></span></button>' +
    '<div class="ov-facts">' + heading('IP 检测结果','profile') +
    '<dl>'+facts.map(label=>'<div><dt>'+label+'</dt><dd></dd></div>').join('')+'</dl></div>' +
    '<div class="ov-env">' + heading('本机环境检测','environment') +
    checks.map(([icon,label,id])=>'<button class="env-path" data-go="'+id+'"><svg class="ico" aria-hidden="true"><use href="#i-'+icon+'"/></svg><span>'+label+'</span><strong></strong>'+arrow+'</button>').join('') +
    '</div><section id="homeSupplement" aria-label="补充检测" aria-live="polite" hidden></section>' +
    '</div><div class="ov-panel ov-secondary"><div class="ov-apps">' + heading('AI 与流媒体解锁', 'availability') +
    '<div class="platform-controls"><span id="homePlatformStatus" role="status"></span><button id="homeClearPlatforms" type="button" hidden>清空</button><button id="homeRunPlatforms" type="button">开始实测</button></div>' +
    '<ul>' + marks.map(mark => '<li><span class="ov-mark"><svg aria-hidden="true" viewBox="0 0 24 24">' + mark +
      '</svg></span><span class="ov-app"><b></b><small></small></span><span class="ov-state"></span><span class="ov-proof"></span></li>').join('') +
    '</ul><p class="ov-scope">检测当前浏览器的网络。站点地区、对话入口或套餐信息无法证明账号已解锁。<span id="platformHint"></span></p></div><div class="ov-speed">' + heading('全球延迟', 'speed') +
    '<ul>' + IPLatency.nodes.map(() => '<li><span></span><span class="ov-track" aria-hidden="true"><i></i></span><strong></strong></li>').join('') +
    '</ul></div></div>'+
    '<section id="homeProfile" tabindex="-1" aria-label="IP 信息" hidden></section>'+
    '<section id="homeCompare" tabindex="-1" aria-label="欺诈风险对比" hidden></section>'+
    '<section id="homeTraffic" tabindex="-1" aria-label="人机流量比" hidden></section>'+
    '<section id="homeEvidence" aria-label="住宅特征与风险明细" hidden></section>'+
    '<section class="ov-panel ov-local" id="homeLocal" aria-label="本机环境检测">'+
      '<div class="ov-local-head"><div><h2>本机环境检测</h2><span id="homeLocalStatus" role="status"></span></div>'+
        '<div class="ov-local-actions"><button id="homeClearEnv" type="button" hidden>清空环境结果</button>'+
        '<button id="homeRunEnv" type="button">开始检测</button></div></div>'+
      '<div id="homeLocalResults" hidden><dl class="ov-local-facts">'+
        ['浏览器与系统','本机时区与语言','HTTP 参考出口','WebRTC 公网候选','DNS 解析出口','图形渲染器'].map(name=>'<div><dt>'+name+'</dt><dd>—</dd></div>').join('')+
      '</dl><div class="ov-criteria"></div></div>'+
      '<p>仅反映当前设备，手动查询的 IP 不参与对比。检测会联系 Cloudflare STUN 和 upset.dev，可能显示其他网络出口。渲染指纹仅在本机计算。<a href="?auto=0">关闭自动检测</a></p>'+
    '</section>';
  const get = selector => root.querySelector(selector);
  const quality = get('.ov-quality');
  const ring = get('.ov-ring');
  const appRows = [...root.querySelectorAll('.ov-apps li')];
  const speedRows = [...root.querySelectorAll('.ov-speed li')];
  const names = ['ChatGPT','Claude','Gemini','Netflix','YouTube Premium','Spotify'];
  const text = value => typeof value === 'string' ? value.trim() : '';

  for (const button of root.querySelectorAll('[data-go]')) {
    button.addEventListener('click', () => window.IPGo(button.dataset.go));
  }
  for (const section of root.querySelectorAll('.ov-speed')) {
    section.querySelector('ul').addEventListener('click', () => section.querySelector('button').click());
  }
  const fields = [...root.querySelectorAll('.ov-facts dd')];
  const metrics = [...root.querySelectorAll('.env-path strong')];
  const localValues=[...root.querySelectorAll('.ov-local-facts dd')];
  function environment(data,jobs) {
    const busy=jobs.has('network'),route=jobs.has('route');
    const observed=data.r.length>0||data.rtc||data.env||data.gpu||data.geo;
    const info=observed?IPConsistency.review(data,jobs):null;
    const rtc=data.rtc&&IPChecks.compareSTUN(data.rtc,data.r);
    const stable=data.gpu?.stable;
    const loading=['检测中','accent'];
    const scoring=['env','rtc','gpu','route'].some(key=>jobs.has(key));
    const idle=[data.status?'未测得':'未检测',''];
    const states=[
      info?.score!=null?[(scoring?'暂计 ':'')+info.score+' / 100',info.diff?'alert':'accent']:
        busy||jobs.has('env')?loading:info?['样本不足','']:idle,
      jobs.has('rtc')||route&&data.r.length<4&&data.rtc?.ips?.length?loading:
        rtc?[rtc[1]==='ok'?'与 HTTP 相符':rtc[1]==='alert'?'出口不同':data.rtc.ips.length?'无法对比':'未测得',rtc[1]]:idle,
      jobs.has('dns')?loading:data.dns?[data.dns.ip||'未测得',data.dns.ip?'accent':'']:idle,
      jobs.has('gpu')?loading:stable?.canvas===false||stable?.webgl===false?['有差异','alert']:
        stable?.canvas&&stable.webgl?['三次一致','ok']:data.gpu?['样本不足','']:idle
    ];
    for(const [i,[value,tone]] of states.entries()){
      metrics[i].textContent=value;
      metrics[i].dataset.tone=tone||'';
    }
    get('.ov-env .ov-action span').textContent=busy?'检测中':info||data.dns?'查看明细':'开始检测';
    const box=get('#homeLocalResults');
    box.hidden=!(info||busy||data.dns||data.status||jobs.size);
    get('#homeLocalStatus').textContent=busy?(data.testing?'正在测量五地延迟…':'正在检测本机环境…'):
      info?'相符 '+info.match+' 项 · 有差异 '+info.diff+' 项 · 未判定 '+info.unknown+' 项':
      data.status||'仅检查当前设备，手动查询的 IP 不参与环境检测。';
    const fields=data.env?.groups.flatMap(group=>group.rows)||[];
    const field=label=>fields.find(r=>r.label===label)?.value;
    const join=values=>values.filter(Boolean).join(' · ');
    const dns=data.dns,geo=data.geo;
    const values=[
      join([field('浏览器'),field('系统平台')]),
      join([geo?.tz||field('时区'),geo?.language||field('首选语言')]),
      join([data.ref?.ip,geo?.country]),
      data.rtc?.ips?.join(' / ')||data.rtc?.message,
      join([dns?.ip,dns?.located?.org,dns?.located?.country])||dns?.message,
      data.gpu?.renderer
    ];
    const waiting=['env','env','route','rtc','dns','gpu'];
    for(const [i,node] of localValues.entries()){
      node.textContent=values[i]||(jobs.has(waiting[i])?'检测中…':data.status?'未测得':'—');
    }
    const checks=info?.checks||[];
    const items=checks.map(row=>{
      const item=document.createElement('div');
      const label=document.createElement('b'),detail=document.createElement('span'),verdict=document.createElement('strong');
      const state=row.status;
      item.dataset.state=state;
      label.textContent=row.label;
      verdict.textContent=({pass:'相符',diff:'有差异',unknown:'未判定',pending:'检测中'})[state]||'未判定';
      detail.textContent=row.detail;
      item.append(label,verdict,detail);
      return item;
    });
    get('.ov-criteria').replaceChildren(...items);
  }
  function home(a,identity,total) {
    get('.ov-facts .ov-action span').textContent=a?'归属与风险':'检测我的 IP';
    const values=a?[a.network,identity?.native?.value,a.flagLabel,a.received+' / '+total]:[];
    fields.forEach((el,i)=>{el.textContent=values[i]||'—';el.dataset.tone=i===2&&a?.hits.length?'alert':''});
    const rating = a?.rating;
    const n = rating?.score;
    const scored = Number.isFinite(n) && n >= 0 && n <= 100;
    const score = scored ? String(n) : a ? '未评分' : '待实测';
    const label = scored && rating.partial ? '纯度暂计 / 100' : '纯度 / 100';
    const verdict = rating?.verdict === '是' ? '符合住宅 IP 特征' :
      rating?.verdict === '否' ? '不符合住宅 IP 特征' : '住宅 IP 待确认';
    ring.style.setProperty('--ov-score', (scored ? n : 0) + '%');
    ring.classList.toggle('ov-empty', !scored);
    ring.querySelector('strong').textContent = score;
    ring.querySelector('span').textContent = label;
    const residential=rating?.verdict==='是';
    const badge=get('.ov-summary b');
    badge.textContent=residential?'住宅 IP':verdict;
    badge.classList.toggle('pr-good',residential);
    get('.ov-summary span.pr-good').hidden=!rating?.excellent;
    ring.classList.toggle('ov-excellent',!!rating?.excellent);
    get('.ov-summary .ov-action span').textContent = a ? '查看判断依据' : '查看完整报告';
    quality.title = text(rating?.reason) || '查看完整报告';
    quality.setAttribute('aria-label', [label, score, rating?.excellent?'纯度优秀':'住宅属性推断', verdict, '查看完整报告'].join('，'));
  }

  function platforms(rows) {
    let confirmed = 0, measured = false;
    appRows.forEach((item, i) => {
      const row = rows?.[i];
      const state = item.querySelector('.ov-state');
      const label = text(row?.label) || '待实测';
      const region = text(row?.region);
      const place = region && region !== '—' ? region : label==='检测中'?'地区检测中':label==='待实测'?'地区待确认':'地区未核实';
      const name = text(row?.name) || names[i];
      if (label === '已解锁' && row?.tone === 'ok') confirmed++;
      if (label !== '待实测') measured = true;
      item.querySelector('b').textContent = name;
      item.querySelector('small').textContent = text(row?.source)?place+' · '+row.source:place;
      item.querySelector('.ov-proof').textContent = ['待实测','检测中','无法核实'].includes(label)?'':text(row?.detail);
      state.textContent = label;
      state.dataset.tone = ['ok','accent','alert','bad'].includes(row?.tone) ? row.tone : '';
      item.title = [name, label, text(row?.source), place, text(row?.detail)].filter(Boolean).join(' · ');
    });
    const limited=rows?.some(row=>row?.label==='无法核实');
    get('#platformHint').textContent=limited?' 受跨域或网络限制的项目显示为无法核实。':'';
    get('.ov-apps .ov-action span').textContent = confirmed ? confirmed + ' 项已核验' : measured ? '查看依据' : '检测方式';
  }

  function latency(rows) {
    const values = speedRows.map((_, i) => {
      const ms = rows?.[i]?.ms;
      return Number.isFinite(ms) && ms >= 0 ? ms : null;
    });
    const peak = Math.max(100, ...values.filter(ms => ms !== null));
    speedRows.forEach((item, i) => {
      const value = values[i];
      item.firstElementChild.textContent = text(rows?.[i]?.name) || IPLatency.nodes[i].name;
      item.querySelector('i').style.width = (value === null ? 0 : value / peak * 100) + '%';
      item.querySelector('strong').textContent = value === null ? (rows?.[i]?.state==='pending'?'测速中':rows?.[i]?.state==='done'?'未测得':'—') : Math.round(value) + ' ms';
    });
    const hasSamples = values.some(ms => ms !== null);
    get('.ov-speed .ov-action span').textContent = rows?.some(r=>r.state==='pending') ? '测速中' : hasSamples ? 'HTTP RTT' : rows?.some(r=>r.state==='done')?'未测得':'开始测速';
    get('.ov-speed button').title = hasSamples ? '查看各区域 HTTP RTT 的实测样本' : '测量本机到五个区域的 HTTP RTT';
  }

  // Home and local checks have independent lifetimes. A partial update must
  // not erase measurements received from the other controls.
  function lab({ services, speed } = {}) {
    if (services !== undefined) platforms(services);
    if (speed !== undefined) latency(speed);
  }
  home(null);
  lab({services:[], speed:[]});
  globalThis.IPOverview = Object.freeze({home, lab, environment});
})();
