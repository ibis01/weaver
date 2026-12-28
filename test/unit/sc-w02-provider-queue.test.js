'use strict';

// Source entrypoint, fictional responses only; no real provider/Worker calls.
const assert = require('node:assert/strict');
const P = require('../../js/api/provider-fetch.js');
const tick = () => new Promise((resolve) => setImmediate(resolve));
const response = (body = { fixture: true }, status = 200) => ({
  status, headers: { get: () => null }, json: async () => body,
});
function latch() {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  return { wait, release };
}
const reason = (r, why, attempts) => {
  assert.equal(r.kind, 'unavailable');
  assert.equal(r.ok, false);
  assert.equal(r.value, null);
  assert.equal(r.attempts, attempts);
  assert.ok(r.errors.includes(why), r.errors.join(','));
};

describe('SC-W02 — bounded provider admission and cancellation', function () {
  it('bounds 200 overlapping requests, cancels 20 queued demands, and never exceeds active cap', async () => {
    const url = 'https://scw02-burst.fixture.invalid/';
    const hold = latch();
    const controls = Array.from({ length: 200 }, () => new AbortController());
    let calls = 0, active = 0, peak = 0;
    const settled = controls.map((c, i) => P.fetchJson(url + i, {
      attempts: 1, signal: c.signal, isEmpty: () => true,
      fetchFn: async () => {
        calls++; active++; peak = Math.max(peak, active);
        await hold.wait; active--;
        return response([]);
      },
    }));
    try {
      await tick();
      assert.equal(calls, 4);
      assert.equal(P.queueSnapshot(new URL(url).origin).pending, 128);
      for (let i = 4; i < 24; i++) controls[i].abort('private caller detail');
      await tick();
      assert.equal(P.queueSnapshot(new URL(url).origin).pending, 108);
      for (let i = 4; i < 24; i++) reason(await settled[i], 'cancelled', 0);
      for (let i = 132; i < 200; i++) reason(await settled[i], 'queue-overflow', 0);
    } finally { hold.release(); }
    const results = await Promise.all(settled);
    assert.equal(calls, 112);
    assert.equal(peak, 4);
    assert.equal(results.filter((r) => r.kind === 'confirmed-empty').length, 112);
    assert.equal(results.filter((r) => r.kind === 'unavailable').length, 88);
    assert.equal(P.queueSnapshot(new URL(url).origin).pending, 0);
    assert.equal(P.inFlightSnapshot(new URL(url).origin).inFlight, 0);
  });

  it('lower configured limit is respected, and later higher-cap calls cannot leapfrog FIFO', async () => {
    const url = 'https://scw02-fifo.fixture.invalid/';
    const calls = [], holds = Array.from({ length: 4 }, latch);
    const pending = [0,1,2,3].map((i) => P.fetchJson(url + i, {
      maxInFlightPerOrigin: i < 3 ? 2 : 4, attempts: 1,
      fetchFn: async () => { calls.push(i); await holds[i].wait; return response(); },
    }));
    try {
      await tick(); assert.deepEqual(calls,[0,1]);
      holds[0].release(); await tick(); assert.deepEqual(calls,[0,1,2]);
      holds[1].release(); await tick(); assert.deepEqual(calls,[0,1,2,3]);
      assert.equal(P.inFlightSnapshot(new URL(url).origin).highWater,2);
    } finally { holds.forEach((h) => h.release()); }
    assert.ok((await Promise.all(pending)).every((r) => r.kind === 'ok'));
  });

  it('global pending bound also prevents many origins accumulating unlimited waiters', async () => {
    const hold = latch(); let calls = 0;
    const pending = [];
    for (let origin = 0; origin < 5; origin++) {
      for (let i = 0; i < 132; i++) pending.push(P.fetchJson('https://scw02-total-'+origin+'.fixture.invalid/'+i,{
        attempts: 1, fetchFn: async () => { calls++; await hold.wait; return response(); },
      }));
    }
    try {
      await tick();
      assert.equal(calls,20);
      assert.equal(P.queueSnapshot().totalPending,512);
      for (let i = 532; i < 660; i++) reason(await pending[i], 'queue-overflow', 0);
    } finally { hold.release(); }
    const results = await Promise.all(pending);
    assert.equal(calls,532);
    assert.equal(results.filter((r) => r.kind === 'unavailable').length,128);
    assert.equal(P.queueSnapshot().totalPending,0);
  });

  it('refuses pre-aborted calls without an attempt or confirmed-empty signal', async () => {
    const c = new AbortController(); c.abort('not emitted');
    let calls = 0;
    const r = await P.fetchJson('https://scw02-preabort.fixture.invalid/x',{
      signal:c.signal,isEmpty:()=>true,fetchFn:async()=>{calls++;return response([])},
    });
    reason(r,'cancelled',0); assert.equal(calls,0);
    assert.ok(!r.errors.join(' ').includes('not emitted'));
  });

  it('cancellation between immediate admission and the first await does not issue an attempt', async()=>{
    const origin='https://scw02-admission-race.fixture.invalid',c=new AbortController();let calls=0;
    const pending=P.fetchJson(origin+'/x',{signal:c.signal,fetchFn:async()=>{calls++;return response()}});
    c.abort();reason(await pending,'cancelled',0);assert.equal(calls,0);
    assert.equal(P.inFlightSnapshot(origin).inFlight,0);
  });

  it('queued timeout and end-to-end deadline release waiters before a provider attempt', async () => {
    const origin = 'https://scw02-queue-deadline.fixture.invalid';
    const hold = latch(); let calls = 0;
    const fetchFn=async()=>{calls++;await hold.wait;return response()};
    const first=P.fetchJson(origin+'/first',{maxInFlightPerOrigin:1,attempts:1,fetchFn});
    try {
      await tick();
      const queue=P.fetchJson(origin+'/queue',{maxInFlightPerOrigin:1,queueTimeoutMs:20,deadlineMs:1000,fetchFn});
      const deadline=P.fetchJson(origin+'/deadline',{maxInFlightPerOrigin:1,queueTimeoutMs:1000,deadlineMs:20,fetchFn});
      reason(await queue,'queue-timeout',0);
      reason(await deadline,'deadline-exceeded',0);
      assert.equal(calls,1);
      assert.equal(P.queueSnapshot(origin).pending,0);
    } finally {hold.release();}
    assert.equal((await first).kind,'ok');await tick();assert.equal(calls,1);
  });

  it('a zero waiting limit refuses admission and leaves the active lease unchanged', async()=>{
    const origin='https://scw02-zeroqueue.fixture.invalid',hold=latch();
    let calls=0;const fetchFn=async()=>{calls++;await hold.wait;return response()};
    const first=P.fetchJson(origin+'/1',{maxInFlightPerOrigin:1,fetchFn});
    try{await tick();reason(await P.fetchJson(origin+'/2',{maxInFlightPerOrigin:1,maxPendingPerOrigin:0,fetchFn}),'queue-overflow',0);assert.equal(calls,1);}finally{hold.release();}
    await first;assert.equal(P.inFlightSnapshot(origin).inFlight,0);
  });

  it('active caller cancellation settles promptly but retains a noncooperative physical lease', async()=>{
    const origin='https://scw02-active-cancel.fixture.invalid',hold=latch();
    const c=new AbortController();let calls=0;
    const first=P.fetchJson(origin+'/1',{maxInFlightPerOrigin:1,signal:c.signal,attempts:2,
      fetchFn:async()=>{calls++;await hold.wait;return response()}});
    try {
      await tick();c.abort();
      reason(await first,'cancelled',1);
      assert.equal(P.inFlightSnapshot(origin).inFlight,1);
      const queued=await P.fetchJson(origin+'/2',{maxInFlightPerOrigin:1,maxPendingPerOrigin:0,fetchFn:async()=>{calls++;return response()}});
      reason(queued,'queue-overflow',0);assert.equal(calls,1);
    } finally { hold.release(); }
    await tick();assert.equal(P.inFlightSnapshot(origin).inFlight,0);
    const after=await P.fetchJson(origin+'/3',{maxInFlightPerOrigin:1,fetchFn:async()=>{calls++;return response()}});
    assert.equal(after.kind,'ok');assert.equal(calls,2);
  });

  it('noncooperative attempt timeout never starts a retry while original transport is unsettled', async()=>{
    const origin='https://scw02-attempt-timeout.fixture.invalid',hold=latch();let calls=0;
    try{
      const r=await P.fetchJson(origin+'/x',{attempts:3,maxInFlightPerOrigin:1,timeoutMs:20,deadlineMs:1000,fetchFn:async()=>{calls++;await hold.wait;return response()}});
      reason(r,'timeout:unsettled-attempt',1);assert.equal(calls,1);assert.equal(P.inFlightSnapshot(origin).inFlight,1);
    }finally{hold.release()}
    await tick();assert.equal(P.inFlightSnapshot(origin).inFlight,0);
  });

  it('a cooperative timed-out transport can retry only after prior I/O actually settles', async()=>{
    let calls=0,active=0,peak=0;
    const r=await P.fetchJson('https://scw02-cooperative.fixture.invalid/x',{
      attempts:2,timeoutMs:20,deadlineMs:1000,delayFn:async()=>{},
      fetchFn:async(_url,{signal})=>{
        calls++;active++;peak=Math.max(peak,active);
        try{
          if(calls===1)await new Promise((_r,reject)=>signal.addEventListener('abort',()=>{const e=new Error('fixture timeout');e.name='AbortError';reject(e)},{once:true}));
          return response();
        }finally{active--;}
      },
    });
    assert.equal(r.kind,'ok');assert.equal(r.attempts,2);assert.equal(calls,2);assert.equal(peak,1);
  });

  it('cancellation during a retry delay prevents another attempt and releases admission', async()=>{
    const origin='https://scw02-backoff.fixture.invalid',c=new AbortController(),hold=latch();
    let calls=0,backoff=0;
    const pending=P.fetchJson(origin+'/x',{attempts:3,signal:c.signal,
      fetchFn:async()=>{calls++;return response(null,429)},
      delayFn:async()=>{backoff++;await hold.wait;},
    });
    try{
      await tick();assert.equal(backoff,1);c.abort();
      reason(await pending,'cancelled',1);assert.equal(calls,1);assert.equal(P.inFlightSnapshot(origin).inFlight,0);
    }finally{hold.release()}
  });

  it('end-to-end deadline includes retry wait, not just the individual network attempt', async()=>{
    const origin='https://scw02-overall.fixture.invalid',hold=latch();let calls=0;
    try {
      const r=await P.fetchJson(origin+'/x',{attempts:3,deadlineMs:30,timeoutMs:1000,
        fetchFn:async()=>{calls++;return response(null,503)},delayFn:async()=>hold.wait});
      reason(r,'deadline-exceeded',1);assert.equal(calls,1);
    }finally{hold.release()}
    assert.equal(P.inFlightSnapshot(origin).inFlight,0);
  });

  it('aborted response-body parsing is unavailable, not invalid/empty, and retains lease until settled', async()=>{
    const origin='https://scw02-body.fixture.invalid',hold=latch(),c=new AbortController();
    let parsed=false;
    const pending=P.fetchJson(origin+'/x',{signal:c.signal,isEmpty:()=>true,fetchFn:async()=>({
      status:200,headers:{get:()=>null},json:async()=>{parsed=true;await hold.wait;return []},
    })});
    try{
      await tick();assert.equal(parsed,true);c.abort();
      reason(await pending,'cancelled',1);assert.equal(P.inFlightSnapshot(origin).inFlight,1);
    }finally{hold.release()}
    await tick();assert.equal(P.inFlightSnapshot(origin).inFlight,0);
  });

  it('metrics distinguish queue refusals and real attempts; caller listener is cleaned',async()=>{
    const c=new AbortController();
    let additions=0,removals=0;const add=c.signal.addEventListener.bind(c.signal),remove=c.signal.removeEventListener.bind(c.signal);
    c.signal.addEventListener=(...args)=>{additions++;return add(...args)};
    c.signal.removeEventListener=(...args)=>{removals++;return remove(...args)};
    const counts=new Map(),run={count:(k,v)=>counts.set(k,(counts.get(k)||0)+v),gauge:()=>{}};
    c.abort();
    const r=await P.fetchJson('https://scw02-metrics.fixture.invalid/x',{signal:c.signal,run,fetchFn:async()=>{throw Error('should not run')}});
    reason(r,'cancelled',0);assert.equal(additions,removals);
    assert.equal(counts.get('provider-fetch:cancelled'),1);
    assert.equal(counts.get('provider-fetch:outcome:unavailable'),1);
    assert.equal(counts.get('provider-fetch:attempts')||0,0);
  });
});
