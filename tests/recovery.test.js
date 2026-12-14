import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcile} from '../web/recovery.js';
import {openStore} from '../src/db/store.js';
import baseline from '../examples/baseline.json' with {type:'json'};
import proposal from '../examples/proposal.json' with {type:'json'};
import consumers from '../examples/consumers.json' with {type:'json'};
import compatible from '../examples/compatible.json' with {type:'json'};

function room(t) {
  const db = openStore(':memory:',()=>({baseline,proposal,consumers}));
  t.after(()=>db.close());
  return db;
}

function start(db,kind,text,outcome='unknown') {
  const {data,etag:tag} = db.state();
  return {kind,text,outcome,revision:data.current.id,seq:data.events[0].seq,tag};
}
function read(db) {
  const {data,etag:tag} = db.state();
  return {data,tag};
}
const publish = (db,spec) => db.submit(db.currentTag(),JSON.stringify({spec}),'publisher');
const request = (db,note) => db.decide(db.currentTag(),{kind:'changes_requested',note},'reviewer');

test('a lost decision response can match an earlier event, even after another submission',async t => {
  const db = room(t);
  const draft = start(db,'changes_requested','  Keep ETA  ');
  await request(db,draft.text);
  await publish(db,compatible);
  const result = await reconcile(draft,read(db));
  assert.equal(result.reuse,false);
  assert.match(result.message,/matching decision/);
  assert.match(result.message,/cannot be confirmed/);
  const other = await reconcile({...draft,text:'Different note'},read(db));
  assert.equal(other.reuse,true);
  assert.match(other.message,/different event/);
});

test('a lost proposal response checks the exact immutable successor and preserves the original text',async t => {
  const db = room(t);
  const text = JSON.stringify(compatible,null,2);
  const draft = start(db,'submitted',text);
  await publish(db,compatible);
  const current = await reconcile(draft,read(db));
  assert.match(current.message,/Revision 2 matches/);
  assert.equal(current.reuse,false);
  await publish(db,baseline);
  const result = await reconcile(draft,read(db),async id => {
    assert.equal(id,2);
    return db.revision(id);
  });
  assert.deepEqual(result,current);
  assert.equal(draft.text,text);
  await assert.rejects(reconcile(draft,read(db),async () => { throw Error('offline'); }),/offline/);
  const different = await reconcile({...draft,text:JSON.stringify(baseline)},read(db),db.revision);
  assert.equal(different.reuse,true);
  assert.match(different.message,/different event/);
});

test('approval is never carried to a new tag, including another clear revision',async t => {
  const db = room(t);
  await publish(db,compatible);
  const draft = start(db,'approved','Reviewed','rejected');
  assert.equal((await reconcile(draft,read(db))).reuse,true);
  await publish(db,baseline);
  assert.equal(read(db).data.current.report.status,'clear');
  assert.equal((await reconcile(draft,read(db))).reuse,false);
  assert.equal((await reconcile({...draft,outcome:'unknown'},read(db))).reuse,false);
});

test('a rejected note can be reused on a submitted revision but never a closed one',async t => {
  const db = room(t);
  const draft = start(db,'changes_requested','Note','rejected');
  await request(db,'Another decision');
  assert.equal((await reconcile(draft,read(db))).reuse,false);
  await publish(db,compatible);
  const result = await reconcile(draft,read(db));
  assert.equal(result.reuse,true);
  assert.match(result.message,/rejected/);
});

test('a missing acknowledgement with unchanged tag never implies failure',async t => {
  const db = room(t);
  const draft = start(db,'changes_requested','Look again');
  const result = await reconcile(draft,read(db));
  assert.equal(result.reuse,true);
  assert.match(result.message,/may still finish/);
  await request(db,draft.text);
  await assert.rejects(db.decide(draft.tag,{kind:draft.kind,note:draft.text},'reviewer'),{status:412});
  assert.equal(read(db).data.events.length,2);
});

test('an unrelated database or missing history cannot establish a match',async t => {
  const db = room(t);
  const draft = start(db,'submitted',JSON.stringify(compatible));
  const foreign = await reconcile(draft,read(room(t)));
  assert.equal(foreign.reuse,false);
  assert.match(foreign.message,/room changed/);
  await publish(db,compatible);
  await publish(db,baseline);
  const recent = read(db);
  recent.data.events = recent.data.events.slice(0,1);
  const truncated = await reconcile(draft,recent);
  assert.equal(truncated.reuse,false);
  assert.match(truncated.message,/outside recent activity/);
});
