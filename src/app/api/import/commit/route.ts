import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText, generateShortCode, normalizeAnswer, normalizeStem } from "@/lib/normalize";
import { findBlockedMatches } from "@/lib/blocked-check";

const commitItemSchema = z.object({
  subject_id: z.number().int().positive(),
  topic_id: z.number().int().positive(),
  question_type: z.enum(["single", "multiple", "blank"]),
  difficulty: z.enum(["easy", "medium", "hard"]),
  stem: z.string().trim().min(2),
  stem_media_ids: z.array(z.number().int().positive()).default([]),
  options: z
    .array(
      z.object({
        option_label: z.enum(["A", "B", "C", "D", "E", "F", "G", "H"]),
        option_text: z.string().default(""),
        media_id: z.number().int().positive().nullable().optional(),
      })
    )
    .default([]),
  correct_answer: z.string().trim().min(1),
  analysis: z.string().default(""),
  external_author_name: z.string().max(120).default(""),
  internal_note: z.string().max(1000).default(""),
});

const commitSchema = z.object({
  items: z.array(commitItemSchema).min(1, "没有可入库的题目").max(500),
  target_status: z.enum(["pending", "approved"]).optional().default("pending"),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("question:import");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = commitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const { items } = parsed.data;
    const targetStatus =
      parsed.data.target_status === "approved" && hasPermission(auth.user, "review:adjudicate")
        ? "approved"
        : "pending";

    const shortCodes = await withTransaction(async (client) => {
      // Pre-validate all topic_id belong to subject_id
      const topicPairsRes = await client.query<{ id: string; subject_id: string }>(
        `SELECT id, subject_id FROM topics`
      );
      const validPairs = new Set(topicPairsRes.rows.map((r) => `${r.subject_id}:${r.id}`));

      const createdCodes: string[] = [];
      const seenBatchNorms = new Map<string, number>();

      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!validPairs.has(`${it.subject_id}:${it.topic_id}`)) {
          throw Object.assign(new Error(`第 ${i + 1} 题的一级考点不属于所选产品`), { status: 400 });
        }

        const cleanedStemPreview = cleanText(it.stem);
        const normStemPreview = normalizeStem(cleanedStemPreview);
        const normAns = normalizeAnswer(it.question_type, it.correct_answer);
        const effOpts = it.options
          .map((o) => ({
            option_label: o.option_label,
            option_text: cleanText(o.option_text),
            media_id: o.media_id ?? null,
          }))
          .filter((o) => o.option_text.length > 0 || o.media_id !== null);

        const exactBatchKey = JSON.stringify([
          normStemPreview,
          it.question_type,
          [...it.stem_media_ids].sort((a, b) => a - b),
          effOpts.map((o) => [o.option_label, o.option_text, o.media_id]),
          normAns,
        ]);
        const prevIdx = seenBatchNorms.get(exactBatchKey);
        if (prevIdx !== undefined) {
          throw Object.assign(
            new Error(`第 ${i + 1} 题与本批第 ${prevIdx} 题完全重复，请取消勾选其中一题后再提交`),
            { status: 400 }
          );
        }
        seenBatchNorms.set(exactBatchKey, i + 1);

        if (it.question_type !== "blank") {
          if (effOpts.length < 4) {
            throw Object.assign(
              new Error(`第 ${i + 1} 题选择题有效选项不足 4 项（当前 ${effOpts.length} 项）`),
              { status: 400 }
            );
          }
          const lblSet = new Set(effOpts.map((o) => o.option_label));
          if (
            !normAns ||
            (it.question_type === "single" && normAns.length !== 1) ||
            (it.question_type === "multiple" && normAns.length < 2) ||
            normAns.split("").some((ch) => !lblSet.has(ch as "A"))
          ) {
            throw Object.assign(new Error(`第 ${i + 1} 题正确答案「${it.correct_answer}」无效`), {
              status: 400,
            });
          }
        } else if (!normAns) {
          throw Object.assign(new Error(`第 ${i + 1} 题缺少填空正确答案`), { status: 400 });
        }

        const shortCode = await generateShortCode(client, it.subject_id);
        const cleanedStem = cleanText(it.stem);
        const normStem = normalizeStem(cleanedStem);
        const blockedMatches = await findBlockedMatches(normStem, {
          client,
        });
        const hardBlock = blockedMatches.find((m) => m.should_hard_block);
        if (hardBlock) {
          throw Object.assign(new Error(`第 ${i + 1} 题：${hardBlock.message}`), { status: 400 });
        }
        const qRes = await client.query<{ id: string }>(
          `INSERT INTO questions (
             short_code, subject_id, topic_id, question_type, difficulty,
             stem, stem_media_ids, normalized_stem, correct_answer, analysis,
             internal_note, external_author_name, author_id, created_by, review_status, updated_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7::bigint[],$8,$9,$10,$11,$12,$13,$13,$14,$13)
           RETURNING id`,
          [
            shortCode,
            it.subject_id,
            it.topic_id,
            it.question_type,
            it.difficulty,
            cleanedStem,
            it.stem_media_ids,
            normStem,
            normAns,
            cleanText(it.analysis),
            cleanText(it.internal_note),
            cleanText(it.external_author_name),
            auth.user.id,
            targetStatus,
          ]
        );
        const qid = Number(qRes.rows[0].id);

        if (it.question_type !== "blank" && effOpts.length > 0) {
          const vals: unknown[] = [];
          const tuples = effOpts.map((o, idx) => {
            const b = idx * 5;
            vals.push(qid, o.option_label, o.option_text, o.media_id, idx + 1);
            return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5})`;
          });
          await client.query(
            `INSERT INTO question_options (question_id, option_label, option_text, media_id, sort_order)
             VALUES ${tuples.join(",")}`,
            vals
          );
        }

        await client.query(
          `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
           VALUES ($1, $2, 'import', $3)`,
          [
            qid,
            auth.user.id,
            `双模板自助批量导入 ${shortCode}${
              it.external_author_name ? `（外部供稿：${it.external_author_name}）` : ""
            }`,
          ]
        );

        createdCodes.push(shortCode);
      }

      return createdCodes;
    });

    return NextResponse.json(
      { ok: true, imported_count: shortCodes.length, short_codes: shortCodes },
      { status: 201 }
    );
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    const msg = err instanceof Error ? err.message : "批量入库失败";
    return NextResponse.json({ error: msg }, { status });
  }
}
