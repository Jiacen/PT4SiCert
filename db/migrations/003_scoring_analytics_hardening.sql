-- SiCert Migration 003: 真实分值评分规则、题目内容版本号与实测分析索引
-- 幂等可重复执行，适配 PostgreSQL 16/18

-- 1. 题目实质性内容版本号（仅题干/选项/标准答案变动时递增，用于旧作答自动平反与难度重算）
ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS content_version int NOT NULL DEFAULT 1;

-- 2. 众评表记录作答时的题目内容版本号与服务端计算得分率（1.00 全对 / 0.50 多选少选 / 0.00 错答 / NULL 未盲做）
ALTER TABLE question_reviews
  ADD COLUMN IF NOT EXISTS question_content_version int NOT NULL DEFAULT 1;

ALTER TABLE question_reviews
  ADD COLUMN IF NOT EXISTS blind_score_ratio numeric(4,2);

-- 回填历史已有盲做记录的得分率
UPDATE question_reviews
SET blind_score_ratio = CASE
  WHEN is_blind_correct = true THEN 1.00
  WHEN is_blind_correct = false THEN 0.00
  ELSE NULL
END
WHERE blind_answer IS NOT NULL
  AND is_blind_correct IS NOT NULL
  AND blind_score_ratio IS NULL;

CREATE INDEX IF NOT EXISTS idx_question_reviews_qid_version
  ON question_reviews (question_id, question_content_version);

-- 3. 组卷模板增加活分值与及格线（默认 40单×1分 + 30多×2分 = 100分，及格 60 分）
ALTER TABLE exam_blueprints
  ADD COLUMN IF NOT EXISTS score_single numeric(5,2) NOT NULL DEFAULT 1.00;

ALTER TABLE exam_blueprints
  ADD COLUMN IF NOT EXISTS score_multiple numeric(5,2) NOT NULL DEFAULT 2.00;

ALTER TABLE exam_blueprints
  ADD COLUMN IF NOT EXISTS score_blank numeric(5,2) NOT NULL DEFAULT 2.00;

ALTER TABLE exam_blueprints
  ADD COLUMN IF NOT EXISTS pass_score numeric(5,2) NOT NULL DEFAULT 60.00;

-- 4. 试卷表快照分值规则（组卷后不受模板后续改动影响）
ALTER TABLE exam_papers
  ADD COLUMN IF NOT EXISTS score_single numeric(5,2) NOT NULL DEFAULT 1.00;

ALTER TABLE exam_papers
  ADD COLUMN IF NOT EXISTS score_multiple numeric(5,2) NOT NULL DEFAULT 2.00;

ALTER TABLE exam_papers
  ADD COLUMN IF NOT EXISTS score_blank numeric(5,2) NOT NULL DEFAULT 2.00;

ALTER TABLE exam_papers
  ADD COLUMN IF NOT EXISTS pass_score numeric(5,2) NOT NULL DEFAULT 60.00;

ALTER TABLE exam_papers
  ADD COLUMN IF NOT EXISTS total_score numeric(6,2) NOT NULL DEFAULT 100.00;

-- 5. 考前试做任务表记录实得总分、卷面满分、及格线与是否及格
ALTER TABLE paper_pilot_runs
  ADD COLUMN IF NOT EXISTS obtained_score numeric(6,2) NOT NULL DEFAULT 0.00;

ALTER TABLE paper_pilot_runs
  ADD COLUMN IF NOT EXISTS max_score numeric(6,2) NOT NULL DEFAULT 100.00;

ALTER TABLE paper_pilot_runs
  ADD COLUMN IF NOT EXISTS pass_score numeric(5,2) NOT NULL DEFAULT 60.00;

ALTER TABLE paper_pilot_runs
  ADD COLUMN IF NOT EXISTS is_passed boolean;

-- 6. 试做作答明细表记录题目内容版本号、实得分、该题满分与得分率
ALTER TABLE paper_pilot_answers
  ADD COLUMN IF NOT EXISTS question_content_version int NOT NULL DEFAULT 1;

ALTER TABLE paper_pilot_answers
  ADD COLUMN IF NOT EXISTS earned_score numeric(5,2) NOT NULL DEFAULT 0.00;

ALTER TABLE paper_pilot_answers
  ADD COLUMN IF NOT EXISTS max_score numeric(5,2) NOT NULL DEFAULT 0.00;

ALTER TABLE paper_pilot_answers
  ADD COLUMN IF NOT EXISTS score_ratio numeric(4,2);

-- 回填历史试做答案的得分率
UPDATE paper_pilot_answers
SET score_ratio = CASE
  WHEN is_correct = true THEN 1.00
  WHEN is_correct = false THEN 0.00
  ELSE NULL
END
WHERE is_correct IS NOT NULL
  AND score_ratio IS NULL;

CREATE INDEX IF NOT EXISTS idx_paper_pilot_answers_qid_version
  ON paper_pilot_answers (question_id, question_content_version);
