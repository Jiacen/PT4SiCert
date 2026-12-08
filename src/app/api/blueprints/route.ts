import { NextRequest, NextResponse } from "next/server";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission, requireApiUser } from "@/lib/auth";
import { hasAnyPermission } from "@/lib/permissions";
import {
  blueprintPayloadSchema,
  countsToPct100,
  normalizeBlueprintPayload,
} from "@/lib/blueprint-schema";

export async function GET() {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasAnyPermission(auth.user, ["paper:manage", "paper:export", "analytics:manage"])) {
    return NextResponse.json({ error: "无权查看组卷蓝图" }, { status: 403 });
  }

  const [bpRes, rulesRes, stockRes] = await Promise.all([
    query<{
      id: string;
      code: string;
      name: string;
      description: string;
      total_questions: number;
      target_single: number;
      target_multiple: number;
      target_blank: number;
      target_easy: number;
      target_medium: number;
      target_hard: number;
      score_single: string;
      score_multiple: string;
      score_blank: string;
      pass_score: string;
      prefer_good_quality: boolean;
      avoid_recent_papers: number;
      export_as_indefinite: boolean;
      kaas_easy_mode: boolean;
      is_preset: boolean;
      is_active: boolean;
      is_archived: boolean;
      tags: string[];
      updated_at: string;
    }>(
      `SELECT id, code, name, description, total_questions,
              target_single, target_multiple, target_blank,
              target_easy, target_medium, target_hard,
              score_single, score_multiple, score_blank, pass_score,
              prefer_good_quality, avoid_recent_papers, export_as_indefinite, kaas_easy_mode,
              is_preset, is_active, is_archived, tags, updated_at
       FROM exam_blueprints
       WHERE is_active = true
       ORDER BY is_archived ASC, is_preset DESC, id ASC`
    ),
    query<{
      id: string;
      blueprint_id: string;
      sort_order: number;
      display_label: string;
      subject_id: string;
      subject_name: string;
      topic_ids: string[];
      single_count: number;
      multiple_count: number;
      blank_count: number;
      easy_count: number;
      medium_count: number;
      hard_count: number;
      balance_across_topics: boolean;
    }>(
      `SELECT r.*, s.name AS subject_name
       FROM exam_blueprint_rules r
       JOIN subjects s ON s.id = r.subject_id
       ORDER BY r.blueprint_id ASC, r.sort_order ASC`
    ),
    query<{
      subject_id: string;
      topic_id: string;
      question_type: "single" | "multiple" | "blank";
      difficulty: "easy" | "medium" | "hard";
      cnt: string;
    }>(
      `SELECT subject_id, topic_id, question_type, difficulty, count(*)::text AS cnt
       FROM questions
       WHERE review_status = 'approved'
       GROUP BY subject_id, topic_id, question_type, difficulty`
    ),
  ]);

  const stock = stockRes.rows.map((s) => ({
    subject_id: Number(s.subject_id),
    topic_id: Number(s.topic_id),
    question_type: s.question_type,
    difficulty: s.difficulty,
    cnt: Number(s.cnt),
  }));

  const blueprints = bpRes.rows.map((bp) => {
    const bpId = Number(bp.id);
    const bpRawRules = rulesRes.rows.filter((r) => Number(r.blueprint_id) === bpId);
    const rowNeeds = bpRawRules.map((r) => r.single_count + r.multiple_count + r.blank_count);
    const rowPcts = countsToPct100(rowNeeds);
    const [easyPct, mediumPct, hardPct] = countsToPct100([
      bp.target_easy,
      bp.target_medium,
      bp.target_hard,
    ]);

    const rotationFactor = Math.max(1, (bp.avoid_recent_papers || 0) + 1);
    const allowSingle = bp.target_single > 0;
    const allowMultiple = bp.target_multiple > 0;
    const allowBlank = bp.target_blank > 0;

    // 整卷跨规则去重后的可用题型库存（仅统计本模板启用的题型，按 subject_id:topic_id 聚合去重）
    const matchedTopicKeys = new Set<string>();
    const rules = bpRawRules.map((r, idx) => {
      const sid = Number(r.subject_id);
      const tids = (r.topic_ids || []).map(Number);
      const tSet = new Set(tids);
      let availTotal = 0,
        availSingle = 0,
        availMultiple = 0,
        availBlank = 0;
      for (const st of stock) {
        if (st.subject_id !== sid) continue;
        if (tSet.size > 0 && !tSet.has(st.topic_id)) continue;
        matchedTopicKeys.add(`${st.subject_id}:${st.topic_id}`);
        if (st.question_type === "single" && allowSingle) {
          availSingle += st.cnt;
          availTotal += st.cnt;
        } else if (st.question_type === "multiple" && allowMultiple) {
          availMultiple += st.cnt;
          availTotal += st.cnt;
        } else if (st.question_type === "blank" && allowBlank) {
          availBlank += st.cnt;
          availTotal += st.cnt;
        }
      }
      const need = rowNeeds[idx];
      const avoidTarget = need * rotationFactor;
      const stockStatus: "ample" | "partial" | "short" =
        availTotal < need ? "short" : availTotal < avoidTarget ? "partial" : "ample";
      return {
        id: Number(r.id),
        sort_order: r.sort_order,
        display_label: r.display_label,
        subject_id: sid,
        subject_name: r.subject_name,
        topic_ids: tids,
        need,
        avoid_target: avoidTarget,
        weight_pct: rowPcts[idx] ?? 0,
        single_count: r.single_count,
        multiple_count: r.multiple_count,
        blank_count: r.blank_count,
        easy_count: r.easy_count,
        medium_count: r.medium_count,
        hard_count: r.hard_count,
        balance_across_topics: r.balance_across_topics,
        available: {
          total: availTotal,
          single: availSingle,
          multiple: availMultiple,
          blank: availBlank,
        },
        stock_status: stockStatus,
        sufficient: availTotal >= need,
      };
    });

    let poolSingle = 0,
      poolMultiple = 0,
      poolBlank = 0;
    for (const st of stock) {
      if (!matchedTopicKeys.has(`${st.subject_id}:${st.topic_id}`)) continue;
      if (st.question_type === "single" && allowSingle) poolSingle += st.cnt;
      if (st.question_type === "multiple" && allowMultiple) poolMultiple += st.cnt;
      if (st.question_type === "blank" && allowBlank) poolBlank += st.cnt;
    }

    const canAssembleSingle =
      rules.every((r) => r.sufficient) &&
      poolSingle >= bp.target_single &&
      poolMultiple >= bp.target_multiple &&
      poolBlank >= bp.target_blank;

    const meetsAvoidRotation =
      rules.every((r) => r.stock_status === "ample") &&
      poolSingle >= bp.target_single * rotationFactor &&
      poolMultiple >= bp.target_multiple * rotationFactor &&
      poolBlank >= bp.target_blank * rotationFactor;

    const stockStatus: "ample" | "partial" | "short" = !canAssembleSingle
      ? "short"
      : meetsAvoidRotation
      ? "ample"
      : "partial";

    return {
      ...bp,
      id: bpId,
      score_single: Number(bp.score_single ?? 1),
      score_multiple: Number(bp.score_multiple ?? 2),
      score_blank: Number(bp.score_blank ?? 2),
      pass_score: Number(bp.pass_score ?? 60),
      tags: bp.tags || [],
      is_archived: Boolean(bp.is_archived),
      kaas_easy_mode: Boolean(bp.kaas_easy_mode),
      easy_pct: easyPct,
      medium_pct: mediumPct,
      hard_pct: hardPct,
      rotation_factor: rotationFactor,
      stock_status: stockStatus,
      pool_available: {
        total: poolSingle + poolMultiple + poolBlank,
        single: poolSingle,
        multiple: poolMultiple,
        blank: poolBlank,
      },
      rules,
      all_rules_sufficient: canAssembleSingle,
    };
  });

  return NextResponse.json({ blueprints });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = blueprintPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const norm = normalizeBlueprintPayload(parsed.data);
    if (norm.error || !norm.data) {
      return NextResponse.json({ error: norm.error || "规则换算失败" }, { status: 400 });
    }
    const d = norm.data;

    const id = await withTransaction(async (client) => {
      const bRes = await client.query<{ id: string }>(
        `INSERT INTO exam_blueprints (
           code, name, description, total_questions,
           target_single, target_multiple, target_blank,
           target_easy, target_medium, target_hard,
           score_single, score_multiple, score_blank, pass_score,
           prefer_good_quality, avoid_recent_papers, export_as_indefinite, kaas_easy_mode,
           is_preset, is_active, tags, is_archived, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,false,true,$19::text[],false,$20)
         RETURNING id`,
        [
          d.code,
          d.name,
          d.description,
          d.total_questions,
          d.target_single,
          d.target_multiple,
          d.target_blank,
          d.target_easy,
          d.target_medium,
          d.target_hard,
          d.score_single,
          d.score_multiple,
          d.score_blank,
          d.pass_score,
          d.prefer_good_quality,
          d.avoid_recent_papers,
          d.export_as_indefinite,
          d.kaas_easy_mode,
          d.tags,
          auth.user.id,
        ]
      );
      const bpId = Number(bRes.rows[0].id);

      const vals: unknown[] = [];
      const tuples = d.rules.map((r, idx) => {
        const b = idx * 12;
        vals.push(
          bpId,
          idx + 1,
          r.display_label,
          r.subject_id,
          r.topic_ids,
          r.single_count,
          r.multiple_count,
          r.blank_count,
          r.easy_count,
          r.medium_count,
          r.hard_count,
          r.balance_across_topics
        );
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5}::bigint[],$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11},$${b + 12})`;
      });
      await client.query(
        `INSERT INTO exam_blueprint_rules (
           blueprint_id, sort_order, display_label, subject_id, topic_ids,
           single_count, multiple_count, blank_count,
           easy_count, medium_count, hard_count, balance_across_topics
         ) VALUES ${tuples.join(",")}`,
        vals
      );

      return bpId;
    });

    return NextResponse.json({ id }, { status: 201 });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === "23505") {
      return NextResponse.json({ error: "蓝图代号已存在" }, { status: 409 });
    }
    console.error("Create blueprint error:", err);
    return NextResponse.json({ error: "创建蓝图失败" }, { status: 500 });
  }
}
