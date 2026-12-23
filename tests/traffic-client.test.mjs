import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageView} from '../src/traffic-client.mjs';
import {published} from '../src/placement-feed.mjs';

function setup() {
  const entries=new Map();
  let serial=123;
  const win={
    document:{prerendering:false},navigator:{},
    location:{origin:'https://ipck.top',pathname:'/',search:'?ip=203.0.113.2',hash:'#private'},
    localStorage:{
      getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)
    },
    crypto:{getRandomValues:array=>array.fill(serial++)}
  };
  win.top=win;
  return {win,entries};
}

test('主站和蓝色版跨页面共用随机位，按北京时间换日',()=>{
  const {win,entries}=setup();
  const before=Date.UTC(2026,10,10,15,59,59);
  assert.equal(pageView(win,before),'home.123');
  win.location.pathname='/blue/';
  assert.equal(pageView(win,before),'blue.123');
  assert.equal(pageView(win,before+1000),'blue.124');
  assert.equal(entries.size,1);
  assert.equal(pageView(win,before+7000),'blue.124');
});

test('不跟踪、预渲染、免统计入口、本机、后台与内嵌页面均跳过统计',()=>{
  for(const update of [w=>w.navigator.globalPrivacyControl=true,w=>w.navigator.doNotTrack='1',
    w=>w.document.prerendering=true,w=>w.location.search='?auto=0&b=1',
    w=>w.location.origin='http://127.0.0.1',w=>w.location.pathname='/admin/',w=>w.top={}]) {
    const {win,entries}=setup();
    update(win);
    assert.equal(pageView(win),null);
    assert.equal(entries.size,0);
  }
  const {win}=setup();
  win.localStorage.setItem('ipcheck.traffic.off','1');
  assert.equal(pageView(win),null);
});

test('禁用存储时只统计浏览量，正常页仅发版本和随机位，不含链接、查询内容或 Cookie',async t=>{
  const {win}=setup();
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({primary:null,footer:null}));
  const feed='https://ipck-feed-71c4d.example.workers.dev';
  await published(feed,win);
  assert.equal(mock.mock.calls.length,1);
  const [url,init]=mock.mock.calls[0].arguments;
  assert.equal(url,feed+'/v1/overview');
  assert.equal(init.body,'home.123');
  assert.equal(init.credentials,'omit');
  assert.equal(init.referrerPolicy,'no-referrer');
  assert.equal(init.redirect,'error');
  Object.defineProperty(win,'localStorage',{get(){throw Error('unavailable')}});
  assert.equal(pageView(win),'home');
  win.navigator.globalPrivacyControl=true;
  await published(feed,win);
  assert.equal(mock.mock.calls[1].arguments[0],feed+'/v1/placements');
});

test('统计请求受阻时仍能读取广告，回退不会重复计数',async t=>{
  const {win}=setup();
  const data={primary:{brand:'Sample'},footer:null};
  const mock=t.mock.method(globalThis,'fetch',async(_url,init)=>{
    if(init.method==='POST') throw Error('blocked');
    return Response.json(data);
  });
  const result=await published('https://ipck-feed-71c4d.example.workers.dev',win);
  assert.deepEqual(result,data);
  assert.deepEqual(mock.mock.calls.map(r=>r.arguments[1].method),['POST','GET']);
});
