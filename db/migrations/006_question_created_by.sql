-- 006_question_created_by.sql
-- 区分题目「原始创建人 (created_by)」与「当前维护/审校责任人 (author_id)」：
-- 1. 管理员将历史导入题或他人/AI 导入题批量指派给领域专家（改 author_id）时，不改变 created_by；
-- 2. 防自评规则仅拦截 created_by = 当前用户（本人亲手新建/导入的题），
--    被指派接管维护的专家可在「做题式众评」中正常刷题评审，也可一键点进编辑。

ALTER TABLE questions
  ADD COLUMN IF NOT EXISTS created_by bigint REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_questions_created_by
  ON questions(created_by);

UPDATE questions q
SET created_by = COALESCE(
  (
    SELECT l.actor_id
    FROM question_audit_logs l
    WHERE l.question_id = q.id
      AND l.action IN ('create', 'import')
      AND l.actor_id IS NOT NULL
    ORDER BY l.id ASC
    LIMIT 1
  ),
  CASE
    WHEN EXISTS (
      SELECT 1 FROM question_audit_logs l
      WHERE l.question_id = q.id
        AND (
          l.action = 'reassign'
          OR (l.action = 'status_change' AND l.summary LIKE '%指派责任老师：%')
        )
    ) THEN NULL
    ELSE q.author_id
  END
)
WHERE q.created_by IS NULL;
