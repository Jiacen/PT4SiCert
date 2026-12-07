import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { findSwapSimilarConflicts } from "@/lib/paper-similarity";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const paperId = Number(id);
  const { searchParams } = new URL(req.url);
  const itemId = Number(searchParams.get("item_id") || 0);
  if (!Number.isInteger(paperId) || !Number.isInteger(itemId) || itemId <= 0) {
    return NextResponse.json({ error: "参数无效" }, { status: 400 });
  }

  const itemRes = await query<{
    question_id: string;
    subject_id: string;
    topic_id: string;
    question_type: string;
    difficulty: string;
  }>(
    `SELECT i.question_id, q.subject_id, q.topic_id, q.question_type, q.difficulty
     FROM exam_paper_items i
     JOIN questions q ON q.id = i.question_id
     WHERE i.id = $1 AND i.paper_id = $2`,
    [itemId, paperId]
  );
  if (itemRes.rows.length === 0) {
    return NextResponse.json({ error: "未找到试卷题目" }, { status: 404 });
  }
  const cur = itemRes.rows[0];

  const [candRes, otherItemsRes] = await Promise.all([
    query<{
      id: string;
      short_code: string;
      topic_name: string;
      difficulty: string;
      quality_summary: string;
      exposure_count: number;
      stem: string;
    }>(
      `SELECT q.id, q.short_code, t.name AS topic_name, q.difficulty,
              q.quality_summary, q.exposure_count, q.stem
       FROM questions q
       JOIN topics t ON t.id = q.topic_id
       WHERE q.review_status = 'approved'
         AND q.subject_id = $1
         AND q.question_type = $2
         AND q.id NOT IN (SELECT question_id FROM exam_paper_items WHERE paper_id = $3)
       ORDER BY
         (CASE WHEN q.topic_id = $4 THEN 0 ELSE 1 END),
         (CASE WHEN q.difficulty = $5 THEN 0 ELSE 1 END),
         (CASE WHEN q.quality_summary = 'good' THEN 0 ELSE 1 END),
         q.exposure_count ASC,
         q.id DESC
       LIMIT 200`,
      [Number(cur.subject_id), cur.question_type, paperId, Number(cur.topic_id), cur.difficulty]
    ),
    query<{ question_id: string; seq_no: number; short_code: string }>(
      `SELECT i.question_id, i.seq_no, q.short_code
       FROM exam_paper_items i
       JOIN questions q ON q.id = i.question_id
       WHERE i.paper_id = $1 AND i.id <> $2`,
      [paperId, itemId]
    ),
  ]);

  const rawCands = candRes.rows.map((r) => ({ ...r, id: Number(r.id) }));
  const conflictMap = await findSwapSimilarConflicts(
    rawCands.map((c) => c.id),
    otherItemsRes.rows.map((r) => ({
      question_id: Number(r.question_id),
      seq_no: r.seq_no,
      short_code: r.short_code,
    }))
  );

  // 不与本卷其他题相似的候选优先排在前面，同时保留原有优先级顺序
  const annotated = rawCands.map((c, idx) => ({
    ...c,
    similar_conflict: conflictMap.get(c.id) || null,
    _rank: idx,
  }));
  annotated.sort((a, b) => {
    const ca = a.similar_conflict ? 1 : 0;
    const cb = b.similar_conflict ? 1 : 0;
    if (ca !== cb) return ca - cb;
    return a._rank - b._rank;
  });

  return NextResponse.json({
    candidates: annotated.slice(0, 15).map(({ _rank: _unused, ...rest }) => {
      void _unused;
      return rest;
    }),
  });
}

const swapSchema = z.object({
  item_id: z.number().int().positive(),
  new_question_id: z.number().int().positive(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const paperId = Number(id);
  if (!Number.isInteger(paperId) || paperId <= 0) {
    return NextResponse.json({ error: "无效试卷 ID" }, { status: 400 });
  }

  try {
    const body = await req.json();
    const parsed = swapSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数错误" }, { status: 400 });
    }
    const { item_id, new_question_id } = parsed.data;

    await withTransaction(async (client) => {
      const pRes = await client.query<{ status: string }>(
        `SELECT status FROM exam_papers WHERE id = $1 FOR UPDATE`,
        [paperId]
      );
      if (pRes.rows.length === 0) throw Object.assign(new Error("试卷不存在"), { status: 404 });
      if (["locked", "exported", "archived"].includes(pRes.rows[0].status)) {
        throw Object.assign(new Error("已锁定或已导出的试卷禁止换题"), { status: 423 });
      }

      const itemRes = await client.query<{ question_id: string }>(
        `SELECT question_id FROM exam_paper_items WHERE id = $1 AND paper_id = $2 FOR UPDATE`,
        [item_id, paperId]
      );
      if (itemRes.rows.length === 0) {
        throw Object.assign(new Error("试卷题目不存在"), { status: 404 });
      }
      const oldQId = Number(itemRes.rows[0].question_id);

      const newQRes = await client.query<{
        review_status: string;
        content_version: number;
        same_type: boolean;
        same_subject: boolean;
        already_in_paper: boolean;
      }>(
        `SELECT q.review_status, q.content_version,
                (q.question_type = old.question_type) AS same_type,
                (q.subject_id = old.subject_id) AS same_subject,
                EXISTS (
                  SELECT 1 FROM exam_paper_items i
                  WHERE i.paper_id = $3 AND i.question_id = q.id
                ) AS already_in_paper
         FROM questions q
         JOIN questions old ON old.id = $2
         WHERE q.id = $1`,
        [new_question_id, oldQId, paperId]
      );
      if (newQRes.rows.length === 0 || newQRes.rows[0].review_status !== "approved") {
        throw Object.assign(new Error("仅支持替换为「已审核」题目"), { status: 400 });
      }
      if (!newQRes.rows[0].same_subject) {
        throw Object.assign(new Error("单题换题必须保持产品/技术对象一致"), { status: 400 });
      }
      if (!newQRes.rows[0].same_type) {
        throw Object.assign(new Error("单题换题必须保持题型一致，以确保试卷总分与题型配额不变"), {
          status: 400,
        });
      }
      if (newQRes.rows[0].already_in_paper) {
        throw Object.assign(new Error("目标题目已存在于当前试卷中，请选择其他题目"), {
          status: 400,
        });
      }
      const newContentVersion = Number(newQRes.rows[0].content_version || 1);

      await client.query(
        `UPDATE exam_paper_items SET question_id = $1 WHERE id = $2 AND paper_id = $3`,
        [new_question_id, item_id, paperId]
      );
      // 同步尚未交卷的试做任务作答槽位，防止换题后试做漏题或仍批改旧题（已交卷的历史报告保持不变）
      await client.query(
        `UPDATE paper_pilot_answers a
         SET question_id = $1,
             question_content_version = $4,
             submitted_answer = '',
             is_correct = NULL,
             earned_score = 0,
             score_ratio = NULL,
             elapsed_seconds = NULL,
             is_flagged = false,
             flag_comment = '',
             answered_at = NULL
         FROM paper_pilot_runs r
         WHERE a.run_id = r.id
           AND r.paper_id = $2
           AND r.status IN ('assigned', 'in_progress')
           AND a.question_id = $3`,
        [new_question_id, paperId, oldQId, newContentVersion]
      );
      await client.query(
        `UPDATE questions SET exposure_count = GREATEST(0, exposure_count - 1) WHERE id = $1`,
        [oldQId]
      );
      await client.query(
        `UPDATE questions SET exposure_count = exposure_count + 1, last_used_at = now() WHERE id = $1`,
        [new_question_id]
      );
    });

    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    if (status) return NextResponse.json({ error: (err as Error).message }, { status });
    const pgErr = err as { code?: string };
    if (pgErr?.code === "23505") {
      return NextResponse.json({ error: "目标题目已在本试卷中，请选其他候选题" }, { status: 409 });
    }
    return NextResponse.json({ error: "单题换题失败" }, { status: 500 });
  }
}
