-- Badge shown next to the nickname (a ship design id; null = none). Unlocked with the design.
ALTER TABLE users ADD COLUMN badge TEXT;
