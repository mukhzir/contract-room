CREATE TABLE room (
  id INTEGER PRIMARY KEY CHECK (id=1),
  identity TEXT NOT NULL UNIQUE,
  baseline TEXT NOT NULL CHECK(json_valid(baseline)),
  consumers TEXT NOT NULL CHECK(json_valid(consumers))
) STRICT;

CREATE TABLE revisions (
  id INTEGER PRIMARY KEY,
  parent INTEGER UNIQUE REFERENCES revisions(id),
  digest TEXT NOT NULL CHECK(length(digest)=64),
  spec TEXT NOT NULL CHECK(json_valid(spec)),
  report TEXT NOT NULL CHECK(json_valid(report)),
  CHECK ((id=1 AND parent IS NULL) OR (id>1 AND parent IS NOT NULL AND parent=id-1))
) STRICT;

CREATE TABLE events (
  seq INTEGER PRIMARY KEY,
  revision INTEGER NOT NULL REFERENCES revisions(id),
  kind TEXT NOT NULL CHECK(kind IN ('submitted','approved','changes_requested')),
  actor TEXT NOT NULL CHECK(actor IN ('publisher','reviewer','demo')),
  note TEXT NOT NULL CHECK(length(note)<=500),
  created TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;

CREATE UNIQUE INDEX one_submission ON events(revision) WHERE kind='submitted';
CREATE UNIQUE INDEX one_decision ON events(revision) WHERE kind!='submitted';

CREATE TRIGGER immutable_revisions BEFORE UPDATE ON revisions
BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER preserve_revisions BEFORE DELETE ON revisions
BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER immutable_events BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'immutable event'); END;
CREATE TRIGGER preserve_events BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'immutable event'); END;

PRAGMA user_version=1;
