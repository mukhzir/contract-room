import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {analyze} from '../src/core/compare.js';
import {compile,Invalid,Unsupported} from '../src/core/input.js';
import {auditDocument} from '../src/audit/coverage.js';
import orders from '../examples/orders.json' with {type:'json'};
import regional from '../examples/orders-regional.json' with {type:'json'};

const string = {type:'string'};
const param = (name,required=false)=>({in:'query',name,required,schema:string});
const json = schema=>({content:{'application/json':{schema}}});
const responses = {200:json(string)};
const doc = (parameters,shared=[],rest={})=>({openapi:'3.0.3',info:orders.info,
  paths:{'/orders':{parameters:shared,get:{parameters,responses,...rest}}}});
const operation = 'GET /orders';

test('an operation replaces inherited declarations without mutating its siblings',()=>{
  const scope = doc([{name:'id',in:'query',schema:string}], [param('id',true),param('ID')]);
  scope.paths['/orders'].post = {parameters:[],responses};
  scope.paths['/orders'].put = {responses};
  const result = compile(scope);
  assert.deepEqual([...result.get(operation).query],[['id',false],['ID',false]]);
  for (const method of ['POST','PUT']) assert.equal(result.get(method+' /orders').query.get('id'),true);
  const explicit = {...param('id'),style:'form',explode:false,allowEmptyValue:false,allowReserved:false,
    deprecated:true,example:'123',description:'Catalog key'};
  assert.equal(analyze(doc([param('id')]),doc([explicit])).status,'clear');
  assert.equal(analyze(doc([explicit]),doc([{...explicit,explode:true}])).status,'clear');
});

test('invalid declarations cannot silently erase a requirement or alias another name',()=>{
  const q = param('id');
  for (const bad of [null,{},[null],[q,q]]) {
    assert.throws(()=>compile(doc(bad)),Invalid);
  }
  for (const name of ['','\r','\u0000','\ud800','a'.repeat(101),false,3]) {
    assert.throws(()=>compile(doc([param(name)])),Invalid);
  }
  for (const flag of ['required','explode','allowEmptyValue','allowReserved','deprecated']) {
    for (const value of [null,'false',1]) assert.throws(()=>compile(doc([{...q,[flag]:value}])),Invalid);
  }
  assert.throws(()=>compile(doc([q],[q,q])),/Duplicate/);
  const hundred = Array.from({length:100},(_,i)=>param(String(i)));
  assert.equal(compile(doc(hundred,hundred)).get(operation).query.size,100);
  assert.throws(()=>compile(doc([q],hundred)),Invalid);
  assert.throws(()=>compile(doc([...hundred,q])),Invalid);
});

test('unsupported locations, serialization, constraints and references block the entire comparison',()=>{
  const q = param('code');
  for (const option of [{in:'path'},{in:'header'},{in:'cookie'},{style:'deepObject'},{style:'spaceDelimited'},
    {schema:{type:'integer'}},{schema:{type:'boolean'}},{schema:{type:'array',items:string}},
    {schema:{...string,enum:['A']}},{schema:{...string,format:'uuid'}},{allowEmptyValue:true},
    {allowReserved:true},{content:json(string)},{$ref:'https://invalid.example/parameters'},
    {schema:{$ref:'file:///outside'}},{schema:{$ref:'#/components/schemas/Code'}}]) {
    const bad = {...q,...option};
    for (const candidate of [doc([param('region',true),bad]),doc([q],[bad])]) {
      assert.throws(()=>compile(candidate),Unsupported);
      const result = analyze(orders,candidate);
      assert.equal(result.status,'unknown');
      assert.match(result.at,/\/parameters\/[01]\//);
      assert.deepEqual(result.findings,[]);
    }
  }
});

test('request examples encode literal names once, retain required keys and omit optional keys',()=>{
  const names = ['__proto__','constructor','a&b=1+2','50% #/?','台北','🙂','a+b','a b','a%20b'];
  const existing = [...names.map(n=>param(n,true)),param('optional')];
  const [f] = analyze(doc(existing),doc([...existing,param('new',true)])).findings;
  assert.equal(f.parameter,'new');
  assert.equal(f.before,'undeclared');
  assert.equal(f.example,null);
  assert.match(f.requestLine,/a%26b%3D1%2B2=example/);
  const url = new URL(f.requestLine.split(' ')[1],'https://invalid.example');
  assert.equal(url.hash,'');
  assert.deepEqual([...url.searchParams],names.map(n=>[n,'example']));
});

test('request requirements, response changes, removed routes and uncertain acceptance coexist',()=>{
  const prior = [param('team',true),param('id')];
  const before = doc([],prior,{requestBody:{required:true,...json(string)}});
  const changed = doc([param('team',true),param('new',true)],[],{
    requestBody:{required:true,...json({type:'integer'})},responses:{201:json(string)}
  });
  const report = analyze(before,changed,[{name:'Client',uses:[operation]}]);
  assert.equal(report.status,'breaking');
  assert.match(report.reason,/removed query parameter "id"/);
  assert.equal(report.at,operation);
  const [query,status,body] = report.findings;
  assert.deepEqual(query,{operation,consumers:['Client'],side:'request',rule:'queryRequired',parameter:'new',
    before:'undeclared',after:'required',pointer:'',requestLine:'GET /orders?team=example',example:'example',failedChecks:[]});
  assert.equal(status.rule,'status');
  assert.ok(!Object.hasOwn(status,'requestLine'));
  assert.equal(body.rule,'type');
  assert.equal(body.requestLine,query.requestLine);
  assert.equal(body.example,'example');
  const removed = {...orders,paths:{'/other':{get:{responses}}}};
  assert.equal(analyze(before,removed).findings[0].requestLine,query.requestLine);
  assert.equal(analyze(doc(prior),before).findings[0].requestLine,query.requestLine);
  const many = analyze(doc([]),doc(Array.from({length:41},(_,i)=>param(String(i),true))));
  assert.equal(many.truncated,true);
  assert.equal(many.findings.length,40);
  assert.equal(many.status,'breaking');
});

test('the audit counts only rejected parameters, including in the presence of other blockers',()=>{
  assert.equal(auditDocument(regional).compiles,true);
  const q = param('x');
  assert.deepEqual(auditDocument(doc([q],[q],{security:[]})).operationBlockers,{security:1});
  for (const bad of [doc([q,q]),doc([q],[{...q,in:'cookie'}]),doc([{...q,schema:{type:'integer'}}])]) {
    assert.deepEqual(auditDocument(bad).operationBlockers,{parameters:1});
  }
});

test('CLI prints a reproducible request and the reverse change clears',()=>{
  const run = (a,b)=>spawnSync(process.execPath,['src/cli.js','examples/'+a+'.json','examples/'+b+'.json'],
    {encoding:'utf8'});
  const result = run('orders','orders-regional');
  assert.equal(result.status,1);
  const [issue] = JSON.parse(result.stdout).findings;
  assert.equal(issue.parameter,'region');
  assert.equal(issue.before,'optional');
  assert.equal(issue.requestLine,'GET /orders?team+id=example');
  assert.equal(run('orders-regional','orders').status,0);
});

// Independently enumerate the sender's possible key sets. The receiver can
// definitively reject a missing requirement even when other keys are unknown.
test('all 729 ordered contract pairs over three query keys agree with finite request replay',()=>{
  const keys = ['team id','x+y','region'];
  const requests = Array.from({length:8},(_,mask)=>keys.filter((_,i)=>mask & (1<<i)));
  const contracts = Array.from({length:27},(_,n)=>{
    const state = keys.map((_,i)=>Math.floor(n/3**i)%3);
    const declared = keys.filter((_,i)=>state[i] !== 0);
    const required = keys.filter((_,i)=>state[i] === 2);
    const spec = doc(declared.map(k=>param(k,required.includes(k))));
    const sends = requests.filter(r=>required.every(k=>r.includes(k)) && r.every(k=>declared.includes(k)));
    return {spec,declared,required,sends};
  });
  for (const old of contracts) for (const next of contracts) {
    const missing = next.required.filter(k=>old.sends.some(r=>!r.includes(k)));
    const unknown = old.sends.some(r=>r.some(k=>!next.declared.includes(k)));
    const result = analyze(old.spec,next.spec);
    assert.equal(result.status,missing.length ? 'breaking' : unknown ? 'unknown' : 'clear');
    assert.deepEqual(result.findings.map(f=>f.parameter),missing);
    for (const f of result.findings) {
      const [route,query] = f.requestLine.split('?');
      assert.equal(route,operation);
      const sent = query === undefined ? [] : query.split('&').map(pair=>{
        const [name,value,...rest] = pair.split('=');
        assert.equal(value,'example');
        assert.equal(rest.length,0);
        return decodeURIComponent(name.replaceAll('+',' '));
      });
      assert.ok(old.sends.some(r=>JSON.stringify(r) === JSON.stringify(sent)));
      assert.ok(next.required.includes(f.parameter) && !sent.includes(f.parameter));
    }
  }
});
