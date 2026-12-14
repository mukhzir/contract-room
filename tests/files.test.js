import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync,copyFileSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readJSON} from '../src/files.js';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(),'contract-input-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}

function corrupt(byte) {
  const raw = readFileSync('examples/baseline.json');
  const offset = raw.indexOf('trackingId');
  assert.ok(offset > 0);
  for (let i=offset;i>=0;i=raw.indexOf('trackingId',i+1)) raw[i] = byte;
  return raw;
}

test('neither side of a comparison can silently replace bad UTF-8 and return clear',t=>{
  const dir = fixture(t);
  const first = join(dir,'first.json'), second = join(dir,'second.json');
  writeFileSync(first,corrupt(0xfe));
  writeFileSync(second,corrupt(0xff));
  const base = 'examples/baseline.json';
  for (const args of [[first,second],[base,second],[base,base,first]]) {
    const run = spawnSync(process.execPath,['src/cli.js',...args],{encoding:'utf8'});
    assert.equal(run.status,2);
    assert.equal(run.stdout,'');
    assert.match(run.stderr,/UTF-8/);
    assert.ok(!run.stderr.includes(dir));
  }
});

test('the byte limit includes a leading BOM, and a properly encoded replacement character is valid',t=>{
  const dir = fixture(t);
  const file = join(dir,'data.json');
  const bytes = Buffer.alloc(1048576,32);
  const label = 'سڵاو · café · \uFFFD';
  bytes.write('\uFEFF' + JSON.stringify([label]));
  writeFileSync(file,bytes);
  const {doc,data} = readJSON(file);
  assert.deepEqual(doc,[label]);
  assert.deepEqual(data,bytes);
  writeFileSync(file,Buffer.concat([bytes,Buffer.from(' ')]));
  assert.throws(()=>readJSON(file),/1 MiB/);
  assert.throws(()=>readJSON(dir));
  writeFileSync(file,Buffer.from([0x22,0xf0,0x9f]));
  assert.throws(()=>readJSON(file),/UTF-8/);
});

test('invalid initial proposal stops startup and the corrected seed can initialize the same database',
  {timeout:30000},async t=>{
    const dir = fixture(t);
    for (const file of ['baseline.json','consumers.json']) copyFileSync('examples/'+file,join(dir,file));
    const proposal = join(dir,'proposal.json');
    writeFileSync(proposal,corrupt(0xff));
    const env = {...process.env,PORT:'0',HOST:'127.0.0.1',DATABASE:join(dir,'room.sqlite'),SEED_DIR:dir,
      PUBLISHER_KEY:randomBytes(32).toString('hex'),REVIEWER_KEY:randomBytes(32).toString('hex'),
      PUBLISHER_KEY_FILE:'',REVIEWER_KEY_FILE:''};
    const failed = spawnSync(process.execPath,['src/main.js'],{env,encoding:'utf8',timeout:10000});
    assert.equal(failed.status,1);
    assert.equal(failed.stdout,'');
    assert.match(failed.stderr,/Cannot read local UTF-8 JSON/);
    copyFileSync('examples/compatible.json',proposal);
    const server = spawn(process.execPath,['src/main.js'],{env});
    const lines = createInterface({input:server.stdout});
    const closed = once(server,'close');
    try {
      const [line] = await Promise.race([once(lines,'line'),closed]);
      const {url} = JSON.parse(line);
      const response = await fetch(url + '/api/review',{headers:{Authorization:'Bearer '+env.REVIEWER_KEY}});
      assert.equal(response.status,200);
      const review = await response.json();
      assert.equal(review.events.length,1);
      assert.deepEqual(review.current.spec,readJSON(proposal).doc);
    } finally {
      lines.close();
      server.kill();
      await closed;
    }
  });
