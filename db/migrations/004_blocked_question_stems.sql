-- 004_blocked_question_stems.sql
-- 淘汰题目防重导黑名单（用于超级管理员永久删除已停用题后保留题干指纹，防止重跑清洗或 Word 导入时死灰复燃）

CREATE TABLE IF NOT EXISTS blocked_question_stems (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  normalized_stem text NOT NULL UNIQUE,
  stem_preview text NOT NULL DEFAULT '',
  original_short_code text NOT NULL DEFAULT '',
  reason_type text NOT NULL DEFAULT 'other'
    CHECK (reason_type IN ('duplicate', 'out_of_scope', 'outdated', 'defective', 'other')),
  reason_text text NOT NULL DEFAULT '',
  blocked_by bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_blocked_question_stems_blocked_by
  ON blocked_question_stems(blocked_by);

CREATE INDEX IF NOT EXISTS idx_blocked_question_stems_trgm
  ON blocked_question_stems USING gin (normalized_stem gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_blocked_question_stems_reason_type
  ON blocked_question_stems(reason_type);
