-- دوري نجوم الإسكندرية للهواة — AI assistant memory/actions (Postgres: Neon/Supabase)
-- Run once against DATABASE_URL. No phone numbers or dates of birth are stored here.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS admin_memory (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_key   text NOT NULL,              -- stable per-admin identifier (name+team slug from UI)
  admin_name  text NOT NULL,
  team_name   text,
  role        text NOT NULL DEFAULT 'admin' CHECK (role IN ('super_admin','admin','team_manager','coach','player','fan')),
  memory_key  text NOT NULL,
  memory_value text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (admin_key, memory_key)
);
CREATE INDEX IF NOT EXISTS idx_admin_memory_admin ON admin_memory (admin_key, updated_at DESC);

CREATE TABLE IF NOT EXISTS assistant_lessons (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_key   text,                       -- NULL = league-wide lesson
  lesson      text NOT NULL,
  source      text NOT NULL DEFAULT 'admin_correction',
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assistant_lessons_admin ON assistant_lessons (admin_key, active, created_at DESC);

CREATE TABLE IF NOT EXISTS assistant_conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_key   text NOT NULL,
  admin_name  text NOT NULL,
  team_name   text,
  role        text NOT NULL DEFAULT 'admin',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assistant_conversations_admin ON assistant_conversations (admin_key, updated_at DESC);

CREATE TABLE IF NOT EXISTS assistant_messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  sender          text NOT NULL CHECK (sender IN ('admin','assistant','system')),
  content         text NOT NULL,
  model           text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assistant_messages_conv ON assistant_messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS assistant_actions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid REFERENCES assistant_conversations(id) ON DELETE SET NULL,
  admin_key       text NOT NULL,
  admin_name      text NOT NULL,
  action_type     text NOT NULL CHECK (action_type IN (
    'record_result','schedule_match','reschedule_match','submit_lineup',
    'approve_lineup','reject_lineup','add_player','update_squad',
    'publish_news','send_notification','save_memory','save_lesson','other')),
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb,
  status          text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('proposed','confirmed','applied','rejected','failed')),
  confirmed_at    timestamptz,            -- set only after the admin taps confirm in the UI
  applied_at      timestamptz,
  result_note     text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assistant_actions_admin ON assistant_actions (admin_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_assistant_actions_status ON assistant_actions (status, created_at DESC);
