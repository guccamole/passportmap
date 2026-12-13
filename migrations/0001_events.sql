-- Analytics events recorded by worker/index.ts (mirrors the JSONL fields of
-- server/analytics-server.mjs).
CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  ts        TEXT NOT NULL,            -- server timestamp (ISO 8601)
  client_ts TEXT,                     -- timestamp reported by the browser
  ip        TEXT,
  country   TEXT,                     -- CF-IPCountry
  city      TEXT,                     -- request.cf.city
  ua        TEXT,
  event     TEXT NOT NULL,
  props     TEXT,                     -- JSON
  session   TEXT,
  path      TEXT,
  referrer  TEXT
);
CREATE INDEX IF NOT EXISTS events_ts ON events (ts);
CREATE INDEX IF NOT EXISTS events_event_ts ON events (event, ts);
