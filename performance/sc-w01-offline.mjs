// SC-W01: bounded CPU/local-memory baseline of exact source modules.
// No listening socket, credentials, real upstreams, remote D1/KV or live target.
// Run manually with --pilot, or deterministic inexpensive --smoke.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { performance } from "node:perf_hooks";
import { arch, platform, cpus, totalmem } from "node:os";
import { DatabaseSync } from "node:sqlite";

const mode = process.argv[2] || "--smoke";
assert.ok(["--smoke", "--pilot"].includes(mode) && process.argv.length <= 3, "Only --smoke or --pilot allowed");
if (process.env.BASE_URL || process.env.PERFORMANCE_BASE_URL || process.env.WEAVER_E2E_LIVE) {
  throw new Error("SC-W01 refuses configured live targets");
}
const pilot = mode === "--pilot";
// Freeze the wall clock for budget/window and cache-age fixtures only.
// Performance.now remains real and measures local elapsed time.
const RealDate = Date;
const frozenNow = 1700000000000;
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [frozenNow])); }
  static now(){return frozenNow;}
};
const root = new URL("../", import.meta.url);
const source = (path) => readFile(new URL(path, root), "utf8");
const local = "https://worker.fixture.invalid";
const vendor = "https://api.dexscreener.com/latest/dex/tokens/";
let upstreamCalls = 0, blockedNetwork = 0, fixtureStatus = 200;
const json = (value, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), {status, headers: {"content-type":"application/json", ...headers}});
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const observations = [];
function observe(contract, expected, actual, passed) {
  observations.push({contract, expected, actual, status: passed ? "PASS" : "KNOWN-GAP"});
}
// All network calls in this process are replaced, before loading real Worker.
// Intentional provider hostnames are routing labels only; values are fixtures.
globalThis.fetch = async (input) => {
  const url = new URL(typeof input === "string" ? input : input.url || String(input));
  if (url.href.startsWith(vendor) && url.pathname.includes("scw01-")) {
    upstreamCalls++;
    await delay(5);
    const key = url.pathname.split("/").at(-1);
    if (key === "scw01-malformed") return new Response("invalid-fixture", {status:200});
    return json({fixture:key, observedAt:1700000000000}, fixtureStatus,
      key === "scw01-no-store" ? {"cache-control":"private, no-store"} : {});
  }
  if (url.origin === "https://api.etherscan.io" && url.searchParams.get("module") === "account") {
    upstreamCalls++;
    return json({status:"1",result:[]});
  }
  blockedNetwork++;
  throw new Error("Unmatched fixture request; no network attempted");
};
class FixtureKV {
  constructor() { this.map = new Map(); this.reads=0; this.writes=0; this.offline=false; }
  async get(key, format) {
    this.reads++;
    if(this.offline) throw new Error("fixture KV unavailable");
    const value=this.map.get(key) ?? null;
    return format==="json" && value !== null ? JSON.parse(value) : value;
  }
  async put(key,value) {
    this.writes++;
    if(this.offline) throw new Error("fixture KV unavailable");
    this.map.set(key,value);
  }
}
class FixtureCache {
  constructor() { this.map = new Map(); this.reads=0; this.writes=0; this.gate=null; }
  async match(key) {
    this.reads++;
    return this.map.get(key.url)?.clone();
  }
  async put(key,response) {
    this.writes++;
    if(this.gate) await this.gate;
    this.map.set(key.url,response.clone());
  }
}
let cache = new FixtureCache();
globalThis.caches = {get default(){return cache;}};
const {handleRequest} = await import(new URL("cf-worker/index.js",root));
let kv = new FixtureKV();
let env = {MEME_ALERTS:kv};
let tasks = [];
const ctx = {waitUntil(p){tasks.push(p);}};
async function drain(){await Promise.all(tasks.splice(0));}
function reset(){
  cache=new FixtureCache(); kv=new FixtureKV(); env={MEME_ALERTS:kv};
  tasks=[]; upstreamCalls=0; fixtureStatus=200;
}
function request(path, init = {}) {
  return handleRequest(new Request(local+path, {
    ...init, headers: {"origin":"https://ibis01.github.io","cf-connecting-ip":"192.0.2.1", ...init.headers}
  }),env,ctx);
}
const proxy = (key, init) => request("/proxy?url="+encodeURIComponent(vendor+key), init);
const stats = values => {
  const sorted=[...values].sort((a,b)=>a-b);
  const q=p=>+sorted[Math.min(sorted.length-1, Math.ceil(sorted.length*p)-1)].toFixed(3);
  return {samples:sorted.length,p50ms:q(.5),p95ms:q(.95),p99ms:q(.99)};
};
async function timedBatch(n, fn) {
  const start=performance.now(); const times=[]; const statuses={}; const cacheStates={};
  const bodies=await Promise.all(Array.from({length:n},async(_,i)=>{
    const t=performance.now(); const r=await fn(i); const body=await r.json();
    times.push(performance.now()-t); statuses[r.status]=(statuses[r.status]||0)+1;
    const state=r.headers.get("X-Weaver-Cache")||"NA";cacheStates[state]=(cacheStates[state]||0)+1;
    return body;
  }));
  return {bodies,metrics:{...stats(times),throughputPerSec:+(n*1000/(performance.now()-start)).toFixed(1),statuses,cacheStates}};
}
const samples=[];
const burst=pilot?50:8;
for(let iteration=0;iteration<(pilot?3:1);iteration++){
  reset();
  const cold=await timedBatch(burst,()=>proxy("scw01-identical"));
  assert.equal(upstreamCalls,1,"overlapping cold requests coalesce");
  assert.equal(cold.metrics.statuses[200],burst);
  assert.ok(cold.bodies.every(b=>b.fixture==="scw01-identical"));
  await drain();
  const warm=await timedBatch(burst,()=>proxy("scw01-identical"));
  assert.equal(upstreamCalls,1,"warm cache consumes no upstream");
  assert.equal(warm.metrics.cacheStates.HIT,burst);
  assert.ok(warm.bodies.every(b=>b.observedAt===1700000000000));
  samples.push({iteration,cold:cold.metrics,warm:warm.metrics,upstreamCalls,kvReads:kv.reads,cacheWrites:cache.writes});
}
reset();
const distinct=await timedBatch(10,i=>proxy("scw01-distinct-"+i));
await drain();
assert.equal(upstreamCalls,10);assert.equal(distinct.metrics.statuses[200],10);
assert.ok(distinct.bodies.every((b,i)=>b.fixture==="scw01-distinct-"+i));

reset();
let release; cache.gate=new Promise(resolve=>{release=resolve;});
await proxy("scw01-late"); // first response returned; publication remains pending
await proxy("scw01-late"); // new reader while cache write is pending
observe("singleflight-through-publication",1,upstreamCalls,upstreamCalls===1);
release(); await drain();

reset();
await proxy("scw01-stale"); await drain();
const cacheEntry=cache.map.get(vendor+"scw01-stale");
const anchored=await cacheEntry.text();
const age=(sec)=>cache.map.set(vendor+"scw01-stale",new Response(anchored,{headers:{"content-type":"application/json","X-Weaver-Cached-At":String(Date.now()-sec*1000)}}));
fixtureStatus=503; age(120);
const stale=await proxy("scw01-stale");
assert.equal(stale.headers.get("X-Weaver-Cache"),"STALE");
assert.equal((await stale.json()).observedAt,1700000000000);
age(601); const expired=await proxy("scw01-stale");
assert.equal(expired.status,503);
fixtureStatus=200;

reset();
await proxy("scw01-post",{method:"POST",body:"{}"}); await drain();
assert.equal(cache.writes,0,"POST does not use public cache");
await proxy("scw01-no-store"); await drain();
observe("upstream-no-store-not-cached",0,cache.writes,cache.writes===0);
reset();
await proxy("scw01-malformed"); await drain();
observe("malformed-success-not-cached",0,cache.writes,cache.writes===0);

reset();
const windowId=Math.floor(Date.now()/1000/60);
kv.map.set("rl:proxy:192.0.2.1:"+windowId,"120");
const limited=await proxy("scw01-limited");
assert.equal(limited.status,429);assert.ok(+limited.headers.get("Retry-After")>0);assert.equal(upstreamCalls,0);
kv.map.set("rl:proxy:192.0.2.1:"+windowId,"119");
const rateBurst=await timedBatch(8,i=>proxy("scw01-rate-"+i)); await drain();
observe("parallel-fixed-window-exact-last-slot",1,rateBurst.metrics.statuses[200]||0,(rateBurst.metrics.statuses[200]||0)<=1);

reset();
// Fictional non-secret credential; the global network guard above never sends it.
env.ETHERSCAN_KEY=["fixture","not-real"].join("-");
const budgetKey="budget:etherscan:"+new Date().toISOString().slice(0,10);
const deployer = i => request("/etherscan/deployer",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chain:"ethereum",deployerAddress:"0x"+i.toString(16).padStart(40,"0")})});
kv.map.set(budgetKey,"5000");
assert.equal((await deployer(1)).status,429); assert.equal(upstreamCalls,0);
kv.map.set(budgetKey,"4999");
const budgetBurst=await timedBatch(8,i=>deployer(i+2));await drain();
observe("parallel-provider-budget-exact-last-slot",1,upstreamCalls,upstreamCalls<=1);
const beforeOutage=upstreamCalls;kv.offline=true;
await deployer(30);
observe("provider-budget-backend-outage-no-upstream",0,upstreamCalls-beforeOutage,upstreamCalls===beforeOutage);

reset();
kv.map.set("discovery:snapshot:latest",JSON.stringify({_meta:{generatedAt:1700000000000,sourceCounts:{fixture:1},errors:[]},tokenCount:1,tokens:[{chainId:"ethereum",address:"fixture"}]}));
const snapshotSamples=[];
for(let i=0;i<(pilot?3:1);i++){
  const rate=20, seconds=pilot?30:1, times=[], statuses={};const started=performance.now();
  // Bounded local-handler arrival-rate simulation; no socket or production HTTP.
  for(let j=0;j<rate*seconds;j++){
    const t=performance.now();const r=await request("/discovery/snapshot");
    const body=await r.json();assert.equal(body.tokenCount,1);assert.equal(body._meta.generatedAt,1700000000000);
    times.push(performance.now()-t);statuses[r.status]=(statuses[r.status]||0)+1;
    await delay(Math.max(0,started+(j+1)*1000/rate-performance.now()));
  }
  assert.equal(statuses[200],rate*seconds);
  snapshotSamples.push({iteration:i,...stats(times),statuses,achievedPerSec:+(times.length*1000/(performance.now()-started)).toFixed(1)});
}
assert.equal(upstreamCalls,0,"public snapshot does not call providers");

const require=createRequire(import.meta.url);
const pf=require("../js/api/provider-fetch.js");
let active=0, peak=0, providerCalls=0;
const providerStart=performance.now(); const queueTimes=[];
const results=await Promise.all(Array.from({length:pilot?100:16},async()=>{
  const t=performance.now();
  const result=await pf.fetchJson("https://provider.fixture.invalid/data",{attempts:2,
    fetchFn:async()=>{active++;peak=Math.max(peak,active);providerCalls++;await delay(2);active--;return {status:200,headers:{get:()=>null},json:async()=>({fixture:true})};}});
  queueTimes.push(performance.now()-t);return result;
}));
const providerElapsedMs=performance.now()-providerStart;
assert.ok(results.every(r=>r.kind==="ok"));assert.ok(peak<=4);assert.equal(providerCalls,results.length);
let retryCalls=0, waits=[];
const retry=await pf.fetchJson("https://retry.fixture.invalid/data",{attempts:2,
  fetchFn:async()=>{retryCalls++;return {status:429,headers:{get:()=> "999"},json:async()=>({})};},
  delayFn:async ms=>waits.push(ms)});
assert.equal(retryCalls,2);assert.equal(retry.kind,"unavailable");assert.equal(waits[0],30000);

const schema=await source("cf-worker/migrations/0001_price_snapshots.sql");
const d1Samples=[];
for(const count of pilot?[1000,10000,100000]:[1000]){
  const db=new DatabaseSync(":memory:");db.exec(schema);
  const ins=db.prepare("INSERT OR IGNORE INTO price_snapshots(chain,address,price_usd,liquidity_usd,observed_at,source) VALUES (?,?,?,?,?,?)");
  db.exec("BEGIN");for(let i=0;i<count;i++)ins.run("ethereum","fixture-"+(i%100),1+i,100,1700000000000+Math.floor(i/100)*900000,"fixture");db.exec("COMMIT");
  ins.run("ethereum","fixture-0",999,100,1700000000000,"fixture"); // duplicate rejected by unique index
  ins.run("base","fixture-0",77,100,1700000000000,"fixture");
  env.weaver_snapshots={prepare(sql){return {bind(...args){return {first:async()=>db.prepare(sql).get(...args)};}};}};
  const q="/snapshot/query?chain=ethereum&address=fixture-0&at=1700000000000";
  const times=[];
  for(let i=0;i<(pilot?50:5);i++){const t=performance.now();const r=await request(q);assert.equal(r.status,200);const b=await r.json();assert.equal(b.snapshot.price_usd,1);times.push(performance.now()-t);}
  const other=await request(q.replace("ethereum","base"));assert.equal((await other.json()).snapshot.price_usd,77);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM price_snapshots").get().n,count+1);
  const plan=db.prepare("EXPLAIN QUERY PLAN SELECT * FROM price_snapshots WHERE chain=? AND address=? AND observed_at>=? AND observed_at<=? ORDER BY ABS(observed_at-?) ASC LIMIT 1").all("ethereum","fixture-0",1699999100000,1700000900000,1700000000000).map(x=>x.detail);
  d1Samples.push({rows:count+1,...stats(times),queryPlan:plan});db.close();
}

// Browser market cache source, isolated VM + fictional storage/provider.
// Diagnostic gaps remain observations, NOT silently promoted to passes.
let clock=1700000000000, browserCalls=0, browserOffline=false, lastMark;
class FakeDate extends Date {static now(){return clock;}}
const memory=new Map();
const storage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)};
const W={dataHealth:{mark:(resource,m)=>{lastMark={resource,...m};}},store:{get:()=>({}),set:()=>{}}};
const sandbox={window:{W},W,localStorage:storage,Date:FakeDate,URL,AbortController,setTimeout,clearTimeout,console:{log(){},warn(){},error(){}},
  fetch:async()=>{browserCalls++;if(browserOffline)throw Error("fixture unavailable");return {ok:true,json:async()=>({data:[{value:"37",value_classification:"Fear",timestamp:"1699999900"}]})};}};
runInNewContext(await source("js/api/prices.js"),sandbox);
await W.api.fearGreed(); const originalMark=lastMark.observedAt;
clock+=10000;await W.api.fearGreed();
assert.equal(browserCalls,1);
observe("browser-cache-preserves-observedAt",originalMark,lastMark.observedAt,originalMark===lastMark.observedAt);
clock+=60000;browserOffline=true;const fallback=await W.api.fearGreed();
observe("browser-stale-fallback-retains-existing-data","37",fallback.value,fallback.value==="37");

// Same-origin service worker uses a separate fake cache and fetch, no browser
// network. A fictional private/no-store response must not become a cache entry.
const swCache=new FixtureCache(), listeners={};
const swSelf={addEventListener:(event,handler)=>{listeners[event]=handler;}};
runInNewContext(await source("sw.js"),{self:swSelf,location:{origin:local},URL,Request,Response,AbortController,setTimeout,clearTimeout,
  caches:{open:async()=>swCache},fetch:async()=>json({fixture:"private-placeholder"},200,{"cache-control":"private, no-store"})});
let swReply;listeners.fetch({request:new Request(local+"/private-fixture"),respondWith:p=>{swReply=p;},waitUntil:()=>{}});
await swReply;
observe("service-worker-no-store-not-cached",0,swCache.writes,swCache.writes===0);

assert.equal(blockedNetwork,0,"all provider requests must match fixtures; no network access");
const result={schema:"sc-w01-offline/v1",mode,environment:{node:process.version,platform:platform(),arch:arch(),cpuCount:cpus().length,totalMemoryBytes:totalmem()},scope:"in-process handlers and fictional VM; not deployed capacity",cacheRuns:samples,distinct:distinct.metrics,publicSnapshot:snapshotSamples,providerQueue:{...stats(queueTimes),elapsedMs:+providerElapsedMs.toFixed(1),peak,providerCalls,retryCalls,retryWaitMs:waits},d1:d1Samples,expected429:{sequential:limited.status,rateBurst:rateBurst.metrics.statuses,budgetBurst:budgetBurst.metrics.statuses},observations,network:{externalCalls:0,unmatchedFixtures:blockedNetwork}};
console.log(JSON.stringify(result));
