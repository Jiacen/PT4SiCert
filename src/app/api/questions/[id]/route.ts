import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText, generateShortCode, normalizeAnswer, normalizeStem } from "@/lib/normalize";
import { computeDifficultySuggestion, getAnalyticsThresholds } from "@/lib/thresholds";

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
  revision_comment: z.string().max(1000).optional(),
  expected_updated_at: z.string().optional(),
  force_overwrite: z.boolean().optional().default(false),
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
    created_by?: string | null;
    author_name: string;
    review_status: string;
    is_locked: boolean;
    has_unresolved_dispute: boolean;
    revision_comment: string;
    good_count: number;
    neutral_count: number;
    bad_count: number;
    quality_summary: string;
    exposure_count: number;
    content_version: number;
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

  const [optRes, courseRes, logRes, reviewRes, perfRes, thresholds] = await Promise.all([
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
    query<{
      id: string;
      reviewer_id: string;
      reviewer_name: string;
      vote: "good" | "neutral" | "bad";
      comment: string;
      is_dispute_resolved: boolean;
      updated_at: string;
    }>(
      `SELECT r.id, r.reviewer_id, u.display_name AS reviewer_name,
              r.vote, r.comment, r.is_dispute_resolved, r.updated_at
       FROM question_reviews r
       JOIN users u ON u.id = r.reviewer_id
       WHERE r.question_id = $1
       ORDER BY r.updated_at DESC`,
      [qId]
    ),
    query<{
      sample_count: string;
      avg_ratio: string | null;
      full_cnt: string;
      partial_cnt: string;
      avg_sec: string | null;
      disputed_cnt: string;
    }>(
      `WITH raw_attempts AS (
         SELECT r.reviewer_id AS user_id, r.blind_score_ratio::float8 AS ratio, r.elapsed_seconds,
                (r.vote = 'bad') AS is_disputed, r.updated_at AS ts
         FROM question_reviews r
         WHERE r.question_id = $1
           AND r.question_content_version = $2
           AND r.blind_answer IS NOT NULL
           AND r.blind_score_ratio IS NOT NULL
         UNION ALL
         SELECT pr.tester_id AS user_id, a.score_ratio::float8 AS ratio, a.elapsed_seconds,
                a.is_flagged AS is_disputed, COALESCE(a.answered_at, pr.completed_at, pr.created_at) AS ts
         FROM paper_pilot_answers a
         JOIN paper_pilot_runs pr ON pr.id = a.run_id
         WHERE a.question_id = $1
           AND a.question_content_version = $2
           AND pr.status = 'completed'
           AND a.score_ratio IS NOT NULL
       ),
       clean_per_user AS (
         SELECT DISTINCT ON (user_id) user_id, ratio, elapsed_seconds
         FROM raw_attempts
         WHERE is_disputed = false
         ORDER BY user_id, ts DESC
       )
       SELECT
         (SELECT count(*) FROM clean_per_user)::text AS sample_count,
         (SELECT avg(ratio) FROM clean_per_user)::text AS avg_ratio,
         (SELECT count(*) FILTER (WHERE ratio >= 0.99) FROM clean_per_user)::text AS full_cnt,
         (SELECT count(*) FILTER (WHERE ratio >= 0.49 AND ratio < 0.99) FROM clean_per_user)::text AS partial_cnt,
         (SELECT avg(elapsed_seconds) FROM clean_per_user WHERE elapsed_seconds IS NOT NULL AND elapsed_seconds > 0)::text AS avg_sec,
         (SELECT count(*) FROM raw_attempts WHERE is_disputed = true)::text AS disputed_cnt`,
      [qId, row.content_version || 1]
    ),
    getAnalyticsThresholds(),
  ]);

  const pRow = perfRes.rows[0];
  const sampleCount = Number(pRow?.sample_count || 0);
  const avgScoreRatePct =
    pRow?.avg_ratio !== null && pRow?.avg_ratio !== undefined
      ? Math.round(Number(pRow.avg_ratio) * 1000) / 10
      : null;
  const fullRatePct =
    sampleCount > 0 ? Math.round((Number(pRow?.full_cnt || 0) * 1000) / sampleCount) / 10 : null;
  const partialRatePct =
    sampleCount > 0 ? Math.round((Number(pRow?.partial_cnt || 0) * 1000) / sampleCount) / 10 : null;
  const suggestion = computeDifficultySuggestion(
    row.difficulty,
    row.question_type,
    sampleCount,
    avgScoreRatePct,
    fullRatePct,
    partialRatePct,
    thresholds
  );

  return NextResponse.json({
    question: {
      ...row,
      id: Number(row.id),
      subject_id: Number(row.subject_id),
      topic_id: Number(row.topic_id),
      author_id: Number(row.author_id),
      created_by: row.created_by ? Number(row.created_by) : null,
      content_version: Number(row.content_version || 1),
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
      reviews: reviewRes.rows.map((r) => ({
        id: Number(r.id),
        reviewer_id: Number(r.reviewer_id),
        reviewer_name: r.reviewer_name,
        vote: r.vote,
        comment: r.comment,
        is_dispute_resolved: r.is_dispute_resolved,
        updated_at: r.updated_at,
      })),
      my_review: (() => {
        const mine = reviewRes.rows.find((r) => Number(r.reviewer_id) === auth.user.id);
        return mine
          ? {
              vote: mine.vote,
              comment: mine.comment,
              updated_at: mine.updated_at,
            }
          : null;
      })(),
      can_vote_quality:
        hasPermission(auth.user, "review:vote") &&
        row.review_status !== "draft" &&
        row.review_status !== "retired" &&
        (auth.user.is_super_admin || !row.created_by || Number(row.created_by) !== auth.user.id),
      performance: {
        sample_count: sampleCount,
        avg_score_rate_pct: avgScoreRatePct,
        full_correct_rate_pct: fullRatePct,
        partial_rate_pct: partialRatePct,
        avg_elapsed_seconds: pRow?.avg_sec ? Math.round(Number(pRow.avg_sec)) : null,
        disputed_count: Number(pRow?.disputed_cnt || 0),
        min_sample_size: thresholds.min_sample_size,
        ...suggestion,
      },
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
    subject_id: string;
    is_locked: boolean;
    review_status: string;
    short_code: string;
    legacy_keywords: string;
    stem: string;
    stem_media_ids: string[];
    correct_answer: string;
    question_type: string;
    content_version: number;
    row_version: string;
  }>(
    `SELECT id, author_id, subject_id, is_locked, review_status, short_code, legacy_keywords,
            stem, stem_media_ids, correct_answer, question_type, content_version,
            xmin::text AS row_version
     FROM questions WHERE id = $1`,
    [qId]
  );

  if (existingRes.rows.length === 0) {
    return NextResponse.json({ error: "题目不存在" }, { status: 404 });
  }
  const existing = existingRes.rows[0];
  const isOwner = Number(existing.author_id) === auth.user.id;
  const isEditorAdmin = hasPermission(auth.user, "question:edit_any");
  const canEdit =
    isEditorAdmin ||
    (isOwner && hasPermission(auth.user, "question:create_own"));
  if (!canEdit) {
    return NextResponse.json({ error: "无权修改题目" }, { status: 403 });
  }
  if (!isEditorAdmin && existing.review_status === "retired") {
    return NextResponse.json(
      { error: "该题目已被停用，仅审核管理员或超级管理员可编辑或恢复" },
      { status: 403 }
    );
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

    const canAdjudicate = hasPermission(auth.user, "review:adjudicate");
    let nextStatus = existing.review_status;
    let autoRevertedToPending = false;

    if (d.review_status && d.review_status !== existing.review_status) {
      const allowed =
        d.review_status === "retired"
          ? hasPermission(auth.user, "question:lock_retire")
          : d.review_status === "draft" || d.review_status === "pending"
          ? true
          : canAdjudicate;
      if (!allowed) {
        return NextResponse.json({ error: "无权直接更改为该审核状态" }, { status: 403 });
      }
      nextStatus = d.review_status;
    }

    // 规则 A：出题老师修改自己「已审核」的未锁定题时，自动退回待审核，防止绕过审核闭环
    if (!isEditorAdmin && !canAdjudicate && existing.review_status === "approved" && nextStatus === "approved") {
      nextStatus = "pending";
      autoRevertedToPending = true;
    }

    const transitioningToRevision =
      d.review_status === "needs_revision" && existing.review_status !== "needs_revision";
    const revisionComment = cleanText(d.revision_comment || "");
    if (transitioningToRevision && !revisionComment) {
      return NextResponse.json({ error: "退回修改时请填写明确的修改意见" }, { status: 400 });
    }

    // 检测题目实质性内容（题干 / 题干配图 / 题型 / 选项 / 正确答案）是否变化，变化则 content_version + 1
    const oldOptsRes = await query<{ option_label: string; option_text: string; media_id: string | null }>(
      `SELECT option_label, option_text, media_id FROM question_options WHERE question_id = $1 ORDER BY option_label ASC`,
      [qId]
    );
    const oldOptSig = JSON.stringify(
      oldOptsRes.rows.map((o) => [o.option_label, o.option_text, o.media_id ? Number(o.media_id) : null])
    );
    const newOptSig = JSON.stringify(
      (d.question_type === "blank" ? [] : effectiveOptions)
        .slice()
        .sort((a, b) => a.option_label.localeCompare(b.option_label))
        .map((o) => [o.option_label, o.option_text, o.media_id])
    );
    const oldStemMediaSig = JSON.stringify((existing.stem_media_ids || []).map(Number));
    const newStemMediaSig = JSON.stringify(d.stem_media_ids.map(Number));
    const substantiveChanged =
      existing.stem !== cleanedStem ||
      existing.correct_answer !== normAns ||
      existing.question_type !== d.question_type ||
      oldStemMediaSig !== newStemMediaSig ||
      oldOptSig !== newOptSig;
    const nextContentVersion = Number(existing.content_version || 1) + (substantiveChanged ? 1 : 0);

    const subjectChanged = Number(existing.subject_id) !== d.subject_id;
    let finalShortCode = existing.short_code;
    let nextUpdatedAt = "";

    await withTransaction(async (client) => {
      const locked = await client.query<{
        content_version: number;
        row_version: string;
        updated_at: string;
        updated_by_name: string | null;
      }>(
        `SELECT q.content_version, q.xmin::text AS row_version, q.updated_at,
                u.display_name AS updated_by_name
         FROM questions q
         LEFT JOIN users u ON u.id = q.updated_by
         WHERE q.id = $1
         FOR UPDATE OF q`,
        [qId]
      );
      if (
        locked.rows.length === 0 ||
        locked.rows[0].row_version !== existing.row_version ||
        Number(locked.rows[0].content_version || 1) !== Number(existing.content_version || 1)
      ) {
        throw Object.assign(new Error("题目刚被他人更新，请刷新页面后重新编辑"), {
          status: 409,
          conflict: {
            updated_by_name: locked.rows[0]?.updated_by_name || "其他用户",
            updated_at: locked.rows[0]?.updated_at || new Date().toISOString(),
          },
        });
      }
      if (!d.force_overwrite && d.expected_updated_at) {
        const dbMs = new Date(locked.rows[0].updated_at).getTime();
        const expMs = new Date(d.expected_updated_at).getTime();
        if (Number.isFinite(dbMs) && Number.isFinite(expMs) && dbMs !== expMs) {
          const who = locked.rows[0].updated_by_name || "其他用户";
          const timeStr = new Date(locked.rows[0].updated_at).toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            timeZone: "Asia/Shanghai",
          });
          throw Object.assign(
            new Error(
              `该题刚刚已被 ${who}（${timeStr}）修改，为避免覆盖对方内容，请先刷新查看最新版本。`
            ),
            {
              status: 409,
              conflict: {
                updated_by_name: who,
                updated_at: locked.rows[0].updated_at,
              },
            }
          );
        }
      }

      let nextLegacyKeywords = existing.legacy_keywords || "";
      if (subjectChanged) {
        finalShortCode = await generateShortCode(client, d.subject_id);
        const oldTag = `原编号:${existing.short_code}`;
        const curKw = nextLegacyKeywords.trim();
        if (!curKw.includes(existing.short_code)) {
          nextLegacyKeywords = curKw ? `${curKw} | ${oldTag}` : oldTag;
        }
      }

      const resolveDisputeOnApprove =
        canAdjudicate && d.review_status === "approved" && nextStatus === "approved";
      const shouldResolveDispute = resolveDisputeOnApprove || transitioningToRevision;
      const thresholds = shouldResolveDispute ? await getAnalyticsThresholds(client) : null;

      if (shouldResolveDispute) {
        await client.query(
          `UPDATE question_reviews
           SET is_dispute_resolved = true
           WHERE question_id = $1 AND vote = 'bad'`,
          [qId]
        );
      }

      const updRes = await client.query<{ updated_at: string }>(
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
             content_version = $15,
             short_code = $21,
             legacy_keywords = $22,
             revision_comment = CASE
               WHEN $23::boolean THEN $24
               WHEN $18::boolean THEN ''
               ELSE revision_comment
             END,
             has_unresolved_dispute = CASE WHEN $18::boolean THEN false ELSE has_unresolved_dispute END,
             quality_summary = CASE
               WHEN $18::boolean THEN (
                 CASE
                   WHEN good_count >= $19
                        AND (good_count + neutral_count + bad_count) > 0
                        AND (good_count * 100.0 / (good_count + neutral_count + bad_count)) >= $20
                   THEN 'good'
                   ELSE 'neutral'
                 END
               )
               ELSE quality_summary
             END,
             updated_at = now(),
             updated_by = $16
         WHERE id = $17
         RETURNING updated_at`,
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
          nextContentVersion,
          auth.user.id,
          qId,
          shouldResolveDispute,
          thresholds?.quality_good_min_votes ?? 2,
          thresholds?.quality_good_min_ratio_pct ?? 60,
          finalShortCode,
          nextLegacyKeywords,
          transitioningToRevision,
          revisionComment,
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

      const editSummary = `编辑题目 ${finalShortCode}${
        subjectChanged ? `（产品变更，短编号由 ${existing.short_code} 更新为 ${finalShortCode}）` : ""
      }${substantiveChanged ? `（内容版本 v${nextContentVersion}）` : ""}${
        d.force_overwrite ? "（确认覆盖保存）" : ""
      }${
        resolveDisputeOnApprove ? "；保存并审核通过" : ""
      }${autoRevertedToPending ? "；作者修改已审核题，自动退回待审核" : ""}`;
      nextUpdatedAt = updRes.rows[0]?.updated_at || new Date().toISOString();
      await client.query(
        `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
         VALUES ($1, $2, 'edit', $3)`,
        [qId, auth.user.id, editSummary]
      );
    });

    return NextResponse.json({
      ok: true,
      short_code: finalShortCode,
      short_code_changed: subjectChanged,
      review_status: nextStatus,
      content_version: nextContentVersion,
      auto_reverted_to_pending: autoRevertedToPending,
      updated_at: nextUpdatedAt,
    });
  } catch (err) {
    const e = err as Error & { status?: number; conflict?: Record<string, unknown> };
    if (e.status) {
      return NextResponse.json(
        { error: e.message, ...(e.conflict ? { conflict: e.conflict } : {}) },
        { status: e.status }
      );
    }
    console.error("Update question error:", err);
    return NextResponse.json({ error: "保存题目失败" }, { status: 500 });
  }
}
