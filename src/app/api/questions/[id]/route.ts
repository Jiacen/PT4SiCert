import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText, normalizeAnswer, normalizeStem } from "@/lib/normalize";

const updateQuestionSchema = z.object({
  subject_id: z.number().int().positive(),
  topic_id: z.number().int().positive(),
  question_type: z.enum(["single", "multiple", "blank"]),
  difficulty: z.enum(["easy", "medium", "hard"]),
  stem: z.string().trim().min(2),
  stem_media_ids: z.array(z.number().int().positive()).default([]),
  options: z
    .array(
      z.object({
        option_label: z.enum(["A", "B", "C", "D", "E", "F", "G", "H"]),
        option_text: z.string().default(""),
        media_id: z.number().int().positive().nullable().optional(),
      })
    )
    .default([]),
  correct_answer: z.string().trim().min(1),
  analysis: z.string().default(""),
  analysis_media_ids: z.array(z.number().int().positive()).default([]),
  course_ids: z.array(z.number().int().positive()).default([]),
  internal_note: z.string().max(1000).default(""),
  external_author_name: z.string().max(120).default(""),
  mutex_group_id: z.number().int().positive().nullable().optional(),
  review_status: z.enum(["draft", "pending", "approved", "needs_revision", "retired"]).optional(),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const qId = Number(id);
  if (!Number.isInteger(qId) || qId <= 0) {
    return NextResponse.json({ error: "无效题目 ID" }, { status: 400 });
  }

  const qRes = await query<{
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
    internal_note: string;
    external_author_name: string;
    legacy_keywords: string;
    author_id: string;
    author_name: string;
    review_status: string;
    is_locked: boolean;
    revision_comment: string;
    good_count: number;
    neutral_count: number;
    bad_count: number;
    quality_summary: string;
    exposure_count: number;
    mutex_group_id: string | null;
    mutex_group_name: string | null;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT q.*, s.name AS subject_name, t.name AS topic_name,
            u.display_name AS author_name, mg.name AS mutex_group_name
     FROM questions q
     JOIN subjects s ON s.id = q.subject_id
     JOIN topics t ON t.id = q.topic_id
     JOIN users u ON u.id = q.author_id
     LEFT JOIN mutex_groups mg ON mg.id = q.mutex_group_id
     WHERE q.id = $1
     LIMIT 1`,
    [qId]
  );

  if (qRes.rows.length === 0) {
    return NextResponse.json({ error: "题目不存在" }, { status: 404 });
  }

  const row = qRes.rows[0];
  if (!hasPermission(auth.user, "question:view_all") && Number(row.author_id) !== auth.user.id) {
    return NextResponse.json({ error: "无权查看他人题目" }, { status: 403 });
  }

  const [optRes, courseRes, logRes] = await Promise.all([
    query<{
      id: string;
      option_label: string;
      option_text: string;
      media_id: string | null;
      sort_order: number;
    }>(
      `SELECT id, option_label, option_text, media_id, sort_order
       FROM question_options WHERE question_id = $1 ORDER BY sort_order ASC, option_label ASC`,
      [qId]
    ),
    query<{ course_id: string; code: string; title: string }>(
      `SELECT qc.course_id, c.code, c.title
       FROM question_courses qc
       JOIN courses c ON c.id = qc.course_id
       WHERE qc.question_id = $1
       ORDER BY c.code ASC`,
      [qId]
    ),
    query<{
      id: string;
      action: string;
      summary: string;
      actor_name: string | null;
      created_at: string;
    }>(
      `SELECT l.id, l.action, l.summary, u.display_name AS actor_name, l.created_at
       FROM question_audit_logs l
       LEFT JOIN users u ON u.id = l.actor_id
       WHERE l.question_id = $1
       ORDER BY l.created_at DESC
       LIMIT 30`,
      [qId]
    ),
  ]);

  return NextResponse.json({
    question: {
      ...row,
      id: Number(row.id),
      subject_id: Number(row.subject_id),
      topic_id: Number(row.topic_id),
      author_id: Number(row.author_id),
      mutex_group_id: row.mutex_group_id ? Number(row.mutex_group_id) : null,
      stem_media_ids: (row.stem_media_ids || []).map(Number),
      analysis_media_ids: (row.analysis_media_ids || []).map(Number),
      options: optRes.rows.map((o) => ({
        ...o,
        id: Number(o.id),
        media_id: o.media_id ? Number(o.media_id) : null,
      })),
      courses: courseRes.rows.map((c) => ({
        id: Number(c.course_id),
        code: c.code,
        title: c.title,
      })),
      audit_logs: logRes.rows.map((l) => ({ ...l, id: Number(l.id) })),
    },
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const qId = Number(id);
  if (!Number.isInteger(qId) || qId <= 0) {
    return NextResponse.json({ error: "无效题目 ID" }, { status: 400 });
  }

  const existingRes = await query<{
    id: string;
    author_id: string;
    is_locked: boolean;
    review_status: string;
    short_code: string;
  }>(`SELECT id, author_id, is_locked, review_status, short_code FROM questions WHERE id = $1`, [qId]);

  if (existingRes.rows.length === 0) {
    return NextResponse.json({ error: "题目不存在" }, { status: 404 });
  }
  const existing = existingRes.rows[0];
  const isOwner = Number(existing.author_id) === auth.user.id;
  const canEdit =
    hasPermission(auth.user, "question:edit_any") ||
    (isOwner && hasPermission(auth.user, "question:create_own"));
  if (!canEdit) {
    return NextResponse.json({ error: "无权修改题目" }, { status: 403 });
  }
  if (existing.is_locked) {
    return NextResponse.json(
      { error: "该题目已锁定（防误改），请先由具锁定权限的管理员解锁后再编辑" },
      { status: 423 }
    );
  }

  try {
    const body = await req.json();
    const parsed = updateQuestionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const cleanedStem = cleanText(d.stem);
    const normStem = normalizeStem(cleanedStem);
    const normAns = normalizeAnswer(d.question_type, d.correct_answer);
    if (!normAns) {
      return NextResponse.json({ error: "请填写有效正确答案" }, { status: 400 });
    }

    const topicCheck = await query<{ id: string }>(
      `SELECT id FROM topics WHERE id = $1 AND subject_id = $2`,
      [d.topic_id, d.subject_id]
    );
    if (topicCheck.rows.length === 0) {
      return NextResponse.json({ error: "所选一级考点不属于当前产品/技术对象" }, { status: 400 });
    }

    const effectiveOptions = d.options
      .map((o) => ({
        option_label: o.option_label,
        option_text: cleanText(o.option_text),
        media_id: o.media_id ?? null,
      }))
      .filter((o) => o.option_text.length > 0 || o.media_id !== null);

    if (d.question_type === "single" || d.question_type === "multiple") {
      if (effectiveOptions.length < 4) {
        return NextResponse.json(
          { error: `选择题有效选项不得少于 4 项，当前仅 ${effectiveOptions.length} 项` },
          { status: 400 }
        );
      }
      const labelSet = new Set(effectiveOptions.map((o) => o.option_label));
      if (d.question_type === "single" && normAns.length !== 1) {
        return NextResponse.json({ error: "单选题正确答案只能有 1 个字母" }, { status: 400 });
      }
      if (d.question_type === "multiple" && normAns.length < 2) {
        return NextResponse.json({ error: "多选题正确答案至少 2 个字母" }, { status: 400 });
      }
      for (const ch of normAns) {
        if (!labelSet.has(ch as "A")) {
          return NextResponse.json({ error: `正确答案包含无效选项 ${ch}` }, { status: 400 });
        }
      }
    }

    let nextStatus = existing.review_status;
    if (d.review_status && d.review_status !== existing.review_status) {
      const allowed =
        d.review_status === "retired"
          ? hasPermission(auth.user, "question:lock_retire")
          : d.review_status === "draft" || d.review_status === "pending"
          ? true
          : hasPermission(auth.user, "review:adjudicate");
      if (!allowed) {
        return NextResponse.json({ error: "无权直接更改为该审核状态" }, { status: 403 });
      }
      nextStatus = d.review_status;
    }

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE questions
         SET subject_id = $1,
             topic_id = $2,
             question_type = $3,
             difficulty = $4,
             stem = $5,
             stem_media_ids = $6::bigint[],
             normalized_stem = $7,
             correct_answer = $8,
             analysis = $9,
             analysis_media_ids = $10::bigint[],
             internal_note = $11,
             external_author_name = $12,
             mutex_group_id = $13,
             review_status = $14,
             updated_at = now(),
             updated_by = $15
         WHERE id = $16`,
        [
          d.subject_id,
          d.topic_id,
          d.question_type,
          d.difficulty,
          cleanedStem,
          d.stem_media_ids,
          normStem,
          normAns,
          cleanText(d.analysis),
          d.analysis_media_ids,
          cleanText(d.internal_note),
          cleanText(d.external_author_name),
          d.mutex_group_id ?? null,
          nextStatus,
          auth.user.id,
          qId,
        ]
      );

      await client.query(`DELETE FROM question_options WHERE question_id = $1`, [qId]);
      if (d.question_type !== "blank" && effectiveOptions.length > 0) {
        const vals: unknown[] = [];
        const tuples = effectiveOptions.map((o, idx) => {
          const b = idx * 5;
          vals.push(qId, o.option_label, o.option_text, o.media_id, idx + 1);
          return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5})`;
        });
        await client.query(
          `INSERT INTO question_options (question_id, option_label, option_text, media_id, sort_order)
           VALUES ${tuples.join(",")}`,
          vals
        );
      }

      await client.query(`DELETE FROM question_courses WHERE question_id = $1`, [qId]);
      if (d.course_ids.length > 0) {
        await client.query(
          `INSERT INTO question_courses (question_id, course_id)
           SELECT $1, unnest($2::bigint[]) ON CONFLICT DO NOTHING`,
          [qId, Array.from(new Set(d.course_ids))]
        );
      }

      await client.query(
        `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
         VALUES ($1, $2, 'edit', $3)`,
        [qId, auth.user.id, `编辑题目 ${existing.short_code}`]
      );
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Update question error:", err);
    return NextResponse.json({ error: "保存题目失败" }, { status: 500 });
  }
}
