// A local evidence index. No third-party score or device data enters this model.
(() => {
  'use strict';
  const indicators=[['tor','Tor',20],['proxy','代理',12],['vpn','VPN',6]];
  const lists=['Spamhaus ZEN','Barracuda','SpamCop'];
  function network(rows) {
    const sources=rows.filter(r=>r.status==='ok'&&r.kind==='geo');
    const hits=[],missing=[];
    let points=0;
    for (const [key,name,weight] of indicators) {
      const values=new Set(sources.flatMap(({data})=>[data?.flags?.[key],data?.privacy?.[key]])
        .filter(value=>typeof value==='boolean'));
      if(values.size!==1)missing.push(name+(values.size?'有分歧':'未知'));
      else if(values.has(true)){
        points=Math.max(weight,points);
        hits.push(name);
      }
    }
    return {label:'代理特征',points,checked:indicators.length-missing.length,
      text:[hits.join('、'),...missing].filter(Boolean).join('，')||'未见标记'};
  }
  function mail(row) {
    const items=['ok','partial'].includes(row?.status)&&Array.isArray(row.items)?row.items:[];
    const hits=[],policies=[],unavailable=[];
    let verified=0;
    for(const name of lists){
      const item=items.find(i=>i.name===name);
      if(item?.status==='listed'&&item.reason==='已列入')hits.push(name);
      else if(item?.status==='listed'&&item.reason==='策略名单')policies.push(name);
      else if(item?.status!=='clear'){unavailable.push(name);continue}
      verified++;
    }
    const text=[hits.join('、'),policies.length?'策略名单不计分':'',
      verified<3?unavailable.join('、')+' 未核实':''].filter(Boolean).join('，');
    return {label:'邮件信誉',points:hits.length>=2?25:hits.length?12:0,
      checked:verified,
      text:row?.status==='pending'?'检测中':!verified?'查询失败':text||'未见列入'};
  }
  function evaluate(report) {
    const v4=report.version===4;
    const state=v4?report.ipsum:'na';
    const pending=v4&&(state==='pending'||report.extra?.dnsbl?.status==='pending');
    const abuse={label:'IPsum',checked:Number(state==='hit'||state==='clear'),points:state==='hit'?55:0,
      text:state==='hit'?'命中至少 3 份名单':state==='clear'?'未命中':state==='pending'?'比对中':'查询失败'};
    const factors=v4?[abuse,mail(report.extra?.dnsbl),network(report.rows)]:[network(report.rows)];
    const checked=factors.reduce((n,f)=>n+f.checked,0);
    const total=v4?7:3;
    const complete=v4&&checked===total;
    const score=report.demo||pending||!checked?null:factors.reduce((n,f)=>n+f.points,0);
    const level=report.demo?'示例不评分':pending?'检测中':score===null?'检测失败':
      score>=55?'高风险':score>=30?'中风险':score>=10?'需留意':
      complete?'低风险':score?'命中 VPN':'未见命中';
    const tone=score===null?'muted':score>=55?'high':score>=10?'alert':complete?'low':'partial';
    const value=score===null?'':score+' / 100';
    const detail=report.demo?'示例地址不参与名单比对。':
      (v4?'':'IPv6 仅核对代理特征。')+'已核实 '+checked+'/'+total+' 项。'+
      factors.map(f=>f.label+' '+f.text+(f.points?' +'+f.points:'')).join(' · ')+
      (pending||complete?'。':!checked?'。未取得可用结果。':'。仅按已核实项计分，缺失项不能排除风险。');
    return {score,level,value,tone,detail,factors,checked,total,complete,summary:[value,level].filter(Boolean).join(' · ')};
  }
  globalThis.IPFraud=Object.freeze({evaluate});
})();
