CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  games INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  shots INTEGER NOT NULL DEFAULT 0,
  hits INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  best_streak INTEGER NOT NULL DEFAULT 0,
  last_day TEXT,
  referred_by INTEGER,
  referrals INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS users_wins ON users (wins DESC);

CREATE TABLE IF NOT EXISTS groups (
  chat_id INTEGER PRIMARY KEY,
  title TEXT,
  games INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS groups_games ON groups (games DESC);

CREATE TABLE IF NOT EXISTS group_players (
  chat_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  games INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chat_id, user_id)
);

-- Temporary diagnostics for live invite cards.
CREATE TABLE IF NOT EXISTS debug_log (at INTEGER DEFAULT (unixepoch()), kind TEXT, detail TEXT);
