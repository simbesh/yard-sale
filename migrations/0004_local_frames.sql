CREATE TABLE `frames` (
	`key` text PRIMARY KEY NOT NULL,
	`mime` text NOT NULL,
	`bytes` blob NOT NULL
);
--> statement-breakpoint
CREATE INDEX items_frame_idx ON items(thumbnail_key);
--> statement-breakpoint
CREATE TRIGGER remove_unused_frame AFTER DELETE ON items
BEGIN
  DELETE FROM frames WHERE key = OLD.thumbnail_key
    AND NOT EXISTS (SELECT 1 FROM items WHERE thumbnail_key = OLD.thumbnail_key);
END;
--> statement-breakpoint
CREATE TRIGGER replace_unused_frame AFTER UPDATE OF thumbnail_key ON items
BEGIN
  DELETE FROM frames WHERE key = OLD.thumbnail_key
    AND NOT EXISTS (SELECT 1 FROM items WHERE thumbnail_key = OLD.thumbnail_key);
END;
