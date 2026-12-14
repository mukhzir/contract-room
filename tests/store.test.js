import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Worker} from 'node:worker_threads';
import {once} from 'node:events';
import {openStore,sqliteBusy} from '../src/db/store.js';
import baseline from '../examples/baseline.json' with {type:'json'};
import consumers from '../examples/consumers.json' with {type:'json'};
import proposal from '../examples/proposal.json' with {type:'json'};
import compatible from '../examples/compatible.json' with {type:'json'};

const seed = () => ({baseline,proposal,consumers});
const approval = {kind:'approved',note:''};

test('failed writes leave no orphaned revision or event', async t => {
  const s = openStore(':memory:',seed);
  t.after(() => s.close());
  const {etag} = s.state();
  await assert.rejects(s.decide(etag,approval,'reviewer'), {status:409});
  await assert.rejects(s.submit(etag,JSON.stringify({spec:proposal}),'publisher'), {status:409});
  await assert.rejects(s.submit(etag,JSON.stringify({spec:compatible}),'reviewer'), {status:403});
  assert.equal(s.state().data.events.length,1);
  assert.throws(() => s.revision(2), {status:404});
  assert.equal(s.state(etag).data,undefined);
});

test('decisions do not follow a new proposal; old tokens are stale even on the same revision', async t => {
  const s = openStore(':memory:',seed);
  t.after(() => s.close());
  const submitted = await s.submit(s.state().etag,JSON.stringify({spec:compatible}),'publisher');
  const decided = await s.decide(submitted.etag,approval,'reviewer');
  await assert.rejects(s.submit(submitted.etag,JSON.stringify({spec:proposal}),'publisher'),{status:412});
  await assert.rejects(s.decide(decided.etag,approval,'reviewer'),{status:409});
  const next = await s.submit(decided.etag,JSON.stringify({spec:proposal}),'publisher');
  assert.equal(next.data.decision,'submitted');
  assert.equal(next.data.current.parent,2);
  assert.equal(s.revision(2).report.status,'clear');
  assert.equal(next.data.current.report.status,'breaking');
});

test('unknown results are blocked; request changes needs a note', async t => {
  const s = openStore(':memory:',seed);
  t.after(() => s.close());
  const {etag} = await s.submit(s.state().etag,JSON.stringify({spec:{...proposal,openapi:'3.1.0'}}),'publisher');
  await assert.rejects(s.decide(etag,approval,'reviewer'),{status:409});
  await assert.rejects(s.decide(etag,{kind:'changes_requested',note:'   '},'reviewer'));
  const next = await s.decide(etag,{kind:'changes_requested',note:'Check version'},'reviewer');
  assert.equal(next.data.events[0].note,'Check version');
});

test('two independent SQLite connections race from the same head and reopen with one decision', async t => {
  const dir = mkdtempSync(join(tmpdir(),'contract-test-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,'test.db');
  const s = openStore(path,seed);
  const {etag} = await s.submit(s.state().etag,JSON.stringify({spec:compatible}),'publisher');
  s.close();
  const workers = ['approved','changes_requested'].map(kind =>
    new Worker(new URL('./race.js',import.meta.url),{workerData:{path,etag,kind}}));
  const exits = workers.map(w => once(w,'exit'));
  await Promise.all(workers.map(w => once(w,'message')));
  const outcomes = workers.map(w => once(w,'message'));
  for (const w of workers) w.postMessage('start');
  assert.deepEqual((await Promise.all(outcomes)).flat().sort(),[200,412]);
  await Promise.all(exits);
  const reopened = openStore(path,()=>assert.fail('Existing DB must not reseed'));
  try {
    assert.equal(reopened.state().data.events.length,3);
    assert.equal(reopened.state().data.current.id,2);
    assert.notEqual(reopened.state().data.decision,'submitted');
  } finally { reopened.close(); }
});

test('only the SQLite busy family qualifies for a lock retry',()=>{
  for (const code of [5,261,517,773]) assert.ok(sqliteBusy({errcode:code}));
  for (const error of [Error('busy'),{errcode:6},{errcode:19},{errcode:2067}]) assert.equal(sqliteBusy(error),false);
});
