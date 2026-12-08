import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { pool } from "@/lib/db";
import { requireApiUser } from "@/lib/auth";
import { getUserRole } from "@/lib/permissions";
import { resolveSafeMediaPath } from "@/lib/media";

export async function GET() {
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  if (getUserRole(auth.user) !== "super_admin") {
    return NextResponse.json({ error: "仅超级管理员可导出全库备份" }, { status: 403 });
  }

  const client = await pool.connect();
  let qRes, optRes, mediaRes, courseMapRes, dictSubjRes, dictTopicRes;
  try {
    await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    qRes = await client.query<{
      id: string;
      short_code: string;
      subject_name: string;
      topic_name: string;
      question_type: string;
      difficulty: string;
      stem: string;
      stem_media_ids: string[];
      correct_answer: string;
      analysis: string;
      analysis_media_ids: string[];
      internal_note: string;
      external_author_name: string;
      author_name: string;
      review_status: string;
      quality_summary: string;
      is_locked: boolean;
      exposure_count: number;
      created_at: string;
    }>(
      `SELECT q.id, q.short_code, s.name AS subject_name, t.name AS topic_name,
              q.question_type, q.difficulty, q.stem, q.stem_media_ids,
              q.correct_answer, q.analysis, q.analysis_media_ids, q.internal_note, q.external_author_name,
              u.display_name AS author_name, q.review_status, q.quality_summary,
              q.is_locked, q.exposure_count, q.created_at
       FROM questions q
       JOIN subjects s ON s.id = q.subject_id
       JOIN topics t ON t.id = q.topic_id
       JOIN users u ON u.id = q.author_id
       ORDER BY q.id ASC`
    );
    optRes = await client.query<{
      question_id: string;
      option_label: string;
      option_text: string;
      media_id: string | null;
    }>(
      `SELECT question_id, option_label, option_text, media_id
       FROM question_options
       ORDER BY question_id ASC, sort_order ASC`
    );
    mediaRes = await client.query<{ id: string; storage_path: string; mime_type: string }>(
      `SELECT id, storage_path, mime_type FROM media_assets`
    );
    courseMapRes = await client.query<{ question_id: string; code: string }>(
      `SELECT qc.question_id, c.code
       FROM question_courses qc
       JOIN courses c ON c.id = qc.course_id`
    );
    dictSubjRes = await client.query<{ code: string; name: string }>(
      `SELECT code, name FROM subjects ORDER BY sort_order ASC`
    );
    dictTopicRes = await client.query<{ subject_name: string; topic_name: string }>(
      `SELECT s.name AS subject_name, t.name AS topic_name
       FROM topics t JOIN subjects s ON s.id = t.subject_id
       ORDER BY s.sort_order ASC, t.sort_order ASC`
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const mediaById = new Map<number, { filename: string; absPath: string }>();
  for (const m of mediaRes.rows) {
    const id = Number(m.id);
    try {
      const absPath = resolveSafeMediaPath(m.storage_path);
      if (fs.existsSync(absPath)) {
        mediaById.set(id, { filename: `m${id}_${path.basename(m.storage_path)}`, absPath });
      }
    } catch {
      // skip invalid path
    }
  }

  const optsByQ = new Map<
    number,
    Array<{ label: string; text: string; mediaId: number | null; mediaFile: string }>
  >();
  for (const o of optRes.rows) {
    const qid = Number(o.question_id);
    const list = optsByQ.get(qid) || [];
    const mid = o.media_id ? Number(o.media_id) : null;
    const mInfo = mid ? mediaById.get(mid) : undefined;
    list.push({
      label: o.option_label,
      text: o.option_text,
      mediaId: mInfo ? mid : null,
      mediaFile: mInfo?.filename || "",
    });
    optsByQ.set(qid, list);
  }

  const coursesByQ = new Map<number, string[]>();
  for (const c of courseMapRes.rows) {
    const qid = Number(c.question_id);
    const list = coursesByQ.get(qid) || [];
    list.push(c.code);
    coursesByQ.set(qid, list);
  }

  // 1. Excel workbook
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("全库题目明细");
  ws.columns = [
    { header: "短编号", key: "code", width: 16 },
    { header: "产品/技术对象", key: "subject", width: 22 },
    { header: "一级考点", key: "topic", width: 26 },
    { header: "题型", key: "type", width: 10 },
    { header: "难度", key: "diff", width: 10 },
    { header: "审核状态", key: "status", width: 12 },
    { header: "质量评价", key: "quality", width: 10 },
    { header: "锁定", key: "locked", width: 8 },
    { header: "题干", key: "stem", width: 48 },
    { header: "题干图片", key: "stem_imgs", width: 24 },
    { header: "选项A", key: "A", width: 22 },
    { header: "选项B", key: "B", width: 22 },
    { header: "选项C", key: "C", width: 22 },
    { header: "选项D", key: "D", width: 22 },
    { header: "选项E", key: "E", width: 18 },
    { header: "选项F", key: "F", width: 16 },
    { header: "选项G", key: "G", width: 16 },
    { header: "选项H", key: "H", width: 16 },
    { header: "正确答案", key: "answer", width: 14 },
    { header: "答案解析", key: "analysis", width: 34 },
    { header: "解析图片", key: "analysis_imgs", width: 24 },
    { header: "关联课程代号", key: "courses", width: 18 },
    { header: "提交人", key: "author", width: 14 },
    { header: "外部供稿人", key: "ext", width: 14 },
    { header: "内部备注", key: "note", width: 24 },
  ];

  const mdLines: string[] = [
    `# SiCert 题库全量备份`,
    ``,
    `- 导出时间：${new Date().toISOString()}`,
    `- 导出操作人：${auth.user.display_name} (@${auth.user.username})`,
    `- 总题目数：${qRes.rows.length}`,
    ``,
  ];

  const usedMediaIds = new Set<number>();
  const typeMap: Record<string, string> = { single: "单选题", multiple: "多选题", blank: "填空题" };
  const diffMap: Record<string, string> = { easy: "简单", medium: "普通", hard: "困难" };

  for (const q of qRes.rows) {
    const qid = Number(q.id);
    const stemFiles: string[] = [];
    for (const midStr of q.stem_media_ids || []) {
      const mid = Number(midStr);
      const info = mediaById.get(mid);
      if (info) {
        stemFiles.push(info.filename);
        usedMediaIds.add(mid);
      }
    }

    const analysisFiles: string[] = [];
    for (const midStr of q.analysis_media_ids || []) {
      const mid = Number(midStr);
      const info = mediaById.get(mid);
      if (info) {
        analysisFiles.push(info.filename);
        usedMediaIds.add(mid);
      }
    }

    const opts = optsByQ.get(qid) || [];
    const optMap: Record<string, string> = {};
    for (const o of opts) {
      optMap[o.label] = [o.text, o.mediaFile ? `[图:${o.mediaFile}]` : ""].filter(Boolean).join(" ");
      if (o.mediaId) usedMediaIds.add(o.mediaId);
    }

    ws.addRow({
      code: q.short_code,
      subject: q.subject_name,
      topic: q.topic_name,
      type: typeMap[q.question_type] || q.question_type,
      diff: diffMap[q.difficulty] || q.difficulty,
      status: q.review_status,
      quality: q.quality_summary,
      locked: q.is_locked ? "是" : "否",
      stem: q.stem,
      stem_imgs: stemFiles.join(", "),
      A: optMap.A || "",
      B: optMap.B || "",
      C: optMap.C || "",
      D: optMap.D || "",
      E: optMap.E || "",
      F: optMap.F || "",
      G: optMap.G || "",
      H: optMap.H || "",
      answer: q.correct_answer,
      analysis: q.analysis,
      analysis_imgs: analysisFiles.join(", "),
      courses: (coursesByQ.get(qid) || []).join(", "),
      author: q.author_name,
      ext: q.external_author_name,
      note: q.internal_note,
    });

    mdLines.push(`## ${q.short_code} [${typeMap[q.question_type] || q.question_type} / ${diffMap[q.difficulty] || q.difficulty}] ${q.subject_name} · ${q.topic_name}`);
    mdLines.push(q.stem);
    for (const sf of stemFiles) mdLines.push(`![stem](./media/${sf})`);
    for (const o of opts) {
      mdLines.push(`- **${o.label}.** ${o.text}${o.mediaFile ? ` ![${o.label}](./media/${o.mediaFile})` : ""}`);
    }
    mdLines.push(`**答案**：\`${q.correct_answer}\``);
    if (q.analysis || analysisFiles.length > 0) {
      mdLines.push(`**解析**：${q.analysis || ""}`.trim());
      for (const af of analysisFiles) mdLines.push(`![analysis](./media/${af})`);
    }
    mdLines.push("");
  }

  const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

  // 2. Pack into ZIP
  const zip = new JSZip();
  zip.file("questions.xlsx", xlsxBuf);
  zip.file("questions.md", mdLines.join("\n"));
  zip.file(
    "metadata.json",
    JSON.stringify(
      {
        exported_at: new Date().toISOString(),
        exported_by: auth.user.username,
        total_questions: qRes.rows.length,
        total_media_files: usedMediaIds.size,
        subjects: dictSubjRes.rows,
        topics: dictTopicRes.rows,
      },
      null,
      2
    )
  );

  for (const mid of usedMediaIds) {
    const info = mediaById.get(mid);
    if (info && fs.existsSync(info.absPath)) {
      zip.file(`media/${info.filename}`, fs.readFileSync(info.absPath));
    }
  }

  const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
  const fileName = `SiCert_FullBackup_${stamp}.zip`;

  return new NextResponse(new Uint8Array(zipBuf), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    },
  });
}
