import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {cpus,platform,arch,availableParallelism,tmpdir} from 'node:os';
import {join} from 'node:path';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {setTimeout as sleep} from 'node:timers/promises';
import {apiServer,credentials} from '../src/http.js';
import {prepare} from '../src/proposal.js';
import {openStore} from '../src/db/store.js';

const operations = 1000, warmups = 10, rounds = 60, readOffsets = [2,5,8,11];
const paths = Object.fromEntries(Array.from({length:operations},(_,i) =>
  ['/route/'+i,{get:{responses:{200:{description:'OK',content:{'application/json':{schema:{
    type:'object',required:['id'],properties:{id:{type:'string'}}
  }}}}}}}]));
const baseline = {openapi:'3.0.3',info:{title:'Mixed',version:'1'},paths};
const proposal = structuredClone(baseline);
proposal.paths['/route/999'].get.responses[200].content['application/json'].schema.properties.id.type = 'integer';

// Use a fresh server process for each run. Client timers must not share its event loop.
if (process.send) {
  const [file,mode] = process.argv.slice(2);
  const key = () => randomBytes(32).toString('hex');
  const writer = key(), reader = key();
  const inline = context => ({run:text=>prepare(context,text),close:()=>{}});
  const store = openStore(file,()=>({baseline,proposal,consumers:[]}),mode === 'inline' ? inline : undefined);
  const server = apiServer(store,{auth:credentials(writer,reader),log:()=>{}});
  const delay = monitorEventLoopDelay({resolution:1});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  process.send({writer,reader,url:'http://127.0.0.1:' + server.address().port + '/api/review'});
  await once(process,'message');
  delay.enable();
  process.send('ready');
  await once(process,'message');
  delay.disable();
  process.send({peakRSSKiB:process.resourceUsage().maxRSS,
    loopP99ms:delay.percentile(99)/1e6,loopMaxMs:delay.max/1e6});
  server.close(()=>store.close());
} else {
  const runs = [];
  for (const mode of ['inline','worker','worker','inline']) runs.push(await measure(mode));
  console.log(JSON.stringify({node:process.version,platform:platform(),arch:arch(),cpu:cpus()[0].model,
    parallelism:availableParallelism(),operations,warmups,rounds,readOffsets,runs},null,2));
}

function summarize(samples) {
  const sorted = samples.toSorted((a,b)=>a-b);
  const at = p => +sorted[Math.ceil(samples.length*p)-1].toFixed(3);
  return {count:samples.length,p50ms:at(.5),p95ms:at(.95),p99ms:at(.99),maxMs:at(1)};
}

async function measure(mode) {
  const dir = mkdtempSync(join(tmpdir(),'mixed-'));
  const child = fork(new URL(import.meta.url),[join(dir,'room.sqlite'),mode],{timeout:90000});
  const exit = once(child,'exit');
  const receive = () => Promise.race([once(child,'message').then(([data])=>data),
    exit.then(()=>{throw Error('Benchmark server stopped early.');})]);
  try {
    const {writer,reader,url} = await receive();
    const get = {Authorization:'Bearer '+reader};
    const initial = await fetch(url,{headers:get});
    assert.equal(initial.status,200);
    await initial.arrayBuffer();
    let tag = initial.headers.get('etag');
    const reads = [], writes = [], statuses = {};
    let start;
    for (let i=0;i<warmups+rounds;i++) {
      if (i === warmups) {
        child.send('start');
        assert.equal(await receive(),'ready');
        start = performance.now();
      }
      proposal.info.version = String(i+2);
      const body = JSON.stringify({spec:proposal});
      async function request(write,offset) {
        if (!write) await sleep(offset);
        const begin = performance.now();
        const response = await fetch(url,write
          ? {method:'PUT',headers:{Authorization:'Bearer '+writer,'Content-Type':'application/json','If-Match':tag},body}
          : {headers:{...get,'If-None-Match':tag}});
        const bytes = await response.arrayBuffer();
        const elapsed = performance.now()-begin;
        assert.ok(response.status === 200 || (!write && response.status === 304));
        if (!write) assert.equal(response.status === 304,response.headers.get('etag') === tag);
        if (write) {
          const {current} = JSON.parse(Buffer.from(bytes));
          assert.equal(current.id,i+2);
          assert.equal(current.report.findings.length,1);
          assert.equal(current.report.findings[0].operation,'GET /route/999');
        }
        if (i >= warmups) {
          (write ? writes : reads).push(elapsed);
          const key = (write ? 'PUT ' : 'GET ') + response.status;
          statuses[key] = (statuses[key] ?? 0)+1;
        }
        return response.headers.get('etag');
      }
      [tag] = await Promise.all([request(true),...readOffsets.map(ms=>request(false,ms))]);
    }
    const durationMs = +(performance.now()-start).toFixed(3);
    child.send('stop');
    const stats = await receive();
    assert.equal((await exit)[0],0);
    return {mode,durationMs,statuses,reads:summarize(reads),writes:summarize(writes),...stats};
  } finally {
    child.kill();
    await exit;
    rmSync(dir,{recursive:true,force:true});
  }
}
