// A single live record and 29 rotating history slots. The caller serializes
// writes in the Durable Object. No event log or individual IDs are stored.
const liveKey='traffic:v1:live';
const historyLength=29;
const historyKey=day=>'traffic:v1:day:'+((day%historyLength+historyLength)%historyLength);
const keys=[liveKey,...Array.from({length:historyLength},(_,i)=>historyKey(i))];
const hourMs=3600000, dayMs=24*hourMs;
const localTime=now=>now+8*hourMs;
const dayNumber=now=>Math.floor(localTime(now)/dayMs);
const dateOf=day=>new Date(day*dayMs).toISOString().slice(0,10);
const buckets=65536;

function empty(date) {
  return {
    date,views:0,visitors:null,hours:Array(24).fill(0),countries:{},
    devices:{mobile:0,desktop:0,tablet:0,other:0},pages:{home:0,blue:0}
  };
}

function valid(event) {
  return !!event && ['home','blue'].includes(event.page) &&
    ['mobile','desktop','tablet','other'].includes(event.device) &&
    typeof event.country==='string' && /^[A-Z]{2}$/.test(event.country) &&
    (event.bucket===null || (Number.isInteger(event.bucket) && event.bucket>=0 && event.bucket<buckets));
}

async function rollover(storage,previous,day) {
  const date=dateOf(day);
  if (previous) {
    // Keep only totals from previous days. Each day skipped since the last
    // visit displaces a stale slot even when the site was idle for weeks.
    if (day-previous.day<=historyLength) {
      await storage.put(historyKey(previous.day),previous.totals);
    }
    const stale=[];
    for(let i=Math.max(previous.day+1,day-historyLength);i<day;i++) stale.push(historyKey(i));
    if(stale.length) await storage.delete(stale);
  }
  return {day,since:previous?.since??date,totals:empty(date),filled:0,samples:0};
}

export async function recordTraffic(storage,event,now=Date.now()) {
  if (!valid(event)) return false;
  const {page,device,country,bucket}=event;
  const day=dayNumber(now);
  let live=await storage.get(liveKey);
  if (live && live.day>day) return false;
  if (live?.day!==day) live=await rollover(storage,live,day);

  const totals=live.totals;
  totals.views++;
  totals.hours[new Date(localTime(now)).getUTCHours()]++;
  totals.devices[device]++;
  totals.pages[page]++;
  totals.countries[country]=(totals.countries[country]??0)+1;
  if (bucket!==null) {
    // Linear counting corrects for collisions. Repeated views never inflate
    // the estimate above the number of views eligible for this metric.
    live.bits??=new Uint8Array(buckets/8);
    const index=bucket>>>3, mask=1<<(bucket&7);
    if (!(live.bits[index]&mask)) {
      live.bits[index]|=mask;
      live.filled++;
    }
    live.samples++;
    const estimate=Math.round(-buckets*Math.log1p(-live.filled/buckets));
    totals.visitors=Number.isFinite(estimate)?Math.min(live.samples,estimate):null;
  }
  await storage.put(liveKey,live);
  return true;
}

export async function readTraffic(storage,unique,now=Date.now()) {
  const records=await storage.get(keys);
  const live=records.get(liveKey);
  const today=dayNumber(now);
  const days=Array.from({length:historyLength+1},(_,i)=>{
    const day=today-historyLength+i;
    const date=dateOf(day);
    const row=live?.day===day?live.totals:records.get(historyKey(day));
    // A slot may still contain an earlier month if no new visit has arrived.
    const totals=row?.date===date?row:empty(date);
    const visitors=unique?(totals.views?totals.visitors:0):null;
    return {...totals,visitors};
  });
  return {
    generatedAt:new Date(now).toISOString(),timezone:'Asia/Shanghai',
    unique:!!unique,since:live?.since??null,days
  };
}
