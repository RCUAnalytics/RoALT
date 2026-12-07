ALTER TABLE crashes ADD COLUMN verdict TEXT;
CREATE TABLE playtime_days (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  day INTEGER NOT NULL,
  ms INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, day)
);