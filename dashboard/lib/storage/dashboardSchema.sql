PRAGMA application_id = 1229935684;
PRAGMA user_version = 6;

CREATE TABLE dashboard_widgets (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE,
  definition TEXT NOT NULL CHECK (json_valid(definition))
) STRICT;

CREATE TABLE dashboard_documents (
  name TEXT PRIMARY KEY,
  document TEXT NOT NULL CHECK (json_valid(document))
) STRICT;

CREATE TABLE dashboard_users (
  username TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  all_rooms INTEGER NOT NULL CHECK (all_rooms IN (0, 1)),
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK (must_change_password IN (0, 1)),
  can_edit_device_settings INTEGER NOT NULL DEFAULT 0 CHECK (can_edit_device_settings IN (0, 1))
) STRICT;

CREATE TABLE dashboard_room_grants (
  username TEXT NOT NULL REFERENCES dashboard_users(username) ON DELETE CASCADE,
  room_id TEXT NOT NULL,
  can_write INTEGER NOT NULL DEFAULT 0 CHECK (can_write IN (0, 1)),
  PRIMARY KEY (username, room_id)
) STRICT;

CREATE TABLE dashboard_backups (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  configuration TEXT NOT NULL CHECK (json_valid(configuration))
) STRICT;

CREATE TABLE dashboard_push_devices (
  token TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  session_hash TEXT,
  label TEXT NOT NULL DEFAULT '',
  notifications_allowed INTEGER NOT NULL DEFAULT 1 CHECK (notifications_allowed IN (0, 1)),
  registered_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX dashboard_push_devices_username ON dashboard_push_devices (username);
CREATE INDEX dashboard_push_devices_session ON dashboard_push_devices (session_hash);

CREATE TABLE dashboard_push_filters (
  username TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  types TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(types)),
  max_priority INTEGER CHECK (max_priority IS NULL OR max_priority BETWEEN 0 AND 1000),
  notify_normal INTEGER NOT NULL DEFAULT 0 CHECK (notify_normal IN (0, 1))
) STRICT;
