import {constants, copyFileSync, existsSync, mkdirSync, renameSync, rmSync, rmdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHash, randomUUID} from 'node:crypto';

function validate(db) {
  if (db.prepare('PRAGMA user_version').get().user_version !== 1) {
    throw new Error('Expected a version 1 room.');
  }
  if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('Database consistency check failed.');
  }
  const room = db.prepare('SELECT * FROM room WHERE id=1').get();
  if (!room?.identity || !JSON.parse(room.baseline)?.info || !Array.isArray(JSON.parse(room.consumers))) {
    throw new Error('Invalid room metadata.');
  }
  let count = 0;
  const history = db.prepare(`SELECT r.id, r.digest, r.spec, r.report, e.seq
    FROM revisions r LEFT JOIN events e ON e.revision=r.id AND e.kind='submitted'
    ORDER BY r.id`);
  for (const row of history.iterate()) {
    const digest = createHash('sha256').update(row.spec).digest('hex');
    if (row.id !== ++count || !row.seq || digest !== row.digest || !JSON.parse(row.report)?.status) {
      throw new Error('Invalid revision history.');
    }
  }
  const head = db.prepare('SELECT seq, revision FROM events ORDER BY seq DESC LIMIT 1').get();
  if (!count || head?.revision !== count) throw new Error('Missing current revision.');
  return {revisions:count, lastEvent:head.seq};
}

function rotate(file) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
    const summary = validate(db);
    const identity = randomUUID();
    const result = db.prepare('UPDATE room SET identity=? WHERE id=1').run(identity);
    if (result.changes !== 1 || db.prepare('SELECT identity FROM room WHERE id=1').get()?.identity !== identity) {
      throw new Error('Cannot rotate room identity.');
    }
    db.exec('COMMIT');
    const checkpoint = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    if (checkpoint.busy) throw new Error('Checkpoint failed.');
    return summary;
  } finally {
    db.close();
  }
}

function restore(source, destination) {
  // Never open the backup with SQLite. Even opening a WAL can create or modify sidecars.
  if (existsSync(source + '-journal')) throw new Error('Use a clean, offline WAL snapshot.');
  mkdirSync(destination,{mode:0o700});
  const staging = join(destination,'.restoring');
  try {
    copyFileSync(source,staging,constants.COPYFILE_EXCL);
    if (existsSync(source + '-wal')) {
      copyFileSync(source + '-wal',staging + '-wal',constants.COPYFILE_EXCL);
    }
    const summary = rotate(staging);
    // Publish only the validated, checkpointed file in the newly reserved directory.
    renameSync(staging,join(destination,'room.sqlite'));
    return summary;
  } catch (error) {
    for (const suffix of ['','-wal','-shm','-journal']) rmSync(staging + suffix,{force:true});
    rmdirSync(destination);
    throw error;
  }
}

if (process.argv.length !== 4 || !process.argv[2] || !process.argv[3]) {
  console.error('Usage: node src/restore.js <offline-snapshot-file> <new-directory>');
  process.exitCode = 2;
} else {
  try {
    console.log(JSON.stringify(restore(resolve(process.argv[2]),resolve(process.argv[3]))));
  } catch (error) {
    console.error('Restore failed:',error.message);
    process.exitCode = 1;
  }
}
