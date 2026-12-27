import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission, requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText, generateShortCode, normalizeAnswer, normalizeStem } from "@/lib/normalize";
import { parseSafeInt } from "@/lib/scoring";

const optionInputSchema = z.object({
  option_label: z.enum(["A", "B", "C", "D", "E", "F", "G", "H"]),
  option_text: z.string().default(""),
  media_id: z.number().int().positive().nullable().optional(),
});

const createQuestionSchema = z.object({
  subject_id: z.number().int().positive("请选择产品/技术对象"),
  topic_id: z.number().int().positive("请选择一级考点"),
  question_type: z.enum(["single", "multiple", "blank"]),
  difficulty: z.enum(["easy", "medium", "hard"]),
  stem: z.string().trim().min(2, "请输入题干内容"),
  stem_media_ids: z.array(z.number().int().positive()).optional().default([]),
  options: z.array(optionInputSchema).optional().default([]),
  correct_answer: z.string().trim().min(1, "请输入正确答案"),
  analysis: z.string().optional().default(""),
  analysis_media_ids: z.array(z.number().int().positive()).optional().default([]),
  course_ids: z.array(z.number().int().positive()).optional().default([]),
  internal_note: z.string().max(1000).optional().default(""),
  external_author_name: z.string().max(120).optional().default(""),
  review_status: z.enum(["draft", "pending"]).optional().default("pending"),
  mutex_group_id: z.number().int().positive().nullable().optional(),
});

export async function GET(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;

  if (
    !hasPermission(auth.user, "question:view_all") &&
    !hasPermission(auth.user, "question:create_own")
  ) {
    return NextResponse.json({ error: "当前角色无权访问题库列表" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") || "").trim();
  const subjectId = parseSafeInt(searchParams.get("subject_id"), 0, 0, 100000000);
  const topicId = parseSafeInt(searchParams.get("topic_id"), 0, 0, 100000000);
  const questionType = searchParams.get("question_type") || "";
  const difficulty = searchParams.get("difficulty") || "";
  const reviewStatus = searchParams.get("review_status") || "";
  const qualitySummary = searchParams.get("quality_summary") || "";
  const authorId = parseSafeInt(searchParams.get("author_id"), 0, 0, 100000000);
  const isLocked = searchParams.get("is_locked") || "";
  const hasMedia = searchParams.get("has_media") || "";
  const mutexGroupId = parseSafeInt(searchParams.get("mutex_group_id"), 0, 0, 100000000);
  const page = parseSafeInt(searchParams.get("page"), 1, 1, 100000);
  const pageSize = parseSafeInt(searchParams.get("page_size"), 25, 10, 100);
  const rawSort = searchParams.get("sort") || "";
  const orderBy =
    rawSort === "short_code_asc"
      ? "q.short_code ASC, q.id ASC"
      : rawSort === "short_code_desc"
      ? "q.short_code DESC, q.id DESC"
      : "q.id DESC";

  const whereWithoutStatus: string[] = [];
  const paramsWithoutStatus: unknown[] = [];

  if (!hasPermission(auth.user, "question:view_all")) {
    paramsWithoutStatus.push(auth.user.id);
    whereWithoutStatus.push(`q.author_id = $${paramsWithoutStatus.length}`);
  }

  if (q) {
    paramsWithoutStatus.push(`%${q}%`);
    const p = `$${paramsWithoutStatus.length}`;
    whereWithoutStatus.push(
      `(q.short_code ILIKE ${p} OR q.stem ILIKE ${p} OR q.legacy_keywords ILIKE ${p} OR q.analysis ILIKE ${p} OR q.internal_note ILIKE ${p} OR q.external_author_name ILIKE ${p})`
    );
  }
  if (subjectId > 0) {
    paramsWithoutStatus.push(subjectId);
    whereWithoutStatus.push(`q.subject_id = $${paramsWithoutStatus.length}`);
  }
  if (topicId > 0) {
    paramsWithoutStatus.push(topicId);
    whereWithoutStatus.push(`q.topic_id = $${paramsWithoutStatus.length}`);
  }
  if (["single", "multiple", "blank"].includes(questionType)) {
    paramsWithoutStatus.push(questionType);
    whereWithoutStatus.push(`q.question_type = $${paramsWithoutStatus.length}`);
  }
  if (["easy", "medium", "hard"].includes(difficulty)) {
    paramsWithoutStatus.push(difficulty);
    whereWithoutStatus.push(`q.difficulty = $${paramsWithoutStatus.length}`);
  }
  if (["good", "neutral", "bad"].includes(qualitySummary)) {
    paramsWithoutStatus.push(qualitySummary);
    whereWithoutStatus.push(`q.quality_summary = $${paramsWithoutStatus.length}`);
  }
  if (authorId > 0) {
    paramsWithoutStatus.push(authorId);
    whereWithoutStatus.push(`q.author_id = $${paramsWithoutStatus.length}`);
  }
  if (isLocked === "true" || isLocked === "false") {
    paramsWithoutStatus.push(isLocked === "true");
    whereWithoutStatus.push(`q.is_locked = $${paramsWithoutStatus.length}`);
  }
  if (hasMedia === "true") {
    whereWithoutStatus.push(
      `(cardinality(q.stem_media_ids) > 0 OR EXISTS (SELECT 1 FROM question_options o WHERE o.question_id = q.id AND o.media_id IS NOT NULL))`
    );
  }
  if (mutexGroupId > 0) {
    paramsWithoutStatus.push(mutexGroupId);
    whereWithoutStatus.push(`q.mutex_group_id = $${paramsWithoutStatus.length}`);
  }

  const where = [...whereWithoutStatus];
  const params = [...paramsWithoutStatus];
  if (reviewStatus === "disputed") {
    where.push(`q.has_unresolved_dispute = true AND q.review_status <> 'retired'`);
  } else if (reviewStatus === "retired") {
    where.push(`q.review_status = 'retired'`);
  } else if (["draft", "pending", "approved", "needs_revision"].includes(reviewStatus)) {
    params.push(reviewStatus);
    where.push(`q.review_status = $${params.length} AND q.has_unresolved_dispute = false`);
  }

  const whereWithoutStatusSql =
    whereWithoutStatus.length > 0 ? `WHERE ${whereWithoutStatus.join(" AND ")}` : "";
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const offset = (page - 1) * pageSize;

  const [countRes, statusCountsRes, listRes] = await Promise.all([
    query<{ total: string }>(`SELECT count(*)::text AS total FROM questions q ${whereSql}`, params),
    query<{
      all_cnt: string;
      approved: string;
      pending: string;
      disputed: string;
      needs_revision: string;
      draft: string;
      retired: string;
    }>(
      `SELECT
         count(*)::text AS all_cnt,
         count(*) FILTER (WHERE q.review_status = 'approved' AND q.has_unresolved_dispute = false)::text AS approved,
         count(*) FILTER (WHERE q.review_status = 'pending' AND q.has_unresolved_dispute = false)::text AS pending,
         count(*) FILTER (WHERE q.has_unresolved_dispute = true AND q.review_status <> 'retired')::text AS disputed,
         count(*) FILTER (WHERE q.review_status = 'needs_revision' AND q.has_unresolved_dispute = false)::text AS needs_revision,
         count(*) FILTER (WHERE q.review_status = 'draft' AND q.has_unresolved_dispute = false)::text AS draft,
         count(*) FILTER (WHERE q.review_status = 'retired')::text AS retired
       FROM questions q
       ${whereWithoutStatusSql}`,
      paramsWithoutStatus
    ),
    query<{
      id: string;
      short_code: string;
      subject_id: string;
      subject_name: string;
      topic_id: string;
      topic_name: string;
      question_type: string;
      difficulty: string;
      stem: string;
      stem_media_ids: string[];
      correct_answer: string;
      analysis: string;
      internal_note: string;
      external_author_name: string;
      author_id: string;
      author_name: string;
      review_status: string;
      is_locked: boolean;
      has_unresolved_dispute: boolean;
      quality_summary: string;
      exposure_count: number;
      mutex_group_id: string | null;
      mutex_group_name: string | null;
      option_count: string;
      option_media_count: string;
      updated_at: string;
    }>(
      `SELECT q.id, q.short_code, q.subject_id, s.name AS subject_name,
              q.topic_id, t.name AS topic_name, q.question_type, q.difficulty,
              q.stem, q.stem_media_ids, q.correct_answer, q.analysis,
              q.internal_note, q.external_author_name,
              q.author_id, u.display_name AS author_name,
              q.review_status, q.is_locked, q.has_unresolved_dispute, q.quality_summary, q.exposure_count,
              q.mutex_group_id, mg.name AS mutex_group_name,
              (SELECT count(*) FROM question_options o WHERE o.question_id = q.id)::text AS option_count,
              (SELECT count(*) FROM question_options o WHERE o.question_id = q.id AND o.media_id IS NOT NULL)::text AS option_media_count,
              q.updated_at
       FROM questions q
       JOIN subjects s ON s.id = q.subject_id
       JOIN topics t ON t.id = q.topic_id
       JOIN users u ON u.id = q.author_id
       LEFT JOIN mutex_groups mg ON mg.id = q.mutex_group_id
       ${whereSql}
       ORDER BY ${orderBy}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset]
    ),
  ]);

  const sc = statusCountsRes.rows[0];
  return NextResponse.json({
    total: Number(countRes.rows[0]?.total || 0),
    page,
    page_size: pageSize,
    status_counts: {
      all: Number(sc?.all_cnt || 0),
      approved: Number(sc?.approved || 0),
      pending: Number(sc?.pending || 0),
      disputed: Number(sc?.disputed || 0),
      needs_revision: Number(sc?.needs_revision || 0),
      draft: Number(sc?.draft || 0),
      retired: Number(sc?.retired || 0),
    },
    items: listRes.rows.map((r) => ({
      ...r,
      id: Number(r.id),
      subject_id: Number(r.subject_id),
      topic_id: Number(r.topic_id),
      author_id: Number(r.author_id),
      mutex_group_id: r.mutex_group_id ? Number(r.mutex_group_id) : null,
      stem_media_ids: (r.stem_media_ids || []).map(Number),
      option_count: Number(r.option_count),
      option_media_count: Number(r.option_media_count),
      has_media: (r.stem_media_ids || []).length > 0 || Number(r.option_media_count) > 0,
      has_analysis: Boolean(r.analysis && r.analysis.trim()),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("question:create_own");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = createQuestionSchema.safeParse(body);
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
      return NextResponse.json({ error: "请填写有效的正确答案" }, { status: 400 });
    }

    // 校验 topic 属于 subject
    const topicCheck = await query<{ id: string }>(
      `SELECT id FROM topics WHERE id = $1 AND subject_id = $2`,
      [d.topic_id, d.subject_id]
    );
    if (topicCheck.rows.length === 0) {
      return NextResponse.json({ error: "所选一级考点不属于当前产品/技术对象" }, { status: 400 });
    }

    // 选择题硬校验：有效选项（文字或图片）≥ 4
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
          { error: `选择题有效选项（文字或图片）不得少于 4 项，当前仅 ${effectiveOptions.length} 项` },
          { status: 400 }
        );
      }
      const labelSet = new Set(effectiveOptions.map((o) => o.option_label));
      if (d.question_type === "single" && normAns.length !== 1) {
        return NextResponse.json({ error: "单选题正确答案必须且只能包含 1 个选项字母" }, { status: 400 });
      }
      if (d.question_type === "multiple" && normAns.length < 2) {
        return NextResponse.json({ error: "多选题正确答案至少包含 2 个选项字母" }, { status: 400 });
      }
      for (const ch of normAns) {
        if (!labelSet.has(ch as "A")) {
          return NextResponse.json(
            { error: `正确答案包含无效选项 ${ch}（该选项无文字也无配图）` },
            { status: 400 }
          );
        }
      }
    }

    const created = await withTransaction(async (client) => {
      const shortCode = await generateShortCode(client, d.subject_id);
      const qRes = await client.query<{ id: string; short_code: string }>(
        `INSERT INTO questions (
           short_code, subject_id, topic_id, question_type, difficulty,
           stem, stem_media_ids, normalized_stem, correct_answer,
           analysis, analysis_media_ids, internal_note, external_author_name,
           author_id, created_by, review_status, mutex_group_id, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::bigint[],$8,$9,$10,$11::bigint[],$12,$13,$14,$14,$15,$16,$14)
         RETURNING id, short_code`,
        [
          shortCode,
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
          auth.user.id,
          d.review_status,
          d.mutex_group_id ?? null,
        ]
      );
      const questionId = Number(qRes.rows[0].id);

      if (d.question_type !== "blank" && effectiveOptions.length > 0) {
        const vals: unknown[] = [];
        const tuples = effectiveOptions.map((o, idx) => {
          const b = idx * 5;
          vals.push(questionId, o.option_label, o.option_text, o.media_id, idx + 1);
          return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5})`;
        });
        await client.query(
          `INSERT INTO question_options (question_id, option_label, option_text, media_id, sort_order)
           VALUES ${tuples.join(",")}`,
          vals
        );
      }

      if (d.course_ids.length > 0) {
        const uniqueCourseIds = Array.from(new Set(d.course_ids));
        await client.query(
          `INSERT INTO question_courses (question_id, course_id)
           SELECT $1, unnest($2::bigint[])
           ON CONFLICT DO NOTHING`,
          [questionId, uniqueCourseIds]
        );
      }

      await client.query(
        `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
         VALUES ($1, $2, 'create', $3)`,
        [questionId, auth.user.id, `创建题目 ${shortCode}（状态：${d.review_status}）`]
      );

      return { id: questionId, short_code: shortCode };
    });

    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    console.error("Create question error:", err);
    return NextResponse.json({ error: "创建题目失败" }, { status: 500 });
  }
}
