import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {copyFileSync,existsSync,mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openStore} from '../src/db/store.js';
import {apiServer,credentials} from '../src/http.js';
import baseline from '../examples/baseline.json' with {type:'json'};
import proposal from '../examples/proposal.json' with {type:'json'};
import compatible from '../examples/compatible.json' with {type:'json'};
import consumers from '../examples/consumers.json' with {type:'json'};

const seed = () => ({baseline,proposal,consumers});
const run = (...args) => spawnSync(process.execPath,['src/restore.js',...args],{encoding:'utf8'});
const restore = (file,dir) => {
  const result = run(file,dir);
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
};
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'room-recovery-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  return {dir,file:join(dir,'backup.db'),dest:join(dir,'recovered')};
}

test('restored HTTP room rejects stale decisions and submissions at the same sequence', async t => {
  const {file,dest} = fixture(t);
  const original = openStore(file,seed);
  const changes = await original.decide(original.state().etag,
    {kind:'changes_requested',note:'Retain ETA.'},'reviewer');
  const saved = await original.submit(changes.etag,JSON.stringify({spec:compatible}),'publisher');
  const previous = original.revision(1);
  original.close();
  const bytes = readFileSync(file);
  assert.deepEqual(restore(file,dest),{revisions:2,lastEvent:3});
  assert.deepEqual(readFileSync(file),bytes);
  assert.deepEqual(readdirSync(dest),['room.sqlite']);

  const db = join(dest,'room.sqlite');
  const store = openStore(db);
  const writer = randomBytes(32).toString('hex'), reader = randomBytes(32).toString('hex');
  const server = apiServer(store,{auth:credentials(writer,reader),log:()=>{}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const request = (key,method,tag,body) => fetch('http://127.0.0.1:' + server.address().port + '/api/review',{
    method,body:JSON.stringify(body),headers:{Authorization:'Bearer ' + key,'Content-Type':'application/json',
      [method === 'GET' ? 'If-None-Match' : 'If-Match']:tag}
  });
  const approval = {kind:'approved',note:'Verified.'};
  let next;
  try {
    assert.equal((await request(reader,'POST',saved.etag,approval)).status,412);
    assert.equal((await request(writer,'PUT',saved.etag,{spec:proposal})).status,412);
    const refresh = await request(reader,'GET',saved.etag);
    assert.equal(refresh.status,200);
    assert.deepEqual(await refresh.json(),JSON.parse(JSON.stringify(saved.data)));
    assert.deepEqual(store.revision(1),previous);
    const fresh = refresh.headers.get('etag');
    assert.notEqual(fresh,saved.etag);
    const result = await request(reader,'POST',fresh,approval);
    assert.equal(result.status,200);
    next = result.headers.get('etag');
    assert.equal((await result.json()).events[0].seq,4);
  } finally {
    await new Promise(resolve => server.close(resolve));
    store.close();
  }
  const reopened = openStore(db);
  try {
    assert.equal(reopened.state().etag,next);
    assert.equal(reopened.state().data.decision,'approved');
  } finally { reopened.close(); }
  assert.deepEqual(readFileSync(file),bytes);
});

test('replays a frozen WAL on a private copy and rotates independently on each restore', async t => {
  const {file,dest,dir} = fixture(t);
  const live = join(dir,'fixture.db');
  const s = openStore(live,seed);
  const saved = await s.submit(s.state().etag,JSON.stringify({spec:compatible}),'publisher');
  // Sole writer is idle. Capture a fixture with committed frames before close checkpoints it.
  try {
    for (const suffix of ['','-wal']) copyFileSync(live + suffix,file + suffix);
  } finally { s.close(); }
  const wal = readFileSync(file + '-wal'), backup = readFileSync(file);
  assert.ok(wal.length > 0);
  const tags = new Set([saved.etag]);
  for (const target of [dest,dest + '-again']) {
    assert.deepEqual(restore(file,target),{revisions:2,lastEvent:2});
    const room = openStore(join(target,'room.sqlite'));
    try {
      tags.add(room.state().etag);
      assert.deepEqual(room.state().data,saved.data);
    } finally { room.close(); }
  }
  assert.equal(tags.size,3);
  assert.deepEqual(readFileSync(file + '-wal'),wal);
  assert.deepEqual(readFileSync(file),backup);
  assert.equal(existsSync(file + '-shm'),false);
});

test('refuses existing paths, missing, corrupt, unsupported and inconsistent backups', async t => {
  const {dir,file,dest} = fixture(t);
  assert.equal(run().status,2);
  assert.equal(run(file,dest).status,1);
  assert.equal(existsSync(dest),false);
  writeFileSync(file,'unreadable');
  assert.equal(run(file,dir).status,1);
  assert.equal(run(file,file).status,1);
  assert.equal(readFileSync(file,'utf8'),'unreadable');
  assert.equal(run(file,dest).status,1);
  assert.equal(existsSync(dest),false);
  const db = join(dir,'bad.db');
  openStore(db,seed).close();
  const edit = sql => {
    const handle = new DatabaseSync(db);
    try { handle.exec(sql); } finally { handle.close(); }
  };
  edit('PRAGMA user_version=9');
  assert.match(run(db,dest).stderr,/version 1/);
  edit("PRAGMA user_version=1; DROP TRIGGER immutable_revisions; UPDATE revisions SET spec='{}'");
  assert.match(run(db,dest).stderr,/revision history/);
  assert.equal(existsSync(dest),false);
});
