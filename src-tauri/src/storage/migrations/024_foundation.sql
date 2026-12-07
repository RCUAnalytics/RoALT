ALTER TABLE accounts ADD COLUMN rejoin_same_server INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN refreshed_at INTEGER;
ALTER TABLE accounts ADD COLUMN standing TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE accounts ADD COLUMN standing_until INTEGER;
CREATE TABLE events (id INTEGER PRIMARY KEY, stream TEXT NOT NULL, at INTEGER NOT NULL,
  account_id INTEGER, instance_id TEXT, kind TEXT NOT NULL, detail TEXT);
CREATE INDEX events_stream_at ON events(stream, at);
CREATE INDEX events_account ON events(account_id);
CREATE TABLE game_rules (universe_id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  profile TEXT NOT NULL, created_at INTEGER NOT NULL);
