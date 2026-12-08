-- 005_kaas_easy_mode.sql
-- KAAS 简单模式支持：
-- 1. questions.is_kaas_legacy 标记首批 KAAS 存量原题（后台系统字段，不出现在录入表单）
-- 2. exam_blueprints.kaas_easy_mode 控制带 KAAS 标签的组卷模板默认是否开启简单模式（50% 经典老题保底 + 50% 新题避重）

ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS is_kaas_legacy boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_questions_kaas_legacy_approved
  ON questions(subject_id, topic_id)
  WHERE review_status = 'approved' AND is_kaas_legacy = true;

ALTER TABLE exam_blueprints
  ADD COLUMN IF NOT EXISTS kaas_easy_mode boolean NOT NULL DEFAULT false;
