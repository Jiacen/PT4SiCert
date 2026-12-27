import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText } from "@/lib/normalize";
import { gradeAnswer } from "@/lib/scoring";
import { computeQualitySummary, getAnalyticsThresholds } from "@/lib/thresholds";

const DIFF_ZH: Record<string, string> = {
  easy: "简单",
  medium: "普通",
  hard: "困难",
};

const voteSchema = z.object({
  question_id: z.number().int().positive(),
  vote: z.enum(["good", "neutral", "bad"]),
  comment: z.string().max(1000).optional().default(""),
  blind_answer: z.string().max(500).nullable().optional(),
  is_blind_correct: z.boolean().nullable().optional(),
  question_content_version: z.number().int().positive().optional(),
  elapsed_seconds: z.number().int().min(0).max(7200).nullable().optional(),
  adjudicate_action: z.enum(["none", "approve", "send_back"]).optional().default("none"),
  suggested_difficulty: z.enum(["easy", "medium", "hard"]).nullable().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("review:vote");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = voteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const cleanedComment = cleanText(d.comment);
    if (d.vote === "bad" && cleanedComment.length === 0) {
      return NextResponse.json(
        { error: "评为「不好」时请填写一句具体的修改或问题意见" },
        { status: 400 }
      );
    }

    if (d.adjudicate_action !== "none" && !hasPermission(auth.user, "review:adjudicate")) {
      return NextResponse.json(
        { error: "直接终审通过或退回修改需要 review:adjudicate 权限" },
        { status: 403 }
      );
    }

    const canDirectEditDifficulty =
      hasPermission(auth.user, "review:adjudicate") ||
      hasPermission(auth.user, "question:edit_any");

    const updated = await withTransaction(async (client) => {
      const qCheck = await client.query<{
        id: string;
        short_code: string;
        author_id: string;
        created_by: string | null;
        question_type: "single" | "multiple" | "blank";
        correct_answer: string;
        review_status: string;
        difficulty: "easy" | "medium" | "hard";
        is_locked: boolean;
        content_version: number;
      }>(
        `SELECT id, short_code, author_id, created_by, question_type, correct_answer,
                review_status, difficulty, is_locked, content_version
         FROM questions
         WHERE id = $1
         FOR UPDATE`,
        [d.question_id]
      );
      if (qCheck.rows.length === 0) {
        throw Object.assign(new Error("题目不存在"), { status: 404 });
      }
      const q = qCheck.rows[0];
      if (q.review_status === "draft") {
        throw Object.assign(new Error("草稿题目尚未提交审核，暂不可进行质量投票"), {
          status: 400,
        });
      }
      if (q.review_status === "retired") {
        throw Object.assign(new Error("已停用的题目不可进行质量投票"), {
          status: 400,
        });
      }
      if (!auth.user.is_super_admin && q.created_by !== null && Number(q.created_by) === auth.user.id) {
        throw Object.assign(
          new Error("不能对自己亲手新建或导入的题目进行众评投票，需由其他老师评审"),
          { status: 403 }
        );
      }

      // 服务端独立判分盲做答案（绝不信任前端传入的 is_blind_correct；仅空白字符串视为未盲做）
      const cleanBlindAns = d.blind_answer?.trim() || null;
      if (
        cleanBlindAns &&
        d.question_content_version !== undefined &&
        d.question_content_version !== Number(q.content_version || 1)
      ) {
        throw Object.assign(new Error("题目内容刚被修订，请刷新审阅队列后重新作答"), {
          status: 409,
        });
      }
      let serverBlindCorrect: boolean | null = null;
      let serverBlindRatio: number | null = null;
      if (cleanBlindAns) {
        const graded = gradeAnswer(q.question_type, cleanBlindAns, q.correct_answer, 1);
        serverBlindCorrect = graded.isCorrect;
        serverBlindRatio = graded.scoreRatio;
      }

      const thresholds = await getAnalyticsThresholds(client);

      // 难度校正（有终审/改题权限且未锁定则直接更新）vs 难度建议（普通老师只记入意见）
      let nextDifficulty = q.difficulty;
      let difficultyChanged = false;
      let effectiveComment = cleanedComment;

      if (d.suggested_difficulty && d.suggested_difficulty !== q.difficulty) {
        const oldLbl = DIFF_ZH[q.difficulty] || q.difficulty;
        const newLbl = DIFF_ZH[d.suggested_difficulty] || d.suggested_difficulty;
        if (canDirectEditDifficulty && !q.is_locked) {
          nextDifficulty = d.suggested_difficulty;
          difficultyChanged = true;
        } else {
          const tag = `[建议调整难度：${oldLbl} → ${newLbl}]`;
          effectiveComment = effectiveComment ? `${tag} ${effectiveComment}` : tag;
        }
      }

      // 每人每题独立 1 票，可改投互不覆盖
      await client.query(
        `INSERT INTO question_reviews (
           question_id, reviewer_id, vote, comment,
           blind_answer, is_blind_correct, blind_score_ratio,
           question_content_version, elapsed_seconds,
           is_dispute_resolved, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, now())
         ON CONFLICT (question_id, reviewer_id) DO UPDATE
           SET vote = EXCLUDED.vote,
               comment = EXCLUDED.comment,
               blind_answer = COALESCE(EXCLUDED.blind_answer, question_reviews.blind_answer),
               is_blind_correct = COALESCE(EXCLUDED.is_blind_correct, question_reviews.is_blind_correct),
               blind_score_ratio = COALESCE(EXCLUDED.blind_score_ratio, question_reviews.blind_score_ratio),
               question_content_version = CASE
                 WHEN EXCLUDED.blind_answer IS NOT NULL THEN EXCLUDED.question_content_version
                 ELSE question_reviews.question_content_version
               END,
               elapsed_seconds = COALESCE(EXCLUDED.elapsed_seconds, question_reviews.elapsed_seconds),
               is_dispute_resolved = CASE WHEN EXCLUDED.vote = 'bad' THEN false ELSE true END,
               updated_at = now()`,
        [
          d.question_id,
          auth.user.id,
          d.vote,
          effectiveComment,
          cleanBlindAns,
          serverBlindCorrect,
          serverBlindRatio,
          Number(q.content_version || 1),
          d.elapsed_seconds ?? null,
        ]
      );

      // 聚合所有人的独立投票
      const aggRes = await client.query<{
        good_count: string;
        neutral_count: string;
        bad_count: string;
        unresolved_bad: string;
      }>(
        `SELECT
           count(*) FILTER (WHERE vote = 'good')::text AS good_count,
           count(*) FILTER (WHERE vote = 'neutral')::text AS neutral_count,
           count(*) FILTER (WHERE vote = 'bad')::text AS bad_count,
           count(*) FILTER (WHERE vote = 'bad' AND is_dispute_resolved = false)::text AS unresolved_bad
         FROM question_reviews
         WHERE question_id = $1`,
        [d.question_id]
      );

      const goodCount = Number(aggRes.rows[0].good_count);
      const neutralCount = Number(aggRes.rows[0].neutral_count);
      const badCount = Number(aggRes.rows[0].bad_count);
      let hasUnresolvedDispute = Number(aggRes.rows[0].unresolved_bad) > 0;

      let nextStatus = q.review_status;
      let revisionComment: string | null = null;
      let adjudicated = false;

      if (d.adjudicate_action === "approve" && d.vote !== "bad" && q.review_status === "pending") {
        nextStatus = "approved";
        adjudicated = true;
      } else if (d.adjudicate_action === "send_back" && d.vote === "bad") {
        nextStatus = "needs_revision";
        revisionComment = cleanedComment;
        adjudicated = true;
        // 已经明确退回给提交人，分歧视为已处理
        await client.query(
          `UPDATE question_reviews SET is_dispute_resolved = true WHERE question_id = $1 AND vote = 'bad'`,
          [d.question_id]
        );
        hasUnresolvedDispute = false;
      }

      const qualitySummary = computeQualitySummary(
        goodCount,
        neutralCount,
        badCount,
        hasUnresolvedDispute ? 1 : 0,
        thresholds
      );

      await client.query(
        `UPDATE questions
         SET good_count = $1,
             neutral_count = $2,
             bad_count = $3,
             quality_summary = $4,
             has_unresolved_dispute = $5,
             review_status = $6,
             revision_comment = COALESCE($7, revision_comment),
             last_adjudicated_by = CASE WHEN $8 THEN $9 ELSE last_adjudicated_by END,
             last_adjudicated_at = CASE WHEN $8 THEN now() ELSE last_adjudicated_at END,
             difficulty = $11,
             updated_by = CASE WHEN $12 THEN $9 ELSE updated_by END,
             updated_at = now()
         WHERE id = $10`,
        [
          goodCount,
          neutralCount,
          badCount,
          qualitySummary,
          hasUnresolvedDispute,
          nextStatus,
          revisionComment,
          adjudicated,
          auth.user.id,
          d.question_id,
          nextDifficulty,
          difficultyChanged,
        ]
      );

      const voteLabel = d.vote === "good" ? "好" : d.vote === "bad" ? "不好" : "中立";
      const diffAudit = difficultyChanged
        ? `；校正难度：${DIFF_ZH[q.difficulty]} → ${DIFF_ZH[nextDifficulty]}`
        : "";
      await client.query(
        `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
         VALUES ($1, $2, 'review_vote', $3)`,
        [
          d.question_id,
          auth.user.id,
          `众评投票：${voteLabel}${effectiveComment ? `（意见：${effectiveComment.slice(0, 80)}）` : ""}${diffAudit}${
            adjudicated ? `，并终审为 ${nextStatus}` : ""
          }`,
        ]
      );

      return {
        good_count: goodCount,
        neutral_count: neutralCount,
        bad_count: badCount,
        quality_summary: qualitySummary,
        has_unresolved_dispute: hasUnresolvedDispute,
        review_status: nextStatus,
        difficulty: nextDifficulty,
        difficulty_changed: difficultyChanged,
      };
    });

    return NextResponse.json({ ok: true, ...updated });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    const msg = err instanceof Error ? err.message : "提交众评失败";
    return NextResponse.json({ error: msg }, { status });
  }
}
