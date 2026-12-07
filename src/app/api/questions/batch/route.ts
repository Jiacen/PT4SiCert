import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText } from "@/lib/normalize";
import { formatRetireReason } from "@/lib/retire-reasons";
import { getAnalyticsThresholds } from "@/lib/thresholds";

const STATUS_ZH: Record<string, string> = {
  draft: "草稿",
  pending: "待审核",
  approved: "已审核",
  needs_revision: "待修改",
  retired: "已停用",
};

const DIFF_ZH: Record<string, string> = {
  easy: "简单",
  medium: "普通",
  hard: "困难",
};

const batchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("reassign_author"),
    question_ids: z.array(z.number().int().positive()).optional().default([]),
    subject_id: z.number().int().positive().optional(),
    author_id: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("set_locked"),
    question_ids: z.array(z.number().int().positive()).min(1),
    is_locked: z.boolean(),
  }),
  z.object({
    action: z.literal("set_status"),
    question_ids: z.array(z.number().int().positive()).min(1),
    review_status: z.enum(["draft", "pending", "approved", "needs_revision", "retired"]),
    revision_comment: z.string().max(1000).optional(),
    retire_reason_type: z
      .enum(["duplicate", "out_of_scope", "outdated", "defective", "other"])
      .optional(),
    retire_reason_note: z.string().max(500).optional(),
    assign_author_id: z.number().int().positive().optional(),
  }),
  z.object({
    action: z.literal("set_difficulty"),
    question_ids: z.array(z.number().int().positive()).min(1),
    difficulty: z.enum(["easy", "medium", "hard"]),
  }),
]);

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = batchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const d = parsed.data;

    if (d.action === "reassign_author") {
      if (
        !hasPermission(auth.user, "question:edit_any") &&
        !hasPermission(auth.user, "review:adjudicate") &&
        !hasPermission(auth.user, "user:manage")
      ) {
        return NextResponse.json({ error: "无权指派责任老师（提交人）" }, { status: 403 });
      }
      const affected = await withTransaction(async (client) => {
        const uRes = await client.query<{ display_name: string }>(
          `SELECT display_name FROM users WHERE id = $1`,
          [d.author_id]
        );
        if (uRes.rows.length === 0) throw new Error("目标提交人不存在");
        const targetName = uRes.rows[0].display_name;

        let res;
        if (d.question_ids.length > 0) {
          res = await client.query<{ id: string }>(
            `UPDATE questions
             SET author_id = $1, updated_at = now(), updated_by = $2
             WHERE id = ANY($3::bigint[])
             RETURNING id`,
            [d.author_id, auth.user.id, d.question_ids]
          );
        } else if (d.subject_id) {
          res = await client.query<{ id: string }>(
            `UPDATE questions
             SET author_id = $1, updated_at = now(), updated_by = $2
             WHERE subject_id = $3
             RETURNING id`,
            [d.author_id, auth.user.id, d.subject_id]
          );
        } else {
          throw new Error("请指定勾选题目或产品范围");
        }

        const ids = res.rows.map((r) => Number(r.id));
        if (ids.length > 0) {
          await client.query(
            `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
             SELECT unnest($1::bigint[]), $2, 'reassign', $3`,
            [ids, auth.user.id, `批量指派提交人为 ${targetName}`]
          );
        }
        return ids.length;
      });
      return NextResponse.json({ affected });
    }

    if (d.action === "set_locked") {
      if (!hasPermission(auth.user, "question:lock_retire")) {
        return NextResponse.json({ error: "缺少 question:lock_retire 权限" }, { status: 403 });
      }
      const affected = await withTransaction(async (client) => {
        const res = await client.query<{ id: string }>(
          `UPDATE questions
           SET is_locked = $1, updated_at = now(), updated_by = $2
           WHERE id = ANY($3::bigint[])
           RETURNING id`,
          [d.is_locked, auth.user.id, d.question_ids]
        );
        const ids = res.rows.map((r) => Number(r.id));
        if (ids.length > 0) {
          await client.query(
            `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
             SELECT unnest($1::bigint[]), $2, $3, $4`,
            [
              ids,
              auth.user.id,
              d.is_locked ? "lock" : "unlock",
              d.is_locked ? "锁定题目（防误改）" : "解锁题目",
            ]
          );
        }
        return ids.length;
      });
      return NextResponse.json({ affected });
    }

    if (d.action === "set_status") {
      if (d.review_status === "retired" && !hasPermission(auth.user, "question:lock_retire")) {
        return NextResponse.json({ error: "停用题目需要 question:lock_retire 权限" }, { status: 403 });
      }
      if (d.review_status !== "retired" && !hasPermission(auth.user, "review:adjudicate")) {
        return NextResponse.json({ error: "变更审核状态需要 review:adjudicate 权限" }, { status: 403 });
      }
      if (
        d.assign_author_id &&
        !hasPermission(auth.user, "question:edit_any") &&
        !hasPermission(auth.user, "review:adjudicate") &&
        !hasPermission(auth.user, "user:manage")
      ) {
        return NextResponse.json({ error: "无权指派责任老师（提交人）" }, { status: 403 });
      }
      const comment =
        d.review_status === "retired"
          ? d.retire_reason_type || d.retire_reason_note || d.revision_comment
            ? formatRetireReason(
                d.retire_reason_type,
                cleanText(d.retire_reason_note || d.revision_comment || "")
              )
            : ""
          : cleanText(d.revision_comment || "");
      if (d.review_status === "needs_revision" && !comment) {
        return NextResponse.json(
          { error: "退回修改时请填写明确的修改意见" },
          { status: 400 }
        );
      }
      const affected = await withTransaction(async (client) => {
        const thresholds = await getAnalyticsThresholds(client);
        let assignedName = "";
        if (d.assign_author_id) {
          const uRes = await client.query<{ display_name: string }>(
            `SELECT display_name FROM users WHERE id = $1`,
            [d.assign_author_id]
          );
          if (uRes.rows.length === 0) throw new Error("目标责任老师不存在");
          assignedName = uRes.rows[0].display_name;
        }

        if (
          d.review_status === "approved" ||
          d.review_status === "needs_revision" ||
          d.review_status === "retired"
        ) {
          await client.query(
            `UPDATE question_reviews
             SET is_dispute_resolved = true
             WHERE question_id = ANY($1::bigint[]) AND vote = 'bad'`,
            [d.question_ids]
          );
        }

        const res = await client.query<{ id: string }>(
          `UPDATE questions
           SET review_status = $1,
               revision_comment = CASE
                 WHEN $1 IN ('needs_revision', 'retired') AND $4 <> '' THEN $4
                 WHEN $1 IN ('approved', 'pending') THEN ''
                 ELSE revision_comment
               END,
               author_id = COALESCE($5, author_id),
               has_unresolved_dispute = CASE
                 WHEN $1 IN ('approved', 'needs_revision', 'retired') THEN false
                 ELSE has_unresolved_dispute
               END,
               quality_summary = CASE
                 WHEN $1 IN ('approved', 'needs_revision') THEN (
                   CASE
                     WHEN good_count >= $6
                          AND (good_count + neutral_count + bad_count) > 0
                          AND (good_count * 100.0 / (good_count + neutral_count + bad_count)) >= $7
                     THEN 'good'
                     ELSE 'neutral'
                   END
                 )
                 ELSE quality_summary
               END,
               last_adjudicated_by = $2,
               last_adjudicated_at = now(),
               updated_at = now(),
               updated_by = $2
           WHERE id = ANY($3::bigint[])
           RETURNING id`,
          [
            d.review_status,
            auth.user.id,
            d.question_ids,
            comment,
            d.assign_author_id ?? null,
            thresholds.quality_good_min_votes,
            thresholds.quality_good_min_ratio_pct,
          ]
        );
        const ids = res.rows.map((r) => Number(r.id));
        if (ids.length > 0) {
          const parts: string[] = [`变更审核状态为 ${STATUS_ZH[d.review_status] || d.review_status}`];
          if (comment && d.review_status === "needs_revision") {
            parts.push(`意见：${comment.slice(0, 80)}`);
          }
          if (assignedName) {
            parts.push(`指派责任老师：${assignedName}`);
          }
          await client.query(
            `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
             SELECT unnest($1::bigint[]), $2, 'status_change', $3`,
            [ids, auth.user.id, parts.join("；")]
          );
        }
        return ids.length;
      });
      return NextResponse.json({ affected });
    }

    if (d.action === "set_difficulty") {
      if (
        !hasPermission(auth.user, "question:edit_any") &&
        !hasPermission(auth.user, "review:adjudicate")
      ) {
        return NextResponse.json({ error: "直接修改题目难度需要「终审与改题管理」权限" }, { status: 403 });
      }
      const uniqueIds = Array.from(new Set(d.question_ids));
      const { affected, skippedLocked } = await withTransaction(async (client) => {
        const res = await client.query<{ id: string }>(
          `UPDATE questions
           SET difficulty = $1,
               updated_at = now(),
               updated_by = $2
           WHERE id = ANY($3::bigint[]) AND is_locked = false
           RETURNING id`,
          [d.difficulty, auth.user.id, uniqueIds]
        );
        const ids = res.rows.map((r) => Number(r.id));
        if (ids.length > 0) {
          await client.query(
            `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
             SELECT unnest($1::bigint[]), $2, 'difficulty_change', $3`,
            [ids, auth.user.id, `变更题目难度为 ${DIFF_ZH[d.difficulty] || d.difficulty}`]
          );
        }
        return { affected: ids.length, skippedLocked: uniqueIds.length - ids.length };
      });
      return NextResponse.json({ affected, skipped_locked: skippedLocked });
    }

    return NextResponse.json({ error: "不支持的操作" }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "批量操作失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
