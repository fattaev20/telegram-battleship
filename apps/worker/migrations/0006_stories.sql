-- Result pictures for Telegram Stories. Short-lived: kept 2 days, 3 per player.
CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  img BLOB NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS stories_user ON stories (user_id, created);
CREATE INDEX IF NOT EXISTS stories_created ON stories (created);
