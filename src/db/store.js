import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import {analyze} from '../core/compare.js';
import {createComparator} from '../comparator.js';
import {isMap, requireInput} from '../core/input.js';

export class Conflict extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const hash = text => createHash('sha256').update(text).digest('hex');
const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

export function openStore(path, seed, makeComparator=createComparator) {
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
  function insert(parent, json, report, actor) {
    const digest = hash(json);
    if (parent && db.prepare('SELECT digest FROM revisions WHERE id=?').get(parent).digest === digest) {
      throw new Conflict(409, 'This proposal is already current.');
    }
    const {lastInsertRowid} = db.prepare(
      'INSERT INTO revisions(parent,digest,spec,report) VALUES(?,?,?,?)'
    ).run(parent,digest,json,report);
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
      insert(null,JSON.stringify(proposal),JSON.stringify(report),'publisher');
    });
    room = db.prepare('SELECT * FROM room WHERE id=1').get();
    requireInput(room, 'Missing room.');
  } catch (e) {
    db.close();
    throw e;
  }
  const baseline = JSON.parse(room.baseline);
  const consumers = JSON.parse(room.consumers);
  const comparator = makeComparator({baseline,consumers});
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
  function authorize(expected,role,needed) {
    if (!expected) throw new Conflict(428, 'Send the current ETag in If-Match.');
    if (role !== needed && role !== 'demo') throw new Conflict(403,'Requires the ' + needed + ' role.');
  }
  function currentHead(expected) {
    const head = latest.get();
    if (expected !== tag(head)) throw new Conflict(412,'The review changed. Load the current revision before continuing.');
    return head;
  }
  function commit(expected,write) {
    return transaction(() => {
      write(currentHead(expected));
      return state();
    });
  }
  async function submit(expected,text,role) {
    authorize(expected,role,'publisher');
    currentHead(expected); // Avoid spending the only slot on an already stale proposal.
    // No SQLite lock spans the worker round trip. A decision may win while we wait.
    const {json,report} = await comparator.run(text);
    return commit(expected,head => insert(head.revision,json,report,role));
  }
  function decide(expected,body,role) {
    authorize(expected,role,'reviewer');
    requireInput(isMap(body),'Expected a JSON object.');
    requireInput(['approved','changes_requested'].includes(body.kind), 'Invalid decision.');
    requireInput(typeof body.note === 'string' && body.note.length <= 500 &&
      (body.kind === 'approved' || body.note.trim()), 'Provide a review note of up to 500 characters.');
    return commit(expected,head => {
      if (head.kind !== 'submitted') throw new Conflict(409,'This revision already has a decision.');
      if (body.kind === 'approved' && revision(head.revision).report.status !== 'clear') {
        throw new Conflict(409, 'Resolve all breaking and unverified changes before approval.');
      }
      db.prepare('INSERT INTO events(revision,kind,actor,note) VALUES(?,?,?,?)')
        .run(head.revision,body.kind,role,body.note.trim());
    });
  }
  function close() {
    comparator.close();
    db.close();
  }
  return {state, submit, decide, revision, baseline:() => structuredClone(baseline),
    currentTag:() => tag(latest.get()), ping:() => latest.get().seq, close};
}
