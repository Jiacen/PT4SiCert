import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission, requireApiUser } from "@/lib/auth";
import { hasAnyPermission } from "@/lib/permissions";
import { calcTotalPaperScore } from "@/lib/scoring";
import { loadAutoAvoidConflictMap } from "@/lib/paper-similarity";

export async function GET() {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasAnyPermission(auth.user, ["paper:manage", "paper:export"])) {
    return NextResponse.json({ error: "无权查看试卷列表" }, { status: 403 });
  }

  const res = await query<{
    id: string;
    paper_code: string;
    title: string;
    blueprint_id: string | null;
    blueprint_code: string | null;
    export_as_indefinite: boolean;
    status: string;
    creator_name: string;
    question_count: string;
    pilot_total: string;
    pilot_done: string;
    locked_at: string | null;
    exported_at: string | null;
    created_at: string;
  }>(
    `SELECT p.id, p.paper_code, p.title, p.blueprint_id, b.code AS blueprint_code,
            p.export_as_indefinite, p.status, u.display_name AS creator_name,
            (SELECT count(*) FROM exam_paper_items i WHERE i.paper_id = p.id)::text AS question_count,
            (SELECT count(*) FROM paper_pilot_runs pr WHERE pr.paper_id = p.id)::text AS pilot_total,
            (SELECT count(*) FROM paper_pilot_runs pr WHERE pr.paper_id = p.id AND pr.status = 'completed')::text AS pilot_done,
            p.locked_at, p.exported_at, p.created_at
     FROM exam_papers p
     JOIN users u ON u.id = p.created_by
     LEFT JOIN exam_blueprints b ON b.id = p.blueprint_id
     ORDER BY p.id DESC
     LIMIT 100`
  );

  return NextResponse.json({
    papers: res.rows.map((r) => ({
      ...r,
      id: Number(r.id),
      blueprint_id: r.blueprint_id ? Number(r.blueprint_id) : null,
      question_count: Number(r.question_count),
      pilot_total: Number(r.pilot_total),
      pilot_done: Number(r.pilot_done),
    })),
  });
}

const generateSchema = z.object({
  blueprint_id: z.number().int().positive(),
  title: z.string().trim().min(2, "请输入试卷标题").max(160),
  avoid_paper_ids: z.array(z.number().int().positive()).optional().default([]),
  export_as_indefinite: z.boolean().optional(),
  avoid_similar_in_paper: z.boolean().optional().default(true),
});

interface PoolQuestion {
  id: number;
  subject_id: number;
  topic_id: number;
  question_type: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  quality_summary: "good" | "neutral" | "bad";
  exposure_count: number;
  mutex_group_id: number | null;
}

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = generateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const d = parsed.data;

    const result = await withTransaction(async (client) => {
      const bpRes = await client.query<{
        id: string;
        code: string;
        name: string;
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
      }>(
        `SELECT id, code, name, target_single, target_multiple, target_blank,
                target_easy, target_medium, target_hard,
                score_single, score_multiple, score_blank, pass_score,
                prefer_good_quality, avoid_recent_papers, export_as_indefinite
         FROM exam_blueprints
         WHERE id = $1 AND is_active = true`,
        [d.blueprint_id]
      );
      if (bpRes.rows.length === 0) {
        throw Object.assign(new Error("蓝图不存在或已停用"), { status: 404 });
      }
      const bp = bpRes.rows[0];

      const rulesRes = await client.query<{
        id: string;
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
         WHERE r.blueprint_id = $1
         ORDER BY r.sort_order ASC`,
        [d.blueprint_id]
      );
      if (rulesRes.rows.length === 0) {
        throw Object.assign(new Error("该蓝图尚无任何抽题规则行"), { status: 400 });
      }

      // 1. Collect avoided question IDs (recent N papers of this blueprint + explicit avoid_paper_ids)
      const avoidPaperIds = new Set<number>(d.avoid_paper_ids);
      if (bp.avoid_recent_papers > 0) {
        const recentRes = await client.query<{ id: string }>(
          `SELECT id FROM exam_papers
           WHERE blueprint_id = $1 AND status <> 'archived'
           ORDER BY id DESC
           LIMIT $2`,
          [d.blueprint_id, bp.avoid_recent_papers]
        );
        for (const r of recentRes.rows) avoidPaperIds.add(Number(r.id));
      }

      const avoidedQIds = new Set<number>();
      if (avoidPaperIds.size > 0) {
        const usedRes = await client.query<{ question_id: string }>(
          `SELECT DISTINCT question_id FROM exam_paper_items WHERE paper_id = ANY($1::bigint[])`,
          [Array.from(avoidPaperIds)]
        );
        for (const r of usedRes.rows) avoidedQIds.add(Number(r.question_id));
      }

      // 2. Load approved candidate pool for involved subjects
      const subjectIds = Array.from(new Set(rulesRes.rows.map((r) => Number(r.subject_id))));
      const poolRes = await client.query<{
        id: string;
        subject_id: string;
        topic_id: string;
        question_type: "single" | "multiple" | "blank";
        difficulty: "easy" | "medium" | "hard";
        quality_summary: "good" | "neutral" | "bad";
        exposure_count: number;
        mutex_group_id: string | null;
      }>(
        `SELECT id, subject_id, topic_id, question_type, difficulty,
                quality_summary, exposure_count, mutex_group_id
         FROM questions
         WHERE review_status = 'approved'
           AND subject_id = ANY($1::bigint[])`,
        [subjectIds]
      );

      const allPool: PoolQuestion[] = poolRes.rows.map((r) => ({
        id: Number(r.id),
        subject_id: Number(r.subject_id),
        topic_id: Number(r.topic_id),
        question_type: r.question_type,
        difficulty: r.difficulty,
        quality_summary: r.quality_summary,
        exposure_count: r.exposure_count,
        mutex_group_id: r.mutex_group_id ? Number(r.mutex_group_id) : null,
      }));

      const usedQIds = new Set<number>();
      const usedMutexGroups = new Set<number>();
      const autoAvoidedQIds = new Set<number>();
      const avoidSimilar = d.avoid_similar_in_paper;
      const { conflictMap } = await loadAutoAvoidConflictMap(
        allPool.map((q) => q.id),
        client
      );
      const picked: Array<{ question: PoolQuestion; ruleIndex: number }> = [];
      const warnings: string[] = [];

      // 3. 整卷级题型与难度自动平衡抽题：
      //    - 每条规则行严格满足该考点总题数 (ruleNeed)
      //    - 整卷题型配额 (target_single/multiple/blank) 在各考点间弹性平衡，避免某单一考点题型偏科导致误报缺题
      //    - 整卷难度配额 (target_easy/medium/hard) 跨考点统筹满足
      const typesOrder: Array<"single" | "multiple" | "blank"> = ["single", "multiple", "blank"];
      const diffsOrder: Array<"hard" | "medium" | "easy"> = ["hard", "medium", "easy"];

      const ruleMeta = rulesRes.rows.map((rule, idx) => {
        const sid = Number(rule.subject_id);
        const tids = (rule.topic_ids || []).map(Number);
        const tSet = new Set(tids);
        const matchingPool = allPool.filter(
          (q) => q.subject_id === sid && (tSet.size === 0 || tSet.has(q.topic_id))
        );
        const availByType: Record<"single" | "multiple" | "blank", number> = {
          single: matchingPool.filter((q) => q.question_type === "single").length,
          multiple: matchingPool.filter((q) => q.question_type === "multiple").length,
          blank: matchingPool.filter((q) => q.question_type === "blank").length,
        };
        const need = rule.single_count + rule.multiple_count + rule.blank_count;
        if (matchingPool.length < need) {
          throw Object.assign(
            new Error(
              `考点「${rule.display_label || rule.subject_name}」已审核库存不足：需抽 ${need} 题，当前仅 ${matchingPool.length} 题`
            ),
            { status: 400 }
          );
        }
        return {
          idx,
          rule,
          sid,
          tSet,
          need,
          availTotal: matchingPool.length,
          availByType,
          plan: {
            single: rule.single_count,
            multiple: rule.multiple_count,
            blank: rule.blank_count,
          },
        };
      });

      // 在各考点之间弹性平衡题型计划，使得每个考点 plan[qt] <= availByType[qt] 且行和/列和严格不变
      let balanceGuard = 200;
      while (balanceGuard-- > 0) {
        let moved = false;
        for (const rm of ruleMeta) {
          for (const qt of typesOrder) {
            while (rm.plan[qt] > rm.availByType[qt]) {
              // 寻找可互换的另一种题型 qt2 与另一个考点 rm2
              let swapped = false;
              for (const qt2 of typesOrder) {
                if (qt2 === qt) continue;
                if (rm.availByType[qt2] <= rm.plan[qt2]) continue;
                const donor = ruleMeta.find(
                  (other) =>
                    other.idx !== rm.idx &&
                    other.plan[qt2] > 0 &&
                    other.availByType[qt] > other.plan[qt]
                );
                if (donor) {
                  rm.plan[qt] -= 1;
                  rm.plan[qt2] += 1;
                  donor.plan[qt2] -= 1;
                  donor.plan[qt] += 1;
                  swapped = true;
                  moved = true;
                  break;
                }
              }
              if (!swapped) break;
            }
          }
        }
        if (!moved) break;
      }

      // 整卷剩余难度目标（跨考点统筹）
      const paperDiffQuota: Record<"easy" | "medium" | "hard", number> = {
        easy: bp.target_easy,
        medium: bp.target_medium,
        hard: bp.target_hard,
      };
      let diffFallbackCount = 0;

      const scoreByType: Record<"single" | "multiple" | "blank", number> = {
        single: Number(bp.score_single ?? 1),
        multiple: Number(bp.score_multiple ?? 2),
        blank: Number(bp.score_blank ?? 2),
      };

      // 按库存最紧缺的考点优先抽题，防止宽泛考点抢走独占考点的稀缺题
      const drawOrder = [...ruleMeta].sort(
        (a, b) => a.availTotal / Math.max(1, a.need) - b.availTotal / Math.max(1, b.need)
      );

      for (const rm of drawOrder) {
        const { rule, sid, tSet, idx: rIdx } = rm;
        const topicPickedCount = new Map<number, number>();

        const scoreQuestion = (q: PoolQuestion): number => {
          let s = q.exposure_count * 3 + Math.random();
          if (avoidedQIds.has(q.id)) s += 1000;
          if (bp.prefer_good_quality && q.quality_summary === "good") s -= 20;
          if (q.quality_summary === "bad") s += 30;
          if (rule.balance_across_topics) {
            s += (topicPickedCount.get(q.topic_id) || 0) * 18;
          }
          return s;
        };

        const eligible = () =>
          allPool.filter(
            (q) =>
              q.subject_id === sid &&
              (tSet.size === 0 || tSet.has(q.topic_id)) &&
              !usedQIds.has(q.id) &&
              (!avoidSimilar ||
                (!autoAvoidedQIds.has(q.id) &&
                  (q.mutex_group_id === null || !usedMutexGroups.has(q.mutex_group_id))))
          );

        for (const qt of typesOrder) {
          let remainingForType = rm.plan[qt];
          while (remainingForType > 0) {
            let candsOfType = eligible().filter((q) => q.question_type === qt);
            if (candsOfType.length === 0) {
              // 若因相似避撞或题型偏斜导致该考点此题型不足，尝试在本考点用其他可用题型兜底并告警
              const fallbackAny = eligible();
              if (fallbackAny.length === 0) {
                const rawUnusedExists = allPool.some(
                  (q) =>
                    q.subject_id === sid &&
                    (tSet.size === 0 || tSet.has(q.topic_id)) &&
                    !usedQIds.has(q.id)
                );
                if (avoidSimilar && rawUnusedExists) {
                  throw Object.assign(
                    new Error(
                      `考点「${rule.display_label || rule.subject_name}」在开启「同卷自动避开相似/变式题」后可用题不足（还差 ${remainingForType} 题）。如需强行组卷，可在弹窗中取消勾选「同卷自动避开相似/变式题」后重试。`
                    ),
                    { status: 400 }
                  );
                }
                throw Object.assign(
                  new Error(
                    `考点「${rule.display_label || rule.subject_name}」库存不足：已审核「${
                      qt === "single" ? "单选题" : qt === "multiple" ? "多选题" : "填空题"
                    }」还差 ${remainingForType} 题`
                  ),
                  { status: 400 }
                );
              }
              // 优先使用同分值题型替补，确保整卷满分保持 100 分
              const sameScoreFallback = fallbackAny.filter(
                (q) => Math.abs(scoreByType[q.question_type] - scoreByType[qt]) < 1e-6
              );
              candsOfType = sameScoreFallback.length > 0 ? sameScoreFallback : fallbackAny;
              warnings.push(
                `考点「${rule.display_label || rule.subject_name}」因题型库存偏斜，部分题目已用同考点其他题型补足`
              );
            }

            const desiredDiffs = diffsOrder.filter((df) => paperDiffQuota[df] > 0);
            let matching = candsOfType.filter((q) => desiredDiffs.includes(q.difficulty));
            if (matching.length === 0) {
              matching = candsOfType;
              diffFallbackCount++;
            }

            matching.sort((a, b) => {
              const qa = paperDiffQuota[a.difficulty];
              const qb = paperDiffQuota[b.difficulty];
              if ((qa > 0) !== (qb > 0)) return qa > 0 ? -1 : 1;
              return scoreQuestion(a) - scoreQuestion(b);
            });

            const chosen = matching[0];
            usedQIds.add(chosen.id);
            if (chosen.mutex_group_id !== null) usedMutexGroups.add(chosen.mutex_group_id);
            const simNeighbors = conflictMap.get(chosen.id);
            if (simNeighbors) {
              for (const nid of simNeighbors.keys()) autoAvoidedQIds.add(nid);
            }
            topicPickedCount.set(chosen.topic_id, (topicPickedCount.get(chosen.topic_id) || 0) + 1);
            if (paperDiffQuota[chosen.difficulty] > 0) {
              paperDiffQuota[chosen.difficulty]--;
            } else {
              const anyRem = diffsOrder.find((df) => paperDiffQuota[df] > 0);
              if (anyRem) paperDiffQuota[anyRem]--;
            }

            picked.push({ question: chosen, ruleIndex: rIdx + 1 });
            remainingForType--;
          }
        }
      }

      if (diffFallbackCount > 0) {
        warnings.push(
          `因题池各难度库存分布限制，有 ${diffFallbackCount} 道题使用了相邻难度替补`
        );
      }

      if (!avoidSimilar) {
        let collisionPairs = 0;
        for (let i = 0; i < picked.length; i++) {
          const nb = conflictMap.get(picked[i].question.id);
          if (!nb) continue;
          for (let j = i + 1; j < picked.length; j++) {
            if (nb.has(picked[j].question.id)) collisionPairs++;
          }
        }
        if (collisionPairs > 0) {
          warnings.push(
            `本次已手动关闭「同卷自动避开相似/变式题」，整卷包含 ${collisionPairs} 对相似/变式题，可使用「单题换题」微调`
          );
        }
      }

      // 4. Sort final paper: single -> multiple -> blank
      const typeRank = { single: 0, multiple: 1, blank: 2 };
      picked.sort((a, b) => {
        const tr = typeRank[a.question.question_type] - typeRank[b.question.question_type];
        if (tr !== 0) return tr;
        return a.ruleIndex - b.ruleIndex;
      });

      // 5. Generate unique paper_code
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const prefix = `P-${today}-`;
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`paper_code_${today}`]);
      const maxRes = await client.query<{ cnt: string }>(
        `SELECT COALESCE(
           MAX(substring(paper_code FROM length($2::text) + 1)::bigint),
           0
         )::text AS cnt
         FROM exam_papers
         WHERE paper_code LIKE $1
           AND substring(paper_code FROM length($2::text) + 1) ~ '^[0-9]+$'`,
        [`${prefix}%`, prefix]
      );
      const seq = Number(maxRes.rows[0].cnt) + 1;
      const paperCode = `${prefix}${String(seq).padStart(3, "0")}`;

      const exportIndef = d.export_as_indefinite ?? bp.export_as_indefinite;
      const snapshot = {
        blueprint_code: bp.code,
        blueprint_name: bp.name,
        avoid_similar_in_paper: avoidSimilar,
        rules: rulesRes.rows.map((r) => ({
          sort_order: r.sort_order,
          display_label: r.display_label,
          subject_id: Number(r.subject_id),
          subject_name: r.subject_name,
          topic_ids: (r.topic_ids || []).map(Number),
          single_count: r.single_count,
          multiple_count: r.multiple_count,
          blank_count: r.blank_count,
          easy_count: r.easy_count,
          medium_count: r.medium_count,
          hard_count: r.hard_count,
        })),
        warnings: Array.from(new Set(warnings)),
      };

      const scoreSingle = Number(bp.score_single ?? 1);
      const scoreMultiple = Number(bp.score_multiple ?? 2);
      const scoreBlank = Number(bp.score_blank ?? 2);
      const passScore = Number(bp.pass_score ?? 60);
      const actualS = picked.filter((p) => p.question.question_type === "single").length;
      const actualM = picked.filter((p) => p.question.question_type === "multiple").length;
      const actualB = picked.filter((p) => p.question.question_type === "blank").length;
      const totalScore = calcTotalPaperScore(actualS, actualM, actualB, scoreSingle, scoreMultiple, scoreBlank);
      if (Math.abs(totalScore - 100) > 1e-6) {
        throw Object.assign(
          new Error(
            `当前题库题型库存不足，替补后卷面满分为 ${totalScore} 分（系统要求卷面满分严格等于 100 分），请补充对应题型题库或调整组卷模板`
          ),
          { status: 400 }
        );
      }

      const pRes = await client.query<{ id: string }>(
        `INSERT INTO exam_papers (
           paper_code, title, blueprint_id, blueprint_snapshot,
           export_as_indefinite, score_single, score_multiple, score_blank, pass_score, total_score,
           status, created_by
         ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, 'draft', $11)
         RETURNING id`,
        [
          paperCode,
          d.title,
          d.blueprint_id,
          JSON.stringify(snapshot),
          exportIndef,
          scoreSingle,
          scoreMultiple,
          scoreBlank,
          passScore,
          totalScore,
          auth.user.id,
        ]
      );
      const paperId = Number(pRes.rows[0].id);

      // Batch insert exam_paper_items
      const vals: unknown[] = [];
      const tuples = picked.map((item, idx) => {
        const b = idx * 4;
        vals.push(paperId, item.question.id, item.ruleIndex, idx + 1);
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4})`;
      });
      await client.query(
        `INSERT INTO exam_paper_items (paper_id, question_id, rule_index, seq_no)
         VALUES ${tuples.join(",")}`,
        vals
      );

      // Update exposure_count & last_used_at
      const pickedIds = picked.map((p) => p.question.id);
      await client.query(
        `UPDATE questions
         SET exposure_count = exposure_count + 1,
             last_used_at = now()
         WHERE id = ANY($1::bigint[])`,
        [pickedIds]
      );

      return {
        id: paperId,
        paper_code: paperCode,
        total: picked.length,
        warnings: snapshot.warnings,
      };
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    const msg = err instanceof Error ? err.message : "智能组卷失败";
    return NextResponse.json({ error: msg }, { status });
  }
}
