import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText } from "@/lib/normalize";
import { formatRetireReason, parseRetireReason } from "@/lib/retire-reasons";
import { parseSafeInt } from "@/lib/scoring";
import { getAnalyticsThresholds } from "@/lib/thresholds";

export async function GET(req: NextRequest) {
  const auth = await requireApiPermission("review:adjudicate");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const rawTab = searchParams.get("tab") || "auto";
  const mode = searchParams.get("mode") || "list";
  const groupId = parseSafeInt(searchParams.get("group_id"), 0, 0, 100000000);
  const currentId = parseSafeInt(searchParams.get("current_id"), 0, 0, 100000000);
  const page = parseSafeInt(searchParams.get("page"), 1, 1, 100000);
  const pageSize = parseSafeInt(searchParams.get("page_size"), 25, 10, 50);
  const rawSort = searchParams.get("sort") || "";
  const offset = (page - 1) * pageSize;

  if (mode === "blocked") {
    if (!auth.user.is_super_admin) {
      return NextResponse.json({ error: "仅超级管理员可管理淘汰防重导黑名单" }, { status: 403 });
    }
    const blkRes = await query<{
      id: string;
      original_short_code: string;
      stem_preview: string;
      reason_type: string;
      reason_text: string;
      blocked_by_name: string | null;
      created_at: string;
    }>(
      `SELECT b.id, b.original_short_code, b.stem_preview, b.reason_type, b.reason_text,
              u.display_name AS blocked_by_name, b.created_at
       FROM blocked_question_stems b
       LEFT JOIN users u ON u.id = b.blocked_by
       ORDER BY b.created_at DESC, b.id DESC
       LIMIT 300`
    );
    return NextResponse.json({
      items: blkRes.rows.map((r) => ({ ...r, id: Number(r.id) })),
    });
  }

  const groupsRes = await query<{
    id: string;
    name: string;
    dispute_count: string;
    pending_count: string;
    retired_count: string;
  }>(
    `SELECT dg.id, dg.name,
            count(q.id) FILTER (WHERE q.has_unresolved_dispute = true AND q.review_status <> 'retired')::text AS dispute_count,
            count(q.id) FILTER (WHERE q.review_status = 'pending' AND q.has_unresolved_dispute = false)::text AS pending_count,
            count(q.id) FILTER (WHERE q.review_status = 'retired')::text AS retired_count
     FROM display_groups dg
     LEFT JOIN subjects s ON s.display_group_id = dg.id
     LEFT JOIN questions q ON q.subject_id = s.id
     GROUP BY dg.id, dg.name, dg.sort_order
     ORDER BY dg.sort_order ASC, dg.id ASC`
  );

  const groups = groupsRes.rows.map((g) => ({
    id: Number(g.id),
    name: g.name,
    dispute_count: Number(g.dispute_count),
    pending_count: Number(g.pending_count),
    retired_count: Number(g.retired_count),
  }));
  const disputeTotal = groups.reduce((acc, g) => acc + g.dispute_count, 0);
  const pendingTotal = groups.reduce((acc, g) => acc + g.pending_count, 0);
  const retiredTotal = groups.reduce((acc, g) => acc + g.retired_count, 0);

  const tab: "disputes" | "pending" | "retired" =
    rawTab === "pending" || rawTab === "disputes" || rawTab === "retired"
      ? rawTab
      : disputeTotal > 0
      ? "disputes"
      : pendingTotal > 0
      ? "pending"
      : "disputes";

  const baseWhere =
    tab === "pending"
      ? `q.review_status = 'pending' AND q.has_unresolved_dispute = false`
      : tab === "retired"
      ? `q.review_status = 'retired'`
      : `q.has_unresolved_dispute = true AND q.review_status <> 'retired'`;
  const orderBy =
    rawSort === "short_code_asc"
      ? `q.short_code ASC, q.id ASC`
      : rawSort === "short_code_desc"
      ? `q.short_code DESC, q.id DESC`
      : tab === "pending"
      ? `q.good_count DESC, q.updated_at DESC, q.id DESC`
      : `q.updated_at DESC, q.id DESC`;

  const filterParams: unknown[] = [];
  let groupClause = "";
  if (Number.isInteger(groupId) && groupId > 0) {
    filterParams.push(groupId);
    groupClause = ` AND s.display_group_id = $${filterParams.length}`;
  }

  if (mode === "context") {
    const idRes = await query<{ id: string }>(
      `SELECT q.id
       FROM questions q
       JOIN subjects s ON s.id = q.subject_id
       WHERE ${baseWhere}${groupClause}
       ORDER BY ${orderBy}`,
      filterParams
    );
    const ids = idRes.rows.map((r) => Number(r.id));
    const idx = currentId > 0 ? ids.indexOf(currentId) : -1;
    let nextId: number | null = null;
    if (idx >= 0) {
      if (idx + 1 < ids.length) nextId = ids[idx + 1];
      else if (ids.length > 1) nextId = ids[0];
    } else if (ids.length > 0) {
      nextId = ids[0];
    }
    const groupName =
      groupId > 0 ? groups.find((g) => g.id === groupId)?.name || "指定专业分组" : "全部分组";
    return NextResponse.json({
      tab,
      group_id: groupId,
      group_name: groupName,
      remaining_count: ids.length,
      current_in_queue: idx >= 0,
      position: idx >= 0 ? idx + 1 : null,
      next_id: nextId,
    });
  }

  const [countRes, itemsRes, blockedCountRes] = await Promise.all([
    query<{ cnt: string }>(
      `SELECT count(*)::text AS cnt
       FROM questions q
       JOIN subjects s ON s.id = q.subject_id
       WHERE ${baseWhere}${groupClause}`,
      filterParams
    ),
    query<{
      id: string;
      short_code: string;
      subject_name: string;
      topic_name: string;
      group_name: string;
      question_type: string;
      difficulty: string;
      stem: string;
      correct_answer: string;
      review_status: string;
      revision_comment: string;
      author_id: string;
      author_name: string;
      good_count: number;
      neutral_count: number;
      bad_count: number;
      quality_summary: string;
      updated_at: string;
    }>(
      `SELECT q.id, q.short_code, s.name AS subject_name, t.name AS topic_name,
              dg.name AS group_name,
              q.question_type, q.difficulty, q.stem, q.correct_answer,
              q.review_status, q.revision_comment, q.author_id, u.display_name AS author_name,
              q.good_count, q.neutral_count, q.bad_count, q.quality_summary, q.updated_at
       FROM questions q
       JOIN subjects s ON s.id = q.subject_id
       JOIN display_groups dg ON dg.id = s.display_group_id
       JOIN topics t ON t.id = q.topic_id
       JOIN users u ON u.id = q.author_id
       WHERE ${baseWhere}${groupClause}
       ORDER BY ${orderBy}
       LIMIT $${filterParams.length + 1} OFFSET $${filterParams.length + 2}`,
      [...filterParams, pageSize, offset]
    ),
    auth.user.is_super_admin
      ? query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM blocked_question_stems`)
      : Promise.resolve({ rows: [{ cnt: "0" }] }),
  ]);

  const filteredTotal = Number(countRes.rows[0]?.cnt || 0);
  const blockedTotal = Number(blockedCountRes.rows[0]?.cnt || 0);

  const pageIds = itemsRes.rows.map((r) => Number(r.id));
  const reviewsByQ = new Map<
    number,
    Array<{
      reviewer_name: string;
      vote: string;
      comment: string;
      is_dispute_resolved: boolean;
      updated_at: string;
    }>
  >();

  if (pageIds.length > 0) {
    const revRes = await query<{
      question_id: string;
      reviewer_name: string;
      vote: string;
      comment: string;
      is_dispute_resolved: boolean;
      updated_at: string;
    }>(
      `SELECT r.question_id, u.display_name AS reviewer_name, r.vote, r.comment,
              r.is_dispute_resolved, r.updated_at
       FROM question_reviews r
       JOIN users u ON u.id = r.reviewer_id
       WHERE r.question_id = ANY($1::bigint[])
       ORDER BY r.updated_at DESC`,
      [pageIds]
    );
    for (const r of revRes.rows) {
      const qid = Number(r.question_id);
      const list = reviewsByQ.get(qid) || [];
      list.push({
        reviewer_name: r.reviewer_name,
        vote: r.vote,
        comment: r.comment,
        is_dispute_resolved: r.is_dispute_resolved,
        updated_at: r.updated_at,
      });
      reviewsByQ.set(qid, list);
    }
  }

  const items = itemsRes.rows.map((r) => ({
    ...r,
    id: Number(r.id),
    author_id: Number(r.author_id),
    reviews: reviewsByQ.get(Number(r.id)) || [],
  }));

  return NextResponse.json({
    tab,
    page,
    page_size: pageSize,
    filtered_total: filteredTotal,
    dispute_total: disputeTotal,
    pending_total: pendingTotal,
    retired_total: retiredTotal,
    blocked_total: blockedTotal,
    groups,
    items,
  });
}

const adjudicateSchema = z.object({
  action: z.enum([
    "approve",
    "send_back",
    "resolve_dispute",
    "retire",
    "restore_pending",
    "restore_approved",
    "delete_retired",
    "unblock_stems",
  ]),
  question_ids: z.array(z.number().int().positive()).optional().default([]),
  blocked_ids: z.array(z.number().int().positive()).optional().default([]),
  revision_comment: z.string().max(1000).optional().default(""),
  retire_reason_type: z
    .enum(["duplicate", "out_of_scope", "outdated", "defective", "other"])
    .optional(),
  retire_reason_note: z.string().max(500).optional().default(""),
  assign_author_id: z.number().int().positive().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("review:adjudicate");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = adjudicateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const comment = cleanText(d.revision_comment);

    if (d.action === "unblock_stems") {
      if (!auth.user.is_super_admin) {
        return NextResponse.json({ error: "仅超级管理员可移除淘汰黑名单" }, { status: 403 });
      }
      const uniqueBlocked = Array.from(new Set(d.blocked_ids));
      if (uniqueBlocked.length === 0) {
        return NextResponse.json({ error: "请至少选择 1 条黑名单记录" }, { status: 400 });
      }
      const delRes = await query<{ id: string }>(
        `DELETE FROM blocked_question_stems WHERE id = ANY($1::bigint[]) RETURNING id`,
        [uniqueBlocked]
      );
      return NextResponse.json({ ok: true, affected: delRes.rowCount || 0 });
    }

    const uniqueIds = Array.from(new Set(d.question_ids));
    if (uniqueIds.length === 0) {
      return NextResponse.json({ error: "请至少选择 1 道题目" }, { status: 400 });
    }

    if (d.action === "send_back" && !comment) {
      return NextResponse.json({ error: "退回修改时请填写明确的修改意见" }, { status: 400 });
    }
    if (
      (d.action === "retire" || d.action === "restore_pending" || d.action === "restore_approved") &&
      !hasPermission(auth.user, "question:lock_retire")
    ) {
      return NextResponse.json({ error: "停用或恢复题目需要 question:lock_retire 权限" }, { status: 403 });
    }

    if (d.action === "delete_retired" && !auth.user.is_super_admin) {
      return NextResponse.json(
        { error: "永久删除已停用题目仅限超级管理员操作" },
        { status: 403 }
      );
    }

    if (d.action === "delete_retired") {
      const delResult = await withTransaction(async (client) => {
        const candRes = await client.query<{
          id: string;
          short_code: string;
          normalized_stem: string;
          stem: string;
          revision_comment: string;
          is_used: boolean;
        }>(
          `SELECT q.id, q.short_code, q.normalized_stem, q.stem, q.revision_comment,
                  (EXISTS (SELECT 1 FROM exam_paper_items epi WHERE epi.question_id = q.id)
                   OR EXISTS (SELECT 1 FROM paper_pilot_answers ppa WHERE ppa.question_id = q.id)) AS is_used
           FROM questions q
           WHERE q.id = ANY($1::bigint[]) AND q.review_status = 'retired'
           FOR UPDATE`,
          [uniqueIds]
        );
        const deletableRows = candRes.rows.filter((r) => !r.is_used);
        const deletableIds = deletableRows.map((r) => Number(r.id));
        const skippedUsedCodes = candRes.rows
          .filter((r) => r.is_used)
          .map((r) => r.short_code);
        const skippedNonRetired = uniqueIds.length - candRes.rows.length;

        let blockedAdded = 0;
        for (const r of deletableRows) {
          if (r.normalized_stem) {
            const parsedReason = parseRetireReason(r.revision_comment);
            const reasonText = (r.revision_comment || "").trim() || formatRetireReason(parsedReason.reason_type, "");
            await client.query(
              `INSERT INTO blocked_question_stems (
                 normalized_stem, stem_preview, original_short_code,
                 reason_type, reason_text, blocked_by
               ) VALUES ($1, $2, $3, $4, $5, $6)
               ON CONFLICT (normalized_stem) DO UPDATE
                 SET original_short_code = EXCLUDED.original_short_code,
                     stem_preview = EXCLUDED.stem_preview,
                     reason_type = CASE
                       WHEN blocked_question_stems.reason_type IN ('out_of_scope', 'outdated', 'defective')
                            AND EXCLUDED.reason_type NOT IN ('out_of_scope', 'outdated', 'defective')
                       THEN blocked_question_stems.reason_type
                       ELSE EXCLUDED.reason_type
                     END,
                     reason_text = CASE
                       WHEN blocked_question_stems.reason_type IN ('out_of_scope', 'outdated', 'defective')
                            AND EXCLUDED.reason_type NOT IN ('out_of_scope', 'outdated', 'defective')
                       THEN blocked_question_stems.reason_text
                       ELSE EXCLUDED.reason_text
                     END,
                     blocked_by = EXCLUDED.blocked_by,
                     created_at = now()`,
              [
                r.normalized_stem,
                r.stem.replace(/\s+/g, " ").slice(0, 120),
                r.short_code,
                parsedReason.reason_type,
                reasonText,
                auth.user.id,
              ]
            );
            blockedAdded++;
          }
        }

        if (deletableIds.length > 0) {
          await client.query(
            `DELETE FROM questions WHERE id = ANY($1::bigint[]) AND review_status = 'retired'`,
            [deletableIds]
          );
        }
        return {
          affected: deletableIds.length,
          blocked_added: blockedAdded,
          skipped_used: skippedUsedCodes.length,
          skipped_used_codes: skippedUsedCodes,
          skipped_non_retired: skippedNonRetired,
        };
      });

      return NextResponse.json({ ok: true, ...delResult });
    }

    const retireComment =
      d.action === "retire"
        ? d.retire_reason_type || d.retire_reason_note || comment
          ? formatRetireReason(
              d.retire_reason_type,
              cleanText(d.retire_reason_note || comment)
            )
          : ""
        : "";

    const affected = await withTransaction(async (client) => {
      const thresholds = await getAnalyticsThresholds(client);

      let assigneeId: number | null = null;
      let assigneeName = "";
      if (d.action === "send_back" && d.assign_author_id) {
        const uRes = await client.query<{ id: string; display_name: string }>(
          `SELECT id, display_name FROM users WHERE id = $1 AND is_active = true LIMIT 1`,
          [d.assign_author_id]
        );
        if (uRes.rows.length === 0) {
          throw Object.assign(new Error("目标负责老师不存在或已禁用"), { status: 400 });
        }
        assigneeId = Number(uRes.rows[0].id);
        assigneeName = uRes.rows[0].display_name;
      }

      await client.query(
        `UPDATE question_reviews
         SET is_dispute_resolved = true
         WHERE question_id = ANY($1::bigint[]) AND vote = 'bad'`,
        [uniqueIds]
      );

      let statusExpr = `review_status`;
      let summaryText = "管理员消警分歧";
      let clearComment = false;
      if (d.action === "approve") {
        statusExpr = `'approved'`;
        summaryText = "终审通过（批量审批）";
        clearComment = true;
      } else if (d.action === "send_back") {
        statusExpr = `'needs_revision'`;
        summaryText = assigneeName
          ? `终审退回修改并指派给 ${assigneeName}（意见：${comment.slice(0, 70)}）`
          : `终审退回修改（意见：${comment.slice(0, 80)}）`;
      } else if (d.action === "retire") {
        statusExpr = `'retired'`;
        summaryText = retireComment ? `终审停用题目（${retireComment.slice(0, 80)}）` : "终审停用题目";
      } else if (d.action === "restore_pending") {
        statusExpr = `'pending'`;
        summaryText = "恢复已停用题目为待审核";
        clearComment = true;
      } else if (d.action === "restore_approved") {
        statusExpr = `'approved'`;
        summaryText = "恢复已停用题目为已审核";
        clearComment = true;
      }

      const commentToSave =
        d.action === "send_back" ? comment : d.action === "retire" ? retireComment : "";

      const res = await client.query<{ id: string }>(
        `UPDATE questions
         SET review_status = ${statusExpr},
             author_id = COALESCE($6::bigint, author_id),
             has_unresolved_dispute = false,
             quality_summary = CASE
               WHEN good_count >= $4
                    AND (good_count + neutral_count + bad_count) > 0
                    AND (good_count * 100.0 / (good_count + neutral_count + bad_count)) >= $5
               THEN 'good'
               ELSE 'neutral'
             END,
             revision_comment = CASE
               WHEN $7::boolean THEN ''
               WHEN $2 <> '' THEN $2
               ELSE revision_comment
             END,
             last_adjudicated_by = $3,
             last_adjudicated_at = now(),
             updated_at = now(),
             updated_by = $3
         WHERE id = ANY($1::bigint[])
         RETURNING id`,
        [
          uniqueIds,
          commentToSave,
          auth.user.id,
          thresholds.quality_good_min_votes,
          thresholds.quality_good_min_ratio_pct,
          assigneeId,
          clearComment,
        ]
      );

      const ids = res.rows.map((r) => Number(r.id));
      if (ids.length > 0) {
        await client.query(
          `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
           SELECT unnest($1::bigint[]), $2, 'adjudicate', $3`,
          [ids, auth.user.id, summaryText]
        );
      }
      return ids.length;
    });

    return NextResponse.json({ ok: true, affected });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    const msg = status < 500 && err instanceof Error ? err.message : "终审操作失败";
    if (status >= 500) console.error("Adjudicate error:", err);
    return NextResponse.json({ error: msg }, { status });
  }
}
