import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/address.js';
import '../src/score-import.js';

const { parse }=IPScoreImport;
const ip='1.1.1.1', v6='2606:4700:4700::1111';
const ipqs=(raw,confirmed=false)=>parse('ipqs',raw,ip,confirmed);
const scam=(raw,confirmed=false)=>parse('scamalytics',raw,ip,confirmed);
const refused=fn=>assert.throws(fn,e=>e instanceof Error && e.code!=='CONFIRM_IP' &&
  /[\u4e00-\u9fff]/.test(e.message) && !e.message.includes('test-secret') && !e.message.includes(ip));

test('IPQS 无地址只可显式绑定，保留零分与原始布尔标记，仅返回白名单',()=>{
  const raw=JSON.stringify({message:'Success.',success:true,fraud_score:0,request_id:'private-id',
    ISP:'Private ISP',host:'host.example',mobile:false,vpn:false,tor:false,active_vpn:true,active_tor:false,
    proxy:true,bot_status:true,recent_abuse:false,is_crawler:false,notes:'unused',abuse_velocity:'high'});
  for(const value of [undefined,false,1,'true'])assert.throws(()=>ipqs(raw,value),{code:'CONFIRM_IP'});
  assert.deepEqual(ipqs(raw,true),{ip,provider:'ipqs',score:0,bound:false,risk:'',
    signals:{proxy:true,vpn:false,tor:false,active_vpn:true,active_tor:false,bot_status:true,recent_abuse:false,is_crawler:false}});
});
test('IPQS IPv6 归一化、显式地址和 IPv4 映射，字符串不冒充 API 布尔信号',()=>{
  const raw=JSON.stringify({IP:'2606:4700:4700:0000:0:0:0:1111',fraud_score:100,success:true,
    mobile:true,vpn:'true',proxy:1,tor:null,bot_status:'false',risk_level:'Very High Risk'});
  assert.deepEqual(parse('ipqs',raw,v6),{provider:'ipqs',ip:v6,score:100,bound:true,risk:'very high',signals:{mobile:true}});
  assert.equal(ipqs('{"ip_address":"::ffff:1.1.1.1","fraud_score":13}').bound,true);
  assert.equal(parse('ipqs','IPv6: 2606:4700:4700:0:0:0:0:1111\nIP Fraud Score: 73 / 100',v6).score,73);
});
test('Scamalytics 旧版、嵌套版与新版字段，忽略 ISP 评分、未开放字段、企业及其他无关数据',()=>{
  const old={status:'ok',mode:'live',ip,score:'12',risk:'low','ISP Fraud Score':'79',is_blacklisted_external:false,
    url:'https://scamalytics.com/ip/'+ip,proxies:{'Anonymous VPN':'No','Tor Exit Node':'Yes',
      'Public Proxy':'No','Web Proxy':'No','Residential Proxy':'Yes',Server:'Yes','Search Engine Robot':'No'}};
  assert.deepEqual(scam(JSON.stringify(old)),{ip,provider:'scamalytics',score:12,bound:true,risk:'low',
    signals:{vpn:false,tor:true,public_proxy:false,web_proxy:false,residential_proxy:true,
      server:true,is_crawler:false,is_blacklisted_external:false}});
  const data={status:'ok',ip,scamalytics_score:80,scamalytics_risk:'high',scamalytics_isp_score:90,
    scamalytics_proxy:{is_datacenter:true,is_vpn:false,is_resproxy:null,is_google:true},is_blacklisted_external:true};
  for (const item of [data,{scamalytics:data,external_datasources:{other:{is_proxy:true}}}]) {
    assert.deepEqual(scam(JSON.stringify(item)),{ip,provider:'scamalytics',score:80,bound:true,risk:'high',
      signals:{datacenter:true,vpn:false,is_blacklisted_external:true}});
  }
});
test('Scamalytics 官网复制，支持省略号 JSON、明确的标签和同一份查询的汇总数据',()=>{
  for(const dots of ['...','…']) {
    const snippet='{\n "ip":"1.1.1.1", "score":"0", "risk":"low", "is_blacklisted_external":false, '+dots+'\n}';
    assert.equal(scam(snippet).signals.is_blacklisted_external,false);
    const raw=['1.1.1.1 Fraud Risk','Low Risk','← Lowest Risk','Highest Risk →','0','Fraud Score: 0','100',
      'IP Fraud Risk API',snippet,'Anonymizing VPN\tNo','Public Proxy | No','Server Yes','Residential Proxy: No'].join('\n');
    assert.deepEqual(scam(raw),{provider:'scamalytics',ip,score:0,bound:true,risk:'low',
      signals:{is_blacklisted_external:false,vpn:false,public_proxy:false,server:true,residential_proxy:false}});
  }
  assert.equal(scam('IP: 1.1.1.1\nFraud Score\n84\n100').score,84);
  assert.equal(scam('IP Address: 1.1.1.1 | Fraud Score: 84').score,84);
  assert.throws(()=>scam('Fraud Score: 84'),{code:'CONFIRM_IP'});
  assert.deepEqual(scam('Fraud Score: 84',true),{provider:'scamalytics',ip,bound:false,score:84,risk:'',signals:{}});
});
test('IPQS 官网复制，只解析本次评分句式，不读区间、示例数字或地理数据',()=>{
  const raw=['1.1.1.1','0','Risk Summary','Low Risk - Example.','-33.8688','151.2093',
    'This IP address (1.1.1.1) is an example. IPQS fraud scoring algorithms have rated this IP address as low risk, scoring 0 out of 100.',
    'Understanding IP Fraud Score Ranges','IP Fraud Score 0-39: Low Risk','IP Fraud Score 90-100: Fraudulent'].join('\n');
  assert.deepEqual(ipqs(raw),{provider:'ipqs',ip,bound:true,score:0,risk:'low',signals:{}});
  assert.equal(ipqs('IP Address: 1.1.1.1\nIPQS Fraud Score: 99 / 100').score,99);
});
test('拒绝所有与目标不符、混合、畸形或重复地址，不因用户手动确认而绕过检查',()=>{
  for (const raw of [
    '{"IP":"8.8.8.8","fraud_score":70}', '{"IP":"1.1.1.1","addressInfo":{"ip":"8.8.8.8"},"fraud_score":55}',
    '{"ip":"8.8.8.8","\\u0069p":"1.1.1.1","fraud_score":50}',
    '{"ip":null,"fraud_score":10}', '{"ip":"1.1.1.1","query_ip":"8.8.8.8","fraud_score":50}',
    '{"IP":"1.1.1.1","lookup_url":"https://www.ipqualityscore.com/ip-fraud-score-risk-checker/lookup/8.8.8.8","fraud_score":65}',
    'IP: 8.8.8.8\nIP: 1.1.1.1\nFraud Score: 0', 'IP: garbage\nFraud Score: 60',
    '1.1.1.1\nFraud Score: 33\n2606:4700:4700::1111', 'IP: 999.1.1.1\nFraud Score: 10'
  ]) refused(()=>ipqs(raw,true));
  refused(()=>scam('{"score":"50","ip":"1.1.1.1","scamalytics_url":"https://scamalytics.com/ip/8.8.8.8"}',true));
  refused(()=>scam('1.1.1.1 Fraud Risk\nFraud Score: 0\nIP Fraud Risk API\n{"score":"1","ip":"1.1.1.1", ...}',true));
  refused(()=>parse('ipqs','{"fraud_score":12}','127.0.0.1',true));
});
test('失败响应、测试响应、多条及异源数据均直接拒绝，不触发地址确认',()=>{
  for (const raw of ['{"success":false,"fraud_score":0}', '{"success":"true","fraud_score":9}',
    '{"status":"error","fraud_score":20}', '{"error":"invalid","fraud_score":0}',
    '{"fraud_score":12,"message":"Invalid API key"}', '{"fraud_score":10,"fraud_score":20}',
    '[{"fraud_score":1}]','{"fraud_score":1} {"fraud_score":2}', '{"notes":"Fraud Score: 87"}',
    '{"fraud_score":1,"data":{"fraud_score":45}}', '{"score":"21"}', 'Scamalytics\nFraud Score: 2',
    'Fraud Score: 13\nFraud Score: 13','Error: failed\nIP Fraud Score: 5',
    '{"fraud_score":9,"message":{"toString":42}}','{"error_message":"Denied","fraud_score":43}'])
    refused(()=>ipqs(raw,true));
  for (const raw of ['{"scamalytics":{"status":"error","scamalytics_score":3}}','{"mode":"test","score":"0"}',
    '{"status":"error","score":"1"}','{"score":50,"fraud_score":50}', '{"ISP Fraud Score":"55"}',
    '{"score":8,"scamalytics_score":60}', '{"score":0,"results":[{"ip":"1.1.1.1"}]}','{"fraud_score":40}'])
    refused(()=>scam(raw,true));
});
test('拒绝密钥、URL 请求、登录信息和异常深度；报错不包含输入内容',()=>{
  for (const raw of [
    '{"api_key":"test-secret","fraud_score":8}', '{"Key":"test-secret","fraud_score":0}',
    '{"metadata":{"\\u0061ccess_token":"test-secret"},"fraud_score":9}',
    'Authorization: Bearer test-secret\nFraud Score: 90','API Key: test-secret\nFraud Score: 80',
    'https://ipqualityscore.com/api/json/ip/test-secret/1.1.1.1\nFraud Score: 82',
    'https://example.com/?key=test-secret\nFraud Score: 8',
    'x'.repeat(65537)+'\nFraud Score: 3','{"a":'.repeat(24)+'{"fraud_score":5}'+'}'.repeat(24)
  ]) refused(()=>ipqs(raw,true));
});
test('禁止越界、非数值、分级阈值、附言及无标签数字冒充欺诈分',()=>{
  for (const score of [-1, 101, 10.5, '70%', '', null, true, [], {}, '0-39','40/100','fifty'])
    refused(()=>ipqs(JSON.stringify({success:true,fraud_score:score}),true));
  for (const text of ['0','0/100','IP Fraud Score 75-100','Fraud Score: 10.5','Fraud Score: 90+',
    'Fraud Score: 75 or higher', 'Fraud Score: 90 / 120','ISP Fraud Score: 84','Score: 85',
    'note: Fraud Score: 20','Risk: 90','Fraud Score: 0-39','Fraud Score 100%','≥ 90'])
    refused(()=>scam('IP: 1.1.1.1\n'+text,true));
  refused(()=>parse('other','Fraud Score: 50',ip,true));
});
