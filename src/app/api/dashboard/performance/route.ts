import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { getUserRole, getRoleDefinition } from "@/lib/permissions";
import { computeDifficultySuggestion, getAnalyticsThresholds } from "@/lib/thresholds";

/**
 * 仅超级管理员可见的双维度实测分析接口：
 * 1. 题目实测与难度建议（仅统计当前最新 content_version 的无争议样本，剔除差评与标疑）
 * 2. 教师实测水平分析（仅超管可见；差评/标疑及后续被证实修订的错题自动免责平反，按产品线拆解擅长领域）
 */
export async function GET() {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (getUserRole(auth.user) !== "super_admin") {
    return NextResponse.json({ error: "仅超级管理员可查看题目与教师实测分析" }, { status: 403 });
  }

  const [thresholds, qPerfRes, usersRes, blindRowsRes, pilotRunsRes, pilotAnsRes] =
    await Promise.all([
      getAnalyticsThresholds(),
      query<{
        id: string;
        short_code: string;
        subject_id: string;
        subject_name: string;
        topic_name: string;
        question_type: "single" | "multiple" | "blank";
        difficulty: "easy" | "medium" | "hard";
        review_status: string;
        is_locked: boolean;
        stem: string;
        content_version: number;
        sample_count: string;
        avg_ratio: string | null;
        full_cnt: string;
        partial_cnt: string;
        avg_sec: string | null;
        disputed_cnt: string;
      }>(`
        WITH raw_attempts AS (
          SELECT r.question_id, r.reviewer_id AS user_id,
                 r.blind_score_ratio::float8 AS ratio, r.elapsed_seconds,
                 (r.vote = 'bad') AS is_disputed, r.updated_at AS ts
          FROM question_reviews r
          JOIN questions q ON q.id = r.question_id
          WHERE q.review_status <> 'retired'
            AND r.blind_answer IS NOT NULL
            AND r.blind_score_ratio IS NOT NULL
            AND r.question_content_version = q.content_version
          UNION ALL
          SELECT a.question_id, pr.tester_id AS user_id,
                 a.score_ratio::float8 AS ratio, a.elapsed_seconds,
                 a.is_flagged AS is_disputed, COALESCE(a.answered_at, pr.completed_at, pr.created_at) AS ts
          FROM paper_pilot_answers a
          JOIN paper_pilot_runs pr ON pr.id = a.run_id
          JOIN questions q ON q.id = a.question_id
          WHERE q.review_status <> 'retired'
            AND pr.status = 'completed'
            AND a.score_ratio IS NOT NULL
            AND a.question_content_version = q.content_version
        ),
        clean_per_user AS (
          SELECT DISTINCT ON (question_id, user_id)
                 question_id, user_id, ratio, elapsed_seconds
          FROM raw_attempts
          WHERE is_disputed = false
          ORDER BY question_id, user_id, ts DESC
        ),
        agg_clean AS (
          SELECT question_id,
                 count(*)::text AS sample_count,
                 avg(ratio)::text AS avg_ratio,
                 count(*) FILTER (WHERE ratio >= 0.99)::text AS full_cnt,
                 count(*) FILTER (WHERE ratio >= 0.49 AND ratio < 0.99)::text AS partial_cnt,
                 avg(elapsed_seconds) FILTER (WHERE elapsed_seconds IS NOT NULL AND elapsed_seconds > 0)::text AS avg_sec
          FROM clean_per_user
          GROUP BY question_id
        ),
        agg_dispute AS (
          SELECT question_id, count(*)::text AS disputed_cnt
          FROM raw_attempts
          WHERE is_disputed = true
          GROUP BY question_id
        )
        SELECT q.id, q.short_code, q.subject_id, s.name AS subject_name, t.name AS topic_name,
               q.question_type, q.difficulty, q.review_status, q.is_locked, q.stem, q.content_version,
               COALESCE(c.sample_count, '0') AS sample_count,
               c.avg_ratio,
               COALESCE(c.full_cnt, '0') AS full_cnt,
               COALESCE(c.partial_cnt, '0') AS partial_cnt,
               c.avg_sec,
               COALESCE(d.disputed_cnt, '0') AS disputed_cnt
        FROM questions q
        JOIN subjects s ON s.id = q.subject_id
        JOIN topics t ON t.id = q.topic_id
        LEFT JOIN agg_clean c ON c.question_id = q.id
        LEFT JOIN agg_dispute d ON d.question_id = q.id
        WHERE COALESCE(c.sample_count::int, 0) > 0 OR COALESCE(d.disputed_cnt::int, 0) > 0
        ORDER BY COALESCE(c.sample_count::int, 0) DESC, q.id DESC
        LIMIT 300
      `),
      query<{
        id: string;
        username: string;
        display_name: string;
        is_super_admin: boolean;
        permissions: string[];
        is_active: boolean;
      }>(`SELECT id, username, display_name, is_super_admin, permissions, is_active FROM users ORDER BY id ASC`),
      query<{
        reviewer_id: string;
        question_id: string;
        subject_id: string;
        subject_name: string;
        vote: string;
        blind_score_ratio: string;
        elapsed_seconds: number | null;
        question_content_version: number;
        current_content_version: number;
      }>(`
        SELECT r.reviewer_id, r.question_id, q.subject_id, s.name AS subject_name,
               r.vote, r.blind_score_ratio::text, r.elapsed_seconds,
               r.question_content_version, q.content_version AS current_content_version
        FROM question_reviews r
        JOIN questions q ON q.id = r.question_id
        JOIN subjects s ON s.id = q.subject_id
        WHERE r.blind_answer IS NOT NULL
          AND r.blind_score_ratio IS NOT NULL
      `),
      query<{
        tester_id: string;
        obtained_score: string;
        max_score: string;
        is_passed: boolean | null;
        total_seconds: number | null;
        flagged_count: number;
      }>(`
        SELECT tester_id, obtained_score::text, max_score::text, is_passed, total_seconds, flagged_count
        FROM paper_pilot_runs
        WHERE status = 'completed'
      `),
      query<{
        tester_id: string;
        question_id: string;
        subject_id: string;
        subject_name: string;
        score_ratio: string;
        is_flagged: boolean;
        elapsed_seconds: number | null;
        question_content_version: number;
        current_content_version: number;
      }>(`
        SELECT pr.tester_id, a.question_id, q.subject_id, s.name AS subject_name,
               a.score_ratio::text, a.is_flagged, a.elapsed_seconds,
               a.question_content_version, q.content_version AS current_content_version
        FROM paper_pilot_answers a
        JOIN paper_pilot_runs pr ON pr.id = a.run_id
        JOIN questions q ON q.id = a.question_id
        JOIN subjects s ON s.id = q.subject_id
        WHERE pr.status = 'completed'
          AND a.score_ratio IS NOT NULL
      `),
    ]);

  // 1. 整理题目维度实测统计与建议
  const questionStats = qPerfRes.rows
    .map((r) => {
      const sampleCount = Number(r.sample_count || 0);
      const avgScoreRatePct =
        r.avg_ratio !== null ? Math.round(Number(r.avg_ratio) * 1000) / 10 : null;
      const fullRatePct =
        sampleCount > 0 ? Math.round((Number(r.full_cnt || 0) * 1000) / sampleCount) / 10 : null;
      const partialRatePct =
        sampleCount > 0 ? Math.round((Number(r.partial_cnt || 0) * 1000) / sampleCount) / 10 : null;
      const suggestion = computeDifficultySuggestion(
        r.difficulty,
        r.question_type,
        sampleCount,
        avgScoreRatePct,
        fullRatePct,
        partialRatePct,
        thresholds
      );
      return {
        id: Number(r.id),
        short_code: r.short_code,
        subject_id: Number(r.subject_id),
        subject_name: r.subject_name,
        topic_name: r.topic_name,
        question_type: r.question_type,
        difficulty: r.difficulty,
        review_status: r.review_status,
        is_locked: r.is_locked,
        stem: r.stem,
        content_version: Number(r.content_version || 1),
        sample_count: sampleCount,
        avg_score_rate_pct: avgScoreRatePct,
        full_correct_rate_pct: fullRatePct,
        partial_rate_pct: partialRatePct,
        avg_elapsed_seconds: r.avg_sec ? Math.round(Number(r.avg_sec)) : null,
        disputed_count: Number(r.disputed_cnt || 0),
        ...suggestion,
      };
    })
    .sort((a, b) => {
      const aAlert = (a.suspect_wrong_key ? 4 : 0) + (a.suggested_difficulty ? 2 : 0) + (a.multi_partial_warn ? 1 : 0);
      const bAlert = (b.suspect_wrong_key ? 4 : 0) + (b.suggested_difficulty ? 2 : 0) + (b.multi_partial_warn ? 1 : 0);
      if (bAlert !== aAlert) return bAlert - aAlert;
      return b.sample_count - a.sample_count;
    });

  // 2. 整理教师维度实测水平统计（含争议免责 + content_version 自动平反 + 分产品拆解）
  type TeacherAcc = {
    user_id: number;
    username: string;
    display_name: string;
    role: string;
    role_label: string;
    is_active: boolean;
    clean_blind_count: number;
    clean_blind_ratio_sum: number;
    clean_blind_sec_sum: number;
    clean_blind_sec_cnt: number;
    exempted_blind_count: number;
    pilot_completed_runs: number;
    pilot_score_sum: number;
    pilot_pass_cnt: number;
    pilot_clean_q_count: number;
    pilot_clean_ratio_sum: number;
    pilot_flagged_count: number;
    pilot_exempted_count: number;
    dispute_flags_total: number;
    confirmed_revisions_caught: number;
    bySubject: Map<number, { subject_id: number; subject_name: string; count: number; ratio_sum: number }>;
  };

  const tMap = new Map<number, TeacherAcc>();
  for (const u of usersRes.rows) {
    const uid = Number(u.id);
    const roleKey = getUserRole(u);
    const roleDef = getRoleDefinition(roleKey);
    tMap.set(uid, {
      user_id: uid,
      username: u.username,
      display_name: u.display_name,
      role: roleKey,
      role_label: roleDef.label,
      is_active: u.is_active,
      clean_blind_count: 0,
      clean_blind_ratio_sum: 0,
      clean_blind_sec_sum: 0,
      clean_blind_sec_cnt: 0,
      exempted_blind_count: 0,
      pilot_completed_runs: 0,
      pilot_score_sum: 0,
      pilot_pass_cnt: 0,
      pilot_clean_q_count: 0,
      pilot_clean_ratio_sum: 0,
      pilot_flagged_count: 0,
      pilot_exempted_count: 0,
      dispute_flags_total: 0,
      confirmed_revisions_caught: 0,
      bySubject: new Map(),
    });
  }

  const addSubjectSample = (acc: TeacherAcc, sid: number, sName: string, ratio: number) => {
    const existing = acc.bySubject.get(sid);
    if (existing) {
      existing.count += 1;
      existing.ratio_sum += ratio;
    } else {
      acc.bySubject.set(sid, { subject_id: sid, subject_name: sName, count: 1, ratio_sum: ratio });
    }
  };

  for (const r of blindRowsRes.rows) {
    const acc = tMap.get(Number(r.reviewer_id));
    if (!acc) continue;
    const ratio = Number(r.blind_score_ratio);
    const wasBad = r.vote === "bad";
    const revisedAfter = Number(r.current_content_version || 1) > Number(r.question_content_version || 1);
    if (wasBad) {
      acc.dispute_flags_total += 1;
      if (revisedAfter) acc.confirmed_revisions_caught += 1;
    }
    const isExempt = wasBad || (ratio < 0.99 && revisedAfter);
    if (isExempt) {
      if (ratio < 0.99) acc.exempted_blind_count += 1;
      continue;
    }
    acc.clean_blind_count += 1;
    acc.clean_blind_ratio_sum += ratio;
    if (r.elapsed_seconds && r.elapsed_seconds > 0) {
      acc.clean_blind_sec_sum += r.elapsed_seconds;
      acc.clean_blind_sec_cnt += 1;
    }
    addSubjectSample(acc, Number(r.subject_id), r.subject_name, ratio);
  }

  for (const pr of pilotRunsRes.rows) {
    const acc = tMap.get(Number(pr.tester_id));
    if (!acc) continue;
    acc.pilot_completed_runs += 1;
    const maxS = Number(pr.max_score || 100);
    const obtS = Number(pr.obtained_score || 0);
    const normalized100 = maxS > 0 ? (obtS * 100) / maxS : obtS;
    acc.pilot_score_sum += normalized100;
    if (pr.is_passed) acc.pilot_pass_cnt += 1;
  }

  for (const a of pilotAnsRes.rows) {
    const acc = tMap.get(Number(a.tester_id));
    if (!acc) continue;
    const ratio = Number(a.score_ratio);
    const revisedAfter = Number(a.current_content_version || 1) > Number(a.question_content_version || 1);
    if (a.is_flagged) {
      acc.pilot_flagged_count += 1;
      acc.dispute_flags_total += 1;
      if (revisedAfter) acc.confirmed_revisions_caught += 1;
    }
    const isExempt = a.is_flagged || (ratio < 0.99 && revisedAfter);
    if (isExempt) {
      if (ratio < 0.99) acc.pilot_exempted_count += 1;
      continue;
    }
    acc.pilot_clean_q_count += 1;
    acc.pilot_clean_ratio_sum += ratio;
    addSubjectSample(acc, Number(a.subject_id), a.subject_name, ratio);
  }

  const teacherStats = Array.from(tMap.values())
    .map((acc) => {
      const totalCleanAttempts = acc.clean_blind_count + acc.pilot_clean_q_count;
      const overallRatioSum = acc.clean_blind_ratio_sum + acc.pilot_clean_ratio_sum;
      return {
        user_id: acc.user_id,
        username: acc.username,
        display_name: acc.display_name,
        role: acc.role,
        role_label: acc.role_label,
        is_active: acc.is_active,
        clean_blind_count: acc.clean_blind_count,
        blind_avg_score_pct:
          acc.clean_blind_count > 0
            ? Math.round((acc.clean_blind_ratio_sum * 1000) / acc.clean_blind_count) / 10
            : null,
        blind_avg_seconds:
          acc.clean_blind_sec_cnt > 0
            ? Math.round(acc.clean_blind_sec_sum / acc.clean_blind_sec_cnt)
            : null,
        exempted_count: acc.exempted_blind_count + acc.pilot_exempted_count,
        pilot_completed_runs: acc.pilot_completed_runs,
        pilot_avg_score:
          acc.pilot_completed_runs > 0
            ? Math.round((acc.pilot_score_sum * 10) / acc.pilot_completed_runs) / 10
            : null,
        pilot_pass_rate_pct:
          acc.pilot_completed_runs > 0
            ? Math.round((acc.pilot_pass_cnt * 1000) / acc.pilot_completed_runs) / 10
            : null,
        pilot_clean_q_count: acc.pilot_clean_q_count,
        pilot_clean_score_pct:
          acc.pilot_clean_q_count > 0
            ? Math.round((acc.pilot_clean_ratio_sum * 1000) / acc.pilot_clean_q_count) / 10
            : null,
        overall_clean_attempts: totalCleanAttempts,
        overall_score_pct:
          totalCleanAttempts > 0
            ? Math.round((overallRatioSum * 1000) / totalCleanAttempts) / 10
            : null,
        dispute_flags_total: acc.dispute_flags_total,
        confirmed_revisions_caught: acc.confirmed_revisions_caught,
        by_subject: Array.from(acc.bySubject.values())
          .map((s) => ({
            subject_id: s.subject_id,
            subject_name: s.subject_name,
            attempts: s.count,
            avg_score_pct: Math.round((s.ratio_sum * 1000) / s.count) / 10,
          }))
          .sort((a, b) => b.attempts - a.attempts),
      };
    })
    .sort((a, b) => b.overall_clean_attempts - a.overall_clean_attempts || a.user_id - b.user_id);

  return NextResponse.json({
    thresholds,
    summary: {
      tracked_questions: questionStats.length,
      questions_with_suggestion: questionStats.filter((q) => Boolean(q.suggested_difficulty)).length,
      suspect_wrong_questions: questionStats.filter((q) => q.suspect_wrong_key).length,
      tracked_teachers: teacherStats.filter((t) => t.overall_clean_attempts > 0 || t.pilot_completed_runs > 0).length,
    },
    question_stats: questionStats,
    teacher_stats: teacherStats,
  });
}
