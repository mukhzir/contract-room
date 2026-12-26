import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,basename} from 'node:path';
import sources from '../bench/openapi-sources.json' with {type:'json'};
import expected from '../bench/openapi-results.json' with {type:'json'};
import {auditDocument,summarize} from '../src/audit/coverage.js';
import {compile,Invalid,Unsupported} from '../src/core/input.js';
import {analyze} from '../src/core/compare.js';
import baseline from '../examples/baseline.json' with {type:'json'};

const json = schema => ({content:{'application/json':{schema}}});
const response = schema => ({responses:{200:json(schema)}});
const string = {type:'string'};
const doc = paths => ({openapi:'3.0.3',info:{title:'Example',version:'1'},paths});
const run = (...args)=>spawnSync(process.execPath,['src/audit.js',...args],{encoding:'utf8'});
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'contract-audit-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return data => {
    const file = join(dir,'private-document.json');
    writeFileSync(file,data);
    return file;
  };
}

test('whole-document acceptance uses the unchanged compiler, even when a single route compiles',()=>{
  const accepted = auditDocument(baseline);
  assert.equal(accepted.compiles,true);
  assert.equal(accepted.supportedInIsolation,compile(baseline).size);
  const docWithSecurity = {...baseline,security:[{role:[]}],servers:[]};
  const report = auditDocument(docWithSecurity);
  assert.equal(report.compiles,false);
  assert.equal(report.supportedInIsolation,accepted.operations);
  assert.deepEqual(report.documentFeatures,['security','servers']);
  assert.equal(analyze(baseline,docWithSecurity).status,'unknown');
  assert.throws(()=>compile(docWithSecurity),Unsupported);
});

test('counts all eight methods, shared parameters and several blockers once per operation',()=>{
  const get = response(string);
  const mixed = doc({
    '/ready':{get,head:get,trace:get,options:get},
    '/teams/{id}':{parameters:[{name:'id',in:'path',required:true,schema:string}],post:{parameters:[],security:[],requestBody:json(string),
      responses:{200:json(string),201:json(string),400:{},500:{},default:{}}},put:get,patch:get,delete:get},
    'x-example':{get}
  });
  const result = auditDocument(mixed);
  assert.equal(result.operations,8);
  assert.equal(result.supportedInIsolation,1);
  assert.deepEqual(result.documentFeatures,['extension']);
  assert.deepEqual(result.responseStatuses,{200:8,201:1,400:1,500:1,default:1});
  assert.deepEqual(result.operationBlockers,{
    nonliteralPath:4,parameters:4,method:3,security:1,optionalRequest:1,
    unsupportedResponseStatus:1,'response.default':1,'response.description':1
  });
  assert.ok(!Object.hasOwn(result,'locations'));
});

test('walks nested local schemas, ignores unused definitions and never counts the same feature twice',()=>{
  const ref = name=>({$ref:'#/components/schemas/'+name});
  const input = doc({'/things':{get:response({type:'array',items:ref('Container')})}});
  input.components = {schemas:{
    Container:{type:'object',properties:{x:ref('Kind'),y:ref('Kind'),z:ref('Gone'),loop:ref('Container')}},
    Kind:{type:'string',enum:['box'],format:'slug',nullable:true},
    Unused:{type:'string',pattern:'ignored'}
  }};
  const report = auditDocument(input);
  assert.deepEqual(report.operationBlockers,{
    'schema.enum':1,'schema.nullable':1,'schema.format':1,missingReference:1,recursiveReference:1
  });
  assert.equal(report.compiles,false);
});

test('remote and file references are reported without I/O',async t=>{
  let requests = 0;
  const server = createServer((req,res)=>{requests++;res.end('{}');});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/untrusted';
  const path = fixture(t)(JSON.stringify(doc({
    '/a':{get:response({$ref:url})},'/b':{get:response({$ref:'file:///not-a-schema'})}
  })));
  const child = spawn(process.execPath,['src/audit.js',path],{timeout:10000});
  let stdout = '';
  child.stdout.on('data',chunk=>{stdout += chunk;});
  const [status] = await once(child,'close');
  assert.equal(status,1);
  assert.equal(JSON.parse(stdout).summary.operationBlockers.unsupportedReference,2);
  assert.doesNotMatch(stdout,/untrusted|file:|not-a-schema/);
  assert.equal(requests,0);
});

test('missing JSON, missing supported status, invalid schemas and unsupported media cannot imply support',()=>{
  const result = auditDocument(doc({
    '/a':{get:{responses:{202:{description:'Accepted'}}}},
    '/b':{post:{requestBody:{required:true,content:{'text/plain':{}}},responses:{200:json(null)}}},
    '/c':{get:response({type:'object',required:['missing']})},
    '/d':{put:{responses:{200:{$ref:'#/components/responses/OK'}}}},
    '/e':{get:{}}
  }));
  assert.equal(result.compiles,false);
  assert.equal(result.supportedInIsolation,0);
  assert.deepEqual(result.operationBlockers,{missingSupportedStatus:1,unsupportedResponseStatus:1,'response.otherSuccess':1,
    missingJson:1,otherMedia:1,missingOrInvalidSchema:1,otherCompilerRejection:1,nonSchemaReference:1,
    missingOrInvalidResponses:1});
});

test('enforces an inspection depth limit independently of the compiler',()=>{
  let schema = string;
  for (let i=0;i<18;i++) schema = {type:'array',items:schema};
  const result = auditDocument(doc({'/a':{get:response(schema)}}));
  assert.equal(result.compiles,false);
  assert.equal(result.operationBlockers.inspectionLimit,1);
});

test('CLI aggregates deterministic reports and only reveals route pointers on request',t=>{
  const file = fixture(t)(JSON.stringify(doc({'/orders/~hidden':{get:{...response(string),parameters:[]}}})));
  const first = run('examples/baseline.json',file);
  assert.equal(first.status,1);
  assert.equal(first.stdout,run('examples/baseline.json',file).stdout);
  assert.doesNotMatch(first.stdout,/private-document|hidden|orders/);
  const {summary,files} = JSON.parse(first.stdout);
  assert.equal(summary.compiledDocuments,1);
  assert.equal(summary.operations,4);
  assert.equal(summary.supportedInIsolation,3);
  assert.match(files[0].sha256,/^[a-f0-9]{64}$/);
  assert.equal(run('examples/baseline.json').status,0);
  assert.deepEqual(JSON.parse(run('--details',file).stdout).files[0].locations,[
    {pointer:'/paths/~1orders~1~0hidden/get',blockers:['nonliteralPath']}
  ]);
});

test('malformed envelopes and excess operations are rejected',()=>{
  for (const bad of [null,{},doc({}),doc({'/bad':null}),doc({'/a':{get:null}}),
    {...baseline,openapi:'3.1.0'},{...baseline,components:{schemas:null}},
    doc(Object.fromEntries(Array.from({length:1001},(_,i)=>['/'+i,{get:response(string)}])))]) {
    assert.throws(()=>auditDocument(bad),Invalid);
  }
});

test('bad inputs fail the batch with no partial report or leaked paths',t=>{
  const write = fixture(t);
  for (const data of ['{','{"duplicate":1,"duplicate":2}',Buffer.from([0xff]),Buffer.alloc(1048577)]) {
    const result = run('examples/baseline.json',write(data));
    assert.equal(result.status,2);
    assert.equal(result.stdout,'');
    assert.match(result.stderr,/Input 2/);
    assert.doesNotMatch(result.stderr,/private-document|duplicate/);
  }
  assert.equal(run().status,2);
  assert.equal(run('examples').status,2);
  assert.equal(run('missing.json').status,2);
  assert.equal(run(...Array(33).fill('examples/baseline.json')).status,2);
});

test('response extensions are separate from statuses and typed maps and unions remain blocked',()=>{
  const operation = response({type:'object',additionalProperties:string,properties:{
    x:{oneOf:[string],minLength:2,'x-demo':true}
  }});
  operation.responses['x-example'] = {};
  const result = auditDocument(doc({'/a':{get:operation}}));
  assert.deepEqual(result.responseStatuses,{200:1});
  assert.deepEqual(result.operationBlockers,{'schema.typedMap':1,'schema.type':1,
    'schema.otherKeyword':1,'schema.composition':1,extension:1});
});

test('pinned report reconciles by hash and the sample verifier rejects changed local bytes',t=>{
  const entries = sources.flatMap(group=>group.files);
  assert.deepEqual(entries.map(e=>e.sha256),expected.files.map(file=>file.sha256));
  assert.deepEqual(summarize(expected.files),expected.summary);
  const dir = mkdtempSync(join(tmpdir(),'contract-corpus-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const names = entries.map(e=>basename(e.path));
  assert.equal(new Set(names).size,names.length);
  for (const name of names) writeFileSync(join(dir,name),JSON.stringify(baseline));
  const result = spawnSync(process.execPath,['bench/corpus.js',dir],{encoding:'utf8'});
  assert.equal(result.status,2);
  assert.equal(result.stdout,'');
  assert.match(result.stderr,/SHA-256 mismatch/);
  const version = spawnSync(process.execPath,['bench/version.js',dir],{encoding:'utf8'});
  assert.equal(version.status,2);
  assert.equal(version.stdout,'');
  assert.match(version.stderr,/SHA-256 mismatch/);
});
