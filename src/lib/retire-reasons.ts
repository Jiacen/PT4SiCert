export type RetireReasonType = "duplicate" | "out_of_scope" | "outdated" | "defective" | "other";

export interface RetireReasonMeta {
  type: Exclude<RetireReasonType, "other">;
  label: string;
  shortLabel: string;
  fuzzyBlock: boolean;
  hint: string;
}

export const RETIRE_REASON_OPTIONS: RetireReasonMeta[] = [
  {
    type: "duplicate",
    label: "重复题",
    shortLabel: "重复题",
    fuzzyBlock: false,
    hint: "库内已有更优保留题，后续仅精确指纹防重导，不误伤同族变式题",
  },
  {
    type: "out_of_scope",
    label: "超出认证考察范围",
    shortLabel: "超出考察范围",
    fuzzyBlock: true,
    hint: "非西门子产品/认证考察内容，后续精确 + 高相似(≥85%)双重拦截",
  },
  {
    type: "outdated",
    label: "内容过时 / 产品迭代",
    shortLabel: "内容过时",
    fuzzyBlock: true,
    hint: "旧软件版本或已停产淘汰，后续精确 + 高相似(≥85%)双重拦截",
  },
  {
    type: "defective",
    label: "题目或答案有误",
    shortLabel: "题目有误",
    fuzzyBlock: true,
    hint: "题干/选项/答案存在硬伤无法保留，后续精确 + 高相似(≥85%)双重拦截",
  },
];

export const RETIRE_REASON_LABEL: Record<RetireReasonType, string> = {
  duplicate: "重复题",
  out_of_scope: "超出认证考察范围",
  outdated: "内容过时 / 产品迭代",
  defective: "题目或答案有误",
  other: "已淘汰题目",
};

export function isFuzzyBlockedReason(reasonType: RetireReasonType): boolean {
  return reasonType === "out_of_scope" || reasonType === "outdated" || reasonType === "defective";
}

export function formatRetireReason(
  reasonType?: RetireReasonType | null,
  note?: string | null
): string {
  const cleanNote = (note || "").trim();
  const type = reasonType || "other";
  if (type === "other") {
    return cleanNote || "已停用淘汰";
  }
  const lbl = RETIRE_REASON_LABEL[type];
  return cleanNote ? `[${lbl}] ${cleanNote}` : `[${lbl}]`;
}

export function parseRetireReason(raw?: string | null): {
  reason_type: RetireReasonType;
  label: string;
  detail: string;
  display: string;
} {
  const text = (raw || "").trim();
  if (!text) {
    return {
      reason_type: "other",
      label: RETIRE_REASON_LABEL.other,
      detail: "",
      display: "",
    };
  }
  const m = text.match(/^\[([^\]]+)\]\s*(.*)$/);
  if (m) {
    const tag = m[1].trim();
    const detail = m[2].trim();
    const matched = RETIRE_REASON_OPTIONS.find(
      (o) => o.label === tag || o.shortLabel === tag
    );
    if (matched) {
      return {
        reason_type: matched.type,
        label: matched.label,
        detail,
        display: detail ? `${matched.label}：${detail}` : matched.label,
      };
    }
  }
  // Heuristic fallback for legacy comments
  if (text.includes("重复")) {
    return { reason_type: "duplicate", label: RETIRE_REASON_LABEL.duplicate, detail: text, display: text };
  }
  if (text.includes("范围") || text.includes("非西门子")) {
    return { reason_type: "out_of_scope", label: RETIRE_REASON_LABEL.out_of_scope, detail: text, display: text };
  }
  if (text.includes("过时") || text.includes("迭代") || text.includes("旧版")) {
    return { reason_type: "outdated", label: RETIRE_REASON_LABEL.outdated, detail: text, display: text };
  }
  if (text.includes("有误") || text.includes("错误")) {
    return { reason_type: "defective", label: RETIRE_REASON_LABEL.defective, detail: text, display: text };
  }
  return { reason_type: "other", label: RETIRE_REASON_LABEL.other, detail: text, display: text };
}
