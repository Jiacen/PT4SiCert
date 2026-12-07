import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { getUserRole, hasAnyPermission } from "@/lib/permissions";

export async function GET() {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  const canSeeUsers = hasAnyPermission(auth.user, ["question:view_all", "paper:manage"]);
  const isSuper = getUserRole(auth.user) === "super_admin";

  const [groupsRes, subjectsRes, topicsRes, coursesRes, usersRes] = await Promise.all([
    query<{ id: string; name: string; sort_order: number }>(
      `SELECT id, name, sort_order FROM display_groups ORDER BY sort_order ASC, id ASC`
    ),
    query<{
      id: string;
      display_group_id: string;
      code: string;
      name: string;
      sort_order: number;
      is_active: boolean;
      question_count: string;
      approved_count: string;
    }>(
      `SELECT s.id, s.display_group_id, s.code, s.name, s.sort_order, s.is_active,
              count(q.id)::text AS question_count,
              count(q.id) FILTER (WHERE q.review_status = 'approved')::text AS approved_count
       FROM subjects s
       LEFT JOIN questions q ON q.subject_id = s.id AND q.review_status <> 'retired'
       GROUP BY s.id
       ORDER BY s.sort_order ASC, s.id ASC`
    ),
    query<{
      id: string;
      subject_id: string;
      name: string;
      description: string;
      sort_order: number;
      is_active: boolean;
      question_count: string;
    }>(
      `SELECT t.id, t.subject_id, t.name, t.description, t.sort_order, t.is_active,
              count(q.id)::text AS question_count
       FROM topics t
       LEFT JOIN questions q ON q.topic_id = t.id AND q.review_status <> 'retired'
       GROUP BY t.id
       ORDER BY t.subject_id ASC, t.sort_order ASC, t.id ASC`
    ),
    query<{
      id: string;
      code: string;
      title: string;
      display_group_id: string | null;
      is_active: boolean;
    }>(
      `SELECT id, code, title, display_group_id, is_active
       FROM courses
       ORDER BY code ASC`
    ),
    canSeeUsers
      ? query<{ id: string; username: string; display_name: string; is_active: boolean }>(
          `SELECT id, username, display_name, is_active FROM users ORDER BY display_name ASC`
        )
      : Promise.resolve({ rows: [] as Array<{ id: string; username: string; display_name: string; is_active: boolean }> }),
  ]);

  return NextResponse.json({
    display_groups: groupsRes.rows.map((g) => ({ ...g, id: Number(g.id) })),
    subjects: subjectsRes.rows.map((s) => ({
      ...s,
      id: Number(s.id),
      display_group_id: Number(s.display_group_id),
      question_count: Number(s.question_count),
      approved_count: Number(s.approved_count),
    })),
    topics: topicsRes.rows.map((t) => ({
      ...t,
      id: Number(t.id),
      subject_id: Number(t.subject_id),
      question_count: Number(t.question_count),
    })),
    courses: coursesRes.rows.map((c) => ({
      ...c,
      id: Number(c.id),
      display_group_id: c.display_group_id ? Number(c.display_group_id) : null,
    })),
    users: usersRes.rows.map((u) => ({
      id: Number(u.id),
      display_name: u.display_name,
      is_active: u.is_active,
      ...(isSuper ? { username: u.username } : {}),
    })),
  });
}
