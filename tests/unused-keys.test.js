import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {auditDocument} from '../src/audit/coverage.js';
import {analyze} from '../src/core/compare.js';
import {compile,Invalid,parse,Unsupported} from '../src/core/input.js';
import {openStore} from '../src/db/store.js';
import version from '../examples/version.json' with {type:'json'};
import changed from '../examples/version-changed.json' with {type:'json'};
import clients from '../examples/version-clients.json' with {type:'json'};

const key = version.components.securitySchemes.BuildKey;
const withSchemes = securitySchemes=>({...version,components:{...version.components,securitySchemes}});
const requirement = [{BuildKey:[]}];

test('unused header keys leave both directions and the original documents intact',()=>{
  const original = structuredClone(version);
  const plain = {...version,components:{schemas:version.components.schemas}};
  const multiple = withSchemes({'Build.v2-key':{...key,name:'authorization',description:'Future key'},
    ['__proto__']:{...key,name:'X_Alternate'}});
  for (const doc of [plain,withSchemes({}),multiple,version]) {
    assert.equal(analyze(doc,version,clients).status,'clear');
    assert.equal(analyze(version,doc,clients).status,'clear');
    assert.deepEqual(analyze(doc,changed,clients),analyze(plain,changed,clients));
    assert.equal(analyze(changed,doc).status,'clear');
  }
  assert.deepEqual(version,original);
  assert.deepEqual(auditDocument(multiple).security.schemes,{defined:2,unreferenced:2,selected:0});
  const inline = structuredClone(version);
  inline.paths['/version/'].get.responses[200].content['application/json'].schema = inline.components.schemas.Build;
  delete inline.components.schemas;
  assert.equal(analyze(version,inline,clients).status,'clear');
  inline.components.schemas = null;
  assert.throws(()=>compile(inline),Invalid);
});

test('malformed definitions, invalid identifiers and duplicate members fail closed',()=>{
  for (const name of ['',null,[],42,' ','key:value','X Key','x\r','x\n','é']) {
    assert.throws(()=>compile(withSchemes({Bad:{...key,name}})),Invalid);
  }
  for (const schemes of [null,1,[],{Good:key,Bad:null},{Bad:[]},{Bad:{...key,description:false}},
    {Bad:{type:'apiKey',in:'header'}},{'bad/name':key},{'bad key':key},{'':key}]) {
    assert.throws(()=>compile(withSchemes(schemes)),Invalid);
    assert.equal(auditDocument(withSchemes(schemes)).compiles,false);
  }
  const duplicate = JSON.stringify(version).replace('"BuildKey":','"BuildKey":null,"BuildKey":');
  assert.throws(()=>parse(duplicate),/Duplicate/);
});

test('one unsupported definition or reference prevents comparison of the whole contract',()=>{
  for (const scheme of [{}, {type:'http',scheme:'bearer'},{...key,in:'query'},{...key,in:'cookie'},
    {...key,'x-extra':1},{...key,scheme:'basic'},{$ref:'#/components/securitySchemes/BuildKey'},
    {...key,$ref:'https://invalid.example/scheme'}]) {
    const doc = withSchemes({BuildKey:key,Other:scheme});
    assert.throws(()=>analyze(doc,version),Unsupported);
    assert.equal(analyze(version,doc).status,'unknown');
  }
  const ref = structuredClone(version);
  ref.paths['/version/'].get.responses[200].content['application/json'].schema =
    {$ref:'#/components/securitySchemes/BuildKey'};
  assert.equal(analyze(version,ref).status,'unknown');
});

test('any explicit security field blocks the root or any operation, even an empty replacement',()=>{
  for (const security of [[],[{}],requirement,[{},...requirement],[{Missing:[]}],null,false]) {
    const local = structuredClone(version);
    local.paths['/other'] = {post:{security,responses:{204:{description:'Done'}}}};
    for (const [doc,at] of [[{...version,security},'/security'],[local,'/paths/~1other/post/security']]) {
      const result = analyze(version,doc,clients);
      assert.equal(result.status,'unknown');
      assert.equal(result.at,at);
      assert.throws(()=>compile(doc),Unsupported);
    }
  }
  const cleared = structuredClone(version);
  cleared.security = requirement;
  cleared.paths['/version/'].get.security = [];
  assert.equal(auditDocument(cleared).security.schemes.selected,0);
  assert.equal(analyze(version,cleared).status,'unknown');
});

test('version CLI separates a compatible contract, a wire break and a new requirement',t=>{
  const dir = mkdtempSync(join(tmpdir(),'key-cli-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'spec.json');
  for (const [spec,exit,status] of [[version,0,'clear'],[changed,1,'breaking'],
    [{...version,security:requirement},2,'unknown']]) {
    writeFileSync(file,JSON.stringify(spec));
    const result = spawnSync(process.execPath,['src/cli.js','examples/version.json',file,
      'examples/version-clients.json'],{encoding:'utf8'});
    assert.equal(result.status,exit);
    assert.equal(JSON.parse(result.stdout).status,status);
  }
});

test('a room preserves unused keys, blocks their activation and keeps both revisions on reopen',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'key-review-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,'room.db');
  const room = openStore(path,()=>({baseline:version,proposal:changed,consumers:clients}));
  const approve = {kind:'approved',note:''};
  const secured = structuredClone(version);
  secured.paths['/version/'].get.security = requirement;
  let saved;
  try {
    const submit = spec=>room.submit(room.currentTag(),JSON.stringify({spec,report:{status:'clear'}}),'publisher');
    assert.equal(room.state().data.current.report.status,'breaking');
    const clear = await submit(version);
    assert.equal((await room.decide(clear.etag,approve,'reviewer')).data.decision,'approved');
    saved = await submit(secured);
    assert.equal(saved.data.current.report.status,'unknown');
    await assert.rejects(room.decide(saved.etag,approve,'reviewer'),{status:409});
  } finally { room.close(); }
  const reopened = openStore(path);
  try {
    assert.deepEqual(reopened.baseline(),version);
    assert.deepEqual(reopened.revision(1).spec,changed);
    assert.deepEqual(reopened.revision(2).spec,version);
    assert.deepEqual(reopened.revision(3).spec,secured);
    assert.deepEqual(reopened.state(),saved);
    await assert.rejects(reopened.decide(saved.etag,approve,'reviewer'),{status:409});
  } finally { reopened.close(); }
});
