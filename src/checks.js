(() => {
  'use strict';
  // Country codes normalized from the official pages linked below.
  // A policy lookup says nothing about a user's account or playback rights.
  const services = [
    ['ChatGPT','AI','https://chatgpt.com/','https://help.openai.com/en/articles/7947663-chatgpt-supported-countries','AD AE AF AG AL AM AO AR AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BR BS BT BW BZ CA CD CF CG CH CI CL CM CO CR CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GF GH GL GM GN GP GQ GR GT GW GY HN HR HT HU ID IE IL IN IQ IS IT JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MQ MR MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PM PS PT PW PY QA RE RO RS RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SZ TD TF TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VN VU WF WS YE YT ZA ZM ZW'],
    ['Claude','AI','https://claude.ai/','https://www.anthropic.com/legal/supported-regions','AD AE AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BZ CA CD CF CG CH CI CL CM CO CR CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY HN HR HT HU ID IE IL IN IQ IS IT JM JO JP KE KG KH KI KM KN KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MN MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA RO RS RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VN VU WS ZA ZM ZW'],
    ['Gemini','AI','https://gemini.google.com/','https://support.google.com/gemini/answer/13575153?hl=en','AD AE AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IS IT JE JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'],
    ['Netflix','流媒体','https://www.netflix.com/','https://help.netflix.com/en/node/14164','CN KP RU SY'],
    ['YouTube Premium','流媒体','https://www.youtube.com/premium','https://support.google.com/youtube/answer/6307365?hl=en','AE AR AS AT AU AW AZ BA BD BE BG BH BM BO BR BY CA CH CL CO CR CY CZ DE DK DO DZ EC EE EG ES FI FR GB GE GF GH GP GR GT GU HK HN HR HU ID IE IL IN IQ IS IT JM JO JP KE KH KR KW KY KZ LA LB LI LK LT LU LV LY MA MK MP MT MX MY NG NI NL NO NP NZ OM PA PE PF PG PH PK PL PR PT PY QA RE RO RS SA SE SG SI SK SN SV TC TH TN TR TW TZ UA UG US UY VE VI VN YE ZA ZW'],
    ['Spotify','流媒体','https://open.spotify.com/','https://support.spotify.com/us/article/where-spotify-is-available/','AD AE AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CG CH CI CK CL CM CO CR CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU IC ID IE IL IM IN IQ IS IT JE JM JO JP KE KG KH KI KM KN KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RW SA SB SC SE SG SH SI SJ SK SL SM SN SR ST SV SX SZ TA TC TD TG TH TJ TK TL TN TO TR TT TV TW TZ UA UG UM US UY UZ VC VE VG VI VN VU WF WS XK YT ZA ZM ZW']
  ].map(([name,group,url,help,codes])=>({name,group,url,help,codes:new Set(codes.split(' '))}));
  const regions=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames(['en'],{type:'region',fallback:'none'}):null;
  function availability(s,cc) {
    if(!cc||!/^[A-Z]{2}$/.test(cc)||['ZZ','XX','EU','UN','AQ','EZ','QO'].includes(cc)||(regions&&!regions.of(cc)))return ['地区未知',''];
    if(s.name==='Gemini'&&cc==='CN')return ['仅 Workspace','alert'];
    if(s.name==='YouTube Premium'&&cc==='RU')return ['暂停供应','alert'];
    if(s.name==='YouTube Premium'&&cc==='KR')return ['仅付费会员','alert'];
    if(['ChatGPT','Claude','Netflix'].includes(s.name)&&cc==='UA')return ['部分地区除外','alert'];
    if(s.name==='Netflix')return s.codes.has(cc)?['地区受限','alert']:['未列为受限','accent'];
    return s.codes.has(cc)?['列为支持','ok']:['未列为支持','alert'];
  }
  async function reach(s,signal) {
    if(signal.aborted)throw new DOMException('已取消','AbortError');
    const ac=new AbortController(),stop=()=>ac.abort();
    signal.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(stop,6000);
    try {
      const r=await fetch(s.url,{method:'HEAD',mode:'no-cors',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:ac.signal});
      if(r.type==='opaque')return '收到响应';
      return r.ok?'页面可达':'HTTP '+r.status;
    } catch(e) {
      if(signal.aborted)throw e;
      return ac.signal.aborted?'请求超时':'未能连接';
    } finally {
      signal.removeEventListener('abort',stop);clearTimeout(timer);
    }
  }
  function routeSummary(rows) {
    const seen=rows.filter(r=>r.status==='ok'&&r.ip);
    const groups=[4,6].map(version=>seen.filter(r=>r.version===version));
    if(!seen.length)return ['没有取得公网地址','alert'];
    if(groups.some(g=>new Set(g.map(r=>r.ip)).size>1))return ['同一协议出现不同出口','alert'];
    if(groups.some(g=>g.length>=2&&new Set(g.map(r=>r.id.replace(/^ipify.*/,'ipify'))).size>=2))
      return ['可比的同协议出口一致','ok'];
    return ['独立来源不足，暂不能对比',''];
  }
  function compareSTUN(stun,rows){
    if(!stun.ips.length)return ['未取得公网候选，无法判断',''];
    let unknown=false;
    for(const ip of stun.ips){
      const version=IPAddress.parse(ip)?.version;
      const peers=rows.filter(r=>r.status==='ok'&&r.version===version);
      if(!peers.length){unknown=true;continue}
      if(!peers.some(r=>r.ip===ip))return ['发现不同的公网地址，可能有泄漏或分流','alert'];
    }
    if(unknown)return ['缺少同协议的 HTTP 出口，无法完整对比',''];
    return ['已返回的公网候选与已知出口相符','ok'];
  }
  function offsets(z,year) {
    const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:z,hour12:false,hour:'2-digit',minute:'2-digit',day:'2-digit'});
    return [0,3,6,9].map(m=>fmt.format(new Date(Date.UTC(year,m,15,12)))).join('|');
  }
  function environment(rows,tz,language) {
    const known=rows.filter(r=>r.kind==='geo'&&r.status==='ok'&&r.data);
    const countries=known.map(r=>r.data.country).filter(Boolean);
    const zones=[...new Set(known.map(r=>r.data.timezone).filter(Boolean))];
    const country=countries.length>=2&&new Set(countries).size===1?countries[0]:'';
    let tag='',clock='没有可用时区',locale='语言未指定地区';
    try {tag=new Intl.Locale(language).region||''} catch{}
    if(tag)locale=country?(tag===country?'地区标签相符':'地区标签不同'):'定位证据不足';
    if(tz&&zones.length) {
      try{
        const y=new Date().getFullYear();
        const clocks=zones.map(z=>offsets(z,y));
        if(new Set(clocks).size>1)clock='时区来源有分歧';
        else if(zones.includes(tz))clock='时区相符';
        else clock=clocks[0]===offsets(tz,y)?'季度时差一致':'时区偏移不同';
      }catch{clock='时区无法比较'}
    }
    return {country,zones,clock,locale,tag,countries:[...new Set(countries)]};
  }
  globalThis.IPChecks=Object.freeze({services,availability,reach,routeSummary,compareSTUN,environment});
})();
