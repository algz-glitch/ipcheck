(() => {
  'use strict';
  const types = {proxy:'代理',vpn:'VPN',hosting:'数据中心',tor:'Tor',mobile:'移动网络'};
  const status = {ok:'已返回',empty:'无记录',error:'无法连接',limited:'已限流',timeout:'已超时'};
  const join = (...parts) => [...new Set(parts.filter(Boolean))].join(' · ');
  const region = typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['zh-CN'], { type:'region' }) : null;
  function country(code) {
    try { return code && (region?.of(code) || code) } catch { return code }
  }
  const as = id => id ? 'AS' + id : '';
  const location = d => join(country(d.country),d.region,d.city);
  function evidence(r) {
    const d=r.data||{};
    if (r.status !== 'ok') return [r.message||status[r.status],''];
    if (r.kind==='asn') return [join(as(d.asn),d.prefix),'路由公告'];
    if (r.kind==='ptr') return [d.ptr,'反向域名记录'];
    if (r.kind==='registry') return [join(d.registry,d.org,d.prefix),join(d.country&&'登记地区 '+country(d.country),d.registered&&'登记日期 '+d.registered)];
    return [location(d)||'未提供定位',join(as(d.asn),d.org,d.isp)];
  }
  function compare(values) {
    const known = values.filter(Boolean);
    const tally = new Map();
    for(const v of known) tally.set(v,(tally.get(v)||0)+1);
    const order=[...tally].sort((a,b)=>b[1]-a[1]);
    const best=order[0]?.[0];
    return {n:known.length, conflict:tally.size>1, best:order.length>1&&order[0][1]===order[1][1]?'':best};
  }
  const registrars = /\b(?:comcast|cox communications|charter|spectrum|verizon|frontier|centurylink|telekom|vodafone|telefonica|orange s.a.|chinanet|china unicom|china telecom|china mobile|british telecommunications|at&t|ntt communications)\b/i;
  const consumerPTR = /(?:^|[.-])(?:dynamic|dyn|residential|res|dialup|dsl|adsl|broadband|cable|ftth|cpe|hsd1)[.\d-]/i;
  const cloud = new Set(['16509','14618','8075','14061','63949','24940','16276','20473','31898','45102','53667','9009','37963','45090','396982']);
  const backbone = new Set(['13335','15169','19281','715','36183','20940']);
  const carrier = new Set(['7922','22773','7018','701','20115','10796','11427','33363','7012','19262','4837','4134','9808','4809','4766','3320','2856','6830']);
  function analyze(rows) {
    const good=rows.filter(r=>r.status==='ok');
    const geos=good.filter(r=>r.kind==='geo').map(r=>r.data);
    const get=key=>good.find(r=>r.id===key)?.data||{};
    const f=get('ipquery').flags||{}, risk=get('ipquery').risk;
    const flags=Object.keys(types).map(k=>({key:k,name:types[k],value:f[k]}));
    const negative=flags.filter(x=>x.key!=='mobile');
    const hits=negative.filter(x=>x.value===true).map(x=>x.name);
    const count=negative.filter(x=>typeof x.value==='boolean').length;
    const flagLabel=hits.length ? hits.join('、') : count===4?'未见标记':count?'部分已知':'暂无数据';
    const places=compare(geos.map(d=>d.country));
    // A region and city must always belong to the same provider's record.
    const networks=compare([...geos.map(d=>d.asn),get('ripe').asn]);
    const asn=get('ripe').asn||networks.best;
    const place=places.conflict&&!places.best?'国家 / 地区不一致':country(places.best)||'暂无定位';
    const localities=geos.filter(d=>places.best&&d.country===places.best);
    const areaNames=compare(localities.map(d=>d.region?.trim().toLowerCase()));
    const cities=compare(localities.map(d=>d.city?.trim().toLowerCase()));
    const exemplar=localities.find(d=>d.city&&d.region)||localities.find(d=>d.city||d.region);
    const area=places.conflict?'定位有分歧':areaNames.conflict?'地区名称有差异':cities.conflict?'城市记录有差异':
      join(exemplar?.region,exemplar?.city)||(places.n>1?'国家 / 地区一致':places.n?'仅一个定位源':'无有效定位源');
    const orgs=geos.filter(d=>asn&&d.asn===asn);
    const org=orgs.find(d=>d.isp)?.isp||orgs.find(d=>d.org)?.org||'';
    const residential=consumerPTR.test(get('dns').ptr||'');
    const isp=carrier.has(asn)||registrars.test(org);
    const conflict=networks.conflict||places.conflict;
    const signals=[
      {label:'接入运营商',match:asn?isp:null},
      {label:'运营商登记',match:get('rdap').org?registrars.test(get('rdap').org):null},
      {label:'宽带域名特征',match:get('dns').ptr?residential:null}
    ].map(s=>({...s,text:s.match===null?'资料不足':s.match?'匹配':'未匹配'}));
    const errors=rows.filter(r=>!['ok','empty'].includes(r.status)).length;
    let network='待确认',explain='现有资料无法区分家庭宽带、商业接入或托管网络。';
    if (good.length<2) {
      explain='有效来源不足，暂不判断网络类型。请稍后重试。';
    } else if (networks.conflict) {
      explain='各来源返回的 ASN 不一致。上方优先展示 RIPEstat 的路由公告，请对照下方明细。';
    } else if (backbone.has(asn)) {
      network='公共基础设施'; explain='路由归属公共网络服务商，常见于 DNS、CDN 等基础设施。';
    } else if (f.hosting===true||cloud.has(asn)) {
      network='托管网络特征'; explain=f.hosting?'IPQuery 报告了数据中心标记。':'该 ASN 常用于云计算或托管网络。';
    } else if (f.mobile===true) {
      network='移动网络特征'; explain='IPQuery 报告了移动网络标记，出口可能由多台设备共享。';
    } else if (isp && residential && !conflict && !hits.length && count===4 && f.mobile===false && networks.n>=2 && places.n>=2) {
      network='住宅宽带特征'; explain='运营商信息和反向域名均带有宽带接入特征，仍无法确认实际用户身份或线路独享性。';
    } else if (isp) {
      network='运营商网络'; explain='运营商归属可辨认，仅凭这项资料无法区分家庭与商业宽带。';
    }
    const notices=[];
    if (places.conflict) notices.push('定位库对国家或地区的记录有分歧，可能与数据更新或分布式服务有关。');
    if (hits.length&&!(network==='托管网络特征'&&hits.length===1&&f.hosting)) notices.push('IPQuery 标注了'+hits.join('、')+'。');
    if (risk>0&&!hits.length) notices.push('IPQuery 风险分为 '+risk+'/100，风险分与单项标记分别展示。');
    if (count<4) notices.push(count?'部分风险字段缺失。':'风险标记未知。');
    if (errors) notices.push(errors+' 个来源未能完成查询。');
    const tone=!good.length?'bad':conflict||hits.length||good.length<2||errors||count<4?'alert':'accent';
    return {place,area,signals,asn:as(asn)||'暂无 ASN',org,network,flags,flagLabel,risk,count,hits,conflict,
      summary:good.length?explain+notices.join(''):'没有取得有效数据，请核对网络连接或稍后重试。本次不作判断。',
      tone,received:good.length,errors,geo:places,asCompare:networks};
  }
  function plain(report) {
    const a=analyze(report.rows);
    return [
      (report.demo?'离线示例 · ':'')+report.ip+'  IPv'+report.version+'  '+report.time,
      join(a.place,a.area,a.asn,a.org,a.network),
      '有效来源 '+a.received+'/'+report.rows.length+'　'+a.summary,
      '住宅特征比对　'+a.signals.map(s=>s.label+' '+s.text).join('　'),
      'IPQuery 风险分 '+(a.risk==null?'未知':a.risk+'/100'),
      a.flags.map(x=>x.name+' '+(x.value===true?'是':x.value===false?'否':'未知')).join('　'),
      ...report.rows.map(row=>join(row.name,status[row.status],...evidence(row),row.fallback)),
      '仅供网络诊断参考，公开记录不能证明真实住址或安全性。'
    ].join('\n');
  }
  globalThis.IPReport=Object.freeze({analyze,evidence,plain,status});
})();
