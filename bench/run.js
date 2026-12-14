import {cpus,platform,arch} from 'node:os';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {analyze} from '../src/core/compare.js';
import {parse} from '../src/core/input.js';

const results = [];
const query = process.argv[2] === '--query';
if (process.argv.length > (query ? 3 : 2)) throw Error('Usage: node bench/run.js [--query]');
for (const count of [10,100,1000]) {
  const paths = Object.fromEntries(Array.from({length:count},(_,i) =>
    ['/route/'+i,{get:{responses:{200:{description:'OK',content:{'application/json':{schema:{
      type:'object',required:['id'],properties:{id:{type:'string'}}
    }}}}}}}]));
  if (query) {
    for (const route of Object.values(paths)) route.parameters = [
      {name:'team id',in:'query',required:true,schema:{type:'string'}},
      {name:'region',in:'query',schema:{type:'string'}}
    ];
  }
  const baseline = JSON.stringify({openapi:'3.0.3',info:{title:'Bench',version:'1'},paths});
  const end = paths['/route/'+(count-1)];
  if (query) end.get.parameters = [{...end.parameters[1],required:true}];
  else end.get.responses[200].content['application/json'].schema.properties.id.type = 'integer';
  const proposal = JSON.stringify({openapi:'3.0.3',info:{title:'Bench',version:'2'},paths});
  const run = () => analyze(parse(baseline),parse(proposal));
  for (let i=0;i<10;i++) run();
  const samples = [];
  for (let i=0;i<50;i++) {
    const start = performance.now();
    const report = run();
    samples.push(+(performance.now()-start).toFixed(4));
    assert.equal(report.findings.length,1);
    assert.equal(report.findings[0].operation,'GET /route/'+(count-1));
    if (query) {
      assert.equal(report.findings[0].parameter,'region');
      assert.equal(report.findings[0].requestLine,'GET /route/'+(count-1)+'?team+id=example');
    }
  }
  const sorted = samples.toSorted((a,b)=>a-b);
  results.push({count,bytes:Buffer.byteLength(baseline+proposal),digest:createHash('sha256').update(baseline+proposal).digest('hex'),
    p50_ms:sorted[24],p95_ms:sorted[47],samples_ms:samples});
}
console.log(JSON.stringify({node:process.version,platform:platform(),arch:arch(),cpu:cpus()[0].model,
  scope:'Two in-memory JSON strings through strict parsing, compilation and diff. Last operation breaks.',
  change:query ? 'New required query parameter' : 'Changed response field type',warmups:10,results},null,2));
