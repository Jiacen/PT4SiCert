import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission, requireApiUser } from "@/lib/auth";
import { hasAnyPermission } from "@/lib/permissions";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasAnyPermission(auth.user, ["paper:manage", "paper:export"])) {
    return NextResponse.json({ error: "无权查看试卷详情" }, { status: 403 });
  }

  const { id } = await context.params;
  const paperId = Number(id);
  if (!Number.isInteger(paperId) || paperId <= 0) {
    return NextResponse.json({ error: "无效试卷 ID" }, { status: 400 });
  }

  const pRes = await query<{
    id: string;
    paper_code: string;
    title: string;
    blueprint_id: string | null;
    blueprint_snapshot: Record<string, unknown>;
    export_as_indefinite: boolean;
    status: string;
    creator_name: string;
    locked_at: string | null;
    exported_at: string | null;
    created_at: string;
  }>(
    `SELECT p.*, u.display_name AS creator_name
     FROM exam_papers p
     JOIN users u ON u.id = p.created_by
     WHERE p.id = $1`,
    [paperId]
  );
  if (pRes.rows.length === 0) {
    return NextResponse.json({ error: "试卷不存在" }, { status: 404 });
  }

  const [itemsRes, pilotRunsRes] = await Promise.all([
    query<{
      item_id: string;
      seq_no: number;
      rule_index: number | null;
      question_id: string;
      short_code: string;
      subject_id: string;
      subject_name: string;
      topic_id: string;
      topic_name: string;
      question_type: "single" | "multiple" | "blank";
      difficulty: "easy" | "medium" | "hard";
      stem: string;
      stem_media_ids: string[];
      correct_answer: string;
      analysis: string;
      quality_summary: string;
      exposure_count: number;
    }>(
      `SELECT i.id AS item_id, i.seq_no, i.rule_index,
              q.id AS question_id, q.short_code, q.subject_id, s.name AS subject_name,
              q.topic_id, t.name AS topic_name, q.question_type, q.difficulty,
              q.stem, q.stem_media_ids, q.correct_answer, q.analysis,
              q.quality_summary, q.exposure_count
       FROM exam_paper_items i
       JOIN questions q ON q.id = i.question_id
       JOIN subjects s ON s.id = q.subject_id
       JOIN topics t ON t.id = q.topic_id
       WHERE i.paper_id = $1
       ORDER BY i.seq_no ASC`,
      [paperId]
    ),
    query<{
      id: string;
      tester_id: string;
      tester_name: string;
      status: string;
      total_seconds: number | null;
      correct_count: number;
      total_count: number;
      flagged_count: number;
      obtained_score: string;
      max_score: string;
      pass_score: string;
      is_passed: boolean | null;
      started_at: string | null;
      completed_at: string | null;
      created_at: string;
    }>(
      `SELECT r.*, u.display_name AS tester_name
       FROM paper_pilot_runs r
       JOIN users u ON u.id = r.tester_id
       WHERE r.paper_id = $1
       ORDER BY r.id DESC`,
      [paperId]
    ),
  ]);

  const qIds = itemsRes.rows.map((r) => Number(r.question_id));
  const optsByQ = new Map<
    number,
    Array<{ option_label: string; option_text: string; media_id: number | null }>
  >();
  if (qIds.length > 0) {
    const optRes = await query<{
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
    );
    for (const o of optRes.rows) {
      const qid = Number(o.question_id);
      const list = optsByQ.get(qid) || [];
      list.push({
        option_label: o.option_label,
        option_text: o.option_text,
        media_id: o.media_id ? Number(o.media_id) : null,
      });
      optsByQ.set(qid, list);
    }
  }

  // Flagged answers across pilot runs for health report
  const runIds = pilotRunsRes.rows.map((r) => Number(r.id));
  const flaggedItems: Array<{
    run_id: number;
    tester_name: string;
    question_id: number;
    short_code: string;
    flag_comment: string;
    is_correct: boolean | null;
  }> = [];
  if (runIds.length > 0) {
    const fRes = await query<{
      run_id: string;
      tester_name: string;
      question_id: string;
      short_code: string;
      flag_comment: string;
      is_correct: boolean | null;
    }>(
      `SELECT a.run_id, u.display_name AS tester_name, a.question_id, q.short_code,
              a.flag_comment, a.is_correct
       FROM paper_pilot_answers a
       JOIN paper_pilot_runs r ON r.id = a.run_id
       JOIN users u ON u.id = r.tester_id
       JOIN questions q ON q.id = a.question_id
       WHERE a.run_id = ANY($1::bigint[]) AND a.is_flagged = true
       ORDER BY a.id ASC`,
      [runIds]
    );
    for (const f of fRes.rows) {
      flaggedItems.push({
        run_id: Number(f.run_id),
        tester_name: f.tester_name,
        question_id: Number(f.question_id),
        short_code: f.short_code,
        flag_comment: f.flag_comment,
        is_correct: f.is_correct,
      });
    }
  }

  const p = pRes.rows[0];
  return NextResponse.json({
    paper: {
      ...p,
      id: Number(p.id),
      blueprint_id: p.blueprint_id ? Number(p.blueprint_id) : null,
    },
    items: itemsRes.rows.map((r) => ({
      ...r,
      item_id: Number(r.item_id),
      question_id: Number(r.question_id),
      subject_id: Number(r.subject_id),
      topic_id: Number(r.topic_id),
      stem_media_ids: (r.stem_media_ids || []).map(Number),
      options: optsByQ.get(Number(r.question_id)) || [],
    })),
    pilot_runs: pilotRunsRes.rows.map((r) => ({
      ...r,
      id: Number(r.id),
      tester_id: Number(r.tester_id),
      obtained_score: Number(r.obtained_score ?? 0),
      max_score: Number(r.max_score ?? 100),
      pass_score: Number(r.pass_score ?? 60),
      is_passed: r.is_passed,
    })),
    flagged_items: flaggedItems,
  });
}

const patchPaperSchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  export_as_indefinite: z.boolean().optional(),
  status: z.enum(["draft", "locked", "archived", "restore"]).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const paperId = Number(id);
  if (!Number.isInteger(paperId) || paperId <= 0) {
    return NextResponse.json({ error: "无效试卷 ID" }, { status: 400 });
  }

  const body = await req.json();
  const parsed = patchPaperSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "参数错误" }, { status: 400 });
  }

  const d = parsed.data;
  if (d.export_as_indefinite !== undefined && !auth.user.is_super_admin) {
    return NextResponse.json({ error: "仅超级管理员可修改导出题型设置" }, { status: 403 });
  }
  if (d.status === "archived" || d.status === "restore") {
    if (!auth.user.is_super_admin) {
      return NextResponse.json({ error: "仅超级管理员可归档或恢复试卷" }, { status: 403 });
    }
  }

  const curRes = await query<{ status: string }>(`SELECT status FROM exam_papers WHERE id = $1`, [
    paperId,
  ]);
  if (curRes.rows.length === 0) {
    return NextResponse.json({ error: "试卷不存在" }, { status: 404 });
  }
  if (curRes.rows[0].status === "archived" && d.status !== undefined && !auth.user.is_super_admin) {
    return NextResponse.json({ error: "仅超级管理员可恢复已归档试卷" }, { status: 403 });
  }

  const sets: string[] = ["updated_at = now()"];
  const vals: unknown[] = [];

  if (d.title !== undefined) {
    vals.push(d.title);
    sets.push(`title = $${vals.length}`);
  }
  if (d.export_as_indefinite !== undefined) {
    vals.push(d.export_as_indefinite);
    sets.push(`export_as_indefinite = $${vals.length}`);
  }
  if (d.status !== undefined) {
    if (d.status === "restore") {
      sets.push(
        `status = CASE WHEN exported_at IS NOT NULL THEN 'exported' WHEN locked_at IS NOT NULL THEN 'locked' ELSE 'draft' END`
      );
    } else {
      vals.push(d.status);
      sets.push(`status = $${vals.length}`);
      if (d.status === "locked") sets.push(`locked_at = now()`);
    }
  }

  vals.push(paperId);
  await query(`UPDATE exam_papers SET ${sets.join(", ")} WHERE id = $${vals.length}`, vals);
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;
  if (!auth.user.is_super_admin) {
    return NextResponse.json({ error: "仅超级管理员可删除试卷" }, { status: 403 });
  }

  const { id } = await context.params;
  const paperId = Number(id);
  if (!Number.isInteger(paperId) || paperId <= 0) {
    return NextResponse.json({ error: "无效试卷 ID" }, { status: 400 });
  }

  try {
    await withTransaction(async (client) => {
      const pRes = await client.query<{ status: string; exported_at: string | null }>(
        `SELECT status, exported_at FROM exam_papers WHERE id = $1 FOR UPDATE`,
        [paperId]
      );
      if (pRes.rows.length === 0) throw Object.assign(new Error("试卷不存在"), { status: 404 });
      const wasExported = pRes.rows[0].exported_at !== null;
      const items = await client.query<{ question_id: string }>(
        `SELECT question_id FROM exam_paper_items WHERE paper_id = $1`,
        [paperId]
      );
      const qIds = items.rows.map((r) => Number(r.question_id));
      await client.query(`DELETE FROM exam_papers WHERE id = $1`, [paperId]);
      if (wasExported && qIds.length > 0) {
        await client.query(
          `UPDATE questions SET exposure_count = GREATEST(0, exposure_count - 1) WHERE id = ANY($1::bigint[])`,
          [qIds]
        );
      }
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "删除试卷失败" },
      { status }
    );
  }
}
