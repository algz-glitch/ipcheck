(() => {
'use strict';
const choices=Object.freeze({
  auth:['需登录','', '平台要求登录，尚未验证功能'],
  rejected:['访问被拒','alert','访问被拒，无法确定原因'],
  limit:['请求受限','alert','请求频率过高，请稍后重测'],
  offline:['未测得','alert','连接失败，请检查当前网络'],
  timeout:['未测得','alert','平台请求超时'],
  challenge:['人机验证','alert','请在原站完成人机验证'],
  unavailable:['服务异常','alert','平台服务暂时异常'],
  unknown:['无法核实','','没有足够的功能证据'],
  redirect:['要求跳转','','平台要求额外跳转'],
  blocked:['未解锁','bad','平台明确提示当前地区受限'],
  chat:['对话入口开放','accent','检测到输入入口，尚未验证回复'],
  catalog:['订阅开放','accent','当地注册及订阅开放，尚未验证正片'],
  offer:['套餐开放','accent','检测到当地 Premium 套餐，未验证会员权益']
});
const passed=['新回复已生成','新回复已生成','新回复已生成','正片播放进度已推进','有效 Premium 会员','检测到完整曲目播放进度'];
const validRegion=cc=>cc===''||(/^[A-Z]{2}$/.test(cc)&&!['ZZ','EU','XX','UN','AQ'].includes(cc)&&
  (typeof Intl.DisplayNames!=='function'||!!new Intl.DisplayNames('zh-CN',{type:'region',fallback:'none'}).of(cc)));
const maxAge=900;
function fresh(time,now=Math.floor(Date.now()/1000)){
  return Number.isSafeInteger(time)&&time<=now+30&&time>now-maxAge;
}
function decode(raw,now){
  const fail=()=>{throw new Error('结果码无效。请完整复制本机工具或核验扩展生成的代码。')};
  if(typeof raw!=='string'||raw.length>700)fail();
  const code=raw.trim();
  const addon=/^IC1-([0-5])-(\d{10})-OK$/.exec(code);
  let result;
  if(addon)result={kind:'addon',index:+addon[1],at:+addon[2]};
  else{
    const local=/^IPC2-([A-Za-z0-9_-]{20,600})$/.exec(code);
    if(!local)fail();
    let parsed;
    try{parsed=JSON.parse(atob(local[1].replace(/-/g,'+').replace(/_/g,'/')))}catch{fail()}
    if(!Array.isArray(parsed)||parsed.length!==2)fail();
    const [at,rows]=parsed;
    if(!Array.isArray(rows)||rows.length!==6)fail();
    rows.forEach((r,i)=>{
      if(!Array.isArray(r)||r.length!==2||r.some(v=>typeof v!=='string'))fail();
      const [state,cc]=r;
      if(!Object.hasOwn(choices,state)||!validRegion(cc))fail();
      if((state==='offer'&&i<4)||(state==='catalog'&&i!==3)||(state==='chat'&&i>2))fail();
      if(cc&&(i===2||!['auth','unknown','chat','offer','catalog'].includes(state)))fail();
    });
    result={kind:'local',at,rows};
  }
  if(!fresh(result.at,now))throw Error('结果已过期或时间不一致，请在 15 分钟内重新检测并导入。');
  return result;
}
function verdict(i,local,verified,now){
  const valid=local&&fresh(local.at,now);
  const [state,cc]=valid?local.rows[i]:['',''];
  const pass=fresh(verified,now);
  const region=cc?(typeof Intl.DisplayNames==='function'?new Intl.DisplayNames('zh-CN',{type:'region'}).of(cc)+' · '+cc:cc):'—';
  const source=cc?(i<2?'站点边缘定位':['','','','注册市场','内容地区','套餐市场'][i]):'';
  const [label,tone,detail]=choices[state]||['待实测','','从当前浏览器匿名实测'];
  const conflicting=pass&&state==='blocked';
  if(conflicting)return {label:'结果冲突',tone:'alert',region,source,detail:'功能可用，但匿名请求显示地区受限。请检查分流后重测。'};
  if(pass)return {label:'已解锁',tone:'ok',region,source,detail:passed[i]+' · 扩展核验码'};
  return {label,tone,region,source,detail};
}
globalThis.IPUnlock=Object.freeze({decode,verdict,fresh});
})();
