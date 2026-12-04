import { z } from "zod";

/** 最大余数法（Hamilton Method）：将整数 total 按 weights 精确分摊，和严格等于 total */
export function allocateByWeights(total: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  if (total <= 0) return Array(n).fill(0);
  const sumW = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (sumW <= 0) return Array(n).fill(0);

  const exact = weights.map((w) => (total * Math.max(0, w)) / sumW);
  const floors = exact.map((v) => Math.floor(v));
  let rem = total - floors.reduce((a, b) => a + b, 0);

  const order = exact
    .map((v, i) => ({ i, frac: v - floors[i], w: weights[i] }))
    .sort((a, b) => b.frac - a.frac || b.w - a.w || a.i - b.i);

  for (let k = 0; k < rem; k++) {
    floors[order[k % n].i] += 1;
  }
  return floors;
}

/**
 * 双向比例矩阵分配：给定每行总题数 rowTotals 和每列总题数 colTotals（sum 相等），
 * 产出非负整数矩阵 M，严格保证：每行和 = rowTotals[r] 且 每列和 = colTotals[c]。
 */
export function allocateMatrix(rowTotals: number[], colTotals: number[]): number[][] {
  const R = rowTotals.length;
  const C = colTotals.length;
  const grandTotal = rowTotals.reduce((a, b) => a + b, 0);
  if (R === 0 || C === 0 || grandTotal <= 0) {
    return Array.from({ length: R }, () => Array(C).fill(0));
  }

  // Step 1: 每行先按 colTotals 比例做最大余数分摊（行和已经精确）
  const M: number[][] = rowTotals.map((rt) => allocateByWeights(rt, colTotals));
  const ideal: number[][] = rowTotals.map((rt) =>
    colTotals.map((ct) => (rt * ct) / grandTotal)
  );

  // Step 2: 在保持行和不变的前提下，微调列和至严格等于 colTotals
  const curColSums = Array.from({ length: C }, (_, c) =>
    M.reduce((acc, row) => acc + row[c], 0)
  );

  let guard = grandTotal * 4 + 20;
  while (guard-- > 0) {
    const cOver = curColSums.findIndex((v, c) => v > colTotals[c]);
    const cUnder = curColSums.findIndex((v, c) => v < colTotals[c]);
    if (cOver === -1 || cUnder === -1) break;

    // 挑一个 M[r][cOver] > 0 且超额最多的行，转 1 题到 cUnder
    let bestRow = -1;
    let bestScore = -Infinity;
    for (let r = 0; r < R; r++) {
      if (M[r][cOver] <= 0) continue;
      const score = M[r][cOver] - ideal[r][cOver] + (ideal[r][cUnder] - M[r][cUnder]);
      if (score > bestScore) {
        bestScore = score;
        bestRow = r;
      }
    }
    if (bestRow === -1) break;
    M[bestRow][cOver] -= 1;
    M[bestRow][cUnder] += 1;
    curColSums[cOver] -= 1;
    curColSums[cUnder] += 1;
  }

  return M;
}

/** 将整数数组转成合计严格等于 100 的整数百分比（用于界面回显） */
export function countsToPct100(counts: number[]): number[] {
  const total = counts.reduce((a, b) => a + Math.max(0, b), 0);
  if (counts.length === 0) return [];
  if (total <= 0) return allocateByWeights(100, counts.map(() => 1));
  return allocateByWeights(100, counts);
}

const legacyRuleInputSchema = z
  .object({
    display_label: z.string().trim().max(120).default(""),
    subject_id: z.number().int().positive(),
    topic_ids: z.array(z.number().int().positive()).default([]),
    single_count: z.number().int().min(0),
    multiple_count: z.number().int().min(0),
    blank_count: z.number().int().min(0),
    easy_count: z.number().int().min(0),
    medium_count: z.number().int().min(0),
    hard_count: z.number().int().min(0),
    balance_across_topics: z.boolean().default(true),
  })
  .refine(
    (r) =>
      r.single_count + r.multiple_count + r.blank_count ===
      r.easy_count + r.medium_count + r.hard_count,
    { message: "规则行的题型总数必须等于难度总数" }
  )
  .refine((r) => r.single_count + r.multiple_count + r.blank_count > 0, {
    message: "规则行总题数必须大于 0",
  });

const topicWeightRuleSchema = z.object({
  display_label: z.string().trim().max(120).default(""),
  subject_id: z.number().int().positive("请选择产品/技术对象"),
  topic_ids: z.array(z.number().int().positive()).default([]),
  weight_pct: z.number().min(1, "每个考点占比至少 1%").max(100, "单个考点占比不超过 100%"),
  balance_across_topics: z.boolean().default(true),
});

const baseFields = {
  code: z
    .string()
    .trim()
    .min(2, "模板代号至少 2 个字符")
    .max(64)
    .regex(/^[A-Za-z0-9._-]+$/, "模板代号仅支持字母、数字、点、下划线和连字符"),
  name: z.string().trim().min(2, "请输入组卷模板名称").max(160),
  description: z.string().max(500).optional().default(""),
  tags: z.array(z.string().trim().min(1).max(32)).max(10).optional().default([]),
  prefer_good_quality: z.boolean().default(true),
  avoid_recent_papers: z.number().int().min(0).max(20).default(2),
  export_as_indefinite: z.boolean().default(false),
};

export const simpleBlueprintPayloadSchema = z
  .object({
    ...baseFields,
    target_single: z.number().int().min(0),
    target_multiple: z.number().int().min(0),
    target_blank: z.number().int().min(0),
    easy_pct: z.number().min(0).max(100),
    medium_pct: z.number().min(0).max(100),
    hard_pct: z.number().min(0).max(100),
    topic_rules: z.array(topicWeightRuleSchema).min(1, "请至少添加 1 条考点范围"),
  })
  .refine((d) => d.target_single + d.target_multiple + d.target_blank > 0, {
    message: "整卷总题数（单选 + 多选 + 填空）必须大于 0",
  })
  .refine((d) => Math.abs(d.easy_pct + d.medium_pct + d.hard_pct - 100) <= 0.5, {
    message: "整卷难度占比（简单 + 普通 + 困难）合计必须等于 100%",
  })
  .refine(
    (d) =>
      Math.abs(d.topic_rules.reduce((acc, r) => acc + r.weight_pct, 0) - 100) <= 0.5,
    { message: "各考点占比合计必须等于 100%" }
  );

export const blueprintPayloadSchema = z.union([
  simpleBlueprintPayloadSchema,
  z.object({
    ...baseFields,
    rules: z.array(legacyRuleInputSchema).min(1, "蓝图至少包含 1 条抽题规则行"),
  }),
]);

export interface NormalizedBlueprintData {
  code: string;
  name: string;
  description: string;
  tags: string[];
  prefer_good_quality: boolean;
  avoid_recent_papers: number;
  export_as_indefinite: boolean;
  total_questions: number;
  target_single: number;
  target_multiple: number;
  target_blank: number;
  target_easy: number;
  target_medium: number;
  target_hard: number;
  rules: Array<{
    display_label: string;
    subject_id: number;
    topic_ids: number[];
    single_count: number;
    multiple_count: number;
    blank_count: number;
    easy_count: number;
    medium_count: number;
    hard_count: number;
    balance_across_topics: boolean;
  }>;
}

/** 将简化的「整卷题型+难度占比+考点占比」自动展开为完整的蓝图与规则行 */
export function normalizeBlueprintPayload(
  parsed: z.infer<typeof blueprintPayloadSchema>
): { data?: NormalizedBlueprintData; error?: string } {
  if ("topic_rules" in parsed) {
    const totalQ = parsed.target_single + parsed.target_multiple + parsed.target_blank;
    if (totalQ < parsed.topic_rules.length) {
      return {
        error: `整卷总题数（${totalQ}）不能少于考点行数（${parsed.topic_rules.length}），否则部分考点折算为 0 题`,
      };
    }

    const [targetEasy, targetMedium, targetHard] = allocateByWeights(totalQ, [
      parsed.easy_pct,
      parsed.medium_pct,
      parsed.hard_pct,
    ]);

    const rowTotals = allocateByWeights(
      totalQ,
      parsed.topic_rules.map((r) => r.weight_pct)
    );
    const zeroIdx = rowTotals.findIndex((c) => c <= 0);
    if (zeroIdx !== -1) {
      return {
        error: `第 ${zeroIdx + 1} 条考点占比过低，按当前总题数折算为 0 题，请提高占比或总题数`,
      };
    }

    const typeMatrix = allocateMatrix(rowTotals, [
      parsed.target_single,
      parsed.target_multiple,
      parsed.target_blank,
    ]);
    const diffMatrix = allocateMatrix(rowTotals, [targetEasy, targetMedium, targetHard]);

    return {
      data: {
        code: parsed.code,
        name: parsed.name,
        description: parsed.description,
        tags: Array.from(new Set(parsed.tags.map((t) => t.trim()).filter(Boolean))),
        prefer_good_quality: parsed.prefer_good_quality,
        avoid_recent_papers: parsed.avoid_recent_papers,
        export_as_indefinite: parsed.export_as_indefinite,
        total_questions: totalQ,
        target_single: parsed.target_single,
        target_multiple: parsed.target_multiple,
        target_blank: parsed.target_blank,
        target_easy: targetEasy,
        target_medium: targetMedium,
        target_hard: targetHard,
        rules: parsed.topic_rules.map((r, idx) => ({
          display_label: r.display_label,
          subject_id: r.subject_id,
          topic_ids: r.topic_ids,
          single_count: typeMatrix[idx][0],
          multiple_count: typeMatrix[idx][1],
          blank_count: typeMatrix[idx][2],
          easy_count: diffMatrix[idx][0],
          medium_count: diffMatrix[idx][1],
          hard_count: diffMatrix[idx][2],
          balance_across_topics: r.balance_across_topics,
        })),
      },
    };
  }

  const totals = parsed.rules.reduce(
    (acc, r) => ({
      single: acc.single + r.single_count,
      multiple: acc.multiple + r.multiple_count,
      blank: acc.blank + r.blank_count,
      easy: acc.easy + r.easy_count,
      medium: acc.medium + r.medium_count,
      hard: acc.hard + r.hard_count,
    }),
    { single: 0, multiple: 0, blank: 0, easy: 0, medium: 0, hard: 0 }
  );

  return {
    data: {
      code: parsed.code,
      name: parsed.name,
      description: parsed.description,
      tags: Array.from(new Set(parsed.tags.map((t) => t.trim()).filter(Boolean))),
      prefer_good_quality: parsed.prefer_good_quality,
      avoid_recent_papers: parsed.avoid_recent_papers,
      export_as_indefinite: parsed.export_as_indefinite,
      total_questions: totals.single + totals.multiple + totals.blank,
      target_single: totals.single,
      target_multiple: totals.multiple,
      target_blank: totals.blank,
      target_easy: totals.easy,
      target_medium: totals.medium,
      target_hard: totals.hard,
      rules: parsed.rules,
    },
  };
}
