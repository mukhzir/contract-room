import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {analyze} from '../src/core/compare.js';
import {Invalid,Unsupported,compile} from '../src/core/input.js';
import {auditDocument} from '../src/audit/coverage.js';
import {openStore} from '../src/db/store.js';
import receipt from '../examples/receipt.json' with {type:'json'};
import created from '../examples/receipt-created.json' with {type:'json'};

const operation = 'POST /receipts';
const json = schema => ({description:'Response',content:{'application/json':{schema}}});
const text = {type:'string'}, integer = {type:'integer'};
const withId = id => ({type:'object',required:['id'],properties:{id}});
const doc = responses => ({openapi:'3.0.3',info:receipt.info,paths:{'/receipts':{post:{responses}}}});
const client = (name,type,status={}) => ({name,uses:[operation],
  checks:[{operation,pointer:'/id',type,...status}]});

test('a new 204 has no JSON evidence and cannot trigger checks on other responses',()=>{
  const before = doc({200:json(withId(text)),201:json(withId(integer))});
  const clients = [client('Read','string'),client('Create','integer',{responseStatus:201})];
  const empty = {description:'No content'};
  const mixed = doc({200:json(withId(text)),201:json(withId(integer)),204:empty});
  assert.deepEqual(analyze(before,mixed,clients).findings,[{operation,side:'response',rule:'status',
    responseStatus:204,before:'200, 201',after:'200, 201, 204',example:null,pointer:'',
    consumers:['Read','Create'],failedChecks:[]}]);
  assert.equal(analyze(mixed,before,clients).status,'clear');
  assert.equal(analyze(mixed,doc({204:empty}),clients).status,'clear');
  assert.throws(()=>analyze(mixed,mixed,[client('Bad','string',{responseStatus:204})]),/no body/);
  assert.throws(()=>analyze(doc({204:empty}),mixed,[client('Bad','string')]),/declared baseline/);
});

test('204 admits only a description and audit keeps independent blockers visible',()=>{
  const empty = {description:'No content'};
  assert.equal(auditDocument(doc({204:empty})).compiles,true);
  for (const extra of [{content:{}},{content:null},json(text),{headers:{}},{links:{}},{'x-extra':1},
    {$ref:'#/components/responses/Empty'}]) {
    const bad = doc({200:json(text),204:{...empty,...extra}});
    assert.equal(analyze(receipt,bad).status,'unknown');
    assert.throws(()=>compile(bad),Unsupported);
    assert.equal(auditDocument(bad).supportedInIsolation,0);
  }
  for (const bad of [null,[],{},42,{description:1}]) {
    assert.throws(()=>compile(doc({204:bad})),Invalid);
  }
  const blocked = doc({204:{...empty,headers:{},content:{}},'4XX':{}});
  assert.deepEqual(auditDocument(blocked).operationBlockers,{
    'response.headers':1,'response.contentOn204':1,unsupportedResponseStatus:1,'response.errorStatus':1
  });
});

test('CLI distinguishes replacing JSON with no content from restoring JSON',()=>{
  for (const [base,next,status,body] of [['delete','delete-204',204,null],['delete-204','delete',200,{deleted:true}]]) {
    const run = spawnSync(process.execPath,['src/cli.js','examples/'+base+'.json','examples/'+next+'.json'],
      {encoding:'utf8'});
    assert.equal(run.status,1);
    const {findings} = JSON.parse(run.stdout);
    assert.equal(findings.length,1);
    assert.equal(findings[0].operation,'DELETE /session');
    assert.equal(findings[0].responseStatus,status);
    assert.deepEqual(findings[0].example,body);
  }
});

test('new response status breaks with identical JSON, withdrawing an alternative narrows the contract',()=>{
  const report = analyze(receipt,created,[client('Current','string')]);
  assert.equal(report.status,'breaking');
  assert.deepEqual(report.findings,[{operation,side:'response',rule:'status',responseStatus:201,
    before:'200',after:'200, 201',example:{id:'example'},pointer:'',consumers:['Current'],failedChecks:[]}]);
  assert.equal(analyze(created,receipt).status,'clear');
  const onlyCreated = doc({201:json(withId(text))});
  assert.equal(analyze(created,onlyCreated).status,'clear');
  assert.equal(analyze(onlyCreated,receipt).findings[0].responseStatus,200);
  assert.equal(analyze(receipt,onlyCreated).findings[0].after,'201');
});

test('checks bind to one baseline status, including legacy checks on HTTP 200',()=>{
  const before = doc({200:json(withId(text)),201:json(withId(integer))});
  const clients = [client('Read','string'),client('Create','integer',{responseStatus:201})];
  const swapped = doc({200:json(withId(integer)),201:json(withId(text))});
  const report = analyze(before,swapped,clients);
  assert.deepEqual(report.findings.map(f=>[f.responseStatus,f.pointer,f.failedChecks]),[
    [200,'/id',[{client:'Read',pointer:'/id',expected:'string',actual:'integer'}]],
    [201,'/id',[{client:'Create',pointer:'/id',expected:'integer',actual:'string'}]]
  ]);
  assert.equal(analyze(before,doc({201:json(withId(integer))}),clients).status,'clear');
  for (const status of ['201',null,202,false]) {
    assert.throws(()=>analyze(before,before,[client('Bad','integer',{responseStatus:status})]),Invalid);
  }
  assert.throws(()=>analyze(before,before,[client('Bad','string',{responseStatus:201})]),Invalid);
  assert.throws(()=>analyze(receipt,created,[client('Bad','string',{responseStatus:201})]),Invalid);
});

test('adding 201 never masks invalid or unverified features at either status',()=>{
  for (const bad of [{headers:{},...json(text)},{$ref:'https://invalid.example/doc'},
    {content:{'text/plain':{schema:text}}},json({type:'string',format:'uuid'})]) {
    for (const code of [200,201]) {
      const candidate = doc({200:json(text),201:json(text),[code]:bad});
      assert.equal(analyze(receipt,candidate).status,'unknown');
      assert.throws(()=>compile(candidate),Unsupported);
    }
  }
  for (const code of ['204','2XX','default','400']) {
    assert.equal(analyze(receipt,doc({201:json(text),[code]:json(text)})).status,'unknown');
  }
  for (const responses of [{},{200:json(text),201:{}},{201:json({$ref:'#/components/schemas/Absent'})}]) {
    assert.throws(()=>analyze(receipt,doc(responses)),Invalid);
  }
});

test('audit inspects both response schemas and counts only unsupported codes as blockers',()=>{
  assert.equal(auditDocument(created).compiles,true);
  const report = auditDocument(doc({200:json({...text,pattern:'x'}),201:json({...text,format:'slug'})}));
  assert.deepEqual(report.operationBlockers,{'schema.pattern':1,'schema.format':1});
  assert.deepEqual(auditDocument(doc({201:json(text),202:json(text)})).operationBlockers,
    {unsupportedResponseStatus:1,'response.otherSuccess':1});
});

test('CLI emits replayable status and body, with distinct exit codes in opposite directions',()=>{
  const run = (a,b)=>spawnSync(process.execPath,['src/cli.js','examples/'+a+'.json','examples/'+b+'.json'],
    {encoding:'utf8'});
  const added = run('receipt','receipt-created');
  assert.equal(added.status,1);
  const [witness] = JSON.parse(added.stdout).findings;
  assert.equal(witness.responseStatus,201);
  assert.deepEqual(witness.example,{id:'example'});
  assert.equal(run('receipt-created','receipt').status,0);
});

test('a 201-only room persists the status, rejects unsafe decisions and reopens an approved revision',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'room-status-'));
  const path = join(dir,'room.db');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const baseline = doc({201:json(withId(text))});
  const consumers = [client('Create','string',{responseStatus:201})];
  const room = openStore(path,()=>({baseline,proposal:baseline,consumers}));
  const approve = {kind:'approved',note:''};
  let saved;
  try {
    const submit = spec=>room.submit(room.state().etag,JSON.stringify({spec}),'publisher');
    for (const [spec,status] of [[created,'breaking'],[doc({201:json(withId(integer))}),'breaking'],
      [doc({201:json(text),default:json(text)}),'unknown']]) {
      const current = await submit(spec);
      assert.equal(current.data.current.report.status,status);
      await assert.rejects(room.decide(current.etag,approve,'reviewer'),{status:409});
    }
    const good = await submit(baseline);
    saved = await room.decide(good.etag,approve,'reviewer');
  } finally { room.close(); }
  const reopened = openStore(path);
  try {
    assert.deepEqual(reopened.state(),saved);
    assert.equal(saved.data.decision,'approved');
    assert.equal(reopened.revision(2).report.findings[0].responseStatus,200);
    const [issue] = reopened.revision(3).report.findings;
    assert.equal(issue.responseStatus,201);
    assert.equal(issue.failedChecks[0].client,'Create');
    assert.equal(reopened.revision(4).report.status,'unknown');
  } finally { reopened.close(); }
});
