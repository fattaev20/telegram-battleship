-- Ship design in use, gold coins, and designs bought (",crimson,kraken,").
ALTER TABLE users ADD COLUMN skin TEXT;
ALTER TABLE users ADD COLUMN coins INTEGER NOT NULL DEFAULT 5;
ALTER TABLE users ADD COLUMN owned TEXT NOT NULL DEFAULT ',';
