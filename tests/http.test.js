import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {Worker} from 'node:worker_threads';
import {createComparator} from '../src/comparator.js';
import {openStore} from '../src/db/store.js';
import {apiServer,credentials} from '../src/http.js';
import baseline from '../examples/baseline.json' with {type:'json'};
import consumers from '../examples/consumers.json' with {type:'json'};
import proposal from '../examples/proposal.json' with {type:'json'};
import compatible from '../examples/compatible.json' with {type:'json'};

const secret = () => randomBytes(32).toString('base64url');
const writer = secret(), reader = secret();
const approval = {kind:'approved',note:'OK'};

async function setup(t,makeComparator) {
  const log = [];
  const store = openStore(':memory:',()=>({baseline,proposal,consumers}),makeComparator);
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
  return {call,url,log};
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
