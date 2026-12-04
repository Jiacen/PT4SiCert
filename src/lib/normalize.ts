import { PoolClient } from "pg";

export function cleanText(input: string): string {
  return input
    .replace(/_x000D_/gi, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
}

export function normalizeStem(stem: string): string {
  return cleanText(stem)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function normalizeAnswer(
  questionType: "single" | "multiple" | "blank",
  raw: string
): string {
  const cleaned = cleanText(raw);
  if (questionType === "blank") {
    return cleaned
      .split("|")
      .map((part) =>
        part
          .split("&&")
          .map((syn) => syn.trim())
          .filter(Boolean)
          .join("&&")
      )
      .filter(Boolean)
      .join("|");
  }

  const letters = cleaned
    .toUpperCase()
    .replace(/[^A-H]/g, "")
    .split("");
  const uniqueSorted = Array.from(new Set(letters)).sort();
  return uniqueSorted.join("");
}

export async function generateShortCode(
  client: PoolClient,
  subjectId: number
): Promise<string> {
  const subRes = await client.query<{ code: string }>(
    `SELECT code FROM subjects WHERE id = $1`,
    [subjectId]
  );
  if (subRes.rows.length === 0) {
    throw new Error(`无效的产品 ID: ${subjectId}`);
  }
  const subjectCode = subRes.rows[0].code;
  const prefix = `Q-${subjectCode}-`;

  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`short_code_${subjectCode}`]);

  const maxRes = await client.query<{ max_num: number | null }>(
    `SELECT MAX(
       CASE
         WHEN substring(short_code FROM length($1) + 1) ~ '^[0-9]+$'
         THEN substring(short_code FROM length($1) + 1)::int
         ELSE 0
       END
     ) AS max_num
     FROM questions
     WHERE short_code LIKE $2`,
    [prefix, `${prefix}%`]
  );

  const nextNum = (maxRes.rows[0]?.max_num ?? 0) + 1;
  return `${prefix}${String(nextNum).padStart(4, "0")}`;
}
