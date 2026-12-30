import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {analyze} from '../src/core/compare.js';
import {parse, Invalid} from '../src/core/input.js';
import baseline from '../examples/baseline.json' with {type:'json'};
import proposal from '../examples/proposal.json' with {type:'json'};
import compatible from '../examples/compatible.json' with {type:'json'};
import consumers from '../examples/consumers.json' with {type:'json'};

const edit = fn => {
  const d = structuredClone(baseline);
  fn(d);
  return d;
};
const doc = schema => ({openapi: '3.0.3', info: baseline.info, paths: {
  '/a': {get: {responses: {200: {description: 'OK', content: {'application/json': {schema}}}}}}
}});
const text = {type:'string'};
const field = (type, required = false, open = true) => ({
  type:'object', properties: type ? {x:type} : {}, additionalProperties:open, ...(required ? {required:['x']} : {})
});

test('release gate reports both directions and operation-level impact', () => {
  const result = analyze(baseline, proposal, consumers);
  const [id, eta, region] = result.findings;
  assert.equal(id.example.trackingId, 7);
  assert.deepEqual(id.failedChecks,[{client:'Support desk',pointer:'/trackingId',expected:'string',actual:'integer'}]);
  assert.deepEqual(eta.failedChecks,[{client:'iOS tracker',pointer:'/delivery/eta',expected:'string',actual:'missing'}]);
  assert.deepEqual(region.failedChecks,[]);
  assert.equal(eta.pointer, '/delivery/eta');
  assert.equal(eta.example.delivery.eta, undefined);
  assert.deepEqual(region.consumers, ['Merchant portal']);
  assert.equal(region.example.region, undefined);
  assert.equal(analyze(baseline, compatible).status, 'clear');
});

test('client evidence must follow required fields and reflect baseline types', () => {
  const check = (pointer,type) => [{name:'test',uses:['GET /a'],checks:[{operation:'GET /a',pointer,type}]}];
  assert.throws(() => analyze(doc(field(text)),doc(text),check('/x','string')),Invalid);
  assert.throws(() => analyze(doc(field(text,true)),doc(text),check('/x','integer')),Invalid);
  assert.throws(() => analyze(doc(field(text,true)),doc(text),check('/~2','string')),Invalid);
  const original = doc(field(field(text,true),true));
  assert.equal(analyze(original,doc(field(null)),check('/x/x','string')).findings[0].failedChecks[0].actual,'missing');
});

test('an unsupported change cannot be approved as compatible', () => {
  for (const patch of [{oneOf:[text]}, {type:'string', pattern:'.*'}, {type:'string', nullable:true},
    {$ref:'https://invalid.example/schema'}, {type:'object',additionalProperties:text}]) {
    assert.equal(analyze(doc(text), doc(patch)).status, 'unknown');
  }
  assert.equal(analyze(baseline, edit(d => d.components.schemas.Delivery =
    {$ref:'#/components/schemas/Delivery'})).status, 'unknown');
});

test('rejects missing references, malformed requirements and unregistered operations', () => {
  assert.throws(() => analyze(baseline, edit(d => delete d.components)), Invalid);
  assert.throws(() => analyze(baseline, doc(field(null,true))), Invalid);
  assert.throws(() => analyze(baseline, baseline, [{name:'client',uses:['GET /x']}]), Invalid);
});

test('strict parser rejects duplicate keys even with escapes or nested objects', () => {
  assert.throws(() => parse('{"a":[{}],"\\u0061":0}'), /Duplicate/);
  assert.deepEqual(parse('{"a":[{"a":2}],"x":"{}:[]"}'), {a:[{a:2}],x:'{}:[]'});
  assert.throws(() => parse('['.repeat(61)+']'.repeat(61)), /nesting/);
});

test('untrusted property names remain plain data and pointers are escaped', () => {
  for (const key of ['__proto__','constructor','a/b~c']) {
    const obj = (type) => ({type:'object',properties:{[key]:{type}},required:[key]});
    const [f] = analyze(doc(obj('integer')), doc(obj('string'))).findings;
    assert.equal(f.example[key],'example');
    assert.equal(f.pointer, '/' + (key === 'a/b~c' ? 'a~1b~0c' : key));
    assert.equal(Object.getPrototypeOf(f.example),Object.prototype);
  }
});

test('operation loss, added required body and unspecified acceptance', () => {
  const removed = edit(d => delete d.paths['/shipments']);
  assert.equal(analyze(baseline,removed).findings[0].rule,'removed');
  const noBody = edit(d => delete d.paths['/shipments'].post.requestBody);
  assert.equal(analyze(baseline,noBody).status,'unknown');
  assert.equal(analyze(noBody,baseline).findings[0].rule,'body');
});

test('caps report size, keeps failure verdict', () => {
  const many = type => doc({type:'object',properties:Object.fromEntries(
    Array.from({length:41},(_,i) => [String(i), {type}]))});
  const report = analyze(many('boolean'), many('string'));
  assert.equal(report.findings.length,40);
  assert.equal(report.truncated,true);
  assert.equal(report.status,'breaking');
});

test('reference graphs have a work budget independent of input length', () => {
  const ref = n => ({$ref:'#/components/schemas/S'+n});
  const d = doc(ref(0));
  const schemas = {S6:text};
  for (let i=0; i<6; i++) schemas['S'+i] = {type:'object',properties:{a:ref(i+1),b:ref(i+1),c:ref(i+1),d:ref(i+1)}};
  d.components = {schemas};
  assert.throws(() => analyze(doc(text),d), /expansion/);
});

// Independent value checker, deliberately not shared with the diff algorithm.
function accepts(s, x) {
  if (s.type === 'integer') return Number.isInteger(x);
  if (s.type === 'array') return Array.isArray(x) && x.every(v => accepts(s.items,v));
  if (s.type !== 'object') return typeof x === s.type;
  if (typeof x !== 'object' || !x || Array.isArray(x)) return false;
  return (s.required ?? []).every(k => Object.hasOwn(x,k)) &&
    Object.entries(x).every(([k,v]) => Object.hasOwn(s.properties,k)
      ? accepts(s.properties[k],v) : s.additionalProperties !== false);
}

test('an unused key preserves evidence when a rollback drops an optional string constraint',()=>{
  const withKey = schema=>({...doc(schema),components:{securitySchemes:{
    VersionKey:{type:'apiKey',in:'header',name:'X-Version-Key'}
  }}});
  const older = field(null);
  const newer = field(text);
  assert.equal(analyze(withKey(older),withKey(newer)).status,'clear');
  const rollback = analyze(withKey(newer),withKey(older));
  assert.equal(rollback.status,'breaking');
  const [finding] = rollback.findings;
  assert.equal(finding.rule,'constrained');
  assert.deepEqual(finding.example,{x:null});
  assert.equal(accepts(older,finding.example),true);
  assert.equal(accepts(newer,finding.example),false);
});

test('finite model check: every witness separates the schemas, no missed sampled failures', () => {
  const primitives = ['string','integer','number','boolean'].map(type => ({type}));
  const objects = [field(null),field(null,false,false)];
  for (const p of primitives) for (const required of [true,false]) for (const open of [true,false])
    objects.push(field(p,required,open));
  const types = [...primitives,...objects,...objects.map(items => ({type:'array',items}))];
  const values = [null,'a',1,1.5,true];
  const instances = [...values,{}, {extra:null}, ...values.map(x=>({x})), ...values.map(x=>({x,other:1}))];
  const cases = [...instances, [], ...instances.map(x=>[x])];
  for (const source of types) for (const dest of types) {
    const result = analyze(doc(dest),doc(source));
    const breaks = x => accepts(source,x) && !accepts(dest,x);
    if (cases.some(breaks)) assert.equal(result.status,'breaking');
    for (const f of result.findings) assert.ok(breaks(f.example), JSON.stringify({source,dest,f}));
  }
});

test('CLI supplies distinct machine-readable outcomes', () => {
  const args = ['src/cli.js','examples/baseline.json'];
  assert.equal(JSON.parse(execFileSync(process.execPath,[...args,'examples/compatible.json'])).status,'clear');
  assert.equal(spawnSync(process.execPath,[...args,'examples/proposal.json']).status,1);
  assert.equal(spawnSync(process.execPath,[...args,'examples/consumers.json']).status,2);
});

test('independent interpreter checks 37,636 ordered response-set pairs and replays every witness',()=>{
  const schemas = [undefined,text,{type:'boolean'},{type:'number'},{type:'integer'},
    field(text,true),field({type:'integer'},true)];
  const values = ['ok',true,1,1.5,{x:'ok'},{x:1}];
  const contracts = [];
  const response = schema => ({description:'OK',content:{'application/json':{schema}}});
  const outcomes = [[false,false],[false,true],[true,false],[true,true]];
  for (const ok of schemas) for (const created of schemas) for (const [empty,unauthorized] of outcomes) {
    if (!ok && !created && !empty) continue;
    const document = doc(text);
    document.paths['/a'].get.responses = {
      ...(ok && {200:response(ok)}),...(created && {201:response(created)}),
      ...(empty && {204:{description:'No content'}}),
      ...(unauthorized && {401:{description:'Unauthorized'}})
    };
    contracts.push({document,allows(code,value) {
      if (code === 204) return empty && value === null;
      if (code === 401) return unauthorized && value === null;
      const schema = code === 200 ? ok : code === 201 ? created : undefined;
      return !!schema && accepts(schema,value);
    }});
  }
  assert.equal(contracts.length,194);
  for (const before of contracts) for (const after of contracts) {
    const separates = (code,x) => after.allows(code,x) && !before.allows(code,x);
    const breaking = separates(204,null) || separates(401,null) || [200,201].some(code=>values.some(x=>separates(code,x)));
    const report = analyze(before.document,after.document);
    assert.equal(report.status,breaking ? 'breaking' : 'clear');
    assert.equal(report.findings.length > 0,breaking);
    for (const f of report.findings) assert.ok(separates(f.responseStatus,f.example),JSON.stringify(f));
  }
});
