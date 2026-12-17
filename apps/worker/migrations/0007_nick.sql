-- Public nickname for the global leaderboard (null = generated default). Unique, ignoring case.
ALTER TABLE users ADD COLUMN nick TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS users_nick ON users (nick COLLATE NOCASE);
