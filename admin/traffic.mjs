// These are aggregate counts. No per-visitor records enter the dashboard.
const format = new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1});
const n = value => value == null ? '—' : value>0 && value<.1 ? value.toFixed(2) : format.format(value);
const percent = value => value>0 && value<.001 ? '<0.1%' : n(value*100)+'%';
const pad = value => String(value).padStart(2,'0');
const shortDate = date => date.slice(5).replace('-','/');
const sum = list => list.reduce((total,value)=>total+value,0);
const validCount = value => Number.isSafeInteger(value) && value>=0;
const isDate = value => typeof value==='string' && /^\d{4}-\d\d-\d\d$/.test(value);
const devices = {mobile:'手机',desktop:'电脑',tablet:'平板',other:'其他设备'};
const pages = {home:'主站',blue:'蓝色版'};
let regions;
try { regions = new Intl.DisplayNames('zh-CN',{type:'region'}) } catch {}

function valid(data) {
  if(!data || !Number.isFinite(Date.parse(data.generatedAt)) ||
      typeof data.unique!=='boolean' || !(data.since==null || isDate(data.since)) ||
      !Array.isArray(data.days) || !data.days.length || data.days.length>30) return false;
  return data.days.every((day,i)=>day && isDate(day.date) &&
    (!i || data.days[i-1].date<day.date) && validCount(day.views) &&
    (day.visitors==null || validCount(day.visitors)) && Array.isArray(day.hours) &&
    day.hours.length===24 && day.hours.every(validCount) &&
    ['countries','devices','pages'].every(key=>day[key] && typeof day[key]==='object' &&
      !Array.isArray(day[key]) && Object.values(day[key]).every(validCount)));
}

// Use the server's clock so previews in different time zones agree.
function summary(data,range) {
  const now = new Date(Date.parse(data.generatedAt)+8*3600000);
  const start = data.days.slice(-range);
  const days = start.filter(day=>data.since && day.date>=data.since);
  const hourly = range===1;
  const points = hourly ? (days[0]?.hours||[]).slice(0,now.getUTCHours()+1).map((views,hour)=>({
    label:pad(hour)+':00',views
  })) : days.map(day=>({
    label:shortDate(day.date), views:day.views, visitors:day.visitors
  }));
  const views = sum(days.map(d=>d.views));
  // Do not sum daily visitors into a multi-day unique count. Exclude
  // missing estimates from the average while keeping actual zero days.
  const estimates = days.map(d=>d.visitors).filter(validCount);
  const visitors = estimates.length ? sum(estimates)/estimates.length : null;
  const peak = points.reduce((best,p)=>p.views>best.views?p:best,{views:0});
  const first=start[0].date, last=start.at(-1).date;
  return {days,views,visitors,points,peak,hourly,unique:data.unique,
    missing:estimates.length<days.length,
    updated:now.toISOString().slice(11,16),
    period:hourly ? last : shortDate(first)+' – '+shortDate(last)};
}

function metric(label,value,detail) {
  return `<div class="traffic-stat"><dt>${label}</dt><dd>${value}</dd><dd class="traffic-detail">${detail}</dd></div>`;
}

function metrics({hourly,days,views,visitors,peak,unique,missing}) {
  const mean=days.length ? n(views/days.length) : '—';
  return `<dl class="traffic-stats">
    ${metric(hourly?'今日浏览量':'累计浏览量',n(views),hourly?'按页面加载计数':'日均 '+mean+' 次')}
    ${unique ? metric(hourly?'今日访客估算':'日均访客估算',n(visitors),
      missing?'部分日期缺少估算':'按浏览器每日去重') : ''}
    ${metric(hourly?'高峰时段':'高峰日期',peak.label||'—',peak.views?n(peak.views)+' 次浏览':'尚无高峰')}
  </dl>`;
}

function breakdown(box,days,group,total) {
  const counts = new Map();
  for(const day of days) {
    for(const [key,value] of Object.entries(day[group])) {
      if(value>0) counts.set(key,(counts.get(key)||0)+value);
    }
  }
  const rows=[...counts].sort((a,b)=>b[1]-a[1]);
  const list=box.querySelector('ol');
  box.querySelector('p').hidden=!!rows.length;
  if(group==='pages' && total>0 && rows.length) {
    const ring=document.createElement('figure');
    ring.className='traffic-ring';
    ring.setAttribute('aria-hidden','true');
    const fraction=(counts.get('home')||0)/total;
    ring.style.setProperty('--home',100*fraction+'%');
    ring.innerHTML='<figcaption><small>主站占比</small><strong></strong></figcaption>';
    ring.querySelector('strong').textContent=percent(fraction);
    list.before(ring);
  }
  const toggle=box.querySelector('button');
  toggle.hidden=rows.length<=5;
  for(const [key,count] of rows) {
    const ratio=Math.min(1,count/total);
    const row=document.createElement('li');
    row.innerHTML='<div><span></span><b></b><small></small></div><i aria-hidden="true"></i>';
    let label;
    if(group==='countries') {
      if(/^[A-Z]{2}$/.test(key) && key!=='ZZ' && key!=='XX') label=regions?.of(key)||key;
    } else {
      const known=group==='devices'?devices:pages;
      if(Object.hasOwn(known,key)) label=known[key];
    }
    row.querySelector('span').textContent=label||'未知';
    if(group==='pages' && Object.hasOwn(pages,key))row.dataset.page=key;
    if(group==='devices' && Object.hasOwn(devices,key)){
      const shapes={
        desktop:'<use href="#desktop"/>',mobile:'<use href="#phone"/>',
        tablet:'<rect x="4" y="2.5" width="16" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
        other:'<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M7 12h.1m4.8 0h.1m4.8 0h.1"/>'
      };
      row.querySelector('span').insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" aria-hidden="true">'+shapes[key]+'</svg>');
    }
    row.querySelector('b').textContent=n(count);
    row.querySelector('small').textContent=percent(ratio);
    row.querySelector('i').style.setProperty('--portion',ratio*100+'%');
    list.append(row);
  }
  const expand=all=>{
    list.classList.toggle('traffic-limited',!all);
    toggle.setAttribute('aria-expanded',String(all));
    toggle.textContent=all?'收起':'全部 '+rows.length+' 项';
  };
  if(!toggle.hidden) {
    expand(false);
    toggle.onclick=()=>expand(toggle.getAttribute('aria-expanded')!=='true');
  }
}

function plot(box,{points,views,hourly,unique}) {
  if(!views || !points.length) {
    box.innerHTML='<div class="traffic-quiet"><strong>暂无浏览记录</strong><p>主站或蓝色版收到首次有效访问后，刷新即可查看。</p></div>';
    return;
  }
  const visitors=!hourly && unique && points.some(p=>p.visitors!=null);
  const title=hourly?'时段':'日期';
  const high=Math.max(...points.map(p=>Math.max(p.views,visitors?p.visitors||0:0)));
  const magnitude=10**Math.floor(Math.log10(high/4));
  const step=Math.ceil([1,2,2.5,5,10].map(v=>v*magnitude).find(v=>v*4>=high));
  const max=step*4;
  const last=points.length-1;
  const x=i=>last?i/last*100:50;
  const y=v=>100-v/max*100;
  const line=key=>{
    let path='';
    for(const [i,p] of points.entries()) {
      if(p[key]==null) continue;
      path+=(points[i-1]?.[key]==null?'M':'L')+x(i)+' '+y(p[key])+' ';
    }
    return path;
  };
  const labels=new Set([...Array(Math.min(4,last+1))].map((_,i)=>Math.round(last*i/Math.min(3,last||1))));
  const ticks=[4,3,2,1,0].map(i=>n(i*step));
  box.innerHTML=`<div class="traffic-trend-caption">
      <h2>${hourly?'分时浏览量':'访问趋势'}</h2>
      <div class="traffic-values"><strong></strong><span class="traffic-pv"></span>${visitors?'<span class="traffic-uv"></span>':''}</div>
    </div>
    <div class="traffic-graph">
      <div class="traffic-axis" aria-hidden="true">${ticks.map(t=>'<span>'+t+'</span>').join('')}</div>
      <div class="traffic-plot" role="slider" tabindex="0" aria-label="按${title}查看浏览量" aria-valuemin="1" aria-valuemax="${last+1}">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="trafficShade" x1="0" x2="0" y1="0" y2="1">
            <stop stop-color="#128aff" stop-opacity=".2"/><stop offset="1" stop-color="#128aff" stop-opacity=".015"/>
          </linearGradient></defs>
          <path d="M0 0H100M0 25H100M0 50H100M0 75H100M0 100H100" stroke="#dce7f4" vector-effect="non-scaling-stroke"/>
          ${last?`<path d="${line('views')}L100 100H0Z" fill="url(#trafficShade)"/>`:''}
          <path d="${line('views')}" vector-effect="non-scaling-stroke" stroke="var(--accent)" stroke-width="2.5"/>
          ${visitors?`<path d="${line('visitors')}" vector-effect="non-scaling-stroke" stroke="var(--traffic-teal)" stroke-width="2.2" stroke-dasharray="5 5"/>`:''}
        </svg>
        ${points.map((p,i)=>`<i aria-hidden="true" class="traffic-node" style="left:${x(i)}%;top:${y(p.views)}%"></i>`+
          (visitors&&p.visitors!=null?`<i aria-hidden="true" class="traffic-node traffic-teal" style="left:${x(i)}%;top:${y(p.visitors)}%"></i>`:'')).join('')}
        <i class="traffic-rule" aria-hidden="true"></i>
        ${[...labels].map(i=>`<span aria-hidden="true" style="left:${x(i)}%">${points[i].label}</span>`).join('')}
      </div>
    </div>
    <details><summary>查看明细</summary><div class="traffic-table"><table>
      <thead><tr><th scope="col">${title}</th><th scope="col">浏览量</th>${visitors?'<th scope="col">当日访客估算</th>':''}</tr></thead>
      <tbody>${points.map(p=>`<tr><th scope="row">${p.label}</th><td>${n(p.views)}</td>${visitors?'<td>'+n(p.visitors)+'</td>':''}</tr>`).join('')}</tbody>
    </table></div></details>`;
  const area=box.querySelector('.traffic-plot');
  const rule=area.querySelector('.traffic-rule');
  let cursor;
  function select(i) {
    i=Math.max(0,Math.min(i,last));
    if(i===cursor)return;
    cursor=i;
    const p=points[i];
    const pv='浏览 '+n(p.views),uv=visitors?'访客估算 '+n(p.visitors):'';
    area.setAttribute('aria-valuenow',String(i+1));
    area.setAttribute('aria-valuetext',[p.label,pv,uv].filter(Boolean).join('，'));
    box.querySelector('.traffic-values strong').textContent=p.label;
    box.querySelector('.traffic-pv').textContent=pv;
    if(visitors)box.querySelector('.traffic-uv').textContent=uv;
    rule.style.left=x(i)+'%';
    rule.style.setProperty('--selected',y(p.views)+'%');
  }
  area.onpointermove=area.onpointerdown=e=>{
    const rect=area.getBoundingClientRect();
    if(rect.width) select(Math.round(last*(e.clientX-rect.left)/rect.width));
  };
  area.onkeydown=e=>{
    const next={ArrowLeft:cursor-1,ArrowRight:cursor+1,ArrowDown:cursor-1,ArrowUp:cursor+1,Home:0,End:last};
    if(Object.hasOwn(next,e.key)) {e.preventDefault();select(next[e.key])}
  };
  select(last);
}

export function createTraffic(root,onExpired) {
  let data=null,range=7,pending;
  root.classList.add('traffic-panel');
  root.innerHTML=`<div class="traffic-head">
    <h1>访客统计</h1>
    <div role="group" aria-label="统计时间范围" class="traffic-period">
      <button type="button" data-days="1">今天</button>
      <button type="button" data-days="7" aria-pressed="true">近 7 天</button>
      <button type="button" data-days="30">近 30 天</button>
    </div>
    <button type="button" class="text traffic-refresh"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0 0 5M20 4v6h-6"/></svg>刷新数据</button>
  </div>
  <div class="traffic-alert" role="status" hidden></div>
  <div class="traffic-body"></div>`;
  const body=root.querySelector('.traffic-body');
  const status=root.querySelector('.traffic-alert');
  const reload=root.querySelector('.traffic-refresh');
  const controls=root.querySelectorAll('[data-days]');
  function render(){
    for(const button of controls)button.setAttribute('aria-pressed',String(Number(button.dataset.days)===range));
    if(!data)return;
    const stats=summary(data,range);
    const groups={countries:'国家或地区',devices:'访问设备',pages:'访问页面'};
    const since=stats.days.length<range && stats.days.length ? '自 '+shortDate(stats.days[0].date)+' 起统计，日均值只计算已覆盖的日期。' : '';
    body.innerHTML=`<div class="traffic-main card">
      <div class="traffic-meta"><span>${stats.period} · 北京时间</span><span>更新于 ${stats.updated}</span></div>
      ${metrics(stats)}
      <div class="traffic-chart"></div>
    </div>
    <div class="traffic-group-title"><h2>浏览量分布</h2><small>按浏览次数计算占比</small></div>
    <div class="traffic-groups">
      ${Object.entries(groups).map(([key,title])=>`<section class="card" data-group="${key}">
        <div><h3>${title}</h3><button type="button" class="text" hidden></button></div>
        <ol></ol><p>暂无数据</p>
      </section>`).join('')}
    </div>
    <p class="traffic-note">${since}按北京时间（UTC+8）统计，今天的数据截至刷新时间。地区根据网络出口判断。请求被拦截或未加载完成时可能漏计。${stats.unique?'访客按浏览器每日去重估算，跨设备访问或清除浏览器数据可能重复计数。':''}</p>`;
    plot(body.querySelector('.traffic-chart'),stats);
    for(const box of body.querySelectorAll('[data-group]')) breakdown(box,stats.days,box.dataset.group,stats.views);
  }
  async function refresh(){
    pending?.abort();
    const controller=pending=new AbortController();
    const timer=setTimeout(()=>controller.abort(),15000);
    reload.disabled=true;
    body.setAttribute('aria-busy','true');
    status.hidden=!!data;
    status.textContent='正在读取访客统计…';
    try {
      const res=await fetch('/api/traffic',{credentials:'same-origin',cache:'no-store',redirect:'manual',
        headers:{'X-IPCheck-Admin':'1'},signal:controller.signal});
      if(pending!==controller)return;
      if([401,403].includes(res.status)){clear();onExpired();return}
      if(!res.ok)throw Error();
      const next=await res.json();
      if(pending!==controller)return;
      if(!valid(next))throw Error();
      data=next;
      render();
      status.hidden=true;
    }catch{
      if(pending!==controller)return;
      status.hidden=false;
      status.textContent=data?'刷新失败，当前显示上次的数据。请稍后重试。':'暂时无法读取访客统计，请检查网络后重试。';
      const retry=document.createElement('button');
      retry.type='button';
      retry.className='text';
      retry.textContent='重试';
      retry.onclick=refresh;
      status.append(retry);
    }finally{
      clearTimeout(timer);
      if(pending===controller) {
        pending=null;
        reload.disabled=false;
        body.removeAttribute('aria-busy');
      }
    }
  }
  function hide(){
    root.hidden=true;
    pending?.abort();
    pending=null;
    body.removeAttribute('aria-busy');
    reload.disabled=false;
  }
  function clear(){
    hide();
    data=null;
    body.replaceChildren();
    status.replaceChildren();
    status.hidden=true;
  }
  for(const button of controls)button.onclick=()=>{
    range=Number(button.dataset.days);
    render();
  };
  reload.onclick=refresh;
  return {show(){root.hidden=false;return refresh()},hide,clear};
}
