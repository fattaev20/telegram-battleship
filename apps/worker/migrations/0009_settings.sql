-- Small key/value store for one-off server state (e.g. which bot description version was pushed).
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
