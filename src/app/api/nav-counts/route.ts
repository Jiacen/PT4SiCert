import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export async function GET() {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;

  const u = auth.user;
  const needRevisions = hasPermission(u, "question:create_own");
  const needReview = hasPermission(u, "review:vote");
  const needPilot = hasPermission(u, "paper:pilot");
  const needAdjudicate = hasPermission(u, "review:adjudicate");

  const res = await query<{
    my_revisions: string;
    unvoted_pending: string;
    my_pending_pilots: string;
    disputes: string;
    pending_review: string;
    adjudicate_total: string;
  }>(
    `SELECT
       CASE WHEN $2::boolean THEN (
         SELECT count(*) FROM questions
         WHERE author_id = $1 AND review_status = 'needs_revision'
       ) ELSE 0 END::text AS my_revisions,
       CASE WHEN $3::boolean THEN (
         SELECT count(*) FROM questions q
         WHERE q.review_status = 'pending'
           AND q.has_unresolved_dispute = false
           AND ($6::boolean OR q.created_by IS NULL OR q.created_by <> $1)
           AND NOT EXISTS (
             SELECT 1 FROM question_reviews r
             WHERE r.question_id = q.id AND r.reviewer_id = $1
           )
       ) ELSE 0 END::text AS unvoted_pending,
       CASE WHEN $4::boolean THEN (
         SELECT count(*) FROM paper_pilot_runs
         WHERE tester_id = $1 AND status IN ('assigned', 'in_progress')
       ) ELSE 0 END::text AS my_pending_pilots,
       CASE WHEN $5::boolean THEN (
         SELECT count(*) FROM questions
         WHERE has_unresolved_dispute = true AND review_status <> 'retired'
       ) ELSE 0 END::text AS disputes,
       CASE WHEN $5::boolean THEN (
         SELECT count(*) FROM questions
         WHERE review_status = 'pending' AND has_unresolved_dispute = false
       ) ELSE 0 END::text AS pending_review,
       CASE WHEN $5::boolean THEN (
         SELECT count(*) FROM questions
         WHERE (has_unresolved_dispute = true AND review_status <> 'retired')
            OR review_status = 'pending'
       ) ELSE 0 END::text AS adjudicate_total`,
    [u.id, needRevisions, needReview, needPilot, needAdjudicate, u.is_super_admin]
  );

  const row = res.rows[0];
  return NextResponse.json({
    my_revisions: Number(row?.my_revisions || 0),
    unvoted_pending: Number(row?.unvoted_pending || 0),
    my_pending_pilots: Number(row?.my_pending_pilots || 0),
    disputes: Number(row?.disputes || 0),
    pending_review: Number(row?.pending_review || 0),
    adjudicate_total: Number(row?.adjudicate_total || 0),
  });
}
