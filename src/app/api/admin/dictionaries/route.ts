import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";

const groupSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1, "名称不能为空").max(80),
  sort_order: z.number().int().optional().default(0),
});

const subjectSchema = z.object({
  id: z.number().int().positive().optional(),
  display_group_id: z.number().int().positive(),
  code: z
    .string()
    .trim()
    .min(2, "短码至少 2 位")
    .max(16)
    .regex(/^[A-Z0-9_-]+$/i, "短码仅支持字母数字")
    .transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1, "名称不能为空").max(100),
  sort_order: z.number().int().optional().default(0),
  is_active: z.boolean().optional().default(true),
});

const topicSchema = z.object({
  id: z.number().int().positive().optional(),
  subject_id: z.number().int().positive(),
  name: z.string().trim().min(1, "考点名称不能为空").max(160),
  description: z.string().trim().max(500).optional().default(""),
  sort_order: z.number().int().optional().default(0),
  is_active: z.boolean().optional().default(true),
});

const courseSchema = z.object({
  id: z.number().int().positive().optional(),
  code: z.string().trim().min(2, "课程代号至少 2 位").max(32).transform((s) => s.toUpperCase()),
  title: z.string().trim().min(1, "课程名称不能为空").max(160),
  display_group_id: z.number().int().positive().nullable().optional(),
  is_active: z.boolean().optional().default(true),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("dict:manage");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const entity = body?.entity as string;

    if (entity === "group") {
      const parsed = groupSchema.safeParse(body.data);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
      const d = parsed.data;
      const res = await query<{ id: string }>(
        `INSERT INTO display_groups (name, sort_order) VALUES ($1, $2) RETURNING id`,
        [d.name, d.sort_order]
      );
      return NextResponse.json({ id: Number(res.rows[0].id) }, { status: 201 });
    }

    if (entity === "subject") {
      const parsed = subjectSchema.safeParse(body.data);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
      const d = parsed.data;
      const res = await query<{ id: string }>(
        `INSERT INTO subjects (display_group_id, code, name, sort_order, is_active)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [d.display_group_id, d.code, d.name, d.sort_order, d.is_active]
      );
      return NextResponse.json({ id: Number(res.rows[0].id) }, { status: 201 });
    }

    if (entity === "topic") {
      const parsed = topicSchema.safeParse(body.data);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
      const d = parsed.data;
      const res = await query<{ id: string }>(
        `INSERT INTO topics (subject_id, name, description, sort_order, is_active)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [d.subject_id, d.name, d.description, d.sort_order, d.is_active]
      );
      return NextResponse.json({ id: Number(res.rows[0].id) }, { status: 201 });
    }

    if (entity === "course") {
      const parsed = courseSchema.safeParse(body.data);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message }, { status: 400 });
      const d = parsed.data;
      const res = await query<{ id: string }>(
        `INSERT INTO courses (code, title, display_group_id, is_active)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [d.code, d.title, d.display_group_id ?? null, d.is_active]
      );
      return NextResponse.json({ id: Number(res.rows[0].id) }, { status: 201 });
    }

    return NextResponse.json({ error: "未知字典类型" }, { status: 400 });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === "23505") {
      return NextResponse.json({ error: "名称或代号已存在，请勿重复添加" }, { status: 409 });
    }
    console.error("Dictionary POST error:", err);
    return NextResponse.json({ error: "新增字典项失败" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireApiPermission("dict:manage");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const entity = body?.entity as string;

    if (entity === "group") {
      const parsed = groupSchema.safeParse(body.data);
      if (!parsed.success || !parsed.data.id) {
        return NextResponse.json({ error: "参数错误" }, { status: 400 });
      }
      const d = parsed.data;
      await query(`UPDATE display_groups SET name = $1, sort_order = $2 WHERE id = $3`, [
        d.name,
        d.sort_order,
        d.id,
      ]);
      return NextResponse.json({ ok: true });
    }

    if (entity === "subject") {
      const parsed = subjectSchema.safeParse(body.data);
      if (!parsed.success || !parsed.data.id) {
        return NextResponse.json({ error: "参数错误" }, { status: 400 });
      }
      const d = parsed.data;
      await query(
        `UPDATE subjects SET display_group_id = $1, code = $2, name = $3, sort_order = $4, is_active = $5 WHERE id = $6`,
        [d.display_group_id, d.code, d.name, d.sort_order, d.is_active, d.id]
      );
      return NextResponse.json({ ok: true });
    }

    if (entity === "topic") {
      const parsed = topicSchema.safeParse(body.data);
      if (!parsed.success || !parsed.data.id) {
        return NextResponse.json({ error: "参数错误" }, { status: 400 });
      }
      const d = parsed.data;
      await query(
        `UPDATE topics SET name = $1, description = $2, sort_order = $3, is_active = $4 WHERE id = $5`,
        [d.name, d.description, d.sort_order, d.is_active, d.id]
      );
      return NextResponse.json({ ok: true });
    }

    if (entity === "course") {
      const parsed = courseSchema.safeParse(body.data);
      if (!parsed.success || !parsed.data.id) {
        return NextResponse.json({ error: "参数错误" }, { status: 400 });
      }
      const d = parsed.data;
      await query(
        `UPDATE courses SET code = $1, title = $2, display_group_id = $3, is_active = $4 WHERE id = $5`,
        [d.code, d.title, d.display_group_id ?? null, d.is_active, d.id]
      );
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "未知字典类型" }, { status: 400 });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === "23505") {
      return NextResponse.json({ error: "名称或代号冲突" }, { status: 409 });
    }
    console.error("Dictionary PATCH error:", err);
    return NextResponse.json({ error: "修改字典项失败" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireApiPermission("dict:manage");
  if (auth.error) return auth.error;

  try {
    const { searchParams } = new URL(req.url);
    const entity = searchParams.get("entity");
    const id = Number(searchParams.get("id"));
    if (!entity || !Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "参数无效" }, { status: 400 });
    }

    if (entity === "group") {
      const subCnt = await query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM subjects WHERE display_group_id = $1`,
        [id]
      );
      if (Number(subCnt.rows[0].cnt) > 0) {
        return NextResponse.json(
          { error: `该展示分组下仍有 ${subCnt.rows[0].cnt} 个产品/技术对象，禁止删除` },
          { status: 409 }
        );
      }
      await query(`DELETE FROM display_groups WHERE id = $1`, [id]);
      return NextResponse.json({ ok: true });
    }

    if (entity === "subject") {
      const [qCnt, bpCnt] = await Promise.all([
        query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM questions WHERE subject_id = $1`, [id]),
        query<{ cnt: string }>(
          `SELECT count(*)::text AS cnt FROM exam_blueprint_rules WHERE subject_id = $1`,
          [id]
        ),
      ]);
      if (Number(qCnt.rows[0].cnt) > 0) {
        return NextResponse.json(
          { error: `该产品下已有 ${qCnt.rows[0].cnt} 道题目，禁止删除（可改为停用）` },
          { status: 409 }
        );
      }
      if (Number(bpCnt.rows[0].cnt) > 0) {
        return NextResponse.json(
          { error: `该产品被 ${bpCnt.rows[0].cnt} 条蓝图规则引用，请先调整蓝图后再删除` },
          { status: 409 }
        );
      }
      await query(`DELETE FROM topics WHERE subject_id = $1`, [id]);
      await query(`DELETE FROM subjects WHERE id = $1`, [id]);
      return NextResponse.json({ ok: true });
    }

    if (entity === "topic") {
      const [qCnt, bpCnt] = await Promise.all([
        query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM questions WHERE topic_id = $1`, [id]),
        query<{ cnt: string }>(
          `SELECT count(*)::text AS cnt FROM exam_blueprint_rules WHERE $1 = ANY(topic_ids)`,
          [id]
        ),
      ]);
      if (Number(qCnt.rows[0].cnt) > 0) {
        return NextResponse.json(
          { error: `该一级考点下已有 ${qCnt.rows[0].cnt} 道题目，禁止删除（可改为停用）` },
          { status: 409 }
        );
      }
      if (Number(bpCnt.rows[0].cnt) > 0) {
        return NextResponse.json(
          { error: `该一级考点被 ${bpCnt.rows[0].cnt} 条蓝图规则引用，禁止删除` },
          { status: 409 }
        );
      }
      await query(`DELETE FROM topics WHERE id = $1`, [id]);
      return NextResponse.json({ ok: true });
    }

    if (entity === "course") {
      const qcCnt = await query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM question_courses WHERE course_id = $1`,
        [id]
      );
      if (Number(qcCnt.rows[0].cnt) > 0) {
        return NextResponse.json(
          { error: `该课程代号已关联 ${qcCnt.rows[0].cnt} 道题目，禁止删除（可改为停用）` },
          { status: 409 }
        );
      }
      await query(`DELETE FROM courses WHERE id = $1`, [id]);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: "未知字典类型" }, { status: 400 });
  } catch (err) {
    console.error("Dictionary DELETE error:", err);
    return NextResponse.json({ error: "删除字典项失败" }, { status: 500 });
  }
}
