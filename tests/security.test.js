import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {auditDocument,summarize} from '../src/audit/coverage.js';
import {compile,Unsupported} from '../src/core/input.js';
import {openStore} from '../src/db/store.js';
import schedule from '../examples/security.json' with {type:'json'};
import pinned from '../bench/openapi-results.json' with {type:'json'};

const success = {responses:{204:{description:'Done'}}};
const document = (root,local,definitions=schedule.components.securitySchemes)=>({
  openapi:'3.0.3',info:schedule.info,components:{securitySchemes:definitions},
  ...(root !== undefined && {security:root}),
  paths:{'/test':{get:{...success,...(local !== undefined && {security:local})}}}
});

test('the audit sees inherited requirements even when the operation compiles alone',()=>{
  const report = auditDocument(schedule,{details:true});
  assert.equal(report.compiles,false);
  assert.equal(report.supportedInIsolation,1);
  assert.deepEqual(report.operationBlockers,{security:2});
  assert.deepEqual(report.security,{
    schemes:{defined:2,unreferenced:1,selected:1},root:{required:1},
    sources:{inherited:1,override:2},effective:{required:1,empty:1,optional:1},problems:{}
  });
  assert.deepEqual(report.securityLocations,[
    {pointer:'/paths/~1reminders/delete',source:'inherited',effective:'required'},
    {pointer:'/paths/~1health/get',source:'override',effective:'empty'},
    {pointer:'/paths/~1calendar/get',source:'override',effective:'optional'}
  ]);
});

test('all 64 root and operation combinations choose one source without merging alternatives',()=>{
  const cases = [
    [undefined,'absent'],[[],'empty'],[[{}],'anonymous'],[[{session:[]}],'required'],
    [[{legacy:[],session:[]}],'required'],[[{session:[]},{legacy:[]},{}],'optional'],
    [[{missing:[]},{}],'unknown'],[null,'unknown']
  ];
  const files = [];
  for (const [root,rootState] of cases) for (const [local,localState] of cases) {
    const doc = document(root,local);
    const original = structuredClone(doc);
    const result = auditDocument(doc);
    files.push(result);
    assert.deepEqual(doc,original);
    assert.deepEqual(result.security.root,{[rootState]:1});
    const state = local === undefined ? rootState : localState;
    const source = root === undefined ? (local === undefined ? 'absent' : 'local') :
      (local === undefined ? 'inherited' : 'override');
    assert.deepEqual(result.security.sources,{[source]:1});
    assert.deepEqual(result.security.effective,{[state]:1});
    assert.equal(result.compiles,false);
  }
  const summary = summarize(files).security;
  assert.deepEqual(summary.sources,{absent:1,inherited:7,local:7,override:49});
  assert.deepEqual(summary.effective,{absent:1,empty:9,anonymous:9,required:18,optional:9,unknown:18});
});

test('a supported document without security is unspecified even in the detailed report',()=>{
  const doc = {openapi:'3.0.3',info:schedule.info,paths:{'/test':{get:success}}};
  const report = auditDocument(doc,{details:true});
  assert.equal(report.compiles,true);
  assert.deepEqual(report.securityLocations,[{pointer:'/paths/~1test/get',source:'absent',effective:'absent'}]);
  assert.deepEqual(report.security.schemes,{defined:0,unreferenced:0,selected:0});
});

test('a completely overridden root is referenced but never selected',()=>{
  const doc = document([{session:[]}],[{legacy:[]}]);
  assert.deepEqual(auditDocument(doc).security.schemes,{defined:2,unreferenced:0,selected:1});
  doc.paths['/test'].get.security = [];
  assert.deepEqual(auditDocument(doc).security.schemes,{defined:2,unreferenced:1,selected:0});
  doc.paths['/test'].get.security = [{session:[]},{legacy:[]}];
  assert.deepEqual(auditDocument(doc).security.schemes,{defined:2,unreferenced:0,selected:2});
});

test('unknown names, malformed choices and bad scopes never imply anonymous access',()=>{
  const cases = [
    [false,'malformedRequirement'],[{},'malformedRequirement'],[[null],'malformedRequirement'],
    [[[],{}],'malformedRequirement'],[[{toString:[],constructor:[]},{}],'missingScheme'],
    [[{session:'read'}],'invalidScopes'],[[{session:['read']}],'invalidScopes'],
    [[{legacy:[],session:42}],'invalidScopes'],[[{legacy:[null]}],'invalidScopes']
  ];
  for (const [root,problem] of cases) {
    const doc = document(root);
    doc.paths['/extra'] = {post:success};
    const report = auditDocument(doc,{details:true});
    assert.deepEqual(report.security.problems,{[problem]:1});
    assert.deepEqual(report.security.effective,{unknown:2});
    assert.deepEqual(report.securityLocations.map(item=>item.problems),[[problem],[problem]]);
  }
});

test('scheme shapes, unresolved references, scoped grants and special member names',()=>{
  const check = (definition,scopes=[])=>auditDocument(document(undefined,[{auth:scopes}],{auth:definition})).security;
  for (const bad of [null,123,[],{},{$ref:''},{type:'http'},{type:'apiKey',name:'x',in:'body'},
    {type:'openIdConnect'},{type:'oauth2',flows:false}]) {
    const result = check(bad);
    assert.equal(result.schemes.invalid,1);
    assert.deepEqual(result.problems,{invalidScheme:1});
    assert.deepEqual(result.effective,{unknown:1});
  }
  const reference = check({$ref:'https://invalid.example/keys'});
  assert.equal(reference.schemes.unresolved,1);
  assert.deepEqual(reference.problems,{unresolvedScheme:1});
  assert.deepEqual(reference.effective,{unknown:1});
  for (const scheme of [{type:'oauth2',flows:{}},{type:'openIdConnect',openIdConnectUrl:'https://invalid.example'}]) {
    assert.deepEqual(check(scheme,['read']).effective,{required:1});
    assert.deepEqual(check(scheme,[1]).effective,{unknown:1});
  }
  const proto = document(undefined,[{['__proto__']:[]}],{['__proto__']:{type:'http',scheme:'basic'}});
  assert.deepEqual(auditDocument(proto).security.effective,{required:1});
  assert.deepEqual(auditDocument(document(undefined,undefined,null)).security.problems,{malformedDefinitions:1});
});

test('CLI keeps scheme names, values and scopes private even in detailed output',t=>{
  const dir = mkdtempSync(join(tmpdir(),'security-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const doc = document([{privateScheme:['privateScope'],privateMissing:[]}],undefined,{
    privateScheme:{type:'apiKey',name:'privateHeader',in:'header',description:'privateValue'}
  });
  doc.paths = {'/sensitive/~route':{get:success}};
  const file = join(dir,'privateFile.json');
  writeFileSync(file,JSON.stringify(doc));
  for (const details of [false,true]) {
    const args = ['src/audit.js',...(details ? ['--details'] : []),file];
    const {status,stdout,stderr} = spawnSync(process.execPath,args,{encoding:'utf8'});
    assert.equal(status,1);
    assert.equal(stderr,'');
    assert.doesNotMatch(stdout,/private/i);
    const {summary,files:[result]} = JSON.parse(stdout);
    assert.deepEqual(summary.security.problems,{missingScheme:1,invalidScopes:1});
    if (details) assert.deepEqual(result.securityLocations,[{pointer:'/paths/~1sensitive~1~0route/get',
      source:'inherited',effective:'unknown',problems:['invalidScopes','missingScheme']}]);
    else {
      assert.doesNotMatch(stdout,/sensitive|route/);
      assert.ok(!Object.hasOwn(result,'securityLocations'));
    }
  }
});

test('a diagnostic with every route supported in isolation cannot authorize a review',async t=>{
  const baseline = {openapi:'3.0.3',info:schedule.info,paths:{'/test':{get:success}}};
  const room = openStore(':memory:',()=>({baseline,proposal:baseline,consumers:[]}));
  t.after(()=>room.close());
  for (const spec of [document(),document([{session:[]}]),document([{missing:[]}])]) {
    const audit = auditDocument(spec);
    assert.equal(audit.supportedInIsolation,audit.operations);
    assert.throws(()=>compile(spec),Unsupported);
    const body = JSON.stringify({spec,audit,report:{status:'clear'}});
    const {etag,data} = await room.submit(room.currentTag(),body,'publisher');
    assert.equal(data.current.report.status,'unknown');
    await assert.rejects(room.decide(etag,{kind:'approved',note:''},'reviewer'),{status:409});
    assert.equal(room.currentTag(),etag);
  }
});

test('pinned source and effective counts each account for all 88 operations',()=>{
  assert.deepEqual(pinned.summary.security,{
    schemes:{defined:10,unreferenced:4,selected:6},root:{absent:7,required:3},
    sources:{absent:30,local:21,override:37},effective:{absent:30,required:58},problems:{}
  });
  for (const {security,operations} of pinned.files) {
    for (const group of [security.sources,security.effective]) {
      assert.equal(Object.values(group).reduce((a,b)=>a+b,0),operations);
    }
  }
});
