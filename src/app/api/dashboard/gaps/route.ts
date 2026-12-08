import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export async function GET(req: NextRequest) {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (!hasPermission(auth.user, "analytics:manage")) {
    return NextResponse.json({ error: "无权查看库存看板" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const multiplierRaw = Number(searchParams.get("safety_multiplier") || 2);
  const safetyMultiplier = Math.min(5, Math.max(1, Number.isFinite(multiplierRaw) ? multiplierRaw : 2));

  const [
    summaryRes,
    heatmapRes,
    blueprintsRes,
    rulesRes,
    approvedPoolRes,
    highExposureRes,
    workloadRes,
  ] = await Promise.all([
    query<{
      total: string;
      approved: string;
      pending: string;
      needs_revision: string;
      retired: string;
      locked: string;
      with_media: string;
      with_analysis: string;
      mutex_groups_count: string;
    }>(`
      SELECT
        count(*)::text AS total,
        count(*) FILTER (WHERE review_status = 'approved')::text AS approved,
        count(*) FILTER (WHERE review_status = 'pending')::text AS pending,
        count(*) FILTER (WHERE review_status = 'needs_revision')::text AS needs_revision,
        count(*) FILTER (WHERE review_status = 'retired')::text AS retired,
        count(*) FILTER (WHERE is_locked)::text AS locked,
        count(*) FILTER (WHERE cardinality(stem_media_ids) > 0 OR EXISTS (
          SELECT 1 FROM question_options o WHERE o.question_id = questions.id AND o.media_id IS NOT NULL
        ))::text AS with_media,
        count(*) FILTER (WHERE length(trim(analysis)) > 0)::text AS with_analysis,
        (SELECT count(*) FROM mutex_groups)::text AS mutex_groups_count
      FROM questions
    `),
    query<{
      group_name: string;
      group_sort: number;
      subject_id: string;
      subject_code: string;
      subject_name: string;
      subject_sort: number;
      topic_id: string | null;
      topic_name: string | null;
      topic_sort: number | null;
      approved_total: string;
      pending_total: string;
      single_approved: string;
      multiple_approved: string;
      blank_approved: string;
      easy_approved: string;
      medium_approved: string;
      hard_approved: string;
    }>(`
      SELECT
        dg.name AS group_name,
        dg.sort_order AS group_sort,
        s.id AS subject_id,
        s.code AS subject_code,
        s.name AS subject_name,
        s.sort_order AS subject_sort,
        t.id AS topic_id,
        t.name AS topic_name,
        t.sort_order AS topic_sort,
        count(q.id) FILTER (WHERE q.review_status = 'approved')::text AS approved_total,
        count(q.id) FILTER (WHERE q.review_status = 'pending')::text AS pending_total,
        count(q.id) FILTER (WHERE q.review_status = 'approved' AND q.question_type = 'single')::text AS single_approved,
        count(q.id) FILTER (WHERE q.review_status = 'approved' AND q.question_type = 'multiple')::text AS multiple_approved,
        count(q.id) FILTER (WHERE q.review_status = 'approved' AND q.question_type = 'blank')::text AS blank_approved,
        count(q.id) FILTER (WHERE q.review_status = 'approved' AND q.difficulty = 'easy')::text AS easy_approved,
        count(q.id) FILTER (WHERE q.review_status = 'approved' AND q.difficulty = 'medium')::text AS medium_approved,
        count(q.id) FILTER (WHERE q.review_status = 'approved' AND q.difficulty = 'hard')::text AS hard_approved
      FROM subjects s
      JOIN display_groups dg ON dg.id = s.display_group_id
      LEFT JOIN topics t ON t.subject_id = s.id AND t.is_active = true
      LEFT JOIN questions q ON q.subject_id = s.id AND q.topic_id = t.id AND q.review_status <> 'retired'
      WHERE s.is_active = true
      GROUP BY dg.name, dg.sort_order, s.id, s.code, s.name, s.sort_order, t.id, t.name, t.sort_order
      ORDER BY dg.sort_order ASC, s.sort_order ASC, t.sort_order ASC NULLS FIRST
    `),
    query<{
      id: string;
      code: string;
      name: string;
      total_questions: number;
      target_single: number;
      target_multiple: number;
      target_blank: number;
      target_easy: number;
      target_medium: number;
      target_hard: number;
      is_preset: boolean;
    }>(`
      SELECT id, code, name, total_questions,
             target_single, target_multiple, target_blank,
             target_easy, target_medium, target_hard, is_preset
      FROM exam_blueprints
      WHERE is_active = true AND is_archived = false
      ORDER BY is_preset DESC, code ASC
    `),
    query<{
      id: string;
      blueprint_id: string;
      sort_order: number;
      display_label: string;
      subject_id: string;
      subject_name: string;
      topic_ids: string[];
      single_count: number;
      multiple_count: number;
      blank_count: number;
      easy_count: number;
      medium_count: number;
      hard_count: number;
    }>(`
      SELECT r.id, r.blueprint_id, r.sort_order, r.display_label,
             r.subject_id, s.name AS subject_name, r.topic_ids,
             r.single_count, r.multiple_count, r.blank_count,
             r.easy_count, r.medium_count, r.hard_count
      FROM exam_blueprint_rules r
      JOIN subjects s ON s.id = r.subject_id
      ORDER BY r.blueprint_id ASC, r.sort_order ASC
    `),
    query<{
      subject_id: string;
      topic_id: string;
      question_type: "single" | "multiple" | "blank";
      difficulty: "easy" | "medium" | "hard";
      review_status: string;
      cnt: string;
    }>(`
      SELECT subject_id, topic_id, question_type, difficulty, review_status, count(*)::text AS cnt
      FROM questions
      WHERE review_status IN ('approved', 'pending')
      GROUP BY subject_id, topic_id, question_type, difficulty, review_status
    `),
    query<{
      id: string;
      short_code: string;
      subject_name: string;
      topic_name: string;
      stem: string;
      exposure_count: number;
      last_used_at: string | null;
      quality_summary: string;
    }>(`
      SELECT q.id, q.short_code, s.name AS subject_name, t.name AS topic_name,
             q.stem, q.exposure_count, q.last_used_at, q.quality_summary
      FROM questions q
      JOIN subjects s ON s.id = q.subject_id
      JOIN topics t ON t.id = q.topic_id
      WHERE q.review_status = 'approved'
        AND q.exposure_count >= 5
      ORDER BY q.exposure_count DESC, q.id DESC
      LIMIT 15
    `),
    query<{
      id: string;
      display_name: string;
      username: string;
      total_authored: string;
      approved_authored: string;
      pending_authored: string;
      review_votes: string;
    }>(`
      SELECT u.id, u.display_name, u.username,
             count(DISTINCT q.id)::text AS total_authored,
             count(DISTINCT q.id) FILTER (WHERE q.review_status = 'approved')::text AS approved_authored,
             count(DISTINCT q.id) FILTER (WHERE q.review_status = 'pending')::text AS pending_authored,
             (SELECT count(*) FROM question_reviews qr WHERE qr.reviewer_id = u.id)::text AS review_votes
      FROM users u
      LEFT JOIN questions q ON q.author_id = u.id AND q.review_status <> 'retired'
      WHERE u.is_active = true
      GROUP BY u.id
      ORDER BY count(DISTINCT q.id) DESC, u.id ASC
    `),
  ]);

  const poolRows = approvedPoolRes.rows.map((r) => ({
    subject_id: Number(r.subject_id),
    topic_id: Number(r.topic_id),
    question_type: r.question_type,
    difficulty: r.difficulty,
    review_status: r.review_status,
    cnt: Number(r.cnt),
  }));

  const blueprintGaps = blueprintsRes.rows.map((bp) => {
    const bpId = Number(bp.id);
    const bpRules = rulesRes.rows.filter((r) => Number(r.blueprint_id) === bpId);
    const allowSingle = bp.target_single > 0;
    const allowMultiple = bp.target_multiple > 0;
    const allowBlank = bp.target_blank > 0;

    const evaluatedRules = bpRules.map((rule) => {
      const sId = Number(rule.subject_id);
      const tIds = (rule.topic_ids || []).map(Number);
      const tSet = new Set(tIds);
      const match = (p: (typeof poolRows)[number]) =>
        p.subject_id === sId && (tSet.size === 0 || tSet.has(p.topic_id));

      let approvedTotal = 0;
      let pendingTotal = 0;
      let singleAvail = 0;
      let multipleAvail = 0;
      let blankAvail = 0;
      let easyAvail = 0;
      let mediumAvail = 0;
      let hardAvail = 0;

      for (const p of poolRows) {
        if (!match(p)) continue;
        const typeAllowed =
          (p.question_type === "single" && allowSingle) ||
          (p.question_type === "multiple" && allowMultiple) ||
          (p.question_type === "blank" && allowBlank);
        if (!typeAllowed) continue;
        if (p.review_status === "pending") {
          pendingTotal += p.cnt;
          continue;
        }
        approvedTotal += p.cnt;
        if (p.question_type === "single") singleAvail += p.cnt;
        if (p.question_type === "multiple") multipleAvail += p.cnt;
        if (p.question_type === "blank") blankAvail += p.cnt;
        if (p.difficulty === "easy") easyAvail += p.cnt;
        if (p.difficulty === "medium") mediumAvail += p.cnt;
        if (p.difficulty === "hard") hardAvail += p.cnt;
      }

      const needTotal = rule.single_count + rule.multiple_count + rule.blank_count;
      const targetSafe = Math.ceil(needTotal * safetyMultiplier);
      const targetSingle = Math.ceil(rule.single_count * safetyMultiplier);
      const targetMultiple = Math.ceil(rule.multiple_count * safetyMultiplier);
      const targetBlank = Math.ceil(rule.blank_count * safetyMultiplier);
      const targetEasy = Math.ceil(rule.easy_count * safetyMultiplier);
      const targetMedium = Math.ceil(rule.medium_count * safetyMultiplier);
      const targetHard = Math.ceil(rule.hard_count * safetyMultiplier);

      const shortages: string[] = [];
      if (allowSingle && singleAvail < targetSingle) shortages.push(`单选缺 ${targetSingle - singleAvail}`);
      if (allowMultiple && multipleAvail < targetMultiple) shortages.push(`多选缺 ${targetMultiple - multipleAvail}`);
      if (allowBlank && blankAvail < targetBlank) shortages.push(`填空缺 ${targetBlank - blankAvail}`);
      if (easyAvail < targetEasy) shortages.push(`简单缺 ${targetEasy - easyAvail}`);
      if (mediumAvail < targetMedium) shortages.push(`普通缺 ${targetMedium - mediumAvail}`);
      if (hardAvail < targetHard) shortages.push(`困难缺 ${targetHard - hardAvail}`);
      if (shortages.length === 0 && approvedTotal < targetSafe) {
        shortages.push(`总计还缺 ${targetSafe - approvedTotal} 题`);
      }

      let status: "critical" | "warning" | "healthy" = "healthy";
      if (
        approvedTotal < needTotal ||
        (allowSingle && singleAvail < rule.single_count) ||
        (allowMultiple && multipleAvail < rule.multiple_count) ||
        (allowBlank && blankAvail < rule.blank_count) ||
        easyAvail < rule.easy_count ||
        mediumAvail < rule.medium_count ||
        hardAvail < rule.hard_count
      ) {
        status = "critical"; // 连 1 套试卷都凑不齐！
      } else if (shortages.length > 0 || approvedTotal < targetSafe) {
        status = "warning"; // 不满足安全倍数
      }

      return {
        rule_id: Number(rule.id),
        display_label: rule.display_label,
        subject_id: sId,
        subject_name: rule.subject_name,
        quota: {
          total: needTotal,
          single: rule.single_count,
          multiple: rule.multiple_count,
          easy: rule.easy_count,
          medium: rule.medium_count,
          hard: rule.hard_count,
        },
        safe_target: targetSafe,
        available: {
          approved_total: approvedTotal,
          pending_total: pendingTotal,
          single: singleAvail,
          multiple: multipleAvail,
          easy: easyAvail,
          medium: mediumAvail,
          hard: hardAvail,
        },
        shortages,
        status,
      };
    });

    const criticalCount = evaluatedRules.filter((r) => r.status === "critical").length;
    const warningCount = evaluatedRules.filter((r) => r.status === "warning").length;

    return {
      id: bpId,
      code: bp.code,
      name: bp.name,
      total_questions: bp.total_questions,
      target_single: bp.target_single,
      target_multiple: bp.target_multiple,
      target_blank: bp.target_blank,
      target_easy: bp.target_easy,
      target_medium: bp.target_medium,
      target_hard: bp.target_hard,
      critical_rules: criticalCount,
      warning_rules: warningCount,
      rules: evaluatedRules,
    };
  });

  const s = summaryRes.rows[0];
  return NextResponse.json({
    safety_multiplier: safetyMultiplier,
    summary: {
      total: Number(s.total),
      approved: Number(s.approved),
      pending: Number(s.pending),
      needs_revision: Number(s.needs_revision),
      retired: Number(s.retired),
      locked: Number(s.locked),
      with_media: Number(s.with_media),
      with_analysis: Number(s.with_analysis),
      mutex_groups_count: Number(s.mutex_groups_count),
    },
    heatmap: heatmapRes.rows.map((r) => ({
      group_name: r.group_name,
      subject_id: Number(r.subject_id),
      subject_code: r.subject_code,
      subject_name: r.subject_name,
      topic_id: r.topic_id ? Number(r.topic_id) : null,
      topic_name: r.topic_name,
      approved_total: Number(r.approved_total),
      pending_total: Number(r.pending_total),
      single_approved: Number(r.single_approved),
      multiple_approved: Number(r.multiple_approved),
      blank_approved: Number(r.blank_approved),
      easy_approved: Number(r.easy_approved),
      medium_approved: Number(r.medium_approved),
      hard_approved: Number(r.hard_approved),
    })),
    blueprint_gaps: blueprintGaps,
    high_exposure: highExposureRes.rows.map((r) => ({
      ...r,
      id: Number(r.id),
    })),
    workload: workloadRes.rows.map((r) => ({
      id: Number(r.id),
      display_name: r.display_name,
      username: r.username,
      total_authored: Number(r.total_authored),
      approved_authored: Number(r.approved_authored),
      pending_authored: Number(r.pending_authored),
      review_votes: Number(r.review_votes),
    })),
  });
}
