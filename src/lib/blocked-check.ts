import type { PoolClient } from "pg";
import { query } from "@/lib/db";
import {
  isFuzzyBlockedReason,
  parseRetireReason,
  RETIRE_REASON_LABEL,
  type RetireReasonType,
} from "@/lib/retire-reasons";

export interface BlockedMatch {
  source: "retired" | "blacklist";
  match_type: "exact" | "fuzzy";
  should_hard_block: boolean;
  short_code: string;
  stem_preview: string;
  reason_type: RetireReasonType;
  reason_display: string;
  similarity: number;
  message: string;
}

export const FUZZY_HARD_BLOCK_SIMILARITY = 0.8;

export async function findBlockedMatches(
  norm: string,
  opts?: {
    client?: PoolClient;
    minSimilarity?: number;
    excludeQuestionId?: number;
  }
): Promise<BlockedMatch[]> {
  if (!norm) return [];
  const allowFuzzy = norm.length >= 4;
  const minSim = opts?.minSimilarity ?? FUZZY_HARD_BLOCK_SIMILARITY;
  const run = async <T extends Record<string, unknown>>(sql: string, params: unknown[]) => {
    if (opts?.client) {
      return opts.client.query<T>(sql, params);
    }
    return query<T>(sql, params);
  };

  const retiredParams: unknown[] = allowFuzzy ? [norm, minSim] : [norm];
  let excludeClause = "";
  if (opts?.excludeQuestionId) {
    retiredParams.push(opts.excludeQuestionId);
    excludeClause = `AND id <> $${retiredParams.length}`;
  }
  const retiredMatchClause = allowFuzzy
    ? `(normalized_stem = $1 OR (normalized_stem % $1 AND similarity(normalized_stem, $1) >= $2))`
    : `normalized_stem = $1`;
  const blkMatchClause = allowFuzzy
    ? `(normalized_stem = $1 OR (normalized_stem % $1 AND similarity(normalized_stem, $1) >= $2))`
    : `normalized_stem = $1`;

  const [retRes, blkRes] = await Promise.all([
    run<{
      short_code: string;
      stem: string;
      revision_comment: string;
      normalized_stem: string;
      sim: number;
    }>(
      `SELECT short_code, stem, revision_comment, normalized_stem,
              similarity(normalized_stem, $1)::float8 AS sim
       FROM questions
       WHERE review_status = 'retired'
         ${excludeClause}
         AND ${retiredMatchClause}
       ORDER BY (normalized_stem = $1) DESC, sim DESC`,
      retiredParams
    ),
    run<{
      original_short_code: string;
      stem_preview: string;
      reason_type: RetireReasonType;
      reason_text: string;
      normalized_stem: string;
      sim: number;
    }>(
      `SELECT original_short_code, stem_preview, reason_type, reason_text, normalized_stem,
              similarity(normalized_stem, $1)::float8 AS sim
       FROM blocked_question_stems
       WHERE ${blkMatchClause}
       ORDER BY (normalized_stem = $1) DESC,
                (reason_type IN ('out_of_scope', 'outdated', 'defective')) DESC,
                sim DESC`,
      allowFuzzy ? [norm, minSim] : [norm]
    ),
  ]);

  const matches: BlockedMatch[] = [];

  for (const r of retRes.rows) {
    const exact = r.normalized_stem === norm;
    const parsed = parseRetireReason(r.revision_comment);
    const reasonDisplay = parsed.display || RETIRE_REASON_LABEL[parsed.reason_type];
    const sim = exact ? 1 : Number(r.sim);
    const shouldHardBlock =
      exact || (sim >= FUZZY_HARD_BLOCK_SIMILARITY && isFuzzyBlockedReason(parsed.reason_type));
    const pct = Math.round(sim * 100);
    const message = exact
      ? `命中已停用题目 ${r.short_code}（原因：${reasonDisplay}），已拦截不入库`
      : `与已停用题目 ${r.short_code} 高度相似（${pct}%，原因：${reasonDisplay}），已拦截不入库`;
    matches.push({
      source: "retired",
      match_type: exact ? "exact" : "fuzzy",
      should_hard_block: shouldHardBlock,
      short_code: r.short_code,
      stem_preview: r.stem.slice(0, 100),
      reason_type: parsed.reason_type,
      reason_display: reasonDisplay,
      similarity: Number(sim.toFixed(3)),
      message,
    });
  }

  for (const b of blkRes.rows) {
    const exact = b.normalized_stem === norm;
    const parsed = parseRetireReason(b.reason_text);
    const rType: RetireReasonType = b.reason_type || parsed.reason_type;
    const reasonDisplay =
      parsed.display || b.reason_text || RETIRE_REASON_LABEL[rType] || "已淘汰题目";
    const sim = exact ? 1 : Number(b.sim);
    const shouldHardBlock =
      exact || (sim >= FUZZY_HARD_BLOCK_SIMILARITY && isFuzzyBlockedReason(rType));
    const pct = Math.round(sim * 100);
    const codePart = b.original_short_code ? `原 ${b.original_short_code}，` : "";
    const message = exact
      ? `命中历史淘汰黑名单（${codePart}原因：${reasonDisplay}），已拦截不入库`
      : `与历史淘汰黑名单高度相似（${pct}%，${codePart}原因：${reasonDisplay}），已拦截不入库`;
    matches.push({
      source: "blacklist",
      match_type: exact ? "exact" : "fuzzy",
      should_hard_block: shouldHardBlock,
      short_code: b.original_short_code || "已删历史题",
      stem_preview: b.stem_preview.slice(0, 100),
      reason_type: rType,
      reason_display: reasonDisplay,
      similarity: Number(sim.toFixed(3)),
      message,
    });
  }

  matches.sort((a, b) => {
    if (a.should_hard_block !== b.should_hard_block) return a.should_hard_block ? -1 : 1;
    return b.similarity - a.similarity;
  });
  return matches.slice(0, 5);
}
