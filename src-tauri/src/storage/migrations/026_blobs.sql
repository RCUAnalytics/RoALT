CREATE TABLE blobs (key TEXT PRIMARY KEY, data BLOB NOT NULL);
INSERT INTO blobs (key, data) SELECT key, unhex(value) FROM settings WHERE key = 'background' AND unhex(value) IS NOT NULL;
DELETE FROM settings WHERE key = 'background';
