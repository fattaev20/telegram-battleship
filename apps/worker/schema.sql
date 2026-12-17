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
  skin TEXT,
  coins INTEGER NOT NULL DEFAULT 5,
  owned TEXT NOT NULL DEFAULT ',',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS users_wins ON users (wins DESC);

CREATE TABLE IF NOT EXISTS groups (
  chat_id INTEGER PRIMARY KEY,
  title TEXT,
  games INTEGER NOT NULL DEFAULT 0,
  board_msg INTEGER,
  public INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS groups_games ON groups (games DESC);

CREATE TABLE IF NOT EXISTS group_players (
  chat_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  wins INTEGER NOT NULL DEFAULT 0,
  games INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chat_id, user_id)
);

-- Group scoreboard widget
CREATE TABLE IF NOT EXISTS live_games (
  room TEXT PRIMARY KEY,
  chat_id INTEGER NOT NULL,
  summary TEXT NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS live_games_chat ON live_games (chat_id, updated);

-- Community numbers for the home screen
CREATE TABLE IF NOT EXISTS daily_stats (day TEXT PRIMARY KEY, battles INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  img BLOB NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS stories_user ON stories (user_id, created);
CREATE INDEX IF NOT EXISTS stories_created ON stories (created);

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
