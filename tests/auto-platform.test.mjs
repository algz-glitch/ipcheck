import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = name => readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8');
const helpers = ['address','checks','consistency','unlock'].map(source).join('\n;\n');
const lab = source('lab');
const flush = () => new Promise(resolve => setImmediate(resolve));
const epoch = () => Math.floor(Date.now()/1000);
const samples = [['chat','CA'],['auth',''],['unknown',''],['catalog','JP'],['offer','DE'],['blocked','']];
const code = () => 'IPC2-' + Buffer.from(JSON.stringify([epoch(),samples])).toString('base64url');

// Run real page actions and region/entitlement rules. The network providers
// are inert, including one that deliberately ignores cancellation.
async function mount({ search='', hash='' } = {}) {
  const fields = new Map(), events = {}, runs = [], targets = [];
  let home, reference, now=Date.now(),observed=0;
  const timers=new Set();
  function get(id) {
    if (!fields.has(id)) fields.set(id, {
      value:'', hidden:false, disabled:false, dataset:{},
      classList:{ add(){}, remove(){}, toggle(){} },
      setAttribute(){}, querySelectorAll:()=>[],
      click(){ if (!this.disabled) return this.onclick?.(); }
    });
    return fields.get(id);
  }
  const providers = [{ id:'ipify64', name:'Test', family:0 }];
  const context = createContext({
    AbortController, DOMException, URLSearchParams, atob, performance,
    Date:class extends Date {static now(){ return now; }},
    setTimeout(fn){ timers.add(fn); return fn; },
    clearTimeout(fn){ timers.delete(fn); }, scrollTo(){},
    document:{ getElementById:get }, navigator:{ language:'en-US' },
    location:{ search, hash, pathname:'/ipcheck/' },
    history:{ replaceState(){ context.location.hash=''; } },
    addEventListener(type,fn){ events[type]=fn; },
    IPHome:{ setVisible(){}, lookupTarget(item){ targets.push(item.ip); } },
    IPOverview:{
      lab({services}){ if (services) home=structuredClone(services); },
      environment(data){ reference=data.geo?.country; }
    },
    IPReach:{ mount:()=>({ clear(){}, hasData:()=>false }) },
    IPEnvironment:{ collect:async()=>({groups:[],checks:[]}) },
    IPEgress:{ providers, check:async()=>{observed++;return [{...providers[0], status:'ok', version:4, ip:'8.8.8.8', ms:1}]} },
    IPSources:{ detect:async()=>['one','two'].map(id=>({id, kind:'geo', status:'ok', data:{country:'US', timezone:'UTC'}})) },
    IPDevice:{ stun:async()=>({ips:[]}) },
    IPResolver:{ check:async()=>({status:'error',message:'offline'}) },
    IPLatency:{ nodes:[], run:async()=>{} },
    IPAutoPlatform:{
      run({signal,onRow}){
        return new Promise((resolve,reject)=>{
          const rows=[];
          runs.push({
            signal,
            row(i,state,cc=''){
              rows[i]={state,cc,via:'web'};
              onRow(i,rows[i]);
            },
            finish(){ resolve(rows); },
            fail(){ reject(Error('offline')); }
          });
        });
      }
    }
  });
  context.window=context;
  runInContext(helpers,context);
  context.IPConsistency={...context.IPConsistency, repeat:async()=>({stable:{},notes:[]})};
  runInContext(lab,context);
  await flush();
  return { get, events, runs, targets, observations:()=>observed, reference:()=>reference, rows:()=>home,
    expire(){ now+=901000; for(const fn of [...timers])fn(); },
    submit(value){ get('verifyCode').value=value; get('verifyForm').onsubmit({ preventDefault(){} }); } };
}

test('首页自动运行一轮，六个平台各自更新，地区和证据与完整矩阵一致',async()=>{
  const {get,runs,rows}=await mount();
  assert.equal(get('homeSpace').hidden,false);
  assert.equal(runs.length,1);
  assert.deepEqual(rows().map(r=>r.name),['ChatGPT','Claude','Gemini','Netflix','YouTube Premium','Spotify']);
  const job=runs[0];
  job.row(3,...samples[3]);
  await flush();
  assert.match(rows()[3].region,/JP/);
  assert.notEqual(rows()[3].label,'已解锁');
  assert.doesNotMatch(rows()[0].region,/JP/);
  samples.forEach((sample,i)=>{ if(i!==3)job.row(i,...sample); });
  job.finish();
  await flush();
  assert.match(rows()[0].region,/CA/);
  assert.match(rows()[4].region,/DE/);
  assert.equal(rows()[5].label,'未解锁');
  assert.ok(rows().every(r=>r.label!=='已解锁'));
  for(const region of ['CA','JP','DE']) assert.ok(get('serviceRows').innerHTML.includes(region));
  assert.ok(get('serviceRows').innerHTML.includes('未解锁'));
});

test('关闭自动查询或从结果链接进入时不请求平台，手动启动仍可用',async()=>{
  const off=await mount({search:'?demo=1&auto=0'});
  const imported=await mount({hash:'#verify='+code()});
  assert.equal(off.runs.length,0);
  assert.equal(imported.runs.length,0);
  assert.match(imported.rows()[3].region,/JP/);
  off.get('homeRunPlatforms').click();
  await flush();
  assert.equal(off.runs.length,1);
});

test('网络通断、登录、挑战和证据不足不表示已解锁或地区封锁，环境出口不代填地区',async()=>{
  const {runs,rows,reference}=await mount();
  assert.equal(reference(),'US');
  const job=runs[0];
  ['unknown','challenge','rejected','auth','offline','timeout'].forEach((state,i)=>job.row(i,state));
  job.finish();
  await flush();
  for(const row of rows()){
    assert.doesNotMatch(row.region,/US|美国/);
    assert.ok(!['已解锁','未解锁'].includes(row.label));
  }
});

test('手动查其他 IP 不触发平台重测或更换本机平台地区',async()=>{
  const {get,targets,rows,runs}=await mount();
  runs[0].row(4,'offer','DE');
  get('quickValue').value='1.1.1.1';
  await get('quick').onsubmit({preventDefault(){}});
  await flush();
  assert.deepEqual(targets,['1.1.1.1']);
  assert.equal(runs.length,1);
  assert.match(rows()[4].region,/DE/);
});

for(const action of ['homeClearPlatforms','pagehide']){
  test(action+' 会中止平台任务，迟到的结果不可恢复被清空的数据',async()=>{
    const {get,runs,rows,events}=await mount();
    const job=runs[0];
    job.row(0,'chat','CA');
    await flush();
    assert.match(rows()[0].region,/CA/);
    if(action==='pagehide') events.pagehide();
    else get(action).click();
    assert.equal(job.signal.aborted,true);
    const clean=rows();
    assert.doesNotMatch(clean[0].region,/CA/);
    job.row(5,'blocked');
    job.finish();
    await flush();
    assert.deepEqual(rows(),clean);
    assert.equal(runs.length,1);
  });
}

test('首页清空后能重测，第一轮迟到结果不能覆盖新一轮',async()=>{
  const {get,runs,rows}=await mount();
  const first=runs[0];
  get('homeClearPlatforms').click();
  get('homeRunPlatforms').click();
  await flush();
  assert.equal(runs.length,2);
  runs[1].row(3,'catalog','DE');
  first.row(3,'catalog','CA');
  first.finish();
  await flush();
  assert.match(rows()[3].region,/DE/);
  assert.equal(runs[1].signal.aborted,false);
});

test('手动导入时保护有效本机报告，自动检测的旧回调不可覆盖',async()=>{
  const {runs,rows,submit}=await mount();
  const job=runs[0];
  job.row(3,'catalog','DE');
  submit(code());
  assert.match(rows()[3].region,/JP/);
  job.row(3,'blocked');
  job.finish();
  await flush();
  assert.match(rows()[3].region,/JP/);
  assert.notEqual(rows()[3].label,'未解锁');
  assert.equal(runs.length,1);
});

test('仅在收到有效功能核验后允许显示已解锁，地区与匿名检测时相同',async()=>{
  const {runs,rows,submit}=await mount();
  runs[0].row(0,'chat','CA');
  runs[0].finish();
  await flush();
  assert.notEqual(rows()[0].label,'已解锁');
  submit('IC1-0-'+epoch()+'-OK');
  assert.equal(rows()[0].label,'已解锁');
  assert.match(rows()[0].region,/CA/);
  assert.equal(rows().filter(r=>r.label==='已解锁').length,1);
});

test('跨域不可读和请求中断都不当成地区限制，先到的检测信号仍保留',async()=>{
  const {runs,rows}=await mount();
  runs[0].row(0,'unreadable');
  runs[0].row(4,'offer','DE');
  runs[0].fail();
  await flush();
  assert.match(rows()[0].label,/无法核实|待确认/);
  assert.doesNotMatch(rows()[0].region,/US|美国/);
  assert.match(rows()[4].region,/DE/);
  assert.ok(rows().every(row=>!['检测中','已解锁','未解锁'].includes(row.label)));
});

test('停止与重跑相互独立，停止后不会继续接纳响应或沿用旧地区',async()=>{
  const {get,runs,rows}=await mount();
  runs[0].row(4,'offer','DE');
  get('homeRunPlatforms').click();
  assert.equal(runs[0].signal.aborted,true);
  const stopped=rows();
  runs[0].row(4,'blocked');
  runs[0].finish();
  await flush();
  assert.deepEqual(rows(),stopped);
  get('homeRunPlatforms').click();
  await flush();
  assert.equal(runs.length,2);
  assert.doesNotMatch(rows()[4].region,/DE/);
});

test('自动检测和已核验功能在 15 分钟后过期，不再展示旧地区或解锁结论',async()=>{
  const {runs,rows,submit,expire}=await mount();
  runs[0].row(0,'chat','CA');
  runs[0].row(5,'blocked');
  runs[0].finish();
  await flush();
  submit('IC1-0-'+epoch()+'-OK');
  assert.equal(rows()[0].label,'已解锁');
  assert.equal(rows()[5].label,'未解锁');
  expire();
  assert.equal(runs.length,1);
  assert.doesNotMatch(rows()[0].region,/CA/);
  assert.ok(rows().every(row=>!['已解锁','未解锁'].includes(row.label)));
});
test('仅测平台入口自动运行一轮，跳过本机环境检测',async()=>{
  const {runs,get,observations}=await mount({search:'?auto=platforms'});
  assert.equal(runs.length,1);
  assert.equal(observations(),0);
  runs[0].finish();await flush();
  assert.equal(get('homeClearEnv').hidden,true);
});
