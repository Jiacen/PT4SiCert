import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText } from "@/lib/normalize";
import { parseSafeInt } from "@/lib/scoring";
import { getAnalyticsThresholds } from "@/lib/thresholds";

export async function GET(req: NextRequest) {
  const auth = await requireApiPermission("review:adjudicate");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const tab = searchParams.get("tab") === "pending" ? "pending" : "disputes";
  const groupId = parseSafeInt(searchParams.get("group_id"), 0, 0, 100000000);
  const page = parseSafeInt(searchParams.get("page"), 1, 1, 100000);
  const pageSize = parseSafeInt(searchParams.get("page_size"), 25, 10, 50);
  const offset = (page - 1) * pageSize;

  const baseWhere =
    tab === "pending"
      ? `q.review_status = 'pending'`
      : `q.has_unresolved_dispute = true AND q.review_status <> 'retired'`;
  const orderBy =
    tab === "pending"
      ? `q.good_count DESC, q.updated_at DESC, q.id DESC`
      : `q.updated_at DESC, q.id DESC`;

  const filterParams: unknown[] = [];
  let groupClause = "";
  if (Number.isInteger(groupId) && groupId > 0) {
    filterParams.push(groupId);
    groupClause = ` AND s.display_group_id = $${filterParams.length}`;
  }

  const [groupsRes, countRes, itemsRes] = await Promise.all([
    query<{
      id: string;
      name: string;
      dispute_count: string;
      pending_count: string;
    }>(
      `SELECT dg.id, dg.name,
              count(q.id) FILTER (WHERE q.has_unresolved_dispute = true AND q.review_status <> 'retired')::text AS dispute_count,
              count(q.id) FILTER (WHERE q.review_status = 'pending')::text AS pending_count
       FROM display_groups dg
       LEFT JOIN subjects s ON s.display_group_id = dg.id
       LEFT JOIN questions q ON q.subject_id = s.id
       GROUP BY dg.id, dg.name, dg.sort_order
       ORDER BY dg.sort_order ASC, dg.id ASC`
    ),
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
              q.review_status, u.display_name AS author_name,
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
  ]);

  const groups = groupsRes.rows.map((g) => ({
    id: Number(g.id),
    name: g.name,
    dispute_count: Number(g.dispute_count),
    pending_count: Number(g.pending_count),
  }));
  const disputeTotal = groups.reduce((acc, g) => acc + g.dispute_count, 0);
  const pendingTotal = groups.reduce((acc, g) => acc + g.pending_count, 0);
  const filteredTotal = Number(countRes.rows[0]?.cnt || 0);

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
    reviews: reviewsByQ.get(Number(r.id)) || [],
  }));

  return NextResponse.json({
    tab,
    page,
    page_size: pageSize,
    filtered_total: filteredTotal,
    dispute_total: disputeTotal,
    pending_total: pendingTotal,
    groups,
    items,
  });
}

const adjudicateSchema = z.object({
  action: z.enum(["approve", "send_back", "resolve_dispute", "retire"]),
  question_ids: z.array(z.number().int().positive()).min(1, "请至少选择 1 道题目"),
  revision_comment: z.string().max(1000).optional().default(""),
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

    if (d.action === "send_back" && !comment) {
      return NextResponse.json({ error: "退回修改时请填写明确的修改意见" }, { status: 400 });
    }
    if (d.action === "retire" && !hasPermission(auth.user, "question:lock_retire")) {
      return NextResponse.json({ error: "停用题目需要 question:lock_retire 权限" }, { status: 403 });
    }

    const uniqueIds = Array.from(new Set(d.question_ids));

    const affected = await withTransaction(async (client) => {
      const thresholds = await getAnalyticsThresholds(client);
      await client.query(
        `UPDATE question_reviews
         SET is_dispute_resolved = true
         WHERE question_id = ANY($1::bigint[]) AND vote = 'bad'`,
        [uniqueIds]
      );

      let statusExpr = `review_status`;
      let summaryText = "管理员消警分歧";
      if (d.action === "approve") {
        statusExpr = `'approved'`;
        summaryText = "终审通过（批量审批）";
      } else if (d.action === "send_back") {
        statusExpr = `'needs_revision'`;
        summaryText = `终审退回修改（意见：${comment.slice(0, 80)}）`;
      } else if (d.action === "retire") {
        statusExpr = `'retired'`;
        summaryText = "终审停用题目";
      }

      const res = await client.query<{ id: string }>(
        `UPDATE questions
         SET review_status = ${statusExpr},
             has_unresolved_dispute = false,
             quality_summary = CASE
               WHEN good_count >= $4
                    AND (good_count + neutral_count + bad_count) > 0
                    AND (good_count * 100.0 / (good_count + neutral_count + bad_count)) >= $5
               THEN 'good'
               ELSE 'neutral'
             END,
             revision_comment = CASE WHEN $2 <> '' THEN $2 ELSE revision_comment END,
             last_adjudicated_by = $3,
             last_adjudicated_at = now(),
             updated_at = now(),
             updated_by = $3
         WHERE id = ANY($1::bigint[])
         RETURNING id`,
        [
          uniqueIds,
          d.action === "send_back" ? comment : "",
          auth.user.id,
          thresholds.quality_good_min_votes,
          thresholds.quality_good_min_ratio_pct,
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
    console.error("Adjudicate error:", err);
    return NextResponse.json({ error: "终审操作失败" }, { status: 500 });
  }
}
