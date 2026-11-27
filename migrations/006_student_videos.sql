-- Student videos are stored in Google Drive. Each one is a photos row with
-- media_type 'video', an empty r2_key, and the Drive file id.
ALTER TABLE photos ADD COLUMN media_type TEXT NOT NULL DEFAULT 'photo';
ALTER TABLE photos ADD COLUMN drive_file_id TEXT;

CREATE INDEX IF NOT EXISTS photos_drive_file_idx ON photos(drive_file_id);

-- Small key/value store. Holds the encrypted Google refresh token and the
-- Drive folder id.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
