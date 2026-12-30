// Compare the complete pinned file. Synthetic edits only touch in-memory copies.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {readJSON} from '../src/files.js';
import {auditDocument} from '../src/audit/coverage.js';
import {analyze} from '../src/core/compare.js';
import sources from './openapi-sources.json' with {type:'json'};

const sha256 = data=>createHash('sha256').update(data).digest('hex');

// Source revisions and download commands are in docs/openapi-audit.md.
// Pin the release pair independently of future changes to the ten-file sample.
function compareReleases(previous,version,hash,clients) {
  const {doc:older,data} = readJSON(previous);
  assert.equal(sha256(data),'084885d9e823482d9ed68b4f46aa487da95dbb826584fb5d5db068c2da406182',
    'Expected Kubernetes v1.32.0 version document');
  assert.equal(hash,'9077133c6af1c993f466a91f9f870daaee779581adc2c3614176c273dd2f52a2',
    'Expected Kubernetes v1.33.0 version document');
  const upgrade = analyze(older,version,clients);
  const rollback = analyze(version,older,clients);
  assert.equal(upgrade.status,'clear');
  assert.equal(rollback.status,'breaking');
  const fields = rollback.findings.map(f=>f.pointer);
  assert.deepEqual(fields,['/emulationMajor','/emulationMinor','/minCompatibilityMajor','/minCompatibilityMinor']);
  for (const finding of rollback.findings) {
    assert.equal(finding.rule,'constrained');
    assert.equal(finding.responseStatus,200);
    assert.equal(finding.example[finding.pointer.slice(1)],null);
    assert.equal(typeof finding.example.gitVersion,'string');
    assert.deepEqual(finding.failedChecks,[]);
  }
  return {from:'v1.32.0',to:'v1.33.0',upgrade:upgrade.status,rollback:rollback.status,fields};
}

function replay(directory,previous) {
  const pinned = sources.find(s=>s.repository === 'kubernetes/kubernetes').files
    .find(f=>f.path === 'api/openapi-spec/v3/version_openapi.json');
  const {data,doc:version} = readJSON(join(directory,'version_openapi.json'));
  const hash = sha256(data);
  assert.equal(hash,pinned.sha256,'SHA-256 mismatch for version_openapi.json');
  const audit = auditDocument(version);
  assert.equal(audit.compiles,true);
  assert.deepEqual(audit.documentFeatures,['security']);
  assert.deepEqual(audit.security.schemes,{defined:1,unreferenced:1,selected:0});
  assert.equal(audit.supportedInIsolation,1);

  const operation = 'GET /version/';
  const clients = [{name:'Version reader',uses:[operation],
    checks:[{operation,pointer:'/gitVersion',type:'string'}]}];
  const releases = previous === undefined ? undefined : compareReleases(previous,version,hash,clients);
  assert.equal(analyze(version,version,clients).status,'clear');
  const blocked = [];
  for (const at of ['/security','/paths/~1version~1/get/security']) {
    const secured = structuredClone(version);
    const scope = at === '/security' ? secured : secured.paths['/version/'].get;
    scope.security = [{BearerToken:[]}];
    const result = analyze(version,secured,clients);
    assert.equal(result.status,'unknown');
    assert.equal(result.at,at);
    blocked.push(result.at);
  }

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
  assert.equal(analyze(changed,version).status,'clear');
  assert.deepEqual(version,JSON.parse(data));
  return {sha256:hash,operation,wholeDocument:audit.compiles,isolated:audit.supportedInIsolation,
    releases,blocked,newError:added.findings[0],lostField:removed.findings[0]};
}

try {
  if (![3,4].includes(process.argv.length)) throw Error('Usage: node bench/version.js DIRECTORY [V1.32.0_FILE]');
  console.log(JSON.stringify(replay(process.argv[2],process.argv[3]),null,2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
