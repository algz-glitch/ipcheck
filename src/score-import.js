// Offline only. Imported scores are user-supplied observations, never API credentials.
(() => {
  'use strict';
  const invalid = () => { throw Error('请只粘贴所选来源的一份成功查询结果，保留完整的欺诈分字段。'); };
  const sensitive = () => { throw Error('内容可能含有密钥或登录凭据，请只粘贴不含密钥的查询结果。'); };
  const mismatch = () => { throw Error('结果地址无效或与当前 IP 不一致，请核对查询目标。'); };
  const scoreError = () => { throw Error('欺诈分须为 0 至 100 的整数，请勿粘贴评级区间。'); };
  const normalize = k => k.toLowerCase().replace(/[\s_-]/g, '');
  const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const number = value => {
    if (typeof value === 'string' && /^(?:0|[1-9]\d?|100)$/.test(value.trim())) return Number(value);
    if (!Number.isInteger(value) || value < 0 || value > 100) scoreError();
    return value;
  };
  const level = value => typeof value === 'string' && /^(?:low|medium|high|very high|suspicious|risky|fraudulent)(?: risk)?$/i.test(value.trim())
    ? value.trim().toLowerCase().replace(/ risk$/, '') : '';
  const indicators = {
    proxy:'proxy', vpn:'vpn', tor:'tor', activevpn:'active_vpn', activetor:'active_tor',
    publicproxy:'public_proxy', webproxy:'web_proxy', residentialproxy:'residential_proxy',
    resproxy:'residential_proxy', datacenter:'datacenter', server:'server', crawler:'is_crawler',
    botstatus:'bot_status', frequentabuser:'frequent_abuser', highriskattacks:'high_risk_attacks',
    recentabuse:'recent_abuse', blacklistedexternal:'is_blacklisted_external',
    mobile:'mobile', anonymizingvpn:'vpn', anonymousvpn:'vpn', torexitnode:'tor', searchenginerobot:'is_crawler'
  };
  function checkSecrets(raw) {
    if (/(?:\b(?:api[-_ ]?key|access[-_ ]?token|authorization|password|secret|api[-_ ]?token|token|key|cookie|x-key)\b["']?\s*[:：=]|\bbearer\s+\S+|\/api\/(?:json|xml)\/ip\/|-----BEGIN [^-]*PRIVATE KEY|密钥\s*[:：=])/i.test(raw)) sensitive();
  }
  function decode(raw, scam) {
    // The public Scamalytics page abbreviates the object with a final ", ...".
    const text = scam ? raw.replace(/,\s*(?:\.\.\.|…)\s*}$/, '}') : raw;
    let obj;
    try { obj = JSON.parse(text); } catch { invalid(); }
    if (!record(obj)) invalid();
    // JSON.parse otherwise discards earlier duplicates (including escaped IP keys).
    const stack=[];
    for (const [token, name] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:|"(?:[^"\\]|\\.)*"|[{}[\]]/g)) {
      if (name) {
        const key=JSON.parse(name);
        const keys=stack.at(-1);
        if (keys.has(key)) invalid();
        keys.add(key);
      }
      else if (token==='{' || token==='[') {
        if (stack.length>=16) invalid();
        stack.push(new Set());
      } else if (token==='}' || token===']') stack.pop();
    }
    return obj;
  }
  function parse(provider, raw, target, confirmed=false) {
    if (!['ipqs','scamalytics'].includes(provider)) invalid();
    const scam=provider==='scamalytics';
    const address=IPAddress.parse(target);
    if (!address?.public) mismatch();
    if (typeof raw!=='string' || raw.length>65536 || !raw.trim()) invalid();
    const ip=address.ip;
    let bound=false, score, risk='';
    const signals={};
    const bind=value=>{
      if (IPAddress.parse(value)?.ip!==ip) mismatch();
      bound=true;
    };
    const setScore=value=>{
      const n=number(value);
      if (score!==undefined && score!==n) invalid();
      score=n;
    };
    const setRisk=value=>{
      const next=level(value);
      if (next && risk && next!==risk) invalid();
      if (next) risk=next;
    };
    const signal=(key, value)=>{
      const id=normalize(key).replace(/^is/,'');
      if (!Object.hasOwn(indicators,id)) return;
      const name=indicators[id];
      if (typeof value!=='boolean' || (name==='mobile'&&!value)) return;
      if (name in signals && signals[name]!==value) invalid();
      signals[name]=value;
    };
    function inspectObject(obj, main, root) {
      for (const [field,value] of Object.entries(obj)) {
        const key=normalize(field);
        if (/^(?:(?:api|access|private|secret|auth|client|user|x)?(?:key|token|secret)|authorization|cookie|password|credentials)$/.test(key)) sensitive();
        if (typeof value==='string') checkSecrets(value);
        if (/^(?:ip(?:v?[46])?(?:address)?|(?:query|user|target|client|request|lookup|source)ip(?:address)?|query|target|address|lookupaddress)$/.test(key)) bind(value);
        if (typeof value==='string' && key.endsWith('url')) {
          const link=/^https:\/\/(?:www\.)?(?:scamalytics\.com\/ip|ipqualityscore\.com\/ip-fraud-score-risk-checker\/lookup)\/([^/?#]+)\/?(?:[?#].*)?$/i.exec(value);
          if (link) bind(unescapeAddress(link[1]));
          else if (key==='scamalyticsurl') mismatch();
        }
        if (['score','fraudscore','scamalyticsscore'].includes(key) &&
          (obj!==main || !['score','fraud_score','scamalytics_score'].includes(field))) invalid();
        if ((obj===root||obj===main) && (
          (key==='success' && value!==true) ||
          (key==='status' && !['ok','success'].includes(value)) ||
          (['error','errormessage','errorcode'].includes(key) && ![false,null,'',0].includes(value)) ||
          (key==='errors' && !(Array.isArray(value)&&!value.length)) ||
          (key==='mode' && value!=='live') ||
          (key==='message' && (typeof value!=='string' || /error|fail|invalid|unauthori[sz]ed|exceeded|limited|denied|not found/i.test(value)))
        )) invalid();
        if (Array.isArray(value)) {
          if (value.some(item=>item && typeof item==='object')) invalid();
        } else if (record(value)) inspectObject(value,main,root);
      }
    }
    function json(raw) {
      const root=decode(raw,scam);
      const data=scam && Object.hasOwn(root,'scamalytics')?root.scamalytics:root;
      if (!record(data)) invalid();
      inspectObject(root,data,root);
      if (!scam && ('score' in data || 'scamalytics' in data || 'scamalytics_score' in data)) invalid();
      if (scam && ('fraud_score' in data || ('score' in data && 'scamalytics_score' in data))) invalid();
      const field=scam?('scamalytics_score' in data?'scamalytics_score':'score'):'fraud_score';
      if (!Object.hasOwn(data,field)) invalid();
      setScore(data[field]);
      setRisk(scam?data.scamalytics_risk??data.risk:data.risk_level);
      for (const [key,v] of Object.entries(data)) signal(key,v);
      if (scam) for (const obj of [data.proxies,data.scamalytics_proxy]) {
        if (!record(obj)) continue;
        for (const [key,value] of Object.entries(obj)) {
          signal(key, value==='Yes'?true:value==='No'?false:value);
        }
      }
    }
    function unescapeAddress(value) {
      try { return decodeURIComponent(value); } catch { mismatch(); }
    }
    function text(raw) {
      if (/^[ \t]*(?:error|failure|unauthorized|invalid request|access denied|status\s*[:=]\s*(?:error|fail(?:ure|ed)?)|success\s*[:=]\s*false)\b/im.test(raw)) invalid();
      if (scam?/\b(?:IPQS|IPQualityScore)\b/i.test(raw):/\bScamalytics\b/i.test(raw)) invalid();
      const lines=raw.replace(/%3a/ig,':').split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean);
      let labels=0, sentences=0;
      for (let i=0;i<lines.length;i++) {
        let line=lines[i];
        // A wrong second IP always invalidates the whole paste, even after confirmation.
        for (const [token] of line.matchAll(/[a-f\d:.]{2,}/ig)) {
          const candidate=token.replace(/^\.+|\.+$/g,'').replace(/^:(?!:)|(?<!:):$/g,'');
          if (IPAddress.parse(candidate)) bind(candidate);
        }
        const combined=/^(?:(?:IP(?:v[46])?(?: address| 地址)?|查询地址)\s*[:：=|]?\s*)?([0-9a-f:.]+)[\s,;|]+((?:IP )?fraud score\b.*)$/i.exec(line);
        if (combined) { bind(combined[1]); line=combined[2]; }
        const label=/^(?:IP(?:v[46])?(?: address| 地址)?|查询地址)\s*[:：=|]\s*(.*)$/i.exec(line);
        if (label) bind(label[1]||lines[i+1]);
        const result=/^(?:(?:IPQS|IPQualityScore|Scamalytics)\s+)?(?:IP\s+)?(?:fraud[ _]score|欺诈(?:分数?|值))(?:\s*[：:=|]\s*|\s+)(\d{1,3})(?:\s*(?:\/|out of)\s*100)?$/i;
        const match=result.exec(line)||(/^(?:IP\s+)?Fraud Score[:：]?$/i.test(line)&&result.exec(line+' '+lines[i+1]));
        if (match) {
          if (++labels>1) invalid();
          setScore(match[1]);
        }
        if (!scam) {
          const result=/\bIPQS fraud scoring algorithms have rated this IP address as (low|medium|high|very high) risk, scoring (\d{1,3}) out of 100(?:[.!\s]|$)/ig;
          for (const m of line.matchAll(result)) {
            if (++sentences>1) invalid();
            setScore(m[2]);setRisk(m[1]);
          }
        }
        const rating=/^(?:Risk(?: Level)?\s*[:：|]\s*)?(low|medium|high|very high) risk(?:\s+-\s+.*)?$/i.exec(line);
        if (rating) setRisk(rating[1]);
        const mark=/^([a-z _-]{2,30})(?:\s*[:：|]\s*|\s+)(yes|no|true|false)$/i.exec(line);
        if (mark) signal(mark[1],/^(yes|true)$/i.test(mark[2]));
      }
    }
    raw=raw.trim();
    checkSecrets(raw);
    if (raw.startsWith('{')||raw.startsWith('[')) json(raw);
    else {
      const start=raw.indexOf('{'),end=raw.lastIndexOf('}');
      if (start!==-1 || end!==-1) {
        if (!scam || start<0 || end<=start || !/IP Fraud Risk API|Fraud Score\s*:/i.test(raw.slice(0,start))) invalid();
        json(raw.slice(start,end+1));
        raw=raw.slice(0,start)+'\n'+raw.slice(end+1);
      }
      text(raw);
    }
    if (score===undefined) invalid();
    if (!bound && confirmed!==true) {
      const e=Error('结果未包含查询地址，请确认它对应当前 IP。');
      e.code='CONFIRM_IP';
      throw e;
    }
    return {provider,ip,score,bound,risk,signals};
  }
  globalThis.IPScoreImport=Object.freeze({parse});
})();
