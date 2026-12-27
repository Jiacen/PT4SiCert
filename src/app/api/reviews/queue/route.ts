import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { parseSafeInt } from "@/lib/scoring";

export async function GET(req: NextRequest) {
  const auth = await requireApiPermission("review:vote");
  if (auth.error) return auth.error;

  const { searchParams } = new URL(req.url);
  const groupId = parseSafeInt(searchParams.get("group_id"), 0, 0, 100000000);
  const subjectId = parseSafeInt(searchParams.get("subject_id"), 0, 0, 100000000);
  const topicId = parseSafeInt(searchParams.get("topic_id"), 0, 0, 100000000);
  const reviewStatus = searchParams.get("review_status") || "all_active";
  const unvotedOnly = searchParams.get("unvoted_only") !== "false";
  const assignedToMe = searchParams.get("assigned_to_me") === "true";
  const limit = parseSafeInt(searchParams.get("limit"), 20, 1, 50);

  const params: unknown[] = [auth.user.id];
  // 超级管理员可对全库题目质量投票；其余角色仅对亲手新建/导入的题目（created_by = 本人）防自评，
  // 管理员批量指派维护的历史/AI 导入题（author_id = 本人但 created_by <> 本人）可正常参与众评；
  // 已进入分歧待复核的题交由终审处理。
  const baseWhere: string[] = [
    `q.review_status IN ('pending', 'approved')`,
    `q.has_unresolved_dispute = false`,
  ];

  if (reviewStatus === "pending" || reviewStatus === "approved") {
    params.push(reviewStatus);
    baseWhere.push(`q.review_status = $${params.length}`);
  }
  if (groupId > 0) {
    params.push(groupId);
    baseWhere.push(`s.display_group_id = $${params.length}`);
  }
  if (subjectId > 0) {
    params.push(subjectId);
    baseWhere.push(`q.subject_id = $${params.length}`);
  }
  if (topicId > 0) {
    params.push(topicId);
    baseWhere.push(`q.topic_id = $${params.length}`);
  }
  if (assignedToMe) {
    baseWhere.push(`q.author_id = $1`);
  }
  if (unvotedOnly) {
    baseWhere.push(`my_rev.id IS NULL`);
  }

  const where = [...baseWhere];
  if (!auth.user.is_super_admin) {
    where.push(`(q.created_by IS NULL OR q.created_by <> $1)`);
  }

  const countParams = [...params];
  params.push(limit);

  const [countRes, excludedOwnRes, qRes] = await Promise.all([
    query<{ total: string }>(
      `SELECT count(*)::text AS total
       FROM questions q
       JOIN subjects s ON s.id = q.subject_id
       LEFT JOIN question_reviews my_rev ON my_rev.question_id = q.id AND my_rev.reviewer_id = $1
       WHERE ${where.join(" AND ")}`,
      countParams
    ),
    auth.user.is_super_admin
      ? Promise.resolve({ rows: [{ cnt: "0" }] })
      : query<{ cnt: string }>(
          `SELECT count(*)::text AS cnt
           FROM questions q
           JOIN subjects s ON s.id = q.subject_id
           LEFT JOIN question_reviews my_rev ON my_rev.question_id = q.id AND my_rev.reviewer_id = $1
           WHERE ${[...baseWhere, `q.created_by = $1`].join(" AND ")}`,
          countParams
        ),
    query<{
    id: string;
    short_code: string;
    subject_id: string;
    subject_name: string;
    topic_id: string;
    topic_name: string;
    question_type: "single" | "multiple" | "blank";
    difficulty: "easy" | "medium" | "hard";
    stem: string;
    stem_media_ids: string[];
    correct_answer: string;
    analysis: string;
    analysis_media_ids: string[];
    review_status: string;
    is_locked: boolean;
    good_count: number;
    neutral_count: number;
    bad_count: number;
    quality_summary: string;
    content_version: number;
    author_id: string;
    author_name: string;
    my_vote: string | null;
    my_comment: string | null;
  }>(
    `SELECT q.id, q.short_code, q.subject_id, s.name AS subject_name,
            q.topic_id, t.name AS topic_name, q.question_type, q.difficulty,
            q.stem, q.stem_media_ids, q.correct_answer, q.analysis, q.analysis_media_ids,
            q.review_status, q.is_locked, q.good_count, q.neutral_count, q.bad_count, q.quality_summary,
            q.content_version, q.author_id,
            u.display_name AS author_name,
            my_rev.vote AS my_vote, my_rev.comment AS my_comment
     FROM questions q
     JOIN subjects s ON s.id = q.subject_id
     JOIN topics t ON t.id = q.topic_id
     JOIN users u ON u.id = q.author_id
     LEFT JOIN question_reviews my_rev ON my_rev.question_id = q.id AND my_rev.reviewer_id = $1
     WHERE ${where.join(" AND ")}
     ORDER BY (CASE WHEN q.review_status = 'pending' THEN 0 ELSE 1 END),
              (q.good_count + q.neutral_count + q.bad_count) ASC,
              q.id DESC
     LIMIT $${params.length}`,
    params
  ),
  ]);

  const qIds = qRes.rows.map((r) => Number(r.id));
  const optsByQ = new Map<
    number,
    Array<{ option_label: string; option_text: string; media_id: number | null }>
  >();

  if (qIds.length > 0) {
    const optRes = await query<{
      question_id: string;
      option_label: string;
      option_text: string;
      media_id: string | null;
    }>(
      `SELECT question_id, option_label, option_text, media_id
       FROM question_options
       WHERE question_id = ANY($1::bigint[])
       ORDER BY question_id ASC, sort_order ASC, option_label ASC`,
      [qIds]
    );
    for (const o of optRes.rows) {
      const qid = Number(o.question_id);
      const list = optsByQ.get(qid) || [];
      list.push({
        option_label: o.option_label,
        option_text: o.option_text,
        media_id: o.media_id ? Number(o.media_id) : null,
      });
      optsByQ.set(qid, list);
    }
  }

  return NextResponse.json({
    total_remaining: Number(countRes.rows[0]?.total || 0),
    excluded_own_count: Number(excludedOwnRes.rows[0]?.cnt || 0),
    items: qRes.rows.map((r) => ({
      ...r,
      id: Number(r.id),
      subject_id: Number(r.subject_id),
      topic_id: Number(r.topic_id),
      author_id: Number(r.author_id),
      is_locked: Boolean(r.is_locked),
      is_assigned_to_me: Number(r.author_id) === auth.user.id,
      content_version: Number(r.content_version || 1),
      stem_media_ids: (r.stem_media_ids || []).map(Number),
      analysis_media_ids: (r.analysis_media_ids || []).map(Number),
      options: optsByQ.get(Number(r.id)) || [],
    })),
  });
}
