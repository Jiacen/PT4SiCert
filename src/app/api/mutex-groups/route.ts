import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

const createGroupSchema = z.object({
  name: z.string().trim().min(1, "请输入互斥变式组名称").max(120),
  subject_id: z.number().int().positive("请选择所属产品/技术对象"),
  notes: z.string().max(500).optional().default(""),
  question_ids: z.array(z.number().int().positive()).optional().default([]),
});

export async function GET(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasPermission(auth.user, "question:view_all")) {
    return NextResponse.json({ error: "当前角色无权查看互斥变式组" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const subjectId = Number(searchParams.get("subject_id") || 0);

  const params: unknown[] = [];
  const where = subjectId > 0 ? (params.push(subjectId), `WHERE mg.subject_id = $1`) : "";

  const groupsRes = await query<{
    id: string;
    name: string;
    subject_id: string;
    subject_name: string;
    notes: string;
    created_at: string;
    creator_name: string | null;
  }>(
    `SELECT mg.id, mg.name, mg.subject_id, s.name AS subject_name,
            mg.notes, mg.created_at, u.display_name AS creator_name
     FROM mutex_groups mg
     JOIN subjects s ON s.id = mg.subject_id
     LEFT JOIN users u ON u.id = mg.created_by
     ${where}
     ORDER BY mg.id DESC`,
    params
  );

  const groupIds = groupsRes.rows.map((g) => Number(g.id));
  const membersMap = new Map<
    number,
    Array<{
      id: number;
      short_code: string;
      stem: string;
      question_type: string;
      difficulty: string;
      review_status: string;
    }>
  >();

  if (groupIds.length > 0) {
    const qRes = await query<{
      id: string;
      short_code: string;
      stem: string;
      question_type: string;
      difficulty: string;
      review_status: string;
      mutex_group_id: string;
    }>(
      `SELECT id, short_code, stem, question_type, difficulty, review_status, mutex_group_id
       FROM questions
       WHERE mutex_group_id = ANY($1::bigint[])
       ORDER BY id ASC`,
      [groupIds]
    );
    for (const r of qRes.rows) {
      const gid = Number(r.mutex_group_id);
      const list = membersMap.get(gid) || [];
      list.push({
        id: Number(r.id),
        short_code: r.short_code,
        stem: r.stem,
        question_type: r.question_type,
        difficulty: r.difficulty,
        review_status: r.review_status,
      });
      membersMap.set(gid, list);
    }
  }

  return NextResponse.json({
    groups: groupsRes.rows.map((g) => ({
      ...g,
      id: Number(g.id),
      subject_id: Number(g.subject_id),
      members: membersMap.get(Number(g.id)) || [],
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasPermission(auth.user, "question:create_own") && !hasPermission(auth.user, "question:edit_any")) {
    return NextResponse.json({ error: "无权创建互斥变式组" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const parsed = createGroupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const uniqueQuestionIds = Array.from(new Set(d.question_ids));
    const groupId = await withTransaction(async (client) => {
      if (uniqueQuestionIds.length > 0) {
        const qCheck = await client.query<{
          id: string;
          author_id: string;
          is_locked: boolean;
        }>(
          `SELECT id, author_id, is_locked
           FROM questions
           WHERE id = ANY($1::bigint[])
           FOR UPDATE`,
          [uniqueQuestionIds]
        );
        if (qCheck.rows.length !== uniqueQuestionIds.length) {
          throw Object.assign(new Error("部分题目不存在"), { status: 404 });
        }
        for (const q of qCheck.rows) {
          if (q.is_locked) {
            throw Object.assign(new Error("包含已锁定题目，请先解锁后再编入互斥变式组"), {
              status: 423,
            });
          }
          if (
            Number(q.author_id) !== auth.user.id &&
            !hasPermission(auth.user, "question:edit_any")
          ) {
            throw Object.assign(new Error("无权将他人题目编入互斥变式组（需要 question:edit_any 权限）"), {
              status: 403,
            });
          }
        }
      }

      const res = await client.query<{ id: string }>(
        `INSERT INTO mutex_groups (name, subject_id, notes, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [d.name, d.subject_id, d.notes, auth.user.id]
      );
      const gid = Number(res.rows[0].id);

      if (uniqueQuestionIds.length > 0) {
        await client.query(
          `UPDATE questions
           SET mutex_group_id = $1, updated_at = now(), updated_by = $2
           WHERE id = ANY($3::bigint[])`,
          [gid, auth.user.id, uniqueQuestionIds]
        );
        await client.query(
          `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
           SELECT unnest($1::bigint[]), $2, 'mutex_bind', $3`,
          [uniqueQuestionIds, auth.user.id, `编入互斥变式组「${d.name}」`]
        );
      }

      return gid;
    });

    return NextResponse.json({ id: groupId }, { status: 201 });
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status && status >= 400 && status < 500) {
      return NextResponse.json({ error: (err as Error).message }, { status });
    }
    console.error("Create mutex group error:", err);
    return NextResponse.json({ error: "创建互斥变式组失败" }, { status: 500 });
  }
}
