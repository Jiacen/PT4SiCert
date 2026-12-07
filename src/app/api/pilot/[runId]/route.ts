import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { query, withTransaction } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { cleanText } from "@/lib/normalize";
import { gradeAnswer, round2 } from "@/lib/scoring";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;

  const { runId } = await context.params;
  const rid = Number(runId);
  if (!Number.isInteger(rid) || rid <= 0) {
    return NextResponse.json({ error: "无效试做任务 ID" }, { status: 400 });
  }

  const runRes = await query<{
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
    obtained_score: string;
    max_score: string;
    pass_score: string;
    is_passed: boolean | null;
    score_single: string;
    score_multiple: string;
    score_blank: string;
    started_at: string | null;
    completed_at: string | null;
  }>(
    `SELECT r.*, p.paper_code, p.title AS paper_title,
            p.score_single, p.score_multiple, p.score_blank,
            u.display_name AS tester_name
     FROM paper_pilot_runs r
     JOIN exam_papers p ON p.id = r.paper_id
     JOIN users u ON u.id = r.tester_id
     WHERE r.id = $1`,
    [rid]
  );
  if (runRes.rows.length === 0) {
    return NextResponse.json({ error: "试做任务不存在" }, { status: 404 });
  }
  const run = runRes.rows[0];
  const isTester = Number(run.tester_id) === auth.user.id;
  if (!isTester && !hasPermission(auth.user, "paper:manage")) {
    return NextResponse.json({ error: "无权访问他人试做任务" }, { status: 403 });
  }

  const showAnswers = run.status === "completed";

  const itemsRes = await query<{
    seq_no: number;
    question_id: string;
    short_code: string;
    subject_name: string;
    topic_name: string;
    question_type: "single" | "multiple" | "blank";
    difficulty: "easy" | "medium" | "hard";
    stem: string;
    stem_media_ids: string[];
    correct_answer: string;
    analysis: string;
    submitted_answer: string;
    is_correct: boolean | null;
    earned_score: string;
    max_score: string;
    score_ratio: string | null;
    elapsed_seconds: number | null;
    is_flagged: boolean;
    flag_comment: string;
  }>(
    `SELECT COALESCE(i.seq_no, ROW_NUMBER() OVER (ORDER BY a.id ASC))::int AS seq_no,
            q.id AS question_id, q.short_code, s.name AS subject_name,
            t.name AS topic_name, q.question_type, q.difficulty, q.stem, q.stem_media_ids,
            q.correct_answer, q.analysis,
            a.submitted_answer, a.is_correct, a.earned_score, a.max_score, a.score_ratio,
            a.elapsed_seconds, a.is_flagged, a.flag_comment
     FROM paper_pilot_answers a
     JOIN questions q ON q.id = a.question_id
     JOIN subjects s ON s.id = q.subject_id
     JOIN topics t ON t.id = q.topic_id
     LEFT JOIN exam_paper_items i ON i.paper_id = $2 AND i.question_id = a.question_id
     WHERE a.run_id = $1
     ORDER BY COALESCE(i.seq_no, 999999) ASC, a.id ASC`,
    [rid, Number(run.paper_id)]
  );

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

  return NextResponse.json({
    run: {
      ...run,
      id: Number(run.id),
      paper_id: Number(run.paper_id),
      tester_id: Number(run.tester_id),
      obtained_score: Number(run.obtained_score ?? 0),
      max_score: Number(run.max_score ?? 100),
      pass_score: Number(run.pass_score ?? 60),
      is_passed: run.is_passed,
      score_single: Number(run.score_single ?? 1),
      score_multiple: Number(run.score_multiple ?? 2),
      score_blank: Number(run.score_blank ?? 2),
      is_tester: isTester,
    },
    items: itemsRes.rows.map((r) => {
      const fallbackMax =
        r.question_type === "single"
          ? Number(run.score_single ?? 1)
          : r.question_type === "multiple"
          ? Number(run.score_multiple ?? 2)
          : Number(run.score_blank ?? 2);
      const itemMax = Number(r.max_score || 0) > 0 ? Number(r.max_score) : fallbackMax;
      return {
        seq_no: r.seq_no,
        question_id: Number(r.question_id),
        short_code: r.short_code,
        subject_name: r.subject_name,
        topic_name: r.topic_name,
        question_type: r.question_type,
        difficulty: r.difficulty,
        stem: r.stem,
        stem_media_ids: (r.stem_media_ids || []).map(Number),
        options: optsByQ.get(Number(r.question_id)) || [],
        submitted_answer: r.submitted_answer,
        is_correct: showAnswers ? r.is_correct : null,
        earned_score: showAnswers ? Number(r.earned_score ?? 0) : null,
        max_score: itemMax,
        score_ratio: showAnswers && r.score_ratio !== null ? Number(r.score_ratio) : null,
        correct_answer: showAnswers ? r.correct_answer : null,
        analysis: showAnswers ? r.analysis : null,
        elapsed_seconds: r.elapsed_seconds,
        is_flagged: r.is_flagged,
        flag_comment: r.flag_comment,
      };
    }),
  });
}

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save_answer"),
    question_id: z.number().int().positive(),
    submitted_answer: z.string().max(500),
    elapsed_seconds: z.number().int().min(0).max(7200).optional().default(0),
    is_flagged: z.boolean().optional().default(false),
    flag_comment: z.string().max(500).optional().default(""),
  }),
  z.object({
    action: z.literal("complete"),
    total_seconds: z.number().int().min(1).max(86400).optional(),
  }),
]);

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ runId: string }> }
) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasPermission(auth.user, "paper:pilot")) {
    return NextResponse.json({ error: "缺少 paper:pilot 试做权限" }, { status: 403 });
  }

  const { runId } = await context.params;
  const rid = Number(runId);
  if (!Number.isInteger(rid) || rid <= 0) {
    return NextResponse.json({ error: "无效试做任务 ID" }, { status: 400 });
  }

  try {
    const body = await req.json();
    const parsed = postSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "参数错误" }, { status: 400 });
    }
    const d = parsed.data;

    const out = await withTransaction(async (client) => {
      const rRes = await client.query<{
        id: string;
        paper_id: string;
        tester_id: string;
        status: string;
        started_at: string | null;
        pass_score: string;
        score_single: string;
        score_multiple: string;
        score_blank: string;
      }>(
        `SELECT r.id, r.paper_id, r.tester_id, r.status, r.started_at,
                COALESCE(r.pass_score, p.pass_score, 60) AS pass_score,
                COALESCE(p.score_single, 1) AS score_single,
                COALESCE(p.score_multiple, 2) AS score_multiple,
                COALESCE(p.score_blank, 2) AS score_blank
         FROM paper_pilot_runs r
         JOIN exam_papers p ON p.id = r.paper_id
         WHERE r.id = $1 FOR UPDATE OF r`,
        [rid]
      );
      if (rRes.rows.length === 0) throw Object.assign(new Error("试做任务不存在"), { status: 404 });
      const run = rRes.rows[0];
      if (Number(run.tester_id) !== auth.user.id) {
        throw Object.assign(new Error("仅被指派的试做人本人可提交作答"), { status: 403 });
      }
      if (run.status === "completed") {
        throw Object.assign(new Error("该试做任务已完成交卷，不可重复修改"), { status: 400 });
      }

      if (d.action === "save_answer") {
        await client.query(
          `UPDATE paper_pilot_runs
           SET status = 'in_progress',
               started_at = COALESCE(started_at, now())
           WHERE id = $1`,
          [rid]
        );
        await client.query(
          `UPDATE paper_pilot_answers
           SET submitted_answer = $1,
               elapsed_seconds = COALESCE(elapsed_seconds, 0) + $2,
               is_flagged = $3,
               flag_comment = $4,
               answered_at = now()
           WHERE run_id = $5 AND question_id = $6`,
          [
            cleanText(d.submitted_answer),
            d.elapsed_seconds,
            d.is_flagged,
            cleanText(d.flag_comment),
            rid,
            d.question_id,
          ]
        );
        return { saved: true };
      }

      // action === "complete": 按试卷真实分值判分（多选题：错/多选0分，少选得一半，全对满分）
      const sScore = Number(run.score_single ?? 1);
      const mScore = Number(run.score_multiple ?? 2);
      const bScore = Number(run.score_blank ?? 2);
      const passScore = Number(run.pass_score ?? 60);

      const ansRes = await client.query<{
        id: string;
        question_id: string;
        submitted_answer: string;
        is_flagged: boolean;
        elapsed_seconds: number | null;
        max_score: string;
        question_type: "single" | "multiple" | "blank";
        correct_answer: string;
      }>(
        `SELECT a.id, a.question_id, a.submitted_answer, a.is_flagged, a.elapsed_seconds,
                a.max_score, q.question_type, q.correct_answer
         FROM paper_pilot_answers a
         JOIN questions q ON q.id = a.question_id
         WHERE a.run_id = $1`,
        [rid]
      );

      let correctCount = 0;
      let partialCount = 0;
      let flaggedCount = 0;
      let sumSeconds = 0;
      let obtainedScore = 0;
      let maxScoreTotal = 0;

      const updIds: number[] = [];
      const updCorrect: boolean[] = [];
      const updEarned: number[] = [];
      const updMax: number[] = [];
      const updRatio: number[] = [];

      for (const a of ansRes.rows) {
        const fallbackMax =
          a.question_type === "single" ? sScore : a.question_type === "multiple" ? mScore : bScore;
        const itemMax = Number(a.max_score || 0) > 0 ? Number(a.max_score) : fallbackMax;
        const g = gradeAnswer(a.question_type, a.submitted_answer, a.correct_answer, itemMax);
        if (g.isCorrect) correctCount++;
        else if (g.isPartial) partialCount++;
        obtainedScore = round2(obtainedScore + g.earnedScore);
        maxScoreTotal = round2(maxScoreTotal + g.maxScore);

        updIds.push(Number(a.id));
        updCorrect.push(g.isCorrect);
        updEarned.push(g.earnedScore);
        updMax.push(g.maxScore);
        updRatio.push(g.scoreRatio);

        if (a.is_flagged) flaggedCount++;
        sumSeconds += a.elapsed_seconds || 0;
      }

      if (updIds.length > 0) {
        await client.query(
          `UPDATE paper_pilot_answers AS a
           SET is_correct = u.ic,
               earned_score = u.es,
               max_score = u.ms,
               score_ratio = u.sr
           FROM unnest($1::bigint[], $2::boolean[], $3::numeric[], $4::numeric[], $5::numeric[])
                AS u(id, ic, es, ms, sr)
           WHERE a.id = u.id`,
          [updIds, updCorrect, updEarned, updMax, updRatio]
        );
      }

      const elapsedFromStart = run.started_at
        ? Math.max(1, Math.round((Date.now() - new Date(run.started_at).getTime()) / 1000))
        : sumSeconds;
      const totalSeconds = d.total_seconds || Math.max(sumSeconds, elapsedFromStart);
      const isPassed = obtainedScore >= passScore;

      await client.query(
        `UPDATE paper_pilot_runs
         SET status = 'completed',
             correct_count = $1,
             total_count = $2,
             flagged_count = $3,
             total_seconds = $4,
             obtained_score = $5,
             max_score = $6,
             pass_score = $7,
             is_passed = $8,
             completed_at = now()
         WHERE id = $9`,
        [
          correctCount,
          ansRes.rows.length,
          flaggedCount,
          totalSeconds,
          obtainedScore,
          maxScoreTotal,
          passScore,
          isPassed,
          rid,
        ]
      );

      return {
        completed: true,
        correct_count: correctCount,
        partial_count: partialCount,
        total_count: ansRes.rows.length,
        flagged_count: flaggedCount,
        obtained_score: obtainedScore,
        max_score: maxScoreTotal,
        pass_score: passScore,
        is_passed: isPassed,
        total_seconds: totalSeconds,
      };
    });

    return NextResponse.json({ ok: true, ...out });
  } catch (err) {
    const status = (err as { status?: number })?.status || 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "提交试做失败" },
      { status }
    );
  }
}
