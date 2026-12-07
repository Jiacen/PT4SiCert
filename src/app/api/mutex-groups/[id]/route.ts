import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  notes: z.string().max(500).optional(),
  add_question_ids: z.array(z.number().int().positive()).optional().default([]),
  remove_question_ids: z.array(z.number().int().positive()).optional().default([]),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasPermission(auth.user, "question:create_own") && !hasPermission(auth.user, "question:edit_any")) {
    return NextResponse.json({ error: "无权编辑互斥变式组" }, { status: 403 });
  }

  const { id } = await context.params;
  const gid = Number(id);
  if (!Number.isInteger(gid) || gid <= 0) {
    return NextResponse.json({ error: "无效变式组 ID" }, { status: 400 });
  }

  try {
    const body = await req.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数错误" }, { status: 400 });
    }
    const d = parsed.data;

    await withTransaction(async (client) => {
      const existing = await client.query<{ name: string; created_by: string | null }>(
        `SELECT name, created_by FROM mutex_groups WHERE id = $1`,
        [gid]
      );
      if (existing.rows.length === 0) {
        throw Object.assign(new Error("互斥变式组不存在"), { status: 404 });
      }
      if (
        (d.name !== undefined || d.notes !== undefined) &&
        !hasPermission(auth.user, "question:edit_any") &&
        Number(existing.rows[0].created_by || 0) !== auth.user.id
      ) {
        throw Object.assign(new Error("仅创建人或审核管理员可修改该互斥变式组名称与备注"), {
          status: 403,
        });
      }
      const groupName = d.name ?? existing.rows[0].name;

      const affectedIds = Array.from(
        new Set([...d.add_question_ids, ...d.remove_question_ids])
      );
      if (affectedIds.length > 0) {
        const qCheck = await client.query<{
          id: string;
          author_id: string;
          is_locked: boolean;
        }>(
          `SELECT id, author_id, is_locked
           FROM questions
           WHERE id = ANY($1::bigint[])
           FOR UPDATE`,
          [affectedIds]
        );
        if (qCheck.rows.length !== affectedIds.length) {
          throw Object.assign(new Error("部分题目不存在"), { status: 404 });
        }
        for (const q of qCheck.rows) {
          if (q.is_locked) {
            throw Object.assign(new Error("包含已锁定题目，请先解锁后再调整互斥变式组"), {
              status: 423,
            });
          }
          if (
            Number(q.author_id) !== auth.user.id &&
            !hasPermission(auth.user, "question:edit_any")
          ) {
            throw Object.assign(new Error("无权调整他人题目的互斥变式组（需要 question:edit_any 权限）"), {
              status: 403,
            });
          }
        }
      }

      if (d.name !== undefined || d.notes !== undefined) {
        await client.query(
          `UPDATE mutex_groups
           SET name = COALESCE($1, name), notes = COALESCE($2, notes)
           WHERE id = $3`,
          [d.name ?? null, d.notes ?? null, gid]
        );
      }

      if (d.add_question_ids.length > 0) {
        const addIds = Array.from(new Set(d.add_question_ids));
        await client.query(
          `UPDATE questions SET mutex_group_id = $1, updated_at = now(), updated_by = $2
           WHERE id = ANY($3::bigint[])`,
          [gid, auth.user.id, addIds]
        );
        await client.query(
          `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
           SELECT unnest($1::bigint[]), $2, 'mutex_bind', $3`,
          [addIds, auth.user.id, `编入互斥变式组「${groupName}」`]
        );
      }

      if (d.remove_question_ids.length > 0) {
        const removeIds = Array.from(new Set(d.remove_question_ids));
        await client.query(
          `UPDATE questions SET mutex_group_id = NULL, updated_at = now(), updated_by = $1
           WHERE mutex_group_id = $2 AND id = ANY($3::bigint[])`,
          [auth.user.id, gid, removeIds]
        );
      }
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    const status = (err as { status?: number })?.status || 400;
    const msg = err instanceof Error ? err.message : "更新失败";
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasPermission(auth.user, "question:edit_any")) {
    return NextResponse.json({ error: "删除变式组需要 question:edit_any 权限" }, { status: 403 });
  }

  const { id } = await context.params;
  const gid = Number(id);
  if (!Number.isInteger(gid) || gid <= 0) {
    return NextResponse.json({ error: "无效变式组 ID" }, { status: 400 });
  }

  await withTransaction(async (client) => {
    await client.query(`DELETE FROM mutex_groups WHERE id = $1`, [gid]);
  });
  return NextResponse.json({ ok: true });
}
