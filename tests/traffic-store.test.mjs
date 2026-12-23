import test from 'node:test';
import assert from 'node:assert/strict';
import { recordTraffic, readTraffic } from '../worker/traffic.mjs';

const start=Date.parse('2026-12-31T15:59:59.999Z');
const day=86400000;
const event={page:'home',device:'mobile',country:'US',bucket:0};
function db() {
  const data=new Map(),reads=[],writes=[];
  return {
    data,reads,writes,
    async get(key) {
      reads.push(key);
      if(Array.isArray(key)) return new Map(key.filter(k=>data.has(k)).map(k=>[k,structuredClone(data.get(k))]));
      return structuredClone(data.get(key));
    },
    async put(key,value) {
      writes.push(key);
      data.set(key,structuredClone(value));
    },
    async delete(keys) { for(const key of keys) data.delete(key) }
  };
}

test('空站用一次批量读取返回上海时区连续 30 天，含闰日',async()=>{
  const storage=db(),now=Date.parse('2024-02-29T16:00:00Z');
  const report=await readTraffic(storage,true,now);
  assert.equal(storage.reads.length,1);
  assert.equal(new Set(storage.reads[0]).size,30);
  assert.equal(storage.writes.length,0);
  assert.equal(report.since,null);
  assert.equal(report.timezone,'Asia/Shanghai');
  assert.equal(report.generatedAt,'2024-02-29T16:00:00.000Z');
  assert.equal(report.unique,true);
  assert.equal(report.days.length,30);
  assert.equal(report.days[0].date,'2024-02-01');
  assert.equal(report.days.at(-2).date,'2024-02-29');
  assert.equal(report.days.at(-1).date,'2024-03-01');
  assert.ok(report.days.every(row=>row.views===0 && row.visitors===0 &&
    row.hours.length===24 && !row.hours.some(Boolean)));
});

test('浏览量按小时、地区、设备、页面累加，两个页面共享每日估算',async()=>{
  const storage=db();
  const first=start-23*3600000;
  for(const e of [
    event,{...event,page:'blue',device:'desktop'},
    {...event,bucket:7,device:'tablet',country:'FR'},
    {...event,bucket:8,country:'ZZ'},
    {...event,bucket:65535,country:'FR',device:'other'},
    {...event,bucket:65535}
  ]) assert.equal(await recordTraffic(storage,e,first),true);
  await recordTraffic(storage,{...event,bucket:null},start);
  assert.equal(storage.reads.length,7);
  assert.equal(storage.writes.length,7);
  assert.equal(storage.data.size,1);
  const report=await readTraffic(storage,true,start);
  assert.equal(report.since,'2026-12-31');
  const today=report.days.at(-1);
  assert.deepEqual(today,{
    date:'2026-12-31',views:7,visitors:4,hours:[6,...Array(22).fill(0),1],
    countries:{US:4,FR:2,ZZ:1},devices:{mobile:4,desktop:1,tablet:1,other:1},
    pages:{home:6,blue:1}
  });
  assert.doesNotMatch(JSON.stringify(report),/bits|bucket|filled|samples/);
  assert.ok((await readTraffic(storage,false,start)).days.every(d=>d.visitors===null));
  assert.equal((await readTraffic(storage,true,start)).days.at(-1).visitors,4);
});

test('未提供去重数据时仍累计浏览量，且不创建位图或保存额外字段',async()=>{
  const storage=db();
  const input={...event,bucket:null,extra:'discard-me'};
  await recordTraffic(storage,input,start);
  const report=await readTraffic(storage,false,start);
  assert.equal(report.unique,false);
  assert.equal(report.days.at(-1).views,1);
  assert.equal(report.days.at(-1).visitors,null);
  assert.doesNotMatch(JSON.stringify([...storage.data.values()]),/discard-me|bits|extra/);
  assert.equal((await readTraffic(storage,true,start)).days.at(-1).visitors,null);
});

test('上海零点重置访客位图，昨天只保留汇总，过时的事件无法覆盖今天',async()=>{
  const storage=db();
  await recordTraffic(storage,event,start);
  await recordTraffic(storage,{...event,bucket:1},start);
  await recordTraffic(storage,event,start+1);
  assert.equal(await recordTraffic(storage,event,start),false);
  const {days}=await readTraffic(storage,true,start+1);
  assert.deepEqual(days.slice(-2).map(r=>[r.date,r.views,r.visitors,r.hours[0],r.hours[23]]),[
    ['2026-12-31',2,2,0,2],['2027-01-01',1,1,1,0]
  ]);
  const bitmaps=[...storage.data.values()].filter(row=>row.bits);
  assert.equal(bitmaps.length,1);
  assert.equal(bitmaps[0].bits.length,8192);
  assert.equal(bitmaps[0].bits[0],1);
});

test('跨月和空档期不会让旧统计重现，轮换只使用 30 个键且不触及广告或登录',async()=>{
  const storage=db();
  storage.data.set('placements:state','private');
  storage.data.set('admin:auth:v1','private');
  for(let i=0;i<75;i++) {
    await recordTraffic(storage,event,start+i*day);
    if(i===45) await recordTraffic(storage,event,start+i*day);
    assert.ok(storage.data.size<=32);
  }
  assert.equal(new Set(storage.writes).size,30);
  const total=rows=>rows.reduce((sum,d)=>sum+d.views,0);
  assert.equal(total((await readTraffic(storage,true,start+74*day)).days),31);
  assert.equal(total((await readTraffic(storage,true,start+75*day)).days),29);
  await recordTraffic(storage,event,start+77*day);
  const report=await readTraffic(storage,true,start+77*day);
  assert.equal(report.since,'2026-12-31');
  assert.equal(total(report.days),28);
  assert.deepEqual(report.days.slice(-4).map(d=>d.views),[1,0,0,1]);
  assert.equal(total((await readTraffic(storage,true,start+107*day)).days),0);
  await recordTraffic(storage,event,start+107*day);
  assert.equal(total((await readTraffic(storage,true,start+107*day)).days),1);
  assert.equal(storage.data.size,3);
  assert.equal(storage.data.get('placements:state'),'private');
  assert.equal(storage.data.get('admin:auth:v1'),'private');
});

test('只接收受限的统计维度和合法桶编号，无效事件不会读写',async()=>{
  const storage=db();
  const bad=[
    {page:'other'},{device:'constructor'},{country:'__proto__'},{country:'US\n'},
    {country:'abcd'},{country:['US']},{country:'us'},{device:null},
    ...[-1,65536,0.5,NaN,Infinity,undefined,'42',{},true].map(bucket=>({bucket}))
  ];
  for(const input of [null,{},...bad.map(p=>({...event,...p}))]) {
    assert.equal(await recordTraffic(storage,input,start),false);
  }
  assert.equal(storage.reads.length+storage.writes.length,0);
});

test('碰撞修正后的估算不超过参与去重的浏览次数',async()=>{
  const storage=db();
  for(let bucket=0;bucket<512;bucket++) await recordTraffic(storage,{...event,bucket},start);
  assert.equal((await readTraffic(storage,true,start)).days.at(-1).visitors,512);
  for(let i=0;i<5;i++) await recordTraffic(storage,event,start);
  assert.equal((await readTraffic(storage,true,start)).days.at(-1).visitors,514);
});
