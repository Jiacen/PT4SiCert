-- 002_blueprint_tags_archive.sql
-- 为组卷模板（exam_blueprints）增加自定义分类标签与归档状态

ALTER TABLE exam_blueprints
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE exam_blueprints
  ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_exam_blueprints_tags_gin
  ON exam_blueprints USING gin (tags);

CREATE INDEX IF NOT EXISTS idx_exam_blueprints_active_archived
  ON exam_blueprints (is_active, is_archived);

-- 为现有 5 套 KAAS 预设模板默认打上 KAAS 标签
UPDATE exam_blueprints
SET tags = ARRAY['KAAS']::text[]
WHERE is_preset = true AND cardinality(tags) = 0;
