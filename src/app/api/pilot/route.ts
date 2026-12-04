import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiPermission, requireApiUser } from "@/lib/auth";
import { hasAnyPermission, hasPermission } from "@/lib/permissions";

export async function GET() {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasAnyPermission(auth.user, ["paper:pilot", "paper:manage"])) {
    return NextResponse.json({ error: "无权查看试做任务" }, { status: 403 });
  }

  const canSeeAll = hasPermission(auth.user, "paper:manage");
  const params: unknown[] = canSeeAll ? [] : [auth.user.id];
  const where = canSeeAll ? "" : "WHERE r.tester_id = $1";

  const res = await query<{
    id: string;
    paper_id: string;
    paper_code: string;
    paper_title: string;
    tester_id: string;
    tester_name: string;
    status: string;
    total_seconds: number | null;
    correct_count: number;
    total_count: number;
    flagged_count: number;
    answered_count: string;
    started_at: string | null;
    completed_at: string | null;
    created_at: string;
  }>(
    `SELECT r.*, p.paper_code, p.title AS paper_title, u.display_name AS tester_name,
            (SELECT count(*) FROM paper_pilot_answers a WHERE a.run_id = r.id AND length(trim(a.submitted_answer)) > 0)::text AS answered_count
     FROM paper_pilot_runs r
     JOIN exam_papers p ON p.id = r.paper_id
     JOIN users u ON u.id = r.tester_id
     ${where}
     ORDER BY r.id DESC
     LIMIT 100`,
    params
  );

  return NextResponse.json({
    runs: res.rows.map((r) => ({
      ...r,
      id: Number(r.id),
      paper_id: Number(r.paper_id),
      tester_id: Number(r.tester_id),
      answered_count: Number(r.answered_count),
      is_mine: Number(r.tester_id) === auth.user.id,
    })),
  });
}

const assignSchema = z.object({
  paper_id: z.number().int().positive(),
  tester_id: z.number().int().positive(),
});

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("paper:manage");
  if (auth.error) return auth.error;

  try {
    const body = await req.json();
    const parsed = assignSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数错误" }, { status: 400 });
    }
    const { paper_id, tester_id } = parsed.data;

    const runId = await withTransaction(async (client) => {
      const pRes = await client.query<{ id: string; status: string }>(
        `SELECT id, status FROM exam_papers WHERE id = $1 FOR UPDATE`,
        [paper_id]
      );
      if (pRes.rows.length === 0) throw Object.assign(new Error("试卷不存在"), { status: 404 });

      const itemRes = await client.query<{ question_id: string }>(
        `SELECT question_id FROM exam_paper_items WHERE paper_id = $1 ORDER BY seq_no ASC`,
        [paper_id]
      );
      if (itemRes.rows.length === 0) {
        throw Object.assign(new Error("试卷内暂无题目"), { status: 400 });
      }

      const rRes = await client.query<{ id: string }>(
        `INSERT INTO paper_pilot_runs (paper_id, tester_id, status, total_count)
         VALUES ($1, $2, 'assigned', $3)
         RETURNING id`,
        [paper_id, tester_id, itemRes.rows.length]
      );
      const rid = Number(rRes.rows[0].id);

      const qIds = itemRes.rows.map((r) => Number(r.question_id));
      await client.query(
        `INSERT INTO paper_pilot_answers (run_id, question_id)
         SELECT $1, unnest($2::bigint[])`,
        [rid, qIds]
      );

      if (pRes.rows[0].status === "draft") {
        await client.query(
          `UPDATE exam_papers SET status = 'piloting', updated_at = now() WHERE id = $1`,
          [paper_id]
        );
      }
      return rid;
    });

    return NextResponse.json({ id: runId }, { status: 201 });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "指派试做失败" },
      { status }
    );
  }
}
