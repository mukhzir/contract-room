import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {DatabaseSync} from 'node:sqlite';
import {Worker} from 'node:worker_threads';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createComparator} from '../src/comparator.js';
import {openStore} from '../src/db/store.js';
import {apiServer,credentials} from '../src/http.js';
import baseline from '../examples/baseline.json' with {type:'json'};
import consumers from '../examples/consumers.json' with {type:'json'};
import proposal from '../examples/proposal.json' with {type:'json'};
import compatible from '../examples/compatible.json' with {type:'json'};
import orders from '../examples/orders.json' with {type:'json'};
import regional from '../examples/orders-regional.json' with {type:'json'};
import signOut from '../examples/delete.json' with {type:'json'};
import empty from '../examples/delete-204.json' with {type:'json'};

const secret = () => randomBytes(32).toString('base64url');
const writer = secret(), reader = secret();
const approval = {kind:'approved',note:'OK'};

async function setup(t,makeComparator,seed=()=>({baseline,proposal,consumers}),path=':memory:',waitForLock) {
  const log = [];
  const store = openStore(path,seed,makeComparator,waitForLock);
  const server = apiServer(store,{auth:credentials(writer,reader),log:line=>log.push(JSON.parse(line))});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    store.close();
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  const call = (key, method='GET', tag, body, path='/api/review',extra={}) =>
    fetch(url + path,{method,headers:{Authorization:'Bearer ' + key,'Content-Type':'application/json',
      ...(tag ? {'If-Match':tag} : {}),...extra},body:typeof body === 'string' ? body : JSON.stringify(body)});
  return {call,url,log,store};
}

test('server enforces identity, roles, conditions, cache validation and decision policy', async t => {
  const {call,url,log} = await setup(t);
  assert.throws(() => credentials(writer,writer));
  assert.throws(() => credentials('short',reader));
  assert.equal((await fetch(url + '/healthz')).status,200);
  assert.equal((await call('bad')).status,401);
  const head = await call(reader);
  const first = head.headers.get('etag');
  assert.equal((await call(reader,'GET',null,undefined,'/api/review',{'If-None-Match':first})).status,304);
  assert.equal((await call(reader,'POST',null,approval)).status,428);
  assert.equal((await call(reader,'POST',first,approval)).status,409);
  assert.equal((await call(writer,'POST',first,approval)).status,403);
  assert.equal((await call(reader,'PUT',first,{spec:compatible})).status,403);
  const submitted = await call(writer,'PUT',first,{spec:compatible});
  const second = submitted.headers.get('etag');
  assert.notEqual(first,second);
  assert.equal((await call(reader,'POST',first,approval)).status,412);
  const concurrent = await Promise.all([call(reader,'POST',second,approval),call(reader,'POST',second,approval)]);
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,412]);
  const saved = await (await call(reader)).json();
  assert.equal(saved.decision,'approved');
  const metrics = await (await call(reader,'GET',null,undefined,'/api/metrics')).json();
  assert.ok(metrics.conflicts >= 3);
  assert.ok(log.every(l => l.id && !JSON.stringify(l).includes(reader) && !JSON.stringify(l).includes(writer)));
});

test('query requirements and ambiguous removals block approval, duplicate names preserve the head',async t=>{
  const {call} = await setup(t,undefined,()=>({baseline:orders,proposal:orders,consumers:[]}));
  const head = (await call(reader)).headers.get('etag');
  const duplicate = structuredClone(regional);
  const params = duplicate.paths['/orders'].get.parameters;
  params.push(params[0]);
  assert.equal((await call(writer,'PUT',head,{spec:duplicate})).status,422);
  const submitted = await call(writer,'PUT',head,{spec:regional});
  assert.equal(submitted.status,200);
  const tag = submitted.headers.get('etag');
  const {current} = await submitted.json();
  assert.equal(current.report.findings[0].requestLine,'GET /orders?team+id=example');
  assert.equal((await call(reader,'POST',tag,approval)).status,409);
  const removed = structuredClone(orders);
  removed.paths['/orders'].parameters.pop();
  const unsure = await call(writer,'PUT',tag,{spec:removed});
  assert.equal((await unsure.json()).current.report.status,'unknown');
  const next = unsure.headers.get('etag');
  assert.equal((await call(reader,'POST',next,approval)).status,409);
  const fixed = await call(writer,'PUT',next,{spec:orders});
  assert.equal((await call(reader,'POST',fixed.headers.get('etag'),approval)).status,200);
});

test('204 reviews block unsafe approvals and preserve the bodyless finding in SQLite',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'contract-empty-'));
  const path = join(dir,'room.db');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const seed = ()=>({baseline:signOut,proposal:signOut,consumers:[]});
  const {call} = await setup(t,undefined,seed,path);
  let tag = (await call(reader)).headers.get('etag');
  const unsupported = structuredClone(empty);
  unsupported.paths['/session'].delete.responses[204].headers = {};
  for (const [spec,status] of [[empty,'breaking'],[unsupported,'unknown'],[signOut,'clear']]) {
    const submitted = await call(writer,'PUT',tag,{spec});
    assert.equal(submitted.status,200);
    tag = submitted.headers.get('etag');
    assert.equal((await submitted.json()).current.report.status,status);
    assert.equal((await call(reader,'POST',tag,approval)).status,status === 'clear' ? 200 : 409);
  }
  const peer = openStore(path);
  try {
    const [finding] = peer.revision(2).report.findings;
    assert.equal(finding.responseStatus,204);
    assert.equal(finding.example,null);
    assert.equal(peer.revision(3).report.status,'unknown');
    assert.equal(peer.state().data.decision,'approved');
  } finally { peer.close(); }
});

test('bounds untrusted input and rejects malformed JSON, even in a streamed upload', async t => {
  const {call,url} = await setup(t);
  const tag = (await call(writer)).headers.get('etag');
  for (const text of ['{}','{','{"a":1,"a":2}']) assert.equal((await call(writer,'PUT',tag,text)).status,422);
  assert.equal((await call(writer,'PUT',tag,'{}','/api/review',{'Content-Type':'text/plain'})).status,415);
  const huge = 'x'.repeat(1048577);
  assert.equal((await call(writer,'PUT',tag,huge)).status,413);
  const response = await fetch(url + '/api/review',{method:'PUT',headers:{'Content-Type':'application/json',
    Authorization:'Bearer ' + writer,'If-Match':tag},body:(async function*(){yield huge;})(),duplex:'half'});
  assert.equal(response.status,413);
  assert.equal((await call(reader,'GET',null,undefined,'/api/revisions/999')).status,404);
  assert.equal((await call(writer)).headers.get('etag'),tag);
});

test('demo process starts on loopback, serves the UI and refuses a foreign origin', {timeout:15000}, async t => {
  const proc = spawn(process.execPath,['src/main.js','--demo'],{env:{...process.env,PORT:'0'}});
  const lines = createInterface({input:proc.stdout});
  t.after(() => { lines.close();proc.kill(); });
  const [line] = await once(lines,'line');
  const {url} = JSON.parse(line);
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
  const root = await fetch(url);
  assert.match(await root.text(),/Contract Room/);
  assert.match(root.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal((await fetch(url+'/api/session',{headers:{Origin:'http://other.example'}})).status,403);
  assert.equal((await (await fetch(url+'/api/session')).json()).role,'demo');
});

test('busy comparison leaves reads and decisions available and cannot commit over a decision',
  {timeout:15000}, async t => {
    const gate = new Int32Array(new SharedArrayBuffer(4));
    const started = Promise.withResolvers();
    const {call} = await setup(t,context=>createComparator(context,{
      spawn(data) {
        const worker = new Worker(new URL('./held-worker.js',import.meta.url),{workerData:{...data,gate}});
        started.resolve();
        return worker;
      }
    }));
    const tag = (await call(reader)).headers.get('etag');
    const body = {spec:compatible};
    const slow = call(writer,'PUT',tag,body);
    let decision;
    try {
      await started.promise;
      const busy = await call(writer,'PUT',tag,body);
      assert.equal(busy.status,503);
      assert.equal((await busy.json()).writeRejected,true);
      assert.equal(busy.headers.get('retry-after'),'1');
      assert.equal((await call(reader,'PUT',tag,body)).status,403);
      assert.equal((await call(reader,'GET',null,undefined,'/api/review',{'If-None-Match':tag})).status,304);
      decision = await call(reader,'POST',tag,{kind:'changes_requested',note:'Keep ETA.'});
      assert.equal(decision.status,200);
      assert.equal((await call(writer,'PUT',tag,body)).status,412);
    } finally {
      Atomics.store(gate,0,1);
      Atomics.notify(gate,0);
    }
    assert.equal((await slow).status,412);
    const current = await call(reader);
    assert.equal(current.headers.get('etag'),decision.headers.get('etag'));
    const state = await current.json();
    assert.equal(state.current.id,1);
    assert.deepEqual(state.events.map(e=>e.kind),['changes_requested','submitted']);
    const metrics = await (await call(reader,'GET',null,undefined,'/api/metrics')).json();
    assert.equal(metrics.comparisonUnavailable,1);
    const next = await call(writer,'PUT',current.headers.get('etag'),body);
    assert.equal(next.status,200);
    assert.equal((await next.json()).current.id,2);
  });

const cacheStats = async call => (await (await call(reader,'GET',null,undefined,'/api/metrics')).json()).reviewCache;
const conditional = (call,tag) => call(reader,'GET',null,undefined,'/api/review',{'If-None-Match':tag});

async function sharedRoom(t,makeComparator,waitForLock) {
  const dir = mkdtempSync(join(tmpdir(),'review-reads-'));
  const file = join(dir,'room.db');
  const room = await setup(t,makeComparator,()=>({baseline,proposal:compatible,consumers}),file,waitForLock);
  const peer = openStore(file);
  t.after(()=>{
    peer.close();
    rmSync(dir,{recursive:true,force:true});
  });
  return {...room,peer,file};
}

test('a warm review still authenticates each request and keeps per-request headers separate',async t=>{
  const {call} = await setup(t);
  const first = await call(reader);
  const tag = first.headers.get('etag');
  const body = await first.text();
  assert.equal((await call('bad')).status,401);
  assert.equal((await call('bad','GET',null,undefined,'/api/review',{'If-None-Match':tag})).status,401);
  assert.equal((await conditional(call,tag)).status,304);
  const hit = await call(writer);
  assert.equal(hit.headers.get('etag'),tag);
  assert.notEqual(hit.headers.get('x-request-id'),first.headers.get('x-request-id'));
  assert.equal(hit.headers.get('cache-control'),'no-store');
  assert.equal(await hit.text(),body);
  assert.deepEqual(await cacheStats(call),{hits:1,misses:1,oversized:0,bytes:Buffer.byteLength(body)});
  assert.equal((await call(reader,'POST',tag,approval)).status,409);
  assert.equal(await (await call(reader)).text(),body);
  assert.equal((await cacheStats(call)).hits,2);
});

test('external decisions invalidate the same revision and external submissions replace its report',async t=>{
  const {call,peer} = await sharedRoom(t);
  const first = await call(reader);
  const tag = first.headers.get('etag');
  const original = await first.json();
  const approved = await peer.decide(tag,approval,'reviewer');
  const changed = await conditional(call,tag);
  assert.equal(changed.status,200);
  assert.equal(changed.headers.get('etag'),approved.etag);
  assert.deepEqual(await changed.json(),JSON.parse(JSON.stringify(approved.data)));
  assert.equal(approved.data.current.id,original.current.id);
  assert.equal((await conditional(call,approved.etag)).status,304);
  const next = await peer.submit(approved.etag,JSON.stringify({spec:proposal}),'publisher');
  const fresh = await call(reader);
  assert.equal(fresh.headers.get('etag'),next.etag);
  assert.equal(await fresh.text(),JSON.stringify(next.data));
  assert.equal(next.data.current.report.status,'breaking');
  assert.equal((await call(reader,'POST',approved.etag,approval)).status,412);
  assert.equal((await call(reader,'POST',next.etag,approval)).status,409);
  assert.equal(await (await call(writer)).text(),JSON.stringify(next.data));
  assert.equal((await cacheStats(call)).misses,3);
});

test('a commit between tag lookup and reload cannot label new bytes with an older tag',async t=>{
  const {call,peer,store} = await sharedRoom(t);
  const tag = (await call(reader)).headers.get('etag');
  const submitted = await peer.submit(tag,JSON.stringify({spec:baseline}),'publisher');
  const getTag = store.currentTag;
  let pendingDecision;
  store.currentTag = () => {
    const observed = getTag();
    store.currentTag = getTag;
    pendingDecision = peer.decide(observed,approval,'reviewer');
    return observed;
  };
  const response = await conditional(call,tag);
  assert.equal(response.status,200);
  const decision = await pendingDecision;
  assert.notEqual(submitted.etag,decision.etag);
  assert.equal(response.headers.get('etag'),decision.etag);
  assert.equal(await response.text(),JSON.stringify(decision.data));
  assert.equal((await conditional(call,decision.etag)).status,304);
  assert.equal(await (await conditional(call,submitted.etag)).text(),JSON.stringify(decision.data));
});

test('an external approval wins while a publisher compares against the warm head', {timeout:15000},async t=>{
  const gate = new Int32Array(new SharedArrayBuffer(4));
  const started = Promise.withResolvers();
  const {call,peer} = await sharedRoom(t,context=>createComparator(context,{
    spawn(data) {
      const worker = new Worker(new URL('./held-worker.js',import.meta.url),{workerData:{...data,gate}});
      started.resolve();
      return worker;
    }
  }));
  const tag = (await call(reader)).headers.get('etag');
  const pending = call(writer,'PUT',tag,{spec:proposal});
  let approved;
  try {
    await started.promise;
    approved = await peer.decide(tag,approval,'reviewer');
    const fresh = await conditional(call,tag);
    assert.equal(fresh.headers.get('etag'),approved.etag);
    assert.equal(await fresh.text(),JSON.stringify(approved.data));
  } finally {
    Atomics.store(gate,0,1);
    Atomics.notify(gate,0);
  }
  assert.equal((await pending).status,412);
  const final = await call(reader);
  assert.equal(final.headers.get('etag'),approved.etag);
  assert.equal(await final.text(),JSON.stringify(approved.data));
  assert.equal((await cacheStats(call)).hits,1);
});

test('oversized UTF-8 responses evict the previous snapshot and remain readable',async t=>{
  const base = {...baseline,info:{...baseline.info,title:'界'.repeat(100000)}};
  const {call} = await setup(t,undefined,()=>({baseline:base,proposal,consumers}));
  const first = await call(reader);
  await first.arrayBuffer();
  assert.ok((await cacheStats(call)).bytes > 0);
  const spec = {...compatible,info:{...compatible.info,title:'界'.repeat(280000)}};
  const updated = await call(writer,'PUT',first.headers.get('etag'),{spec});
  assert.equal(updated.status,200);
  const text = await updated.text();
  assert.ok(text.length < 1048576 && Buffer.byteLength(text) > 1048576);
  const tag = updated.headers.get('etag');
  assert.equal((await conditional(call,tag)).status,304);
  assert.equal(await (await call(reader)).text(),text);
  assert.deepEqual(await cacheStats(call),{hits:0,misses:2,oversized:2,bytes:0});
  const small = await call(writer,'PUT',tag,{spec:compatible});
  assert.equal(small.status,200);
  assert.equal(await (await call(reader)).text(),await small.text());
  assert.equal((await cacheStats(call)).hits,1);
});

// Hold an actual WAL writer. Control only the retry timer so no assertions
// depend on the speed of the host or the event loop.
async function contended(t,method,duringWait) {
  const entered = Promise.withResolvers(), resume = Promise.withResolvers();
  const delays = [];
  const room = await sharedRoom(t,undefined,ms=>{
    delays.push(ms);
    entered.resolve();
    return resume.promise;
  });
  const {call,file} = room;
  const first = await call(reader);
  const tag = first.headers.get('etag');
  const initial = await first.text();
  const db = new DatabaseSync(file);
  const send = () => method === 'POST' ? call(reader,'POST',tag,approval) : call(writer,'PUT',tag,{spec:proposal});
  db.exec('BEGIN IMMEDIATE');
  const pending = send();
  try {
    await Promise.race([entered.promise,pending.then(r=>assert.fail('Unexpected early status '+r.status))]);
    await duringWait?.({...room,db,tag,initial});
    resume.resolve();
    const result = await pending;
    return {...room,tag,initial,delays,result,send};
  } finally {
    db.close();
    resume.resolve();
  }
}

test('a waiting approval allows reads, sheds extra writes and commits once after release',async t=>{
  const {result,call,delays,send} = await contended(t,'POST',async ({call,db,tag,initial})=>{
    assert.equal(await (await call(reader)).text(),initial);
    assert.equal((await conditional(call,tag)).status,304);
    assert.equal((await call(reader,'GET',null,undefined,'/healthz')).status,200);
    assert.equal((await call(writer,'POST',tag,approval)).status,403);
    for (const extra of [await call(reader,'POST',tag,approval),await call(writer,'PUT',tag,{spec:proposal})]) {
      assert.equal(extra.status,503);
      assert.equal(extra.headers.get('retry-after'),'1');
    }
    db.exec('ROLLBACK');
  });
  assert.deepEqual(delays,[10]);
  assert.equal(result.status,200);
  const updated = await result.json();
  assert.deepEqual(updated.events.map(e=>e.kind),['approved','submitted']);
  assert.deepEqual(await (await call(reader)).json(),updated);
  assert.equal((await send()).status,412);
  const metrics = await (await call(reader,'GET',null,undefined,'/api/metrics')).json();
  assert.equal(metrics.databaseBusy,2);
  assert.equal(metrics.comparisonUnavailable,0);
});

for (const method of ['PUT','POST']) {
  test(method+' rechecks the tag after an external decision wins the write lock',async t=>{
    const {call,peer,result,tag} = await contended(t,method,async ({db,call,initial})=>{
      db.exec("INSERT INTO events(revision,kind,actor,note) VALUES(1,'changes_requested','reviewer','Retain ETA')");
      assert.equal(await (await call(reader)).text(),initial);
      db.exec('COMMIT');
    });
    assert.equal(result.status,412);
    const saved = peer.state();
    assert.equal(saved.data.current.id,1);
    assert.deepEqual(saved.data.events.map(e=>e.kind),['changes_requested','submitted']);
    const refresh = await conditional(call,tag);
    assert.equal(refresh.headers.get('etag'),saved.etag);
    assert.equal(await refresh.text(),JSON.stringify(saved.data));
    assert.equal((await conditional(call,saved.etag)).status,304);
  });

  test(method+' exhausts bounded retries with no partial writes and recovers exactly once',async t=>{
    const {call,peer,result,tag,delays,send,initial} = await contended(t,method);
    assert.deepEqual(delays,[10,20,40,80,100,100,100,100,100,100]);
    assert.equal(result.status,503);
    assert.equal(result.headers.get('retry-after'),'1');
    const failure = await result.json();
    assert.equal(failure.id,result.headers.get('x-request-id'));
    assert.equal(failure.writeRejected,true);
    assert.equal(peer.currentTag(),tag);
    assert.equal(await (await call(reader)).text(),initial);
    assert.throws(()=>peer.revision(2),{status:404});
    assert.equal((await send()).status,200);
    assert.equal((await send()).status,412);
    const {events,current,decision} = peer.state().data;
    assert.equal(events.length,2);
    assert.equal(current.id,method === 'PUT' ? 2 : 1);
    assert.equal(decision,method === 'PUT' ? 'submitted' : 'approved');
  });
}
