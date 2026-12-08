import fs from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { resolveSafeMediaPath } from "@/lib/media";
import { buildKaoshixingDocx, KsxImageInput, KsxQuestionInput } from "@/lib/ksx-docx";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("paper:export");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const paperId = Number(id);
  if (!Number.isInteger(paperId) || paperId <= 0) {
    return NextResponse.json({ error: "无效试卷 ID" }, { status: 400 });
  }

  const pRes = await query<{
    id: string;
    paper_code: string;
    title: string;
    export_as_indefinite: boolean;
  }>(`SELECT id, paper_code, title, export_as_indefinite FROM exam_papers WHERE id = $1`, [
    paperId,
  ]);
  if (pRes.rows.length === 0) {
    return NextResponse.json({ error: "试卷不存在" }, { status: 404 });
  }
  const paper = pRes.rows[0];

  const itemsRes = await query<{
    seq_no: number;
    question_id: string;
    question_type: "single" | "multiple" | "blank";
    difficulty: "easy" | "medium" | "hard";
    stem: string;
    stem_media_ids: string[];
    correct_answer: string;
    analysis: string;
  }>(
    `SELECT i.seq_no, q.id AS question_id, q.question_type, q.difficulty,
            q.stem, q.stem_media_ids, q.correct_answer, q.analysis
     FROM exam_paper_items i
     JOIN questions q ON q.id = i.question_id
     WHERE i.paper_id = $1
     ORDER BY i.seq_no ASC`,
    [paperId]
  );

  const qIds = itemsRes.rows.map((r) => Number(r.question_id));
  const optRes =
    qIds.length > 0
      ? await query<{
          question_id: string;
          option_label: string;
          option_text: string;
          media_id: string | null;
        }>(
          `SELECT question_id, option_label, option_text, media_id
           FROM question_options
           WHERE question_id = ANY($1::bigint[])
           ORDER BY question_id ASC, sort_order ASC`,
          [qIds]
        )
      : { rows: [] };

  const allMediaIds = new Set<number>();
  for (const r of itemsRes.rows) {
    for (const mid of r.stem_media_ids || []) allMediaIds.add(Number(mid));
  }
  for (const o of optRes.rows) {
    if (o.media_id) allMediaIds.add(Number(o.media_id));
  }

  const mediaMap = new Map<number, KsxImageInput>();
  if (allMediaIds.size > 0) {
    const mRes = await query<{ id: string; storage_path: string; mime_type: string }>(
      `SELECT id, storage_path, mime_type FROM media_assets WHERE id = ANY($1::bigint[])`,
      [Array.from(allMediaIds)]
    );
    for (const m of mRes.rows) {
      try {
        const abs = resolveSafeMediaPath(m.storage_path);
        if (fs.existsSync(abs)) {
          mediaMap.set(Number(m.id), {
            buffer: fs.readFileSync(abs),
            mimeType: m.mime_type,
          });
        }
      } catch {
        // skip unreadable media safely
      }
    }
  }

  const optsByQ = new Map<
    number,
    Array<{ label: string; text: string; image?: KsxImageInput | null }>
  >();
  for (const o of optRes.rows) {
    const qid = Number(o.question_id);
    const list = optsByQ.get(qid) || [];
    list.push({
      label: o.option_label,
      text: o.option_text,
      image: o.media_id ? mediaMap.get(Number(o.media_id)) ?? null : null,
    });
    optsByQ.set(qid, list);
  }

  const ksxQuestions: KsxQuestionInput[] = itemsRes.rows.map((r) => ({
    seqNo: r.seq_no,
    questionType: r.question_type,
    stem: r.stem,
    stemImages: (r.stem_media_ids || [])
      .map((idStr) => mediaMap.get(Number(idStr)))
      .filter((x): x is KsxImageInput => Boolean(x)),
    options: optsByQ.get(Number(r.question_id)) || [],
    correctAnswer: r.correct_answer,
    analysis: r.analysis,
    difficulty: r.difficulty,
  }));

  const docxBuf = await buildKaoshixingDocx(ksxQuestions, {
    exportAsIndefinite: paper.export_as_indefinite,
  });

  await withTransaction(async (client) => {
    const lockRes = await client.query<{ exported_at: string | null }>(
      `SELECT exported_at FROM exam_papers WHERE id = $1 FOR UPDATE`,
      [paperId]
    );
    const isFirstExport = lockRes.rows.length > 0 && lockRes.rows[0].exported_at === null;

    await client.query(
      `UPDATE exam_papers
       SET status = CASE WHEN status = 'archived' THEN 'archived' ELSE 'exported' END,
           exported_at = COALESCE(exported_at, now()),
           updated_at = now()
       WHERE id = $1`,
      [paperId]
    );

    if (isFirstExport) {
      const lockedItemsRes = await client.query<{ question_id: string }>(
        `SELECT question_id FROM exam_paper_items WHERE paper_id = $1`,
        [paperId]
      );
      if (lockedItemsRes.rows.length > 0) {
        const qIds = Array.from(new Set(lockedItemsRes.rows.map((r) => Number(r.question_id))));
        await client.query(
          `UPDATE questions
           SET exposure_count = exposure_count + 1,
               last_used_at = now()
           WHERE id = ANY($1::bigint[])`,
          [qIds]
        );
      }
    }
  });

  const safeTitle = paper.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
  const fileName = `${paper.paper_code}_${safeTitle}_考试星导入.docx`;

  return new NextResponse(new Uint8Array(docxBuf), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    },
  });
}
