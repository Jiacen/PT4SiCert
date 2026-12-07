import { normalizeAnswer } from "./normalize";

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function parseSafeInt(
  raw: string | null | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (!raw || !/^\s*-?\d+\s*$/.test(raw)) return fallback;
  const v = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

export interface GradeResult {
  isCorrect: boolean;
  isPartial: boolean;
  scoreRatio: number; // 1 | 0.5 | 0
  earnedScore: number;
  maxScore: number;
}

/**
 * 统一判分器（供考前试做与众评盲做服务端复用）：
 * - 单选：全对得满分，否则 0 分
 * - 多选（固定规则）：全对得满分；错选/多选得 0 分；少选（所选全正确且非空未选全）得满分的一半（2分题得1分）
 * - 填空：按 `|` 拆多空，每空按 `&&` 匹配同义词（忽略大小写和首尾空白），全对得满分
 */
export function gradeAnswer(
  questionType: "single" | "multiple" | "blank",
  submittedRaw: string,
  correctRaw: string,
  maxScore: number
): GradeResult {
  const max = Math.max(0, round2(maxScore));
  const sub = (submittedRaw || "").trim();
  const cor = (correctRaw || "").trim();

  if (!sub || !cor) {
    return { isCorrect: false, isPartial: false, scoreRatio: 0, earnedScore: 0, maxScore: max };
  }

  if (questionType === "blank") {
    const expParts = cor
      .split("|")
      .map((p) => p.split("&&").map((s) => s.trim().toLowerCase()).filter(Boolean));
    const actParts = sub.split("|").map((s) => s.trim().toLowerCase());
    const ok =
      expParts.length > 0 &&
      expParts.length === actParts.length &&
      expParts.every((syns, i) => syns.includes(actParts[i]));
    return {
      isCorrect: ok,
      isPartial: false,
      scoreRatio: ok ? 1 : 0,
      earnedScore: ok ? max : 0,
      maxScore: max,
    };
  }

  if (questionType === "single") {
    const normSub = normalizeAnswer("single", sub);
    const normCor = normalizeAnswer("single", cor);
    const ok = normSub.length > 0 && normSub === normCor;
    return {
      isCorrect: ok,
      isPartial: false,
      scoreRatio: ok ? 1 : 0,
      earnedScore: ok ? max : 0,
      maxScore: max,
    };
  }

  // multiple: 严格全对满分；少选（严格非空子集）得一半；错选/多选 0 分
  const normSub = normalizeAnswer("multiple", sub);
  const normCor = normalizeAnswer("multiple", cor);
  if (!normSub || !normCor) {
    return { isCorrect: false, isPartial: false, scoreRatio: 0, earnedScore: 0, maxScore: max };
  }
  if (normSub === normCor) {
    return { isCorrect: true, isPartial: false, scoreRatio: 1, earnedScore: max, maxScore: max };
  }
  const corSet = new Set(normCor.split(""));
  const subLetters = normSub.split("");
  const allValid = subLetters.every((ch) => corSet.has(ch));
  if (allValid && subLetters.length > 0 && subLetters.length < corSet.size) {
    return {
      isCorrect: false,
      isPartial: true,
      scoreRatio: 0.5,
      earnedScore: round2(max / 2),
      maxScore: max,
    };
  }
  return { isCorrect: false, isPartial: false, scoreRatio: 0, earnedScore: 0, maxScore: max };
}

export function calcTotalPaperScore(
  targetSingle: number,
  targetMultiple: number,
  targetBlank: number,
  scoreSingle: number,
  scoreMultiple: number,
  scoreBlank: number
): number {
  return round2(
    targetSingle * scoreSingle + targetMultiple * scoreMultiple + targetBlank * scoreBlank
  );
}

export interface AutoBalanceResult {
  ok: boolean;
  score_single: number;
  score_multiple: number;
  score_blank: number;
  total: number;
  note: string;
}

/**
 * 根据题量自动配平单选 / 多选 / 填空分值，使卷面满分严格等于 100 分：
 * - 优先保留经典默认（40单×1 + 30多×2 = 100）
 * - 其次按 0.5 / 0.25 / 0.1 分步长搜索最贴近「多选 ≈ 2 × 单选」且多选 ≥ 单选的干净组合
 * - 若题量组合数学上无法得到两位小数精确 100 分，返回 ok=false 与明确提示
 */
export function autoBalanceScoresTo100(
  targetSingle: number,
  targetMultiple: number,
  targetBlank: number,
  current?: { score_single?: number; score_multiple?: number; score_blank?: number }
): AutoBalanceResult {
  const S = Math.max(0, Math.round(targetSingle));
  const M = Math.max(0, Math.round(targetMultiple));
  const B = Math.max(0, Math.round(targetBlank));

  const curS = current?.score_single ?? 1;
  const curM = current?.score_multiple ?? 2;
  const curB = current?.score_blank ?? 2;

  if (S + M + B === 0) {
    return {
      ok: false,
      score_single: curS,
      score_multiple: curM,
      score_blank: curB,
      total: 0,
      note: "总题数不能为 0",
    };
  }

  // 先检查当前值或经典默认值 1 / 2 / 2 是否正好 100（且多选分值可精确折半）
  const validHalfM = (val: number) => M === 0 || Math.round(val * 100) % 2 === 0;
  if (validHalfM(curM) && Math.abs(calcTotalPaperScore(S, M, B, curS, curM, curB) - 100) < 0.001) {
    return {
      ok: true,
      score_single: round2(curS),
      score_multiple: round2(curM),
      score_blank: round2(curB),
      total: 100,
      note: "当前分值已满足满分 100 分",
    };
  }
  if (Math.abs(calcTotalPaperScore(S, M, B, 1, 2, 2) - 100) < 0.001) {
    return {
      ok: true,
      score_single: 1,
      score_multiple: 2,
      score_blank: 2,
      total: 100,
      note: "已按默认分值（单1/多2）配平至 100 分",
    };
  }

  const activeCount = (S > 0 ? 1 : 0) + (M > 0 ? 1 : 0) + (B > 0 ? 1 : 0);

  // 仅单一题型
  if (activeCount === 1) {
    const cnt = S || M || B;
    const exact = round2(100 / cnt);
    if (Math.abs(exact * cnt - 100) < 0.005 && validHalfM(exact)) {
      return {
        ok: true,
        score_single: S > 0 ? exact : curS,
        score_multiple: M > 0 ? exact : curM,
        score_blank: B > 0 ? exact : curB,
        total: 100,
        note: `已自动配平每题 ${exact} 分，满分 100 分`,
      };
    }
    return {
      ok: false,
      score_single: curS,
      score_multiple: curM,
      score_blank: curB,
      total: calcTotalPaperScore(S, M, B, curS, curM, curB),
      note: `单一题型 ${cnt} 题无法均分为精确满分 100 分${M > 0 ? "（且多选分值需可精确折半）" : ""}，建议调整题量为 20/25/40/50/80/100 等`,
    };
  }

  // 先尝试按 1 : 2 (: 2) 比例直接求解
  const weightedSum = S * 1 + M * 2 + B * 2;
  const unit = round2(100 / weightedSum);
  if (
    unit > 0 &&
    validHalfM(round2(unit * 2)) &&
    Math.abs(calcTotalPaperScore(S, M, B, unit, round2(unit * 2), round2(unit * 2)) - 100) < 0.005
  ) {
    return {
      ok: true,
      score_single: S > 0 ? unit : curS,
      score_multiple: M > 0 ? round2(unit * 2) : curM,
      score_blank: B > 0 ? round2(unit * 2) : curB,
      total: 100,
      note: "已按 1:2 比例自动配平至 100 分",
    };
  }

  // 分步长搜索最干净的 (score_single, score_multiple, score_blank) 组合
  const steps = [0.5, 0.25, 0.1, 0.02];
  const maxBlankCents = B > 0 ? Math.min(1000, Math.max(0, Math.ceil(10000 / B) - 1)) : 0;
  const fixedBlankCandidates =
    B > 0
      ? Array.from(
          new Set([
            curB,
            2,
            1,
            1.5,
            2.5,
            3,
            4,
            5,
            ...Array.from({ length: maxBlankCents }, (_, i) => round2((i + 1) / 100)),
          ])
        ).filter((v) => v > 0)
      : [curB];

  for (const step of steps) {
    let best: { s: number; m: number; b: number; penalty: number } | null = null;
    for (const bVal of fixedBlankCandidates) {
      const remAfterBlank = B > 0 ? round2(100 - B * bVal) : 100;
      if (remAfterBlank <= 0) continue;

      if (S > 0 && M > 0) {
        const maxS = Math.floor(remAfterBlank / S / step) * step;
        for (let sVal = step; sVal <= maxS + 1e-9; sVal = round2(sVal + step)) {
          const remM = round2(remAfterBlank - S * sVal);
          if (remM <= 0) continue;
          const mVal = round2(remM / M);
          if (mVal <= 0 || !validHalfM(mVal)) continue;
          if (Math.abs(calcTotalPaperScore(S, M, B, sVal, mVal, bVal) - 100) > 0.005) continue;
          const alignedM = Math.abs(mVal / step - Math.round(mVal / step)) < 1e-4;
          if (!alignedM) continue;
          const ratioPenalty = Math.abs(mVal / sVal - 2) + (mVal < sVal ? 5 : 0);
          const intBonus = (Number.isInteger(sVal) ? 0 : 0.2) + (Number.isInteger(mVal) ? 0 : 0.2);
          const penalty = ratioPenalty + intBonus;
          if (!best || penalty < best.penalty) {
            best = { s: sVal, m: mVal, b: bVal, penalty };
          }
        }
      } else if (S > 0 && B > 0) {
        const sVal = round2(remAfterBlank / S);
        if (sVal > 0 && Math.abs(calcTotalPaperScore(S, 0, B, sVal, curM, bVal) - 100) <= 0.005) {
          const cleanB = Math.abs(bVal / step - Math.round(bVal / step)) < 1e-4 ? 0 : 3;
          const penalty = Math.abs(bVal / sVal - 2) + cleanB;
          if (!best || penalty < best.penalty) best = { s: sVal, m: curM, b: bVal, penalty };
        }
      } else if (M > 0 && B > 0) {
        const mVal = round2(remAfterBlank / M);
        if (
          mVal > 0 &&
          validHalfM(mVal) &&
          Math.abs(calcTotalPaperScore(0, M, B, curS, mVal, bVal) - 100) <= 0.005
        ) {
          const cleanB = Math.abs(bVal / step - Math.round(bVal / step)) < 1e-4 ? 0 : 3;
          const penalty = Math.abs(mVal - bVal) + cleanB;
          if (!best || penalty < best.penalty) best = { s: curS, m: mVal, b: bVal, penalty };
        }
      }
    }

    if (best) {
      return {
        ok: true,
        score_single: round2(best.s),
        score_multiple: round2(best.m),
        score_blank: round2(best.b),
        total: 100,
        note: `已自动配平分值（步长 ${step} 分），卷面满分 100 分`,
      };
    }
  }

  return {
    ok: false,
    score_single: round2(curS),
    score_multiple: round2(curM),
    score_blank: round2(curB),
    total: calcTotalPaperScore(S, M, B, curS, curM, curB),
    note: `当前题量组合（单${S}/多${M}/填${B}）无法凑出精确 100 分，请微调题量或手动设定分值`,
  };
}
