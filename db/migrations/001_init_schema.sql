-- SiCert 初始数据库 Schema（PostgreSQL 18.6）
-- 合计 21 张表（20 张业务表 + 1 张 schema_migrations 迁移记录表）
-- 规范：bigint identity 主键、timestamptz、text+CHECK、全外键 B-Tree 索引、幂等可执行

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    CREATE EXTENSION pg_trgm;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    CREATE EXTENSION vector;
  END IF;
END
$$;

-- 1. 迁移记录表
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

-- 2. 用户表
CREATE TABLE IF NOT EXISTS users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username text NOT NULL UNIQUE,
  display_name text NOT NULL,
  email text UNIQUE,
  password_hash text NOT NULL,
  is_super_admin boolean NOT NULL DEFAULT false,
  permissions text[] NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. 系统设置表（含 AES-256-GCM 加密的 AI 服务商配置）
CREATE TABLE IF NOT EXISTS system_settings (
  key text PRIMARY KEY,
  value_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_by bigint REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_system_settings_updated_by ON system_settings(updated_by);

-- 4. 用户会话表
CREATE TABLE IF NOT EXISTS user_sessions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at);

-- 5. 界面展示分组（纯字典归类，不被题目表引用）
CREATE TABLE IF NOT EXISTS display_groups (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 6. 产品 / 技术对象（第一级技术分类）
CREATE TABLE IF NOT EXISTS subjects (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  display_group_id bigint NOT NULL REFERENCES display_groups(id),
  code text NOT NULL UNIQUE,
  name text NOT NULL UNIQUE,
  sort_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_subjects_display_group_id ON subjects(display_group_id);

-- 7. 标准化一级考点（第二级技术分类）
CREATE TABLE IF NOT EXISTS topics (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  subject_id bigint NOT NULL REFERENCES subjects(id),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  sort_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subject_id, name)
);
CREATE INDEX IF NOT EXISTS idx_topics_subject_id ON topics(subject_id);

-- 8. SiCourse 课程代号字典
CREATE TABLE IF NOT EXISTS courses (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  display_group_id bigint REFERENCES display_groups(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_courses_display_group_id ON courses(display_group_id);

-- 9. 私有媒体资产表（同图 sha256 去重）
CREATE TABLE IF NOT EXISTS media_assets (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sha256 text NOT NULL UNIQUE,
  storage_path text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  file_size bigint NOT NULL,
  width int,
  height int,
  uploaded_by bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_media_assets_uploaded_by ON media_assets(uploaded_by);

-- 10. 互斥变式组（单套试卷最多抽 1 题）
CREATE TABLE IF NOT EXISTS mutex_groups (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  subject_id bigint NOT NULL REFERENCES subjects(id),
  notes text NOT NULL DEFAULT '',
  created_by bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mutex_groups_subject_id ON mutex_groups(subject_id);
CREATE INDEX IF NOT EXISTS idx_mutex_groups_created_by ON mutex_groups(created_by);

-- 11. 题目主表
CREATE TABLE IF NOT EXISTS questions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  short_code text NOT NULL UNIQUE,
  subject_id bigint NOT NULL REFERENCES subjects(id),
  topic_id bigint NOT NULL REFERENCES topics(id),
  question_type text NOT NULL CHECK (question_type IN ('single', 'multiple', 'blank')),
  difficulty text NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  stem text NOT NULL,
  stem_media_ids bigint[] NOT NULL DEFAULT '{}',
  normalized_stem text NOT NULL,
  correct_answer text NOT NULL,
  analysis text NOT NULL DEFAULT '',
  analysis_media_ids bigint[] NOT NULL DEFAULT '{}',
  internal_note text NOT NULL DEFAULT '',
  external_author_name text NOT NULL DEFAULT '',
  legacy_keywords text NOT NULL DEFAULT '',
  author_id bigint NOT NULL REFERENCES users(id),
  review_status text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('draft', 'pending', 'approved', 'needs_revision', 'retired')),
  is_locked boolean NOT NULL DEFAULT false,
  revision_comment text NOT NULL DEFAULT '',
  last_adjudicated_by bigint REFERENCES users(id) ON DELETE SET NULL,
  last_adjudicated_at timestamptz,
  good_count int NOT NULL DEFAULT 0,
  neutral_count int NOT NULL DEFAULT 0,
  bad_count int NOT NULL DEFAULT 0,
  quality_summary text NOT NULL DEFAULT 'neutral' CHECK (quality_summary IN ('good', 'neutral', 'bad')),
  has_unresolved_dispute boolean NOT NULL DEFAULT false,
  exposure_count int NOT NULL DEFAULT 0,
  last_used_at timestamptz,
  mutex_group_id bigint REFERENCES mutex_groups(id) ON DELETE SET NULL,
  exam_attempt_count int NOT NULL DEFAULT 0,
  exam_correct_rate numeric(5,4),
  exam_discrimination numeric(5,4),
  exam_alert_flags text[] NOT NULL DEFAULT '{}',
  embedding vector(1024),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by bigint REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_questions_subject_id ON questions(subject_id);
CREATE INDEX IF NOT EXISTS idx_questions_topic_id ON questions(topic_id);
CREATE INDEX IF NOT EXISTS idx_questions_author_id ON questions(author_id);
CREATE INDEX IF NOT EXISTS idx_questions_last_adjudicated_by ON questions(last_adjudicated_by);
CREATE INDEX IF NOT EXISTS idx_questions_mutex_group_id ON questions(mutex_group_id);
CREATE INDEX IF NOT EXISTS idx_questions_updated_by ON questions(updated_by);
CREATE INDEX IF NOT EXISTS idx_questions_normalized_stem_trgm ON questions USING GIN (normalized_stem gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_questions_stem_trgm ON questions USING GIN (stem gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_questions_legacy_keywords_trgm ON questions USING GIN (legacy_keywords gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_questions_approved_draw
  ON questions (subject_id, topic_id, question_type, difficulty, quality_summary, exposure_count)
  WHERE review_status = 'approved';
CREATE INDEX IF NOT EXISTS idx_questions_review_queue
  ON questions (review_status, has_unresolved_dispute, updated_at DESC);

-- 12. 题目选项表（选择题 A..H）
CREATE TABLE IF NOT EXISTS question_options (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  question_id bigint NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  option_label text NOT NULL CHECK (option_label IN ('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H')),
  option_text text NOT NULL DEFAULT '',
  media_id bigint REFERENCES media_assets(id) ON DELETE SET NULL,
  sort_order int NOT NULL DEFAULT 0,
  UNIQUE (question_id, option_label)
);
CREATE INDEX IF NOT EXISTS idx_question_options_question_id ON question_options(question_id);
CREATE INDEX IF NOT EXISTS idx_question_options_media_id ON question_options(media_id);

-- 13. 题目-课程代号关联表
CREATE TABLE IF NOT EXISTS question_courses (
  question_id bigint NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  course_id bigint NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  PRIMARY KEY (question_id, course_id)
);
CREATE INDEX IF NOT EXISTS idx_question_courses_course_id ON question_courses(course_id);

-- 14. 题目众评记录表（每人每题独立 1 票）
CREATE TABLE IF NOT EXISTS question_reviews (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  question_id bigint NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  reviewer_id bigint NOT NULL REFERENCES users(id),
  vote text NOT NULL CHECK (vote IN ('good', 'neutral', 'bad')),
  comment text NOT NULL DEFAULT '',
  blind_answer text,
  is_blind_correct boolean,
  elapsed_seconds int,
  is_dispute_resolved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (question_id, reviewer_id)
);
CREATE INDEX IF NOT EXISTS idx_question_reviews_question_id ON question_reviews(question_id);
CREATE INDEX IF NOT EXISTS idx_question_reviews_reviewer_id ON question_reviews(reviewer_id);

-- 15. 题目审计日志表
CREATE TABLE IF NOT EXISTS question_audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  question_id bigint NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  actor_id bigint REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  summary text NOT NULL DEFAULT '',
  diff_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_question_audit_logs_question_id ON question_audit_logs(question_id);
CREATE INDEX IF NOT EXISTS idx_question_audit_logs_actor_id ON question_audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_question_audit_logs_qid_created ON question_audit_logs(question_id, created_at DESC);

-- 16. 组卷蓝图表
CREATE TABLE IF NOT EXISTS exam_blueprints (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  total_questions int NOT NULL DEFAULT 70,
  target_single int NOT NULL DEFAULT 40,
  target_multiple int NOT NULL DEFAULT 30,
  target_blank int NOT NULL DEFAULT 0,
  target_easy int NOT NULL DEFAULT 35,
  target_medium int NOT NULL DEFAULT 23,
  target_hard int NOT NULL DEFAULT 12,
  prefer_good_quality boolean NOT NULL DEFAULT true,
  avoid_recent_papers int NOT NULL DEFAULT 2,
  export_as_indefinite boolean NOT NULL DEFAULT false,
  is_preset boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by bigint REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_exam_blueprints_created_by ON exam_blueprints(created_by);

-- 17. 蓝图抽题规则行表
CREATE TABLE IF NOT EXISTS exam_blueprint_rules (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  blueprint_id bigint NOT NULL REFERENCES exam_blueprints(id) ON DELETE CASCADE,
  sort_order int NOT NULL DEFAULT 0,
  display_label text NOT NULL DEFAULT '',
  subject_id bigint NOT NULL REFERENCES subjects(id),
  topic_ids bigint[] NOT NULL DEFAULT '{}',
  single_count int NOT NULL DEFAULT 0 CHECK (single_count >= 0),
  multiple_count int NOT NULL DEFAULT 0 CHECK (multiple_count >= 0),
  blank_count int NOT NULL DEFAULT 0 CHECK (blank_count >= 0),
  easy_count int NOT NULL DEFAULT 0 CHECK (easy_count >= 0),
  medium_count int NOT NULL DEFAULT 0 CHECK (medium_count >= 0),
  hard_count int NOT NULL DEFAULT 0 CHECK (hard_count >= 0),
  balance_across_topics boolean NOT NULL DEFAULT true,
  CHECK (single_count + multiple_count + blank_count = easy_count + medium_count + hard_count)
);
CREATE INDEX IF NOT EXISTS idx_exam_blueprint_rules_blueprint_id ON exam_blueprint_rules(blueprint_id);
CREATE INDEX IF NOT EXISTS idx_exam_blueprint_rules_subject_id ON exam_blueprint_rules(subject_id);

-- 18. 试卷主表
CREATE TABLE IF NOT EXISTS exam_papers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  paper_code text NOT NULL UNIQUE,
  title text NOT NULL,
  blueprint_id bigint REFERENCES exam_blueprints(id) ON DELETE SET NULL,
  blueprint_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  export_as_indefinite boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'piloting', 'locked', 'exported', 'archived')),
  created_by bigint NOT NULL REFERENCES users(id),
  locked_at timestamptz,
  exported_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_exam_papers_blueprint_id ON exam_papers(blueprint_id);
CREATE INDEX IF NOT EXISTS idx_exam_papers_created_by ON exam_papers(created_by);

-- 19. 试卷题目明细表
CREATE TABLE IF NOT EXISTS exam_paper_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  paper_id bigint NOT NULL REFERENCES exam_papers(id) ON DELETE CASCADE,
  question_id bigint NOT NULL REFERENCES questions(id),
  rule_index int,
  seq_no int NOT NULL,
  UNIQUE (paper_id, question_id),
  UNIQUE (paper_id, seq_no)
);
CREATE INDEX IF NOT EXISTS idx_exam_paper_items_paper_id ON exam_paper_items(paper_id);
CREATE INDEX IF NOT EXISTS idx_exam_paper_items_question_id ON exam_paper_items(question_id);

-- 20. 考前试做任务表
CREATE TABLE IF NOT EXISTS paper_pilot_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  paper_id bigint NOT NULL REFERENCES exam_papers(id) ON DELETE CASCADE,
  tester_id bigint NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed')),
  total_seconds int,
  correct_count int NOT NULL DEFAULT 0,
  total_count int NOT NULL DEFAULT 0,
  flagged_count int NOT NULL DEFAULT 0,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_paper_pilot_runs_paper_id ON paper_pilot_runs(paper_id);
CREATE INDEX IF NOT EXISTS idx_paper_pilot_runs_tester_id ON paper_pilot_runs(tester_id);

-- 21. 考前试做逐题作答表
CREATE TABLE IF NOT EXISTS paper_pilot_answers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint NOT NULL REFERENCES paper_pilot_runs(id) ON DELETE CASCADE,
  question_id bigint NOT NULL REFERENCES questions(id),
  submitted_answer text NOT NULL DEFAULT '',
  is_correct boolean,
  elapsed_seconds int,
  is_flagged boolean NOT NULL DEFAULT false,
  flag_comment text NOT NULL DEFAULT '',
  answered_at timestamptz,
  UNIQUE (run_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_paper_pilot_answers_run_id ON paper_pilot_answers(run_id);
CREATE INDEX IF NOT EXISTS idx_paper_pilot_answers_question_id ON paper_pilot_answers(question_id);
