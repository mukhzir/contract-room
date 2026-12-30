import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../src/core/compare.js';
import {compile,Invalid,Unsupported} from '../src/core/input.js';
import {auditDocument} from '../src/audit/coverage.js';
import {openStore} from '../src/db/store.js';

const operation = 'GET /version/';
const clients = [{name:'Reader',uses:[operation],checks:[{operation,type:'string',pointer:'/version'}]}];
const json = schema=>({description:'OK',content:{'application/json':{schema}}});
const ref = name=>({$ref:'#/components/schemas/'+name});
const unauthorized = {description:'Unauthorized'};
const responses = doc=>doc.paths['/version/'].get.responses;

function version(extra={}) {
  return {
    openapi:'3.0.3',info:{title:'Version fixture',version:'1'},
    paths:{'/version/':{get:{responses:{200:json(ref('Info')),...extra}}}},
    components:{schemas:{
      Info:{type:'object',required:['version'],properties:{version:ref('Label')}},
      Label:{type:'string',default:''}
    }}
  };
}

test('description-only errors widen the outcome set without generating JSON or field failures',()=>{
  for (const code of [400,401,404,499,500,503,599]) {
    const original = version();
    const next = version({[code]:unauthorized});
    const result = analyze(original,next,clients);
    assert.equal(result.status,'breaking');
    assert.deepEqual(result.findings,[{operation,rule:'status',side:'response',pointer:'',responseStatus:code,
      before:'200',after:'200, '+code,example:null,consumers:['Reader'],failedChecks:[]}]);
    assert.equal(analyze(next,original,clients).status,'clear');
    const checks = [{...clients[0].checks[0],responseStatus:code}];
    assert.throws(()=>analyze(next,next,[{...clients[0],checks}]),Invalid);
  }
});

test('an error never substitutes for success, an error body or header needs further review',()=>{
  const before = version({401:unauthorized});
  const onlyError = version({401:unauthorized});
  delete responses(onlyError)[200];
  assert.equal(analyze(before,onlyError).status,'unknown');
  assert.deepEqual(auditDocument(onlyError).operationBlockers,{missingSupportedStatus:1});
  for (const item of [json(ref('Info')),{...unauthorized,content:{}},{...unauthorized,headers:{}},
    {...unauthorized,links:{}},{$ref:'#/components/responses/Unauthorized'}]) {
    const after = version({401:item});
    assert.throws(()=>compile(after),Unsupported);
    assert.equal(analyze(before,after).status,'unknown');
    assert.equal(auditDocument(after).supportedInIsolation,0);
  }
  assert.deepEqual(auditDocument(version({401:{...unauthorized,content:{},headers:{}}})).operationBlockers,
    {'response.headers':1,'response.errorContent':1});
  for (const code of ['399','600','40','0401','401/','4XX','5XX','default']) {
    assert.equal(analyze(before,version({[code]:unauthorized})).status,'unknown');
  }
  for (const declaration of [null,{},[],{description:false}]) {
    assert.throws(()=>compile(version({401:declaration})),Invalid);
  }
});

test('required response defaults never fill a missing field or hide a type change',()=>{
  const baseline = version({401:unauthorized});
  const next = structuredClone(baseline);
  const {Info,Label} = next.components.schemas;
  Label.default = 'updated';
  assert.equal(analyze(baseline,next,clients).status,'clear');
  delete Label.default;
  Info.required = [];
  const [lost] = analyze(baseline,next,clients).findings;
  assert.equal(lost.pointer,'/version');
  assert.deepEqual(lost.example,{});
  assert.equal(lost.failedChecks[0].actual,'missing');
  Info.required = ['version'];
  Label.type = 'integer';
  const [changed] = analyze(baseline,next,clients).findings;
  assert.equal(changed.responseStatus,200);
  assert.equal(changed.failedChecks[0].actual,'integer');
  assert.equal(analyze(next,baseline).findings[0].example.version,'example');
});

test('default support depends on the use of a reference, even with a second path to the same schema',()=>{
  const invalid = [
    doc=>{ doc.components.schemas.Info.properties.optional = ref('Label'); },
    doc=>{ doc.components.schemas.Info.required = []; },
    doc=>{ doc.components.schemas.Label.default = 3; },
    doc=>{ doc.components.schemas.Label = {type:'integer',default:3}; },
    doc=>{ doc.paths['/version/'].get.requestBody = {...json(ref('Info')),required:true}; },
    doc=>{ responses(doc)[201] = json(ref('Label')); },
    doc=>{ responses(doc)[201] = json({type:'array',items:ref('Label')}); }
  ];
  for (const edit of invalid) {
    const candidate = version();
    edit(candidate);
    assert.equal(analyze(version(),candidate).status,'unknown');
    assert.deepEqual(auditDocument(candidate).operationBlockers,{'schema.default':1});
  }
  const array = version();
  responses(array)[200] = json({type:'array',items:ref('Info')});
  assert.equal(auditDocument(array).compiles,true);
});

test('the isolated version probe never authorizes an unsupported full document',async t=>{
  const baseline = version();
  const proposed = version({401:unauthorized});
  const full = structuredClone(proposed);
  full.components.securitySchemes = {Token:{type:'apiKey',in:'header',name:'authorization'}};
  full.security = [{Token:[]}];
  const audit = auditDocument(full);
  assert.equal(audit.compiles,false);
  assert.equal(audit.supportedInIsolation,1);
  assert.deepEqual(audit.documentFeatures,['security']);
  assert.throws(()=>compile(full),Unsupported);
  const store = openStore(':memory:',()=>({baseline,proposal:baseline,consumers:clients}));
  t.after(()=>store.close());
  const approve = {kind:'approved',note:''};
  for (const [spec,status] of [[proposed,'breaking'],[full,'unknown'],[baseline,'clear']]) {
    const {etag,data} = await store.submit(store.state().etag,JSON.stringify({spec}),'publisher');
    assert.equal(data.current.report.status,status);
    const decision = store.decide(etag,approve,'reviewer');
    if (status === 'clear') assert.equal((await decision).data.decision,'approved');
    else await assert.rejects(decision,{status:409});
  }
});
