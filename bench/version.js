// Replay a real operation and two synthetic changes. Never export an isolated
// operation as a substitute for its original contract or write it to a room.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readJSON} from '../src/files.js';
import {auditDocument} from '../src/audit/coverage.js';
import {analyze} from '../src/core/compare.js';
import sources from './openapi-sources.json' with {type:'json'};

function replay(directory) {
  const pinned = sources.find(s=>s.repository === 'kubernetes/kubernetes').files
    .find(f=>f.path === 'api/openapi-spec/v3/version_openapi.json');
  const {data,doc} = readJSON(join(directory,'version_openapi.json'));
  const hash = createHash('sha256').update(data).digest('hex');
  assert.equal(hash,pinned.sha256,'SHA-256 mismatch for version_openapi.json');
  const audit = auditDocument(doc);
  assert.equal(audit.compiles,false);
  assert.deepEqual(audit.documentFeatures,['security']);
  assert.equal(audit.supportedInIsolation,1);

  const {openapi,info,paths,components:{schemas}} = doc;
  const version = {openapi,info,paths,components:{schemas}};
  const operation = 'GET /version/';
  const clients = [{name:'Version reader',uses:[operation],
    checks:[{operation,pointer:'/gitVersion',type:'string'}]}];
  assert.equal(analyze(version,doc,clients).status,'unknown');
  assert.equal(analyze(version,version,clients).status,'clear');

  const successOnly = structuredClone(version);
  delete successOnly.paths['/version/'].get.responses[401];
  const added = analyze(successOnly,version,clients);
  assert.equal(added.status,'breaking');
  assert.deepEqual(added.findings.map(f=>[f.rule,f.responseStatus,f.example,f.failedChecks]),
    [['status',401,null,[]]]);
  assert.equal(analyze(version,successOnly,clients).status,'clear');

  const changed = structuredClone(version);
  const schema = changed.components.schemas['io.k8s.apimachinery.pkg.version.Info'];
  schema.required = schema.required.filter(key=>key !== 'gitVersion');
  delete schema.properties.gitVersion;
  const removed = analyze(version,changed,clients);
  assert.equal(removed.status,'breaking');
  assert.deepEqual(removed.findings.map(f=>[f.rule,f.responseStatus,f.pointer,f.failedChecks]),
    [['required',200,'/gitVersion',[{client:'Version reader',pointer:'/gitVersion',expected:'string',actual:'missing'}]]]);
  assert.ok(!Object.hasOwn(removed.findings[0].example,'gitVersion'));
  return {sha256:hash,operation,wholeDocument:audit.compiles,isolated:audit.supportedInIsolation,
    newError:added.findings[0],lostField:removed.findings[0]};
}

try {
  if (process.argv.length !== 3) throw Error('Usage: node bench/version.js DIRECTORY');
  console.log(JSON.stringify(replay(process.argv[2]),null,2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
