import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const code = ['address', 'report', 'score-import', 'compare'].map(name =>
  readFileSync(new URL('../src/' + name + '.js', import.meta.url), 'utf8')).join('\n;\n');
const ip = '1.1.1.1';
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  const job = {};
  job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
  return job;
}
function report(address = ip) {
  return {
    ip: address, version: address.includes(':') ? 6 : 4, time: 'example',
    rows: [
      { id:'ipquery', kind:'geo', name:'IPQuery', status:'ok', data:{
        country:'AU', asn:'13335', org:'Example', risk:0,
        flags:{ mobile:false, proxy:false, tor:false, vpn:false, hosting:true }
      } },
      { id:'ripe', kind:'asn', name:'RIPEstat', status:'ok', data:{ asn:'13335' } }
    ]
  };
}
function setup() {
  const elements = new Map(), jobs = [];
  let focus;
  class Element {
    constructor(id) {
      this.id=id; this.events={}; this.dataset={}; this.value=this.textContent=this.innerHTML='';
      this.checked=this.hidden=this.open=this.disabled=false;
    }
    addEventListener(name, fn) { this.events[name]=fn; }
    focus() { focus=this.id; }
    showModal() { this.open=true; }
    close() { this.open=false; this.events.close?.(); }
    replaceChildren() { this.innerHTML=''; }
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id,new Element(id));
    return elements.get(id);
  };
  const env = {
    document:{ getElementById:get }, AbortController, DOMException,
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
  const click = (id, dataset={}) => get('homeCompare').events.click({
    target:{ closest:selector => selector==='button'?{ id, dataset }:null }
  });
  const open = provider => click('',{ import:provider });
  const paste = text => { get('scoreInput').value=text; get('scoreInput').oninput(); };
  const file = (text, size=60) => {
    const input=get('scoreFile');
    input.files=[{ size,text }]; input.value='example.json';
    return input.onchange({ target:input });
  };
  const submit = () => get('scoreForm').onsubmit({ preventDefault(){} });
  return {
    ...env.IPCompare, plain:env.IPReport.plain, get, jobs, click, open, paste, file, submit,
    focus:()=>focus, cards:()=>get('scoreCards').innerHTML, matrix:()=>get('scoreFlags').innerHTML
  };
}

test('只为有效公网报告载入比较面板，保留 IPQuery 零分，重复渲染不重复查名单', () => {
  const { mount, clear, get, jobs, cards }=setup();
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
  assert.match(cards(),/IPQuery.*<strong>0<\/strong>/);
  assert.equal((cards().match(/待导入/g)||[]).length,2);
  assert.ok(get('scoreFlags').hidden && get('clearScores').hidden);
  const missing=report();
  missing.rows[0].status='timeout';
  mount(missing);
  assert.match(cards(),/暂无数据/);
  clear();
  assert.equal(get('homeCompare').innerHTML,'');
});

test('两家结果独立显示，冲突与未提供分开标注，重绘、移除、清空均不修改主报告和导出', () => {
  const { mount, plain, jobs, get, open, paste, submit, cards, matrix, click, focus }=setup();
  const source=report(), before=structuredClone(source), original=plain(source);
  mount(source);
  const baseline=cards();
  open('ipqs');
  assert.equal(get('scoreProvider').textContent,'IPQualityScore');
  assert.equal(get('scoreTarget').textContent,ip);
  assert.equal(focus(),'scoreInput');
  paste('{"IP":"1.1.1.1","fraud_score":91,"vpn":true,"bot_status":false,"request_id":"unused"}');
  submit();
  assert.equal(get('scoreModal').open,false);
  assert.equal(get('scoreInput').value,'');
  assert.equal(get('scoreTarget').textContent,'');
  assert.match(cards(),/91<\/strong>.*地址一致/);
  assert.equal(get('clearScores').hidden,false);
  assert.equal(focus(),'clearScores');
  open('scamalytics');
  paste('{"ip":"1.1.1.1","score":"23","risk":"low","is_datacenter":true,"is_vpn":false}');
  submit();
  mount(source);
  assert.equal(jobs.length,1);
  assert.match(cards(),/91<\/strong>.*23<\/strong>.*低风险/);
  assert.match(matrix(),/VPN<small>有分歧/);
  assert.match(matrix(),/数据中心.*自动化欺诈记录.*未提供/);
  assert.doesNotMatch(cards()+matrix(),/unused/);
  assert.match(get('scoreNote').textContent,/1 项标记存在分歧/);
  assert.deepEqual(source,before);
  assert.equal(plain(source),original);
  click('',{ remove:'ipqs' });
  assert.doesNotMatch(cards(),/91<\/strong>/);
  assert.match(cards(),/23<\/strong>/);
  assert.doesNotMatch(matrix(),/有分歧|自动化欺诈记录/);
  click('clearScores');
  assert.equal(cards(),baseline);
  assert.equal(matrix(),'');
  assert.ok(get('scoreFlags').hidden && get('clearScores').hidden);
  assert.deepEqual(source,before);
  assert.equal(plain(source),original);
});

test('缺地址必须再次确认，更改输入重置确认，错误地址不会覆盖已有结果', () => {
  const { mount, get, open, paste, submit, focus, cards }=setup();
  mount(report());
  open('ipqs');
  paste('{"success":true,"fraud_score":79}');
  submit();
  assert.ok(get('scoreModal').open && !get('scoreConsent').hidden);
  assert.equal(focus(),'scoreConfirm');
  assert.match(get('scoreError').textContent,/确认/);
  submit();
  assert.doesNotMatch(cards(),/79<\/strong>/);
  get('scoreConfirm').checked=true;
  paste('{"success":true,"fraud_score":66}');
  assert.ok(!get('scoreConfirm').checked && get('scoreConsent').hidden);
  submit();
  assert.equal(get('scoreModal').open,true);
  get('scoreConfirm').checked=true;
  submit();
  assert.match(cards(),/66<\/strong>.*手动关联/);
  const saved=cards();
  open('ipqs');
  paste('{"IP":"8.8.8.8","fraud_score":85}');
  get('scoreConfirm').checked=true;
  submit();
  assert.match(get('scoreError').textContent,/地址/);
  assert.ok(get('scoreModal').open && get('scoreConsent').hidden);
  assert.equal(cards(),saved);
  get('cancelScore').onclick();
  assert.ok(!get('scoreModal').open && !get('scoreConfirm').checked);
  assert.equal(get('scoreError').textContent+get('scoreInput').value,'');
  open('ipqs');
  assert.equal(get('scoreInput').value,'');
  get('scoreModal').close();
  assert.equal(get('scoreTarget').textContent,'');
});

test('名单回调只更新当前 IP 当前轮次，重试、切换和清空使迟到结果失效', async () => {
  const { mount, clear, get, click, jobs }=setup();
  const matches=()=>get('publicMatches').innerHTML;
  mount(report());
  assert.ok(get('retryLists').disabled);
  jobs[0].onRow('ipsum','clear');
  assert.match(matches(),/未命中/);
  click('retryLists');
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
  click('retryLists');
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

test('文件读取按最后一次操作生效，手动输入、读取失败和过大文件不会复用旧内容', async () => {
  const { mount, get, open, paste, file, submit, cards }=setup();
  mount(report());
  open('scamalytics');
  const first=deferred(), second=deferred();
  const reading=file(()=>first.promise);
  assert.equal(get('applyScore').disabled,true);
  submit();
  assert.equal(get('scoreError').textContent,'');
  const newer=file(()=>second.promise);
  first.resolve('old');
  await reading;
  assert.equal(get('scoreInput').value,'');
  assert.equal(get('applyScore').disabled,true);
  paste('edited');
  second.reject(Error('stale'));
  await newer;
  assert.equal(get('scoreInput').value,'edited');
  assert.equal(get('scoreFile').value+get('scoreError').textContent,'');
  assert.equal(get('applyScore').disabled,false);
  let read=false;
  await file(async()=>{read=true;},65537);
  assert.equal(read,false);
  assert.match(get('scoreError').textContent,/64 KB/);
  assert.equal(get('scoreInput').value,'');
  await file(async()=>{throw Error('private');});
  assert.match(get('scoreError').textContent,/无法读取/);
  assert.doesNotMatch(get('scoreError').textContent,/private/);
  await file(async()=>'IP: 1.1.1.1\nFraud Score: 46',65536);
  assert.equal(get('scoreError').textContent,'');
  submit();
  assert.match(cards(),/46<\/strong>.*地址一致/);
  assert.equal(get('scoreInput').value+get('scoreFile').value,'');
});

test('切换目标与清空都会关闭导入框，迟到的文件内容不会污染新地址', async () => {
  const { mount, clear, get, open, paste, file, submit, cards }=setup();
  mount(report());
  open('ipqs');
  paste('{"IP":"1.1.1.1","fraud_score":81}');
  submit();
  open('scamalytics');
  const old=deferred();
  const reading=file(()=>old.promise);
  mount(report('2606:4700:4700:0:0:0:0:1111'));
  assert.equal(get('scoreModal').open,false);
  assert.equal(get('scoreInput').value+get('scoreTarget').textContent,'');
  assert.doesNotMatch(cards(),/81<\/strong>|1\.1\.1\.1/);
  open('ipqs');
  assert.equal(get('scoreTarget').textContent,'2606:4700:4700::1111');
  paste('{"fraud_score":34}');
  submit();
  old.resolve('{"score":"31","ip":"1.1.1.1"}');
  await reading;
  assert.equal(get('scoreInput').value,'{"fraud_score":34}');
  assert.equal(get('scoreConsent').hidden,false);
  const late=deferred();
  const last=file(()=>late.promise);
  clear();
  late.resolve('unrelated');
  await last;
  assert.ok(!get('scoreModal').open && get('homeCompare').hidden && get('scoreConsent').hidden);
  assert.equal(get('scoreInput').value+get('scoreFile').value+get('scoreTarget').textContent,'');
});
