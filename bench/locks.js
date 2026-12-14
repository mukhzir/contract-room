import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {arch,cpus,platform,tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {openStore} from '../src/db/store.js';
import {apiServer,credentials} from '../src/http.js';
import baseline from '../examples/baseline.json' with {type:'json'};
import compatible from '../examples/compatible.json' with {type:'json'};

const rounds = 5, probeOffsetMs = 50;
const approval = {kind:'approved',note:'Lock trial'};

// Signal the driver after the authenticated POST body arrives. Separate
// processes keep lock release and probe timers independent of the server.
async function serve(file) {
  const key = ()=>randomBytes(32).toString('hex');
  const publisher = key(), reviewer = key();
  const store = openStore(file,()=>({baseline,proposal:compatible,consumers:[]}));
  const observed = {...store,decide(...args) {
    if (args[1].note === approval.note) process.send({started:Date.now()});
    return store.decide(...args);
  }};
  const server = apiServer(observed,{auth:credentials(publisher,reviewer),log:()=>{}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  process.send({publisher,reviewer,url:'http://127.0.0.1:'+server.address().port});
  await once(process,'message');
  server.close(()=>store.close());
}

async function measure() {
  const dir = mkdtempSync(join(tmpdir(),'contract-locks-'));
  const file = join(dir,'room.sqlite');
  const child = fork(new URL(import.meta.url),[file],{timeout:120000});
  const exit = once(child,'exit');
  const receive = ()=>Promise.race([once(child,'message').then(([data])=>data),
    exit.then(()=>{throw Error('Benchmark server stopped early.');})]);
  let db;
  try {
    const {url,publisher,reviewer} = await receive();
    db = new DatabaseSync(file);
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
    async function request(method='GET',tag,body,path='/api/review') {
      const headers = {Authorization:'Bearer '+(method === 'PUT' ? publisher : reviewer),
        'Content-Type':'application/json'};
      if (tag) headers['If-Match'] = tag;
      const start = performance.now();
      const res = await fetch(url+path,{method,headers,body:JSON.stringify(body)});
      const bytes = await res.arrayBuffer();
      const ms = +(performance.now()-start).toFixed(3);
      return {ms,status:res.status,tag:res.headers.get('etag'),data:JSON.parse(Buffer.from(bytes))};
    }
    let head = await request();
    const samples = [];
    for (let i=0;i<rounds;i++) {
      for (const holdMs of [0,400,2300]) {
        const spec = {...compatible,info:{...compatible.info,version:String(samples.length+2)}};
        const submitted = await request('PUT',head.tag,{spec});
        assert.equal(submitted.status,200);
        if (holdMs) db.exec('BEGIN IMMEDIATE');
        const signal = receive();
        const post = request('POST',submitted.tag,approval);
        const {started} = await signal;
        const signalMs = Date.now()-started;
        assert.ok(signalMs < probeOffsetMs,'Late start signal. Repeat on an idle machine.');
        const probes = sleep(probeOffsetMs-signalMs).then(()=>Promise.all([
          request(),request('GET',undefined,undefined,'/healthz')
        ]));
        const release = async () => {
          if (!holdMs) return 0;
          await sleep(holdMs-signalMs);
          db.exec('ROLLBACK');
          return Date.now()-started;
        };
        const [out,[review,health],releasedMs] = await Promise.all([post,probes,release()]);
        assert.equal(out.status,holdMs === 2300 ? 503 : 200);
        assert.equal(health.status,200);
        assert.equal(health.data.ok,true);
        assert.equal(review.status,200);
        const expected = review.tag === submitted.tag ? submitted : out;
        assert.equal(review.tag,expected.tag);
        assert.deepEqual(review.data,expected.data);
        head = await request();
        if (out.status === 503) {
          assert.equal(head.tag,submitted.tag);
          assert.deepEqual(head.data,submitted.data);
          head = await request('POST',head.tag,{...approval,note:'Retry after release'});
          assert.equal(head.status,200);
        } else {
          assert.equal(head.tag,out.tag);
          assert.deepEqual(head.data,out.data);
        }
        assert.equal(head.data.decision,'approved');
        assert.equal(head.data.events[0].seq,submitted.data.events[0].seq+1);
        samples.push({holdMs,signalMs,releasedMs,status:out.status,decisionMs:out.ms,
          reviewMs:review.ms,healthMs:health.ms,readBeforeDecision:review.tag===submitted.tag});
      }
    }
    child.send('stop');
    assert.equal((await exit)[0],0);
    return {node:process.version,platform:platform(),arch:arch(),cpu:cpus()[0].model,rounds,probeOffsetMs,samples};
  } finally {
    db?.close();
    child.kill();
    await exit;
    rmSync(dir,{recursive:true,force:true});
  }
}

if (process.send) await serve(process.argv[2]);
else console.log(JSON.stringify(await measure(),null,2));
