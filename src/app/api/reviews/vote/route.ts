import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText } from "@/lib/normalize";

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
        review_status: string;
        difficulty: "easy" | "medium" | "hard";
        is_locked: boolean;
      }>(
        `SELECT id, short_code, review_status, difficulty, is_locked
         FROM questions
         WHERE id = $1
         FOR UPDATE`,
        [d.question_id]
      );
      if (qCheck.rows.length === 0) {
        throw Object.assign(new Error("题目不存在"), { status: 404 });
      }
      const q = qCheck.rows[0];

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
           blind_answer, is_blind_correct, elapsed_seconds,
           is_dispute_resolved, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, false, now())
         ON CONFLICT (question_id, reviewer_id) DO UPDATE
           SET vote = EXCLUDED.vote,
               comment = EXCLUDED.comment,
               blind_answer = COALESCE(EXCLUDED.blind_answer, question_reviews.blind_answer),
               is_blind_correct = COALESCE(EXCLUDED.is_blind_correct, question_reviews.is_blind_correct),
               elapsed_seconds = COALESCE(EXCLUDED.elapsed_seconds, question_reviews.elapsed_seconds),
               is_dispute_resolved = CASE WHEN EXCLUDED.vote = 'bad' THEN false ELSE true END,
               updated_at = now()`,
        [
          d.question_id,
          auth.user.id,
          d.vote,
          effectiveComment,
          d.blind_answer ?? null,
          d.is_blind_correct ?? null,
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

      const qualitySummary: "good" | "neutral" | "bad" = hasUnresolvedDispute
        ? "bad"
        : goodCount > badCount
        ? "good"
        : "neutral";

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
