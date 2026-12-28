CREATE TABLE rooms (
 code TEXT PRIMARY KEY,
 rev INTEGER NOT NULL DEFAULT 0,
 expires INTEGER NOT NULL,
 body TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX room_expiry ON rooms(expires);
