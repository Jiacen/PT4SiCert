import type { PoolClient } from "pg";
import { query } from "@/lib/db";

/**
 * 同卷相似/变式题自动避撞规则（默认开启，缺题时组卷人可在弹窗取消勾选放行）。
 *
 * 设计目标：
 * - 不要求老师理解或手工维护「互斥变式组」，程序自动识别同卷容易撞车的变式题；
 * - 严格避免误杀「仅句式相似但考点与选项完全无关」的题目（如“启停控制 vs 制动单元”、看图填空题）。
 *
 * 任意两道题满足以下 3 条规则之一（或同属一个手工互斥组 mutex_group_id），
 * 即被判定为「同卷相似/变式题」，默认不安排在同一张试卷内：
 *
 * 1. 规则 1（题干高相似 + 选项有交集 / 含无配图填空跨题型孪生）：
 *    - 标准化题干 pg_trgm 相似度 >= 0.75，且选项合并文本相似度 >= 0.25；
 *    - 若至少一题为填空题（无选项）且两题均无题干配图（覆盖「填空↔填空」与「填空↔单/多选」跨题型改写），仅需题干相似度 >= 0.75。
 * 2. 规则 2（选项极高重合）：
 *    - 两题选项标准化合并文本均 >= 16 字符（避免短数字选项误杀），且选项相似度 >= 0.85。
 * 3. 规则 3（题干 + 选项双中度重合）：
 *    - 两题选项标准化合并文本均 >= 16 字符，且题干相似度 >= 0.40 同时选项相似度 >= 0.55；
 *    - 精准兜住「仅改动量程/参数/型号的同模板变式题」（如 0-20mA 与 4-20mA 额定范围）。
 */
export const PAPER_AUTO_AVOID_RULES = {
  /** 规则 1：题干高相似阈值 */
  STEM_HIGH_MIN: 0.75,
  /** 规则 1：题干高相似时，选择题要求选项至少具备此最低相似度，杜绝纯句式误杀 */
  STEM_HIGH_OPT_MIN: 0.25,
  /** 规则 2：选项极高重合阈值 */
  OPT_HIGH_MIN: 0.85,
  /** 规则 3：复合规则的题干中度相似阈值 */
  COMBO_STEM_MIN: 0.4,
  /** 规则 3：复合规则的选项中度相似阈值 */
  COMBO_OPT_MIN: 0.55,
  /** 启用选项相似度规则时，两题选项合并文本的最小有效字符数 */
  OPT_MIN_LENGTH: 16,
} as const;

export type AutoAvoidRuleCode = "manual_mutex" | "stem_high" | "opt_high" | "stem_opt_combo";

export interface SimilarPairHit {
  rule: AutoAvoidRuleCode;
  stem_sim: number;
  opt_sim: number;
  reason: string;
}

function classifyPair(
  stemSim: number,
  optSim: number,
  minOptLen: number,
  hasPlainBlank: boolean,
  bothPlainBlank: boolean,
  sameManualMutex: boolean
): SimilarPairHit | null {
  if (sameManualMutex) {
    return {
      rule: "manual_mutex",
      stem_sim: stemSim,
      opt_sim: optSim,
      reason: "同属手工互斥变式组",
    };
  }
  const R = PAPER_AUTO_AVOID_RULES;
  const stemPct = Math.round(stemSim * 100);
  const optPct = Math.round(optSim * 100);

  if (stemSim >= R.STEM_HIGH_MIN && (hasPlainBlank || optSim >= R.STEM_HIGH_OPT_MIN)) {
    return {
      rule: "stem_high",
      stem_sim: stemSim,
      opt_sim: optSim,
      reason: bothPlainBlank
        ? `题干高度相似（${stemPct}%）`
        : hasPlainBlank
          ? `跨题型题干高度相似（${stemPct}%）`
          : `题干高相似（${stemPct}%）且选项重合（${optPct}%）`,
    };
  }
  if (minOptLen >= R.OPT_MIN_LENGTH && optSim >= R.OPT_HIGH_MIN) {
    return {
      rule: "opt_high",
      stem_sim: stemSim,
      opt_sim: optSim,
      reason: `选项高度重合（${optPct}%）`,
    };
  }
  if (
    minOptLen >= R.OPT_MIN_LENGTH &&
    stemSim >= R.COMBO_STEM_MIN &&
    optSim >= R.COMBO_OPT_MIN
  ) {
    return {
      rule: "stem_opt_combo",
      stem_sim: stemSim,
      opt_sim: optSim,
      reason: `题干（${stemPct}%）与选项（${optPct}%）同时相似`,
    };
  }
  return null;
}

/**
 * 针对候选池内的全部题目，一次性计算出所有触发「同卷自动避撞规则」的双向冲突邻接表。
 * 返回 Map<questionId, Map<otherQuestionId, SimilarPairHit>>。
 */
export async function loadAutoAvoidConflictMap(
  questionIds: number[],
  client?: PoolClient
): Promise<{
  conflictMap: Map<number, Map<number, SimilarPairHit>>;
  pairCount: number;
}> {
  const conflictMap = new Map<number, Map<number, SimilarPairHit>>();
  if (questionIds.length < 2) return { conflictMap, pairCount: 0 };

  const R = PAPER_AUTO_AVOID_RULES;
  const sql = `
    WITH q AS (
      SELECT q.id,
             q.question_type,
             q.stem_media_ids,
             q.normalized_stem,
             q.mutex_group_id,
             coalesce(
               (SELECT lower(regexp_replace(
                         string_agg(o.option_text, ' ' ORDER BY o.option_text),
                         '[^a-zA-Z0-9\\u4e00-\\u9fa5]+', '', 'g'
                       ))
                FROM question_options o
                WHERE o.question_id = q.id),
               ''
             ) AS opt_sig
      FROM questions q
      WHERE q.id = ANY($1::bigint[])
    )
    SELECT a.id::text AS id_a,
           b.id::text AS id_b,
           similarity(a.normalized_stem, b.normalized_stem)::float8 AS stem_sim,
           similarity(a.opt_sig, b.opt_sig)::float8 AS opt_sim,
           least(length(a.opt_sig), length(b.opt_sig))::int AS min_opt_len,
           ((a.question_type = 'blank' OR b.question_type = 'blank')
            AND cardinality(a.stem_media_ids) = 0 AND cardinality(b.stem_media_ids) = 0) AS has_plain_blank,
           (a.question_type = 'blank' AND b.question_type = 'blank'
            AND cardinality(a.stem_media_ids) = 0 AND cardinality(b.stem_media_ids) = 0) AS both_plain_blank,
           (a.mutex_group_id IS NOT NULL AND a.mutex_group_id = b.mutex_group_id) AS same_mutex
    FROM q a
    JOIN q b ON a.id < b.id
    WHERE (a.mutex_group_id IS NOT NULL AND a.mutex_group_id = b.mutex_group_id)
       OR (
         similarity(a.normalized_stem, b.normalized_stem) >= $2
         AND (
           ((a.question_type = 'blank' OR b.question_type = 'blank')
            AND cardinality(a.stem_media_ids) = 0 AND cardinality(b.stem_media_ids) = 0)
           OR similarity(a.opt_sig, b.opt_sig) >= $3
         )
       )
       OR (
         length(a.opt_sig) >= $7 AND length(b.opt_sig) >= $7
         AND similarity(a.opt_sig, b.opt_sig) >= $4
       )
       OR (
         length(a.opt_sig) >= $7 AND length(b.opt_sig) >= $7
         AND similarity(a.normalized_stem, b.normalized_stem) >= $5
         AND similarity(a.opt_sig, b.opt_sig) >= $6
       )
  `;
  const params = [
    questionIds,
    R.STEM_HIGH_MIN,
    R.STEM_HIGH_OPT_MIN,
    R.OPT_HIGH_MIN,
    R.COMBO_STEM_MIN,
    R.COMBO_OPT_MIN,
    R.OPT_MIN_LENGTH,
  ];

  const res = client
    ? await client.query<{
        id_a: string;
        id_b: string;
        stem_sim: number;
        opt_sim: number;
        min_opt_len: number;
        has_plain_blank: boolean;
        both_plain_blank: boolean;
        same_mutex: boolean;
      }>(sql, params)
    : await query<{
        id_a: string;
        id_b: string;
        stem_sim: number;
        opt_sim: number;
        min_opt_len: number;
        has_plain_blank: boolean;
        both_plain_blank: boolean;
        same_mutex: boolean;
      }>(sql, params);

  let pairCount = 0;
  for (const row of res.rows) {
    const a = Number(row.id_a);
    const b = Number(row.id_b);
    const hit = classifyPair(
      Number(row.stem_sim),
      Number(row.opt_sim),
      Number(row.min_opt_len),
      Boolean(row.has_plain_blank),
      Boolean(row.both_plain_blank),
      Boolean(row.same_mutex)
    );
    if (!hit) continue;
    pairCount++;
    if (!conflictMap.has(a)) conflictMap.set(a, new Map());
    if (!conflictMap.has(b)) conflictMap.set(b, new Map());
    conflictMap.get(a)!.set(b, hit);
    conflictMap.get(b)!.set(a, hit);
  }

  return { conflictMap, pairCount };
}

/**
 * 针对「单题换题」候选列表，检测每道候选是否与试卷中「其余在卷题目」触发相似撞题规则。
 * 返回 Map<candidateQuestionId, { seq_no, short_code, reason }>。
 */
export async function findSwapSimilarConflicts(
  candidateIds: number[],
  otherPaperItems: Array<{ question_id: number; seq_no: number; short_code: string }>
): Promise<Map<number, { seq_no: number; short_code: string; reason: string }>> {
  const result = new Map<number, { seq_no: number; short_code: string; reason: string }>();
  if (candidateIds.length === 0 || otherPaperItems.length === 0) return result;

  const otherByQId = new Map(otherPaperItems.map((x) => [x.question_id, x]));
  const allIds = Array.from(new Set([...candidateIds, ...otherPaperItems.map((x) => x.question_id)]));
  const { conflictMap } = await loadAutoAvoidConflictMap(allIds);

  for (const cid of candidateIds) {
    const neighbors = conflictMap.get(cid);
    if (!neighbors) continue;
    for (const [otherId, hit] of neighbors.entries()) {
      const paperMeta = otherByQId.get(otherId);
      if (paperMeta) {
        result.set(cid, {
          seq_no: paperMeta.seq_no,
          short_code: paperMeta.short_code,
          reason: hit.reason,
        });
        break;
      }
    }
  }
  return result;
}
