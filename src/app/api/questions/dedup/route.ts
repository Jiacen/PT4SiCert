import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasAnyPermission } from "@/lib/permissions";
import { normalizeStem } from "@/lib/normalize";
import { findBlockedMatches } from "@/lib/blocked-check";
import { runSemanticDedupJudge } from "@/lib/ai";

const dedupSchema = z.object({
  stem: z.string().trim().min(2, "题干过短，至少 2 个字符"),
  subject_id: z.number().int().positive().nullable().optional(),
  topic_id: z.number().int().positive().nullable().optional(),
  options_summary: z.string().optional().default(""),
  exclude_question_id: z.number().int().positive().optional(),
  use_ai: z.boolean().optional().default(true),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasAnyPermission(auth.user, ["question:create_own", "question:edit_any", "question:import"])) {
    return NextResponse.json({ error: "当前角色无权使用题库查重接口" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const parsed = dedupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const norm = normalizeStem(d.stem);
    if (norm.length < 2) {
      return NextResponse.json({
        ai_used: false,
        ai_model: null,
        fallback_reason: null,
        candidates: [],
        blocked_hits: [],
      });
    }

    // Level 1: pg_trgm 词法召回 Top 15（同产品/同考点优先，再兜底全库）
    const params: unknown[] = [norm];
    let excludeClause = "";
    if (d.exclude_question_id) {
      params.push(d.exclude_question_id);
      excludeClause = `AND q.id <> $${params.length}`;
    }

    let subjectBoost = "0";
    if (d.subject_id) {
      params.push(d.subject_id);
      subjectBoost = `CASE WHEN q.subject_id = $${params.length} THEN 0.08 ELSE 0 END`;
    }

    let topicBoost = "0";
    if (d.topic_id) {
      params.push(d.topic_id);
      topicBoost = `CASE WHEN q.topic_id = $${params.length} THEN 0.04 ELSE 0 END`;
    }

    const res = await query<{
      id: string;
      short_code: string;
      subject_id: string;
      subject_name: string;
      topic_id: string;
      topic_name: string;
      question_type: string;
      difficulty: string;
      review_status: string;
      stem: string;
      mutex_group_id: string | null;
      mutex_group_name: string | null;
      lexical_score: number;
      options_summary: string;
    }>(
      `SELECT q.id, q.short_code, q.subject_id, s.name AS subject_name,
              q.topic_id, t.name AS topic_name, q.question_type, q.difficulty,
              q.review_status, q.stem, q.mutex_group_id, mg.name AS mutex_group_name,
              similarity(q.normalized_stem, $1)::float8 AS lexical_score,
              COALESCE((
                SELECT string_agg(o.option_label || ':' || left(o.option_text, 30), ' / ' ORDER BY o.sort_order)
                FROM question_options o WHERE o.question_id = q.id
              ), '') AS options_summary
       FROM questions q
       JOIN subjects s ON s.id = q.subject_id
       JOIN topics t ON t.id = q.topic_id
       LEFT JOIN mutex_groups mg ON mg.id = q.mutex_group_id
       WHERE q.review_status <> 'retired'
         ${excludeClause}
         AND (
           q.normalized_stem = $1
           OR similarity(q.normalized_stem, $1) >= 0.16
         )
       ORDER BY (similarity(q.normalized_stem, $1) + ${subjectBoost} + ${topicBoost}) DESC
       LIMIT 15`,
      params
    );

    const rows = res.rows.map((r) => ({
      id: Number(r.id),
      short_code: r.short_code,
      subject_id: Number(r.subject_id),
      subject_name: r.subject_name,
      topic_id: Number(r.topic_id),
      topic_name: r.topic_name,
      question_type: r.question_type,
      difficulty: r.difficulty,
      review_status: r.review_status,
      stem: r.stem,
      mutex_group_id: r.mutex_group_id ? Number(r.mutex_group_id) : null,
      mutex_group_name: r.mutex_group_name,
      lexical_score: Number(r.lexical_score.toFixed(4)),
      options_summary: r.options_summary,
    }));

    const blockedHits = await findBlockedMatches(norm, {
      minSimilarity: 0.65,
      excludeQuestionId: d.exclude_question_id,
    });

    if (rows.length === 0 || !d.use_ai) {
      return NextResponse.json({
        ai_used: false,
        ai_model: null,
        fallback_reason: d.use_ai ? null : "已选择纯词法查重",
        candidates: rows.map((r) => ({
          ...r,
          ai_verdict: null as "duplicate" | "variant" | "distinct" | null,
          ai_reason: "",
        })),
        blocked_hits: blockedHits,
      });
    }

    // Level 2: AI 语义判官（失败或未配置自动降级纯词法）
    const aiOut = await runSemanticDedupJudge(
      d.stem,
      d.options_summary,
      rows.map((r) => ({
        id: r.id,
        short_code: r.short_code,
        stem: r.stem,
        options_summary: r.options_summary,
      }))
    );

    const verdictRank = { duplicate: 0, variant: 1, distinct: 2 };
    const enriched = rows
      .map((r) => {
        const j = aiOut.judgments.get(r.id);
        return {
          ...r,
          ai_verdict: j?.verdict ?? null,
          ai_reason: j?.reason ?? "",
        };
      })
      .sort((a, b) => {
        if (aiOut.ai_used) {
          const ra = a.ai_verdict ? verdictRank[a.ai_verdict] : 3;
          const rb = b.ai_verdict ? verdictRank[b.ai_verdict] : 3;
          if (ra !== rb) return ra - rb;
        }
        return b.lexical_score - a.lexical_score;
      });

    return NextResponse.json({
      ai_used: aiOut.ai_used,
      ai_model: aiOut.ai_model,
      fallback_reason: aiOut.fallback_reason,
      candidates: enriched,
      blocked_hits: blockedHits,
    });
  } catch (err) {
    console.error("Dedup error:", err);
    return NextResponse.json({ error: "查重服务异常" }, { status: 500 });
  }
}
