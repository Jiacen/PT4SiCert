import { query } from "./db";
import type { PoolClient } from "pg";

export interface AnalyticsThresholds {
  min_sample_size: number; // 最小有效盲做+试做人次（默认 5）
  easy_rate_pct: number; // >= 此得分率建议调为简单（默认 85）
  hard_rate_pct: number; // <= 此得分率建议调为困难（默认 55）
  suspect_error_rate_pct: number; // < 此得分率标红疑似错题/答案有误（默认 30）
  multi_partial_warn_pct: number; // 多选全对<30%且少选>=此比例标黄漏选集中（默认 50）
  quality_good_min_votes: number; // 质量升级「好」所需最少好评数（默认 2）
  quality_good_min_ratio_pct: number; // 质量升级「好」所需最低好评率 %（默认 60）
}

export const DEFAULT_THRESHOLDS: AnalyticsThresholds = {
  min_sample_size: 5,
  easy_rate_pct: 85,
  hard_rate_pct: 55,
  suspect_error_rate_pct: 30,
  multi_partial_warn_pct: 50,
  quality_good_min_votes: 2,
  quality_good_min_ratio_pct: 60,
};

export const THRESHOLDS_SETTING_KEY = "analytics_thresholds";

function clampNum(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizeThresholds(raw: Partial<AnalyticsThresholds> | null | undefined): AnalyticsThresholds {
  const easy = clampNum(raw?.easy_rate_pct, DEFAULT_THRESHOLDS.easy_rate_pct, 50, 99);
  const hard = clampNum(raw?.hard_rate_pct, DEFAULT_THRESHOLDS.hard_rate_pct, 10, easy - 5);
  const suspect = clampNum(raw?.suspect_error_rate_pct, DEFAULT_THRESHOLDS.suspect_error_rate_pct, 5, hard);
  return {
    min_sample_size: clampNum(raw?.min_sample_size, DEFAULT_THRESHOLDS.min_sample_size, 1, 100),
    easy_rate_pct: easy,
    hard_rate_pct: hard,
    suspect_error_rate_pct: suspect,
    multi_partial_warn_pct: clampNum(
      raw?.multi_partial_warn_pct,
      DEFAULT_THRESHOLDS.multi_partial_warn_pct,
      10,
      95
    ),
    quality_good_min_votes: clampNum(
      raw?.quality_good_min_votes,
      DEFAULT_THRESHOLDS.quality_good_min_votes,
      1,
      20
    ),
    quality_good_min_ratio_pct: clampNum(
      raw?.quality_good_min_ratio_pct,
      DEFAULT_THRESHOLDS.quality_good_min_ratio_pct,
      30,
      100
    ),
  };
}

export async function getAnalyticsThresholds(client?: PoolClient): Promise<AnalyticsThresholds> {
  try {
    const exec = client
      ? client.query<{ value_json: Partial<AnalyticsThresholds> }>(
          `SELECT value_json FROM system_settings WHERE key = $1 LIMIT 1`,
          [THRESHOLDS_SETTING_KEY]
        )
      : query<{ value_json: Partial<AnalyticsThresholds> }>(
          `SELECT value_json FROM system_settings WHERE key = $1 LIMIT 1`,
          [THRESHOLDS_SETTING_KEY]
        );
    const res = await exec;
    if (res.rows.length === 0) return { ...DEFAULT_THRESHOLDS };
    return normalizeThresholds(res.rows[0].value_json);
  } catch {
    return { ...DEFAULT_THRESHOLDS };
  }
}

export async function saveAnalyticsThresholds(
  input: Partial<AnalyticsThresholds>,
  userId: number
): Promise<AnalyticsThresholds> {
  const normalized = normalizeThresholds(input);
  await query(
    `INSERT INTO system_settings (key, value_json, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, now())
     ON CONFLICT (key) DO UPDATE
       SET value_json = EXCLUDED.value_json,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()`,
    [THRESHOLDS_SETTING_KEY, JSON.stringify(normalized), userId]
  );
  return normalized;
}

/**
 * 统一质量汇总规则（严守“只能众评投票，不可手改”）：
 * 1. 存在任意 >=1 票未解决差评 -> bad（触发终审分歧队列）
 * 2. 无未解决差评，且 好评 >= min_votes 且 好评率 >= min_ratio_pct -> good
 * 3. 其他情况 -> neutral
 */
export function computeQualitySummary(
  goodCount: number,
  neutralCount: number,
  badCount: number,
  unresolvedBadCount: number,
  thresholds: AnalyticsThresholds = DEFAULT_THRESHOLDS
): "good" | "neutral" | "bad" {
  if (unresolvedBadCount > 0) return "bad";
  const total = goodCount + neutralCount + badCount;
  if (
    total > 0 &&
    goodCount >= thresholds.quality_good_min_votes &&
    (goodCount * 100) / total >= thresholds.quality_good_min_ratio_pct
  ) {
    return "good";
  }
  return "neutral";
}

export interface DifficultySuggestion {
  suggested_difficulty: "easy" | "medium" | "hard" | null;
  reason: string | null;
  suspect_wrong_key: boolean;
  multi_partial_warn: boolean;
}

/**
 * 基于当前最新 content_version 的无争议有效作答样本，产出难度建议与质量预警（只给建议，不自动改题）
 */
export function computeDifficultySuggestion(
  currentDifficulty: "easy" | "medium" | "hard",
  questionType: "single" | "multiple" | "blank",
  sampleCount: number,
  avgScoreRatePct: number | null,
  fullCorrectRatePct: number | null,
  partialRatePct: number | null,
  thresholds: AnalyticsThresholds = DEFAULT_THRESHOLDS
): DifficultySuggestion {
  if (sampleCount < thresholds.min_sample_size || avgScoreRatePct === null) {
    return {
      suggested_difficulty: null,
      reason: null,
      suspect_wrong_key: false,
      multi_partial_warn: false,
    };
  }

  const suspectWrong = avgScoreRatePct < thresholds.suspect_error_rate_pct;
  const multiPartialWarn =
    questionType === "multiple" &&
    fullCorrectRatePct !== null &&
    partialRatePct !== null &&
    fullCorrectRatePct < thresholds.suspect_error_rate_pct &&
    partialRatePct >= thresholds.multi_partial_warn_pct;

  let target: "easy" | "medium" | "hard";
  if (avgScoreRatePct >= thresholds.easy_rate_pct) {
    target = "easy";
  } else if (avgScoreRatePct <= thresholds.hard_rate_pct) {
    target = "hard";
  } else {
    target = "medium";
  }

  if (target === currentDifficulty) {
    return {
      suggested_difficulty: null,
      reason: suspectWrong ? `内部实测得分率仅 ${avgScoreRatePct}%（<${thresholds.suspect_error_rate_pct}%），疑似答案或题干有误` : null,
      suspect_wrong_key: suspectWrong,
      multi_partial_warn: multiPartialWarn,
    };
  }

  const lbl = target === "easy" ? "简单" : target === "hard" ? "困难" : "普通";
  const reason = suspectWrong
    ? `实测得分率仅 ${avgScoreRatePct}%（${sampleCount}人次），建议调为「${lbl}」并优先核查标准答案`
    : `实测得分率 ${avgScoreRatePct}%（${sampleCount}人次），建议调为「${lbl}」`;

  return {
    suggested_difficulty: target,
    reason,
    suspect_wrong_key: suspectWrong,
    multi_partial_warn: multiPartialWarn,
  };
}
