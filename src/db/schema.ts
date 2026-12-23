/** Idempotent DDL. Safe to run on every cold start. */
export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    line_user_id TEXT PRIMARY KEY,
    display_name TEXT,
    morning_summary_time TEXT NOT NULL DEFAULT '08:00',
    morning_summary_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_morning_summary_date TEXT,
    pending_action JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS nickname TEXT`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS tone TEXT NOT NULL DEFAULT 'friendly'`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_mode TEXT NOT NULL DEFAULT 'auto'`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS web_search_enabled BOOLEAN NOT NULL DEFAULT TRUE`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    line_user_id TEXT NOT NULL REFERENCES users(line_user_id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS messages_user_created_idx ON messages (line_user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    line_user_id TEXT NOT NULL REFERENCES users(line_user_id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS memories_user_created_idx ON memories (line_user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS reminders (
    id TEXT PRIMARY KEY,
    line_user_id TEXT NOT NULL REFERENCES users(line_user_id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    next_fire_at TIMESTAMPTZ,
    recurrence TEXT,
    hour SMALLINT NOT NULL,
    minute SMALLINT NOT NULL,
    weekday SMALLINT,
    day_of_month SMALLINT,
    urgent BOOLEAN NOT NULL DEFAULT FALSE,
    snoozed BOOLEAN NOT NULL DEFAULT FALSE,
    urgent_repings INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    last_fired_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE reminders ADD COLUMN IF NOT EXISTS action JSONB`,
  `ALTER TABLE reminders ADD COLUMN IF NOT EXISTS action_attempts INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE reminders ADD COLUMN IF NOT EXISTS action_last_error TEXT`,
  `ALTER TABLE reminders ADD COLUMN IF NOT EXISTS action_result TEXT`,
  `CREATE TABLE IF NOT EXISTS ops_events (\n    id BIGSERIAL PRIMARY KEY,\n    kind TEXT NOT NULL,\n    status TEXT NOT NULL,\n    details JSONB NOT NULL DEFAULT '{}'::jsonb,\n    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()\n  )`,
  `CREATE INDEX IF NOT EXISTS ops_events_created_idx ON ops_events (created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS backup_runs (\n    date_key TEXT PRIMARY KEY,\n    status TEXT NOT NULL,\n    attempts INTEGER NOT NULL DEFAULT 0,\n    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),\n    object_key TEXT,\n    last_error TEXT,\n    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()\n  )`,
  `CREATE INDEX IF NOT EXISTS reminders_due_idx ON reminders (status, next_fire_at)`,
  `CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    line_user_id TEXT NOT NULL REFERENCES users(line_user_id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    title TEXT,
    filename TEXT,
    mime_type TEXT,
    summary TEXT,
    extracted_text TEXT,
    blob_url TEXT,
    blob_pathname TEXT,
    line_message_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS assets_user_created_idx ON assets (line_user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS pending_images (
    line_user_id TEXT NOT NULL REFERENCES users(line_user_id) ON DELETE CASCADE,
    line_message_id TEXT NOT NULL,
    content_type TEXT,
    blob_url TEXT,
    blob_pathname TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE pending_images DROP CONSTRAINT IF EXISTS pending_images_pkey`,
  `CREATE UNIQUE INDEX IF NOT EXISTS pending_images_user_message_idx ON pending_images (line_user_id, line_message_id)`,
  `CREATE TABLE IF NOT EXISTS reminder_deliveries (
    delivery_key TEXT PRIMARY KEY,
    reminder_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS reminder_deliveries_created_idx ON reminder_deliveries (created_at)`,
  `CREATE TABLE IF NOT EXISTS processed_events (
    event_key TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS processed_events_created_idx ON processed_events (created_at)`,
  `CREATE INDEX IF NOT EXISTS backup_runs_updated_idx ON backup_runs (updated_at)`,
  `CREATE TABLE IF NOT EXISTS image_generation_daily_usage (
    utc_date TEXT NOT NULL,
    scope TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0,
    centi_neurons INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (utc_date, scope)
  )`,
  `CREATE INDEX IF NOT EXISTS image_generation_daily_usage_updated_idx ON image_generation_daily_usage (updated_at)`,
];
