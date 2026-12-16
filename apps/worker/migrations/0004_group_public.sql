-- Only public groups (with a @username) show their title on the global leaderboard.
ALTER TABLE groups ADD COLUMN public INTEGER NOT NULL DEFAULT 0;
