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
  // The score counts observable evidence. Missing fields never stand for
  // negative flags. A partial score is an upper bound, not a confidence.
  function range(text) {
    const m=/^([a-f0-9:.]+)\/(\d{1,3})$/i.exec(text||'');
    if(!m)return;
    let str;
    if(m[1].includes(':')){
      const sides=m[1].split('::'),a=sides[0]?sides[0].split(':'):[],b=sides[1]?sides[1].split(':'):[];
      const add=8-a.length-b.length;
      if(sides.length>2||add<0||(sides.length===1?add!==0:add<1))return;
      const groups=[...a,...Array(add).fill('0'),...b];
      if(groups.some(g=>!/^\w{1,4}$/.test(g)))return;
      str=groups.map(g=>parseInt(g,16).toString(2).padStart(16,'0')).join('');
    }else{
      const parts=m[1].split('.');
      if(parts.length!==4||parts.some(p=>!/^\d{1,3}$/.test(p)||+p>255))return;
      str=parts.map(p=>(+p).toString(2).padStart(8,'0')).join('');
    }
    const n=Number(m[2]);
    if(n>str.length||str.slice(n).includes('1'))return;
    return {n,net:str.slice(0,n),family:str.length};
  }
  function purity(rows, x) {
    const {asn,isp,org,geo,areaNames,networks,flags,risk,hits,count,residential,reg,ptr}=x;
    const deductions=[],missing=[];
    const cut=(points,reason,source)=>deductions.push({points,reason,source});
    const infrastructure=backbone.has(asn)||cloud.has(asn);
    const accessReg=registrars.test(reg.org||'');
    const businessReg=/\b(?:hosting|amazon|microsoft|google|cloudflare|digitalocean|hetzner|akamai|ipxo|datacent(?:er|re)|university|college|vultr|ip lease|ovh)\b/i.test(reg.org||'');
    if(reg.org&&businessReg&&!accessReg)cut(20,'登记名称带有托管、机构或租赁特征（'+reg.org+'）','RDAP');
    if(!reg.org)missing.push('登记名称');
    if(!reg.registered||!Number.isFinite(Date.parse(reg.registered))||Date.parse(reg.registered)>Date.now())missing.push('登记日期');
    if(reg.registered) {
      const stamp=Date.parse(reg.registered),age=(Date.now()-stamp)/31557600000;
      if(age>=0&&age<2)cut(10,'地址段登记未满两年（'+reg.registered+'）','RDAP');
    }
    if(ptr?.status==='empty') cut(10,'反向 DNS 查询已完成，没有该 IP 的 PTR 记录','反向 DNS');
    else if(!ptr?.data?.ptr)missing.push('反向域名');
    if(geo.conflict)cut(25,'定位来源给出了不同的国家或地区','定位比对');
    else if(areaNames.conflict)cut(10,'同一国家内的一级地区记录不同，可能有名称差异','定位比对');
    if(geo.n<2)missing.push('多源定位');
    if(networks.conflict)cut(15,'多个来源报告的 ASN 不同','网络归属');
    else if(infrastructure)cut(15,as(asn)+' 属于已知云网络或公共基础设施','网络归属');
    else if(asn&&!isp&&org&&/hosting|server|data ?cent(er|re)|cloud|vps/i.test(org))cut(15,'机构名称显示云服务或托管特征（'+org+'）','网络归属');
    if(networks.n<2)missing.push('多源 ASN');
    const routing=rows.find(r=>r.id==='ripe'&&r.status==='ok')?.data?.prefix;
    const p=range(routing), blocks=(reg.prefix||'').split(/[,，]\s*/).map(range).filter(Boolean);
    const q=p&&blocks.filter(b=>b.family===p.family&&p.net.startsWith(b.net)).sort((a,b)=>b.n-a.n)[0];
    if(!p)missing.push('公告前缀');
    if(!blocks.length||p&&!q)missing.push('对应登记前缀');
    if(q&&p.n-q.n>=6)cut(5,'公告前缀 /'+p.n+' 比登记前缀 /'+q.n+' 细分至少 6 位','RIPEstat / RDAP');
    if(hits.length)cut(20,'命中'+hits.join('、')+'标记，多项只扣一次','IPQuery');
    if(flags.mobile===true)cut(15,'移动网络标记，与固定住宅接入不同','IPQuery');
    if(risk>25)cut(15,'风险分 '+risk+' / 100，高于 25','IPQuery');
    if(count<4||typeof flags.mobile!=='boolean')missing.push('完整标记');
    if(risk==null)missing.push('风险分');
    const sample=x.sample;
    if(sample?.status==='ok'&&sample.total>=4&&sample.completed===sample.total&&sample.resi===0)
      cut(10,'同 /24 网段的完整抽样中未见住宅宽带反解','邻居采样');
    else if(sample&&!['ok','na'].includes(sample.status))missing.push('完整邻居采样');
    const sources=rows.filter(r=>r.status==='ok').length;
    const failure=!sources?'没有来源返回有效记录。':
      sources<2?'只有一个有效来源，无法交叉核对。':
      !asn?(networks.conflict?'来源报告的 ASN 冲突，无法确定路由归属。':'没有取得网络归属 ASN。'):
      !geo.n&&!reg.org?'缺少定位和登记机构记录。':
      !count&&!reg.org&&!infrastructure?'缺少代理类标记和登记机构记录。':'';
    const usable=!failure;
    const total=deductions.reduce((s,d)=>s+d.points,0);
    const score=usable?Math.max(0,100-total):null;
    // An unmet criterion describes this report, not a negative identification.
    let verdict='未达住宅标准',reason;
    if(!usable) {
      verdict='检测失败';reason=failure;
    } else if(!networks.conflict&&(infrastructure||flags.hosting===true||flags.mobile===true)) {
      verdict='否';reason=infrastructure?'路由归属云服务或公共基础设施。':flags.hosting?'来源标注为数据中心。':'来源标注为移动网络。';
    } else if(networks.conflict)reason='各来源报告的 ASN 不一致。';
    else if(geo.conflict)reason='各来源报告的国家或地区不一致。';
    else if(hits.length)reason='检出'+hits.join('、')+'标记，无法由出口推断底层接入类型。';
    else if(!isp)reason='网络归属未匹配已收录的接入运营商。';
    else if(!reg.org)reason='缺少登记机构名称。';
    else if(businessReg)reason='登记机构名称含托管、机构或租赁特征。';
    else if(!residential)reason=ptr?.status==='empty'?'反向 DNS 没有该地址的记录。':
      ptr?.status==='ok'&&ptr?.data?.ptr?'反向域名未匹配住宅宽带特征。':'没有取得可核对的反向域名。';
    else if(count!==4||flags.mobile!==false||!Number.isFinite(risk))reason='IPQuery 风险分或网络标记不完整。';
    else if(risk>25)reason='IPQuery 风险分超过住宅判定上限 25 分。';
    else if(geo.n<2||networks.n<2)reason='定位和 ASN 各需至少两个来源交叉核对。';
    else if(score<75)reason='纯度分低于住宅判定所需的 75 分。';
    else {
      verdict='是';reason='运营商、宽带反解和多源记录相互印证，较符合固定住宅宽带特征。';
    }
    return {score,total,deductions,missing,partial:usable&&missing.length>0,verdict,reason};
  }
  const supplemental={neighbors:'邻居采样',shodan:'端口暴露',dnsbl:'邮件黑名单'};
  function completeness(rows,extra) {
    const sources=rows.map(r=>[r.name,r.status]);
    if(extra)for(const [id,name] of Object.entries(supplemental))sources.push([name,extra[id]?.status]);
    const na=sources.filter(([,s])=>s==='na').map(([name])=>name);
    const missing=sources.filter(([,s])=>!['ok','empty','na'].includes(s)).map(([name])=>name);
    const y=sources.length-na.length;
    return {x:y-missing.length,y,missing,na};
  }
  function analyze(rows,extra) {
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
    let network,explain;
    if (!good.length) {
      network='检测失败'; explain='没有来源返回有效记录。请核对网络连接或稍后重试。';
    } else if (good.length===1) {
      network='仅单一来源'; explain='只有一个有效来源，无法交叉核对网络类型。';
    } else if (networks.conflict) {
      network='ASN 冲突'; explain='各来源返回的 ASN 不一致。'+(get('ripe').asn?'上方展示 RIPEstat 的路由公告。':'请对照下方各来源明细。');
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
    } else if (asn) {
      network='已识别 ASN'; explain='已取得 '+as(asn)+'，现有记录未匹配已收录的网络类型。';
    } else {
      network='缺少 ASN'; explain='来源未提供 ASN，无法核对网络归属。';
    }
    const notices=[];
    if (places.conflict) notices.push('定位库对国家或地区的记录有分歧，可能与数据更新或分布式服务有关。');
    if (hits.length&&!(network==='托管网络特征'&&hits.length===1&&f.hosting)) notices.push('IPQuery 标注了'+hits.join('、')+'。');
    if (risk>0&&!hits.length) notices.push('IPQuery 风险分为 '+risk+'/100，风险分与单项标记分别展示。');
    if (count<4) notices.push(count?'部分风险字段缺失。':'风险标记未知。');
    if (errors) notices.push(errors+' 个来源未能完成查询。');
    const tone=!good.length?'bad':conflict||hits.length||good.length<2||errors||count<4?'alert':'accent';
    const rating=purity(rows,{sample:extra?.neighbors,asn,isp,org,geo:places,areaNames,networks,flags:f,risk,hits,count,residential,reg:get('rdap'),ptr:rows.find(r=>r.kind==='ptr')});
    rating.completeness=completeness(rows,extra);
    // A label for the existing score, independent of the residential inference.
    rating.excellent=rating.score>=85&&!rating.partial&&!conflict&&rating.verdict!=='否'&&
      !hits.length&&risk!=null&&risk<=25&&extra?.dnsbl?.status!=='pending'&&!extra?.dnsbl?.hits?.length;
    if (network==='住宅宽带特征'&&rating.verdict!=='是') {
      network='运营商网络';explain=rating.reason;
    }
    return {place,area,signals,rating,asn:as(asn)||'暂无 ASN',org,network,flags,flagLabel,risk,count,hits,conflict,
      summary:explain+notices.join(''),
      tone,received:good.length,errors,geo:places,asCompare:networks};
  }
  function plain(report) {
    const a=analyze(report.rows,report.extra);
    const {x,y,missing,na}=a.rating.completeness;
    return [
      (report.demo?'离线示例 · ':'')+report.ip+'  IPv'+report.version+'  '+report.time,
      'IP 纯度 '+(a.rating.score==null?'不评分':(a.rating.partial?'暂计 ':'')+a.rating.score+'/100')+(a.rating.excellent?' · 优秀':'')+'　住宅 IP（推断） '+a.rating.verdict+'　'+a.rating.reason,
      ...a.rating.deductions.map(d=>(a.rating.score==null?'参考项　':'-'+d.points+' 分　')+d.reason+'　'+d.source),
      ...(a.rating.score!=null&&!a.rating.deductions.length?['未发现可核实的扣分项']:[]),
      ...(a.rating.missing.length?['缺失信息未计分　'+a.rating.missing.join('、')]:[]),
      join(a.place,a.area,a.asn,a.org,a.network),
      '有效来源 '+a.received+'/'+report.rows.length+'　'+a.summary,
      '住宅特征比对　'+a.signals.map(s=>s.label+' '+s.text).join('　'),
      'IPQuery 风险分 '+(a.risk==null?'未知':a.risk+'/100'),
      a.flags.map(x=>x.name+' '+(x.value===true?'是':x.value===false?'否':'未知')).join('　'),
      ...report.rows.map(row=>join(row.name,status[row.status],...evidence(row),row.fallback)),
      '数据完整度　'+x+' / '+y+' 项完整响应'+(missing.length?'　未核实 '+missing.join('、'):'')+(na.length?'　不适用 '+na.join('、'):''),
      ...(report.extra?Object.entries(supplemental).map(([k,n])=>{
        const row=report.extra[k];
        return join(n,row?.text||'未核实',row?.items?.map(v=>v.name+' '+v.reason).join('、'),row?.ms!=null?row.ms+' ms':'');
      }):['补充检测未执行']),
      '仅供网络诊断参考，公开记录不能证明真实住址或安全性。'
    ].join('\n');
  }
  globalThis.IPReport=Object.freeze({analyze,evidence,plain,status,residentialName:v=>consumerPTR.test(v)});
})();
