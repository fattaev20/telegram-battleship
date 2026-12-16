-- Apply to databases created before the group scoreboard existed.
ALTER TABLE groups ADD COLUMN board_msg INTEGER;
CREATE TABLE IF NOT EXISTS live_games (
  room TEXT PRIMARY KEY,
  chat_id INTEGER NOT NULL,
  summary TEXT NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS live_games_chat ON live_games (chat_id, updated);
