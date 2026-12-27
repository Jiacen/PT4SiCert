import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission, requireApiUser } from "@/lib/auth";
import { hashPassword } from "@/lib/crypto";
import { getUserRole, RoleKey, roleToStorage } from "@/lib/permissions";

const updateUserSchema = z.object({
  display_name: z.string().trim().min(1).max(64).optional(),
  email: z.string().trim().email("邮箱格式不正确").optional().or(z.literal("")),
  password: z.string().min(6, "新密码至少 6 位").max(128).optional().or(z.literal("")),
  role: z.enum(["reviewer", "author", "manager", "super_admin"]).optional(),
  is_super_admin: z.boolean().optional(),
  permissions: z.array(z.string()).optional(),
  is_active: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiPermission("user:manage");
  if (auth.error) return auth.error;

  const { id } = await context.params;
  const targetId = Number(id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return NextResponse.json({ error: "无效用户 ID" }, { status: 400 });
  }

  try {
    const body = await req.json();
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "参数错误" },
        { status: 400 }
      );
    }

    const existingRes = await query<{
      id: string;
      is_super_admin: boolean;
      permissions: string[];
      is_active: boolean;
    }>(`SELECT id, is_super_admin, permissions, is_active FROM users WHERE id = $1`, [targetId]);
    if (existingRes.rows.length === 0) {
      return NextResponse.json({ error: "用户不存在" }, { status: 404 });
    }
    const existing = existingRes.rows[0];
    const data = parsed.data;

    let nextRole: RoleKey | undefined;
    if (data.role) {
      nextRole = data.role;
    } else if (data.is_super_admin !== undefined || data.permissions !== undefined) {
      nextRole = getUserRole({
        is_super_admin: data.is_super_admin ?? existing.is_super_admin,
        permissions: data.permissions ?? existing.permissions,
      });
    }

    const nextIsSuper =
      nextRole !== undefined ? nextRole === "super_admin" : existing.is_super_admin;

    if ((existing.is_super_admin || nextIsSuper) && !auth.user.is_super_admin) {
      return NextResponse.json({ error: "仅超级管理员可修改超级管理员账号" }, { status: 403 });
    }

    if (targetId === auth.user.id && data.is_active === false) {
      return NextResponse.json({ error: "不能停用当前登录账号" }, { status: 400 });
    }

    if (existing.is_super_admin && (!nextIsSuper || data.is_active === false)) {
      const cntRes = await query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM users WHERE is_super_admin = true AND is_active = true AND id <> $1`,
        [targetId]
      );
      if (Number(cntRes.rows[0].cnt) === 0) {
        return NextResponse.json({ error: "系统至少需保留 1 位启用中的超级管理员" }, { status: 400 });
      }
    }

    const sets: string[] = ["updated_at = now()"];
    const vals: unknown[] = [];

    if (data.display_name !== undefined) {
      vals.push(data.display_name);
      sets.push(`display_name = $${vals.length}`);
    }
    if (data.email !== undefined) {
      vals.push(data.email ? data.email : null);
      sets.push(`email = $${vals.length}`);
    }
    if (data.password) {
      vals.push(hashPassword(data.password));
      sets.push(`password_hash = $${vals.length}`);
    }
    if (nextRole !== undefined) {
      const storage = roleToStorage(nextRole);
      vals.push(storage.is_super_admin);
      sets.push(`is_super_admin = $${vals.length}`);
      vals.push(storage.permissions);
      sets.push(`permissions = $${vals.length}`);
    }
    if (data.is_active !== undefined) {
      vals.push(data.is_active);
      sets.push(`is_active = $${vals.length}`);
    }

    vals.push(targetId);
    await query(`UPDATE users SET ${sets.join(", ")} WHERE id = $${vals.length}`, vals);

    if (data.is_active === false) {
      await query(`DELETE FROM user_sessions WHERE user_id = $1`, [targetId]);
    }

    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const pgErr = err as { code?: string };
    if (pgErr?.code === "23505") {
      return NextResponse.json({ error: "邮箱已被其他账号使用" }, { status: 409 });
    }
    console.error("Update user error:", err);
    return NextResponse.json({ error: "更新用户失败" }, { status: 500 });
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (getUserRole(auth.user) !== "super_admin") {
    return NextResponse.json({ error: "仅超级管理员可删除账号" }, { status: 403 });
  }

  const { id } = await context.params;
  const targetId = Number(id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return NextResponse.json({ error: "无效用户 ID" }, { status: 400 });
  }
  if (targetId === auth.user.id) {
    return NextResponse.json({ error: "不能删除当前登录账号" }, { status: 400 });
  }

  try {
    await withTransaction(async (client) => {
      const targetRes = await client.query<{
        id: string;
        username: string;
        display_name: string;
        is_super_admin: boolean;
        is_active: boolean;
      }>(
        `SELECT id, username, display_name, is_super_admin, is_active
         FROM users
         WHERE id = $1
         FOR UPDATE`,
        [targetId]
      );
      if (targetRes.rows.length === 0) {
        throw Object.assign(new Error("用户不存在"), { status: 404 });
      }
      const target = targetRes.rows[0];

      if (target.is_super_admin && target.is_active) {
        const superRows = await client.query<{ id: string }>(
          `SELECT id
           FROM users
           WHERE is_super_admin = true AND is_active = true
           ORDER BY id ASC
           FOR UPDATE`
        );
        const remainingSupers = superRows.rows.filter((row) => Number(row.id) !== targetId);
        if (remainingSupers.length === 0) {
          throw Object.assign(new Error("系统至少需保留 1 位启用中的超级管理员"), { status: 400 });
        }
      }

      const refRes = await client.query<{
        questions_cnt: string;
        reviews_cnt: string;
        logs_cnt: string;
        mutex_cnt: string;
        blueprints_cnt: string;
        papers_cnt: string;
        pilots_cnt: string;
        media_cnt: string;
        blocked_cnt: string;
        settings_cnt: string;
      }>(
        `SELECT
           (SELECT count(*) FROM questions WHERE author_id = $1 OR created_by = $1 OR updated_by = $1 OR last_adjudicated_by = $1)::text AS questions_cnt,
           (SELECT count(*) FROM question_reviews WHERE reviewer_id = $1)::text AS reviews_cnt,
           (SELECT count(*) FROM question_audit_logs WHERE actor_id = $1)::text AS logs_cnt,
           (SELECT count(*) FROM mutex_groups WHERE created_by = $1)::text AS mutex_cnt,
           (SELECT count(*) FROM exam_blueprints WHERE created_by = $1)::text AS blueprints_cnt,
           (SELECT count(*) FROM exam_papers WHERE created_by = $1)::text AS papers_cnt,
           (SELECT count(*) FROM paper_pilot_runs WHERE tester_id = $1)::text AS pilots_cnt,
           (SELECT count(*) FROM media_assets WHERE uploaded_by = $1)::text AS media_cnt,
           (SELECT count(*) FROM blocked_question_stems WHERE blocked_by = $1)::text AS blocked_cnt,
           (SELECT count(*) FROM system_settings WHERE updated_by = $1)::text AS settings_cnt`,
        [targetId]
      );
      const r = refRes.rows[0];
      const reasons: string[] = [];
      if (Number(r.questions_cnt) > 0) reasons.push(`题目关联 ${r.questions_cnt} 条`);
      if (Number(r.reviews_cnt) > 0) reasons.push(`众评记录 ${r.reviews_cnt} 条`);
      if (Number(r.logs_cnt) > 0) reasons.push(`审计日志 ${r.logs_cnt} 条`);
      if (Number(r.mutex_cnt) > 0) reasons.push(`互斥变式组 ${r.mutex_cnt} 组`);
      if (Number(r.blueprints_cnt) > 0) reasons.push(`组卷模板 ${r.blueprints_cnt} 套`);
      if (Number(r.papers_cnt) > 0) reasons.push(`组卷记录 ${r.papers_cnt} 份`);
      if (Number(r.pilots_cnt) > 0) reasons.push(`考前试做 ${r.pilots_cnt} 条`);
      if (Number(r.media_cnt) > 0) reasons.push(`上传图片 ${r.media_cnt} 张`);
      if (Number(r.blocked_cnt) > 0) reasons.push(`黑名单记录 ${r.blocked_cnt} 条`);
      if (Number(r.settings_cnt) > 0) reasons.push(`后台配置 ${r.settings_cnt} 条`);

      if (reasons.length > 0) {
        throw Object.assign(
          new Error(
            `账号「${target.display_name}」已有历史业务记录（${reasons.join("、")}），为保留审计追溯禁止删除，请点「编辑」改用「停用账号」。`
          ),
          { status: 409 }
        );
      }

      await client.query(`DELETE FROM user_sessions WHERE user_id = $1`, [targetId]);
      await client.query(`DELETE FROM users WHERE id = $1`, [targetId]);
    });

    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status;
    if (status) {
      return NextResponse.json({ error: (err as Error).message }, { status });
    }
    const pgErr = err as { code?: string };
    if (pgErr?.code === "23503") {
      return NextResponse.json(
        { error: "该账号存在历史关联业务数据，禁止删除，请改用「停用账号」" },
        { status: 409 }
      );
    }
    console.error("Delete user error:", err);
    return NextResponse.json({ error: "删除用户失败" }, { status: 500 });
  }
}
