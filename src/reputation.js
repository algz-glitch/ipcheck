(() => {
  'use strict';
  // DNS observations never require a connection to the IP.
  const lists = [
    { name:'Spamhaus ZEN', zone:'zen.spamhaus.org', accepted:[2,3,4,5,6,7,9,10,11] },
    { name:'Barracuda', zone:'b.barracudacentral.org', accepted:[2] },
    { name:'SpamCop', zone:'bl.spamcop.net', accepted:[2] }
  ];
  const abort = () => new DOMException('已停止补充检测','AbortError');
  function check(signal){if(signal?.aborted)throw abort()}
  const rated = async (signal,fn) => {
    const start=performance.now();
    let out;
    try {out=await fn()}
    catch {check(signal);out={status:'error',text:'本次未取得数据，请稍后重试。'}}
    check(signal);
    return {...out,ms:Math.round(performance.now()-start)};
  };
  async function json(url,signal){
    check(signal);
    const local=new AbortController();
    const cancel=()=>local.abort();
    signal?.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,4500);
    try {
      const res=await fetch(url,{credentials:'omit',signal:local.signal,cache:'no-store',
        redirect:'error',referrerPolicy:'no-referrer',headers:{Accept:'application/json'}});
      if(res.status!==200)return {code:res.status};
      if(+res.headers.get('content-length')>65536)return {};
      const body=await res.json();
      if(!body||typeof body!=='object'||Array.isArray(body)||local.signal.aborted)return {};
      return {body};
    } catch {check(signal);return {}}
    finally {clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
  }
  const normal=name=>typeof name==='string'?name.toLowerCase().replace(/\.$/,''):'';
  async function dns(host,type,signal){
    const {body,code}=await json('https://dns.google/resolve?name='+encodeURIComponent(host)+'&type='+type,signal);
    const question=body?.Question?.[0],kind=type==='PTR'?12:1;
    if(code===429||code===403||body?.Status===5)return {blocked:true};
    if(!body||body.TC||![0,3].includes(body.Status)||normal(question?.name)!==host||question.type!==kind)return {};
    const answers=body.Answer??[];
    if(!Array.isArray(answers))return {};
    const matches=answers.filter(a=>a?.type===kind&&normal(a.name)===host&&typeof a.data==='string'&&a.data);
    if((answers.length&&!matches.length)||(body.Status===3&&answers.length))return {};
    const data=matches.map(a=>a.data);
    if(data.some(a=>/^127\.255\.255\./.test(a)))return {blocked:true};
    if(!data.length && (!Array.isArray(body.Authority)||!body.Authority.some(a=>a?.type===6)))return {};
    return {data,negative:!data.length};
  }

  async function neighborhood(ip,signal){
    const base=ip.split('.').slice(0,3).join('.');
    // Only five fixed positions. Retain no sampled names or addresses.
    const positions=[1,25,100,200,254].filter(n=>base+'.'+n!==ip&&IPAddress.parse(base+'.'+n)?.public);
    if(positions.length<4)return {status:'na',text:'该地址段缺少足够的公网样本。'};
    let completed=0,resi=0,ptr=0;
    const deadline=performance.now()+9000;
    for(const n of positions){
      if(performance.now()>=deadline)break;
      const host=(base+'.'+n).split('.').reverse().join('.')+'.in-addr.arpa';
      const reply=await dns(host,'PTR',signal);
      if(reply.blocked)break;
      if(!reply.data)continue;
      completed++;
      if(reply.data.length)ptr++;
      if(reply.data.some(name=>IPReport.residentialName(name)))resi++;
    }
    const total=positions.length;
    const status=completed===total?'ok':completed?'partial':'error';
    const evidence='同 /24 完成 '+completed+' / '+total+' 项，'+ptr+' 项有反解，'+resi+' 项含住宅宽带特征。';
    return {status,total,completed,resi,ptr,text:evidence+(status==='ok'?'抽样不能确认实际用途。':'样本不完整，未扣分。')};
  }

  async function reputation(ip,signal){
    const listResults=[],deadline=performance.now()+9000;
    for(const list of lists){
      const ask=prefix=>performance.now()>=deadline?{}:dns(prefix+'.'+list.zone,'A',signal);
      const valid=v=>list.accepted.some(n=>v==='127.0.0.'+n);
      // Validate both directions first. A blocked, parked or wildcard zone is unknown.
      const test=await ask('2.0.0.127');
      let status='unknown',reason='对照记录不可用';
      if(test.blocked){reason='解析受限'}
      else if(test.data?.length&&test.data.every(valid)){
        const absent=await ask('1.0.0.127');
        if(absent.negative){
          const target=await ask(ip.split('.').reverse().join('.'));
          if(target.blocked)reason='解析受限';
          else if(target.negative){status='clear';reason='未列入'}
          else if(target.data?.length&&target.data.every(valid)){
            status='listed';
            reason=list.name==='Spamhaus ZEN'&&target.data.every(v=>/^127\.0\.0\.1[01]$/.test(v))?'策略名单':'已列入';
          }else reason='响应不可判定';
        }else reason=absent.blocked?'解析受限':'对照结果异常';
      }
      listResults.push({name:list.name,status,reason});
    }
    const hits=listResults.filter(v=>v.status==='listed').map(v=>v.name);
    const n=listResults.filter(v=>v.status!=='unknown').length;
    return {hits,items:listResults,status:n===lists.length?'ok':n?'partial':'error',
      text:'已核实 '+n+' / '+lists.length+' 个名单。'+(hits.length?'命中 '+hits.join('、')+'。':n?'可核实项中未见列入。':'暂时无法判断。')};
  }

  // Only a fresh first-party egress observation can be checked. Discard raw results.
  async function ownHistory(ip,signal){
    const provider=ip.includes(':')?'api6':'api';
    const observed=await json('https://'+provider+'.ipify.org?format=json',signal);
    if(IPAddress.parse(observed.body?.ip)?.ip!==ip)return {status:'error',text:'无法确认本机仍使用这一出口，未查询历史库。'};
    const {body,code}=await json('https://internetdb.shodan.io/'+ip,signal);
    if(code===404)return {status:'empty',text:'历史库无记录，无法据此确认端口关闭。'};
    if(!body||IPAddress.parse(body.ip)?.ip!==ip||!Array.isArray(body.ports)||
      !body.ports.every(p=>Number.isInteger(p)&&p>=1&&p<=65535))
      return {status:'error',text:code===429?'历史库查询受限。':'本次未取得可核实的历史记录。'};
    const count=new Set(body.ports).size;
    return {status:'ok',count,text:'本机出口曾记录 '+count+' 个对外端口。历史快照可能过期，也可能属于共享网关。'};
  }

  async function inspect(report,{signal,onRow}={}){
    check(signal);
    const item=IPAddress.parse(report?.ip);
    if(!item?.public||item.ip!==report.ip||report.demo)throw new Error('仅支持有效公网地址。');
    const ipv4=item.version===4;
    const jobs=[
      ipv4?rated(signal,()=>neighborhood(item.ip,signal)):{status:'na',text:'仅适用于 IPv4 /24 网段。'},
      ipv4?rated(signal,()=>reputation(item.ip,signal)):{status:'na',text:'本页只校验 IPv4 邮件名单。'},
      report.localEgress===true?rated(signal,()=>ownHistory(item.ip,signal)):{status:'na',text:'仅在本机出口报告中核验历史暴露。'}
    ];
    const names=['neighbors','dnsbl','shodan'];
    const [neighbors,dnsbl,shodan]=await Promise.all(jobs.map(async (job,index)=>{
      const row=await job;
      check(signal);
      onRow?.(names[index],row);
      return row;
    }));
    check(signal);
    return {neighbors,dnsbl,shodan};
  }
  globalThis.IPReputation=Object.freeze({inspect});
})();
