import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";

export async function GET() {
  const auth = await requireApiPermission("question:create_own");
  if (auth.error) return auth.error;

  const qRes = await query<{
    id: string;
    short_code: string;
    subject_name: string;
    topic_name: string;
    question_type: string;
    difficulty: string;
    stem: string;
    revision_comment: string;
    adjudicator_name: string | null;
    last_adjudicated_at: string | null;
    updated_at: string;
  }>(
    `SELECT q.id, q.short_code, s.name AS subject_name, t.name AS topic_name,
            q.question_type, q.difficulty, q.stem, q.revision_comment,
            adj.display_name AS adjudicator_name, q.last_adjudicated_at, q.updated_at
     FROM questions q
     JOIN subjects s ON s.id = q.subject_id
     JOIN topics t ON t.id = q.topic_id
     LEFT JOIN users adj ON adj.id = q.last_adjudicated_by
     WHERE q.author_id = $1 AND q.review_status = 'needs_revision'
     ORDER BY q.updated_at DESC`,
    [auth.user.id]
  );

  const ids = qRes.rows.map((r) => Number(r.id));
  const commentsByQ = new Map<number, Array<{ reviewer_name: string; vote: string; comment: string }>>();
  if (ids.length > 0) {
    const revRes = await query<{
      question_id: string;
      reviewer_name: string;
      vote: string;
      comment: string;
    }>(
      `SELECT r.question_id, u.display_name AS reviewer_name, r.vote, r.comment
       FROM question_reviews r
       JOIN users u ON u.id = r.reviewer_id
       WHERE r.question_id = ANY($1::bigint[]) AND length(trim(r.comment)) > 0
       ORDER BY r.updated_at DESC`,
      [ids]
    );
    for (const r of revRes.rows) {
      const qid = Number(r.question_id);
      const list = commentsByQ.get(qid) || [];
      list.push({ reviewer_name: r.reviewer_name, vote: r.vote, comment: r.comment });
      commentsByQ.set(qid, list);
    }
  }

  return NextResponse.json({
    items: qRes.rows.map((r) => ({
      ...r,
      id: Number(r.id),
      review_comments: commentsByQ.get(Number(r.id)) || [],
    })),
  });
}
