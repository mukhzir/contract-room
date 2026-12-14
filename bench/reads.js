import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {availableParallelism,arch,cpus,platform,tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {openStore} from '../src/db/store.js';
import {apiServer,credentials} from '../src/http.js';

const warmups = 5, rounds = 40, readers = 3, offsetMs = 2;
const hash = data => createHash('sha256').update(data).digest('hex');
const route = i => '/orders/' + i;
const type = id => id % 2 ? 'integer' : 'boolean';

function contract(count) {
  const paths = {};
  for (let i=0;i<count;i++) {
    paths[route(i)] = {get:{description:'Order lookup. '.repeat(16),responses:{200:{
      description:'OK',content:{'application/json':{schema:{
        type:'object',required:['id'],properties:{id:{type:'string'}}
      }}}
    }}}};
  }
  return {openapi:'3.0.3',info:{title:'Orders',version:'0'},paths};
}

function proposal(spec,count,id) {
  spec.info.version = String(id);
  spec.paths[route(count-1)].get.responses[200].content['application/json'].schema.properties.id.type = type(id);
  return spec;
}

function summarize(values) {
  const sorted = values.toSorted((a,b)=>a-b);
  const at = p => +sorted[Math.ceil(values.length*p)-1].toFixed(3);
  return {count:values.length,p50ms:at(.5),p95ms:at(.95)};
}

// Use the public HTTP interface. Instrument the existing store boundary to
// count full snapshot reads without changing the service or timing the client.
async function serve(file,count) {
  const writer = randomBytes(32).toString('hex'), reader = randomBytes(32).toString('hex');
  const store = openStore(file,()=>({baseline:contract(count),proposal:proposal(contract(count),count,1),consumers:[]}));
  const loads = [], full = [];
  const observed = {...store,state(known) {
    const start = performance.now();
    const result = store.state(known);
    if (result.data) loads.push(performance.now()-start);
    return result;
  }};
  const server = apiServer(observed,{auth:credentials(writer,reader),log:line=>{
    const entry = JSON.parse(line);
    if (entry.method === 'GET' && entry.status === 200) full.push(entry.ms);
  }});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  process.send({writer,reader,url:'http://127.0.0.1:'+server.address().port+'/api/review'});
  await once(process,'message');
  loads.length = full.length = 0;
  process.send('ready');
  await once(process,'message');
  process.send({peakRSSKiB:process.resourceUsage().maxRSS,fullGetServer:summarize(full),
    snapshotLoads:loads.length,snapshotTotalMs:+loads.reduce((a,b)=>a+b,0).toFixed(3)});
  server.close(()=>store.close());
}

// Verify after the entire round so JSON decoding cannot delay another fetch.
function validate(response,id,count,digest) {
  assert.equal(response.status,200);
  const {events,current,decision} = JSON.parse(response.bytes);
  const head = events[0];
  assert.equal(head.seq,id);
  assert.equal(head.revision,id);
  assert.equal(head.kind,'submitted');
  assert.equal(head.kind,decision);
  assert.ok(response.tag.endsWith('.'+id+'"'));
  assert.equal(current.id,id);
  assert.equal(current.spec.info.version,String(id));
  assert.equal(current.digest,digest);
  assert.equal(hash(JSON.stringify(current.spec)),digest);
  assert.equal(current.report.status,'breaking');
  assert.equal(current.report.findings.length,1);
  const [finding] = current.report.findings;
  assert.equal(finding.operation,'GET '+route(count-1));
  assert.equal(finding.pointer,'/id');
  assert.equal(finding.after,type(id));
}

async function measure(count) {
  const dir = mkdtempSync(join(tmpdir(),'review-reads-'));
  const child = fork(new URL(import.meta.url),[join(dir,'room.sqlite'),String(count)],{timeout:180000});
  const exit = once(child,'exit');
  const receive = () => Promise.race([once(child,'message').then(([data])=>data),
    exit.then(()=>{throw Error('Benchmark server stopped early.');})]);
  try {
    const {writer,reader,url} = await receive();
    const spec = contract(count);
    const timings = {full:[],unchanged:[],refresh:[],put:[]};
    const sizes = [];
    const statuses = {};
    let beforeCommit = 0, measured = false;
    async function request(tag,body) {
      const headers = {Authorization:'Bearer '+(body ? writer : reader)};
      if (tag) headers[body ? 'If-Match' : 'If-None-Match'] = tag;
      if (body) headers['Content-Type'] = 'application/json';
      const start = performance.now();
      const res = await fetch(url,{method:body ? 'PUT' : 'GET',headers,body});
      const bytes = Buffer.from(await res.arrayBuffer());
      const ms = performance.now()-start;
      if (measured) {
        const key = (body ? 'PUT ' : 'GET ')+res.status;
        statuses[key] = (statuses[key] ?? 0)+1;
      }
      return {ms,tag:res.headers.get('etag'),status:res.status,bytes};
    }
    let old = await request();
    validate(old,1,count,hash(JSON.stringify(proposal(spec,count,1))));
    const identity = old.tag.slice(0,-3);
    for (let i=0;i<warmups+rounds;i++) {
      if (i === warmups) {
        child.send('start');
        assert.equal(await receive(),'ready');
        measured = true;
      }
      const id = i+2;
      const body = JSON.stringify({spec:proposal(spec,count,id)});
      const unchanged = await request(old.tag);
      assert.equal(unchanged.status,304);
      assert.equal(unchanged.tag,old.tag);
      assert.equal(unchanged.bytes.length,0);
      const [put,...full] = await Promise.all([request(old.tag,body),
        ...Array.from({length:readers},async()=>{await sleep(offsetMs);return request();})]);
      const refresh = await request(old.tag);
      validate(put,id,count,hash(JSON.stringify(spec)));
      assert.equal(put.tag,identity+'.'+id+'"');
      assert.equal(refresh.status,200);
      assert.equal(refresh.tag,put.tag);
      assert.ok(refresh.bytes.equals(put.bytes));
      for (const read of full) {
        assert.equal(read.status,200);
        const expected = read.tag === old.tag ? old : put;
        assert.equal(read.tag,expected.tag);
        assert.ok(read.bytes.equals(expected.bytes));
      }
      if (i >= warmups) {
        beforeCommit += full.filter(r=>r.tag === old.tag).length;
        timings.full.push(...full.map(r=>r.ms));
        timings.unchanged.push(unchanged.ms);
        timings.refresh.push(refresh.ms);
        timings.put.push(put.ms);
        sizes.push(put.bytes.length, ...full.map(r=>r.bytes.length));
      }
      old = put;
    }
    child.send('stop');
    const stats = await receive();
    assert.equal((await exit)[0],0);
    assert.equal(stats.fullGetServer.count,rounds*(readers+1));
    return {operations:count,minBodyBytes:Math.min(...sizes),maxBodyBytes:Math.max(...sizes),
      previousTagReads:beforeCommit,...Object.fromEntries(Object.entries(timings).map(([k,v])=>[k,summarize(v)])),
      ...stats,statuses};
  } finally {
    child.kill();
    await exit;
    rmSync(dir,{recursive:true,force:true});
  }
}

if (process.send) {
  await serve(process.argv[2],Number(process.argv[3]));
} else {
  const runs = [];
  for (const count of [10,1000]) runs.push(await measure(count));
  console.log(JSON.stringify({node:process.version,platform:platform(),arch:arch(),cpu:cpus()[0].model,
    parallelism:availableParallelism(),warmups,rounds,readers,offsetMs,runs},null,2));
}
