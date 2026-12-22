import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const code = ['address', 'compare'].map(name =>
  readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8')).join('\n;\n');
const ip = '1.1.1.1';
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  const job = {};
  job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
  return job;
}
const report = (address = ip) => ({ ip:address });
function setup() {
  const elements = new Map(), jobs = [];
  const get = id => {
    assert.ok(['homeCompare','publicMatches','retryLists'].includes(id), 'Unexpected control '+id);
    if (!elements.has(id)) elements.set(id,{
      innerHTML:'', disabled:false, hidden:false, replaceChildren() { this.innerHTML=''; }
    });
    return elements.get(id);
  };
  const env = {
    document:{ getElementById:get }, AbortController,
    IPPublicLists:{
      keys:['ipsum','gptbot','searchbot'],
      check(ip, { signal, onRow }) {
        // The fake deliberately ignores abort to exercise late callbacks.
        const job={ ...deferred(), ip, signal, onRow };
        jobs.push(job);
        return job.promise;
      }
    }
  };
  runInNewContext(code,env);
  return { ...env.IPCompare, get, jobs, retry:()=>get('retryLists').onclick() };
}

test('仅为公网报告显示公开名单和当前 IP，重复渲染不发起新查询', () => {
  const { mount, clear, get, jobs }=setup();
  const source=report();
  mount({ ...source,demo:true });
  mount(report('192.168.1.1'));
  mount(report('invalid'));
  mount(source,AbortSignal.abort());
  assert.equal(get('homeCompare').hidden,true);
  assert.equal(jobs.length,0);
  mount(source);
  mount(source);
  assert.deepEqual(jobs.map(j=>j.ip),[ip]);
  assert.equal(get('homeCompare').hidden,false);
  const html=get('homeCompare').innerHTML;
  assert.match(html,/<h2>公开名单比对<\/h2>/);
  assert.ok(html.includes(ip));
  assert.match(html,/重新比对/);
  assert.doesNotMatch(html,/导入|欺诈分|IPQuery|IPQualityScore|Scamalytics|scoreCards/);
  assert.equal((get('publicMatches').innerHTML.match(/比对中/g)||[]).length,3);
  clear();
  assert.equal(get('homeCompare').innerHTML,'');
  assert.equal(jobs[0].signal.aborted,true);
});

test('IPv6 地址统一缩写，三份公开名单分别显示结果，名单链接不含目标地址', async () => {
  const { mount, get, jobs }=setup();
  mount(report('2606:4700:4700:0:0:0:0:1111'));
  const target='2606:4700:4700::1111';
  assert.equal(jobs[0].ip,target);
  assert.ok(get('homeCompare').innerHTML.includes(target));
  jobs[0].onRow('ipsum','na');
  jobs[0].onRow('gptbot','clear');
  jobs[0].onRow('searchbot','hit');
  jobs[0].resolve();
  await flush();
  const html=get('publicMatches').innerHTML;
  assert.match(html,/IPsum.*不覆盖.*GPTBot.*未命中.*OAI-SearchBot.*命中/);
  assert.ok(!html.includes(target));
  assert.equal(get('retryLists').disabled,false);
});

test('名单回调只更新当前 IP 当前轮次，重试、切换和清空使迟到结果失效', async () => {
  const { mount, clear, get, retry, jobs }=setup();
  const matches=()=>get('publicMatches').innerHTML;
  mount(report());
  assert.ok(get('retryLists').disabled);
  jobs[0].onRow('ipsum','clear');
  assert.match(matches(),/未命中/);
  retry();
  assert.equal(jobs[0].signal.aborted,true);
  const loading=matches();
  jobs[0].onRow('ipsum','hit');
  jobs[0].resolve();
  await flush();
  assert.equal(matches(),loading);
  assert.ok(get('retryLists').disabled);
  const session=new AbortController();
  mount(report('8.8.8.8'),session.signal);
  assert.equal(jobs[1].signal.aborted,true);
  jobs[1].onRow('ipsum','hit');
  jobs[1].resolve();
  jobs[2].onRow('ipsum','<invalid>');
  jobs[2].onRow('gptbot','hit');
  jobs[2].reject(Error('unavailable'));
  await flush();
  assert.equal((matches().match(/无法核实/g)||[]).length,2);
  assert.equal((matches().match(/data-match="hit"/g)||[]).length,1);
  assert.equal(get('retryLists').disabled,false);
  retry();
  session.abort();
  assert.equal(jobs[3].signal.aborted,true);
  clear();
  const snapshot=matches();
  jobs[3].onRow('searchbot','hit');
  jobs[3].resolve();
  await flush();
  assert.equal(matches(),snapshot);
  assert.equal(get('homeCompare').hidden,true);
});

test('风险评估只接收 IPsum 状态变化，重绘不重复查询，重试会重置等待状态', async () => {
  const { mount, retry, jobs }=setup();
  const source=report(), seen=[];
  function onIpsum(status) {
    seen.push(status);
    mount(source,undefined,onIpsum);
  }
  mount(source,undefined,onIpsum);
  jobs[0].onRow('gptbot','hit');
  jobs[0].onRow('ipsum','invalid');
  jobs[0].onRow('ipsum','hit');
  jobs[0].onRow('ipsum','hit');
  jobs[0].onRow('searchbot','clear');
  jobs[0].resolve();
  await flush();
  assert.equal(jobs.length,1);
  assert.deepEqual(seen,['pending','hit']);
  for (const status of ['clear','error']) {
    retry();
    assert.equal(seen.at(-1),'pending');
    const job=jobs.at(-1);
    job.onRow('ipsum',status);
    assert.equal(seen.at(-1),status);
    job.resolve();
    await flush();
  }
  assert.deepEqual(seen,['pending','hit','pending','clear','pending','error']);
});

test('IPsum 缺结果时补报无法核实，旧任务、已取消任务和其他名单不触发评分', async () => {
  const { mount, retry, jobs, clear }=setup();
  const seen=[], record=status=>seen.push(status);
  mount(report(),undefined,record);
  jobs[0].onRow('searchbot','hit');
  jobs[0].resolve();
  await flush();
  assert.deepEqual(seen,['pending','error']);
  retry();
  retry();
  jobs[1].onRow('ipsum','clear');
  jobs[1].reject(Error('old'));
  const session=new AbortController();
  mount(report('2606:4700:4700::1111'),session.signal,record);
  jobs[2].onRow('ipsum','hit');
  jobs[2].resolve();
  jobs[3].onRow('ipsum','na');
  jobs[3].resolve();
  await flush();
  retry();
  session.abort();
  jobs[4].onRow('ipsum','hit');
  jobs[4].resolve();
  await flush();
  mount(report(),undefined,record);
  clear();
  jobs[5].reject(Error('cancelled'));
  await flush();
  assert.deepEqual(seen,['pending','error','pending','pending','pending','na','pending','pending']);
});
