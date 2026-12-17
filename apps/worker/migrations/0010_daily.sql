-- Daily Battle: one row per player per day. marks = JSON of shot cells, seq = shot order (m/h/s).
CREATE TABLE IF NOT EXISTS daily_plays (
  day INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  marks TEXT NOT NULL DEFAULT '{}',
  seq TEXT NOT NULL DEFAULT '',
  shots INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0,
  finished INTEGER,
  PRIMARY KEY (day, user_id)
);
CREATE INDEX IF NOT EXISTS daily_rank ON daily_plays (day, done, shots, finished);
