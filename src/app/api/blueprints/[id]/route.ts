import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { blueprintPayloadSchema, normalizeBlueprintPayload } from "@/lib/blueprint-schema";

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const bpId = Number(id);
  if (!Number.isInteger(bpId) || bpId <= 0) {
    return NextResponse.json({ error: "无效模板 ID" }, { status: 400 });
  }

  try {
    const body = await req.json();
    const parsed = blueprintPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const norm = normalizeBlueprintPayload(parsed.data);
    if (norm.error || !norm.data) {
      return NextResponse.json({ error: norm.error || "规则换算失败" }, { status: 400 });
    }
    const d = norm.data;

    await withTransaction(async (client) => {
      const exists = await client.query(`SELECT id FROM exam_blueprints WHERE id = $1`, [bpId]);
      if (exists.rows.length === 0) {
        throw Object.assign(new Error("组卷模板不存在"), { status: 404 });
      }

      await client.query(
        `UPDATE exam_blueprints
         SET code = $1, name = $2, description = $3, total_questions = $4,
             target_single = $5, target_multiple = $6, target_blank = $7,
             target_easy = $8, target_medium = $9, target_hard = $10,
             score_single = $11, score_multiple = $12, score_blank = $13, pass_score = $14,
             prefer_good_quality = $15, avoid_recent_papers = $16, export_as_indefinite = $17,
             kaas_easy_mode = $18,
             tags = $19::text[],
             updated_at = now()
         WHERE id = $20`,
        [
          d.code,
          d.name,
          d.description,
          d.total_questions,
          d.target_single,
          d.target_multiple,
          d.target_blank,
          d.target_easy,
          d.target_medium,
          d.target_hard,
          d.score_single,
          d.score_multiple,
          d.score_blank,
          d.pass_score,
          d.prefer_good_quality,
          d.avoid_recent_papers,
          d.export_as_indefinite,
          d.kaas_easy_mode,
          d.tags,
          bpId,
        ]
      );

      await client.query(`DELETE FROM exam_blueprint_rules WHERE blueprint_id = $1`, [bpId]);

      const vals: unknown[] = [];
      const tuples = d.rules.map((r, idx) => {
        const b = idx * 12;
        vals.push(
          bpId,
          idx + 1,
          r.display_label,
          r.subject_id,
          r.topic_ids,
          r.single_count,
          r.multiple_count,
          r.blank_count,
          r.easy_count,
          r.medium_count,
          r.hard_count,
          r.balance_across_topics
        );
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5}::bigint[],$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11},$${b + 12})`;
      });
      await client.query(
        `INSERT INTO exam_blueprint_rules (
           blueprint_id, sort_order, display_label, subject_id, topic_ids,
           single_count, multiple_count, blank_count,
           easy_count, medium_count, hard_count, balance_across_topics
         ) VALUES ${tuples.join(",")}`,
        vals
      );
    });

    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    if (status) return NextResponse.json({ error: (err as Error).message }, { status });
    const pgErr = err as { code?: string };
    if (pgErr?.code === "23505") {
      return NextResponse.json({ error: "模板代号已存在" }, { status: 409 });
    }
    console.error("Update blueprint error:", err);
    return NextResponse.json({ error: "更新组卷模板失败" }, { status: 500 });
  }
}

const patchSchema = z.object({
  is_archived: z.boolean().optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(10).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const bpId = Number(id);
  if (!Number.isInteger(bpId) || bpId <= 0) {
    return NextResponse.json({ error: "无效模板 ID" }, { status: 400 });
  }

  const body = await req.json();
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "参数错误" }, { status: 400 });
  }

  const sets: string[] = ["updated_at = now()"];
  const vals: unknown[] = [];
  if (parsed.data.is_archived !== undefined) {
    vals.push(parsed.data.is_archived);
    sets.push(`is_archived = $${vals.length}`);
  }
  if (parsed.data.tags !== undefined) {
    const deduped = Array.from(new Set(parsed.data.tags.map((t) => t.trim()).filter(Boolean)));
    vals.push(deduped);
    sets.push(`tags = $${vals.length}::text[]`);
  }
  vals.push(bpId);
  await query(`UPDATE exam_blueprints SET ${sets.join(", ")} WHERE id = $${vals.length}`, vals);
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const bpId = Number(id);
  if (!Number.isInteger(bpId) || bpId <= 0) {
    return NextResponse.json({ error: "无效模板 ID" }, { status: 400 });
  }

  await withTransaction(async (client) => {
    // exam_blueprint_rules 会级联删除，历史 exam_papers.blueprint_id 自动置空保留快照
    await client.query(`DELETE FROM exam_blueprints WHERE id = $1`, [bpId]);
  });
  return NextResponse.json({ ok: true });
}
