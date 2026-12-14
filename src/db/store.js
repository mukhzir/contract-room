import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import {analyze} from '../core/compare.js';
import {isMap, requireInput} from '../core/input.js';

export class Conflict extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const hash = text => createHash('sha256').update(text).digest('hex');
const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

export function openStore(path, seed) {
  const db = new DatabaseSync(path);
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      db.exec('COMMIT');
      return value;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  function insert(parent, spec, report, actor) {
    const json = JSON.stringify(spec);
    const digest = hash(json);
    if (parent && db.prepare('SELECT digest FROM revisions WHERE id=?').get(parent).digest === digest) {
      throw new Conflict(409, 'This proposal is already current.');
    }
    const {lastInsertRowid} = db.prepare(
      'INSERT INTO revisions(parent,digest,spec,report) VALUES(?,?,?,?)'
    ).run(parent,digest,json,JSON.stringify(report));
    db.prepare("INSERT INTO events(revision,kind,actor,note) VALUES(?,'submitted',?,'')").run(lastInsertRowid,actor);
  }
  let room;
  try {
    db.exec('PRAGMA busy_timeout=2000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    transaction(() => {
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (version === 1) return;
      if (version !== 0) throw new Error('Incompatible database version.');
      const {baseline, proposal, consumers} = seed();
      requireInput(isMap(proposal?.info) && typeof proposal.info.version === 'string', 'Expected proposal version.');
      const report = analyze(baseline, proposal, consumers);
      db.exec(schema);
      db.prepare('INSERT INTO room VALUES(1,?,?,?)').run(randomUUID(),JSON.stringify(baseline),JSON.stringify(consumers));
      insert(null,proposal,report,'publisher');
    });
    room = db.prepare('SELECT * FROM room WHERE id=1').get();
    requireInput(room, 'Missing room.');
  } catch (e) {
    db.close();
    throw e;
  }
  const baseline = JSON.parse(room.baseline);
  const consumers = JSON.parse(room.consumers);
  const latest = db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT 1');
  const history = db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT 30');
  const find = db.prepare('SELECT * FROM revisions WHERE id=?');
  const tag = event => '"' + room.identity + '.' + event.seq + '"';
  function revision(id) {
    const row = find.get(id);
    if (!row) throw new Conflict(404, 'Revision not found.');
    return {...row, spec: JSON.parse(row.spec), report: JSON.parse(row.report)};
  }
  function state(known) {
    // The head and history come from one statement. Revisions are immutable.
    const events = history.all();
    const head = events[0];
    const etag = tag(head);
    if (known === etag) return {etag};
    const current = revision(head.revision);
    const data = {title: baseline.info.title, version: baseline.info.version, consumers,
      current, events, decision:head.kind};
    return {etag,data};
  }
  function change(method, expected, body, role) {
    requireInput(isMap(body),'Expected a JSON object.');
    if (!expected) throw new Conflict(428, 'Send the current ETag in If-Match.');
    const submit = method === 'PUT';
    const needed = submit ? 'publisher' : 'reviewer';
    if (role !== needed && role !== 'demo') throw new Conflict(403,'Requires the ' + needed + ' role.');
    // Keep comparison outside the lock. The baseline is frozen at initialization.
    let report;
    if (submit) {
      requireInput(isMap(body.spec?.info) && typeof body.spec.info.version === 'string', 'Expected spec with info.version.');
      report = analyze(baseline,body.spec,consumers);
    } else {
      requireInput(['approved','changes_requested'].includes(body.kind), 'Invalid decision.');
      requireInput(typeof body.note === 'string' && body.note.length <= 500 &&
        (body.kind === 'approved' || body.note.trim()), 'Provide a review note of up to 500 characters.');
    }
    return transaction(() => {
      const head = latest.get();
      if (expected !== tag(head)) throw new Conflict(412,'The review changed. Load the current revision before continuing.');
      if (submit) insert(head.revision,body.spec,report,role);
      else {
        if (head.kind !== 'submitted') throw new Conflict(409,'This revision already has a decision.');
        if (body.kind === 'approved' && revision(head.revision).report.status !== 'clear') {
          throw new Conflict(409, 'Resolve all breaking and unverified changes before approval.');
        }
        db.prepare('INSERT INTO events(revision,kind,actor,note) VALUES(?,?,?,?)')
          .run(head.revision,body.kind,role,body.note.trim());
      }
      return state();
    });
  }
  return {state, change, revision, baseline:() => structuredClone(baseline),
    ping:() => latest.get().seq, close:() => db.close()};
}
