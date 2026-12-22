(() => {
  'use strict';
  function review(data,jobs) {
    const checks=[...(data.env?.checks||[])];
    const add=(label,ok,detail,pending)=>checks.push({
      label,status:pending?'pending':ok==null?'unknown':ok?'pass':'diff',
      detail:pending?'正在收集样本…':detail
    });
    const geo=data.geo;
    const routing=jobs?.has('route')&&data.r.length<4;
    const locating=jobs?.has('route')&&!geo;
    const compare=(message,valid,fail)=>valid.includes(message)?true:fail.includes(message)?false:null;
    const summary=IPChecks.routeSummary(data.r)[0];
    add('同协议多源出口',compare(summary,['可比的同协议出口一致'],['同一协议出现不同出口']),
      data.r.length?summary:'需要进行网络检测',routing);
    add('出口与本机时区',compare(geo?.clock,['时区相符','季度时差一致'],['时区偏移不同']),
      geo?.clock||'未检测出口时区',locating);
    add('出口与首选语言',compare(geo?.locale,['地区标签相符'],['地区标签不同']),
      geo?.locale||'未检测出口地区',locating);
    const stun=data.rtc&&IPChecks.compareSTUN(data.rtc,data.r);
    add('WebRTC 与 HTTP 出口',stun?.[1]==='ok'?true:stun?.[1]==='alert'?false:null,stun?.[0]||'暂无 STUN 检测结果',jobs?.has('rtc')||routing&&data.rtc?.ips?.length);
    for(const id of ['webgl','canvas']){
      const ok=data.gpu?.stable?.[id];
      add((id==='webgl'?'WebGL':'Canvas')+' 稳定性',ok,ok===true?'三次渲染相符':ok===false?'三次渲染有差异':data.gpu?'无法取得完整样本':'暂无渲染样本',jobs?.has('gpu'));
    }
    const match=checks.filter(c=>c.status==='pass').length;
    const diff=checks.filter(c=>c.status==='diff').length;
    const count=match+diff;
    return {checks,match,diff,count,unknown:checks.length-count,score:count>=3?Math.round(match/count*100):null};
  }
  async function repeat(signal) {
    const runs=[];
    for(let i=0;i<3;i++){
      if(signal.aborted)throw new DOMException('已取消','AbortError');
      runs.push(await IPDevice.fingerprint({signal}));
      if(signal.aborted)throw new DOMException('已取消','AbortError');
    }
    const stable={};
    for(const id of ['webgl','canvas']){
      const samples=runs.map(r=>r[id]);
      stable[id]=samples.every(s=>/^[a-f0-9]{64}$/.test(s))?new Set(samples).size===1:null;
    }
    return {...runs[0],stable};
  }
  globalThis.IPConsistency=Object.freeze({review,repeat});
})();
