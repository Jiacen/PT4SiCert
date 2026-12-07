import { NextRequest, NextResponse } from "next/server";
import JSZip from "jszip";
import { query } from "@/lib/db";
import { requireApiPermission } from "@/lib/auth";
import { cleanText, normalizeAnswer, normalizeStem } from "@/lib/normalize";
import { findBlockedMatches } from "@/lib/blocked-check";
import { detectImageMime, saveMediaBuffer } from "@/lib/media";
import { runSemanticDedupJudge } from "@/lib/ai";

interface ParsedPreviewItem {
  row_index: number;
  subject_id: number | null;
  subject_name_raw: string;
  topic_id: number | null;
  topic_name_raw: string;
  question_type: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  stem: string;
  stem_media_ids: number[];
  options: Array<{
    option_label: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";
    option_text: string;
    media_id: number | null;
  }>;
  correct_answer: string;
  analysis: string;
  external_author_name: string;
  internal_note: string;
  errors: string[];
  dedup_hits: Array<{
    id: number;
    short_code: string;
    stem: string;
    lexical_score: number;
    ai_verdict: "duplicate" | "variant" | "distinct" | null;
    ai_reason: string;
  }>;
}

function parseDiff(raw: string, fallback: "easy" | "medium" | "hard"): "easy" | "medium" | "hard" {
  const s = cleanText(raw);
  if (s.includes("简") || s.toLowerCase() === "easy") return "easy";
  if (s.includes("难") || s.toLowerCase() === "hard") return "hard";
  if (s.includes("普") || s.includes("中") || s.toLowerCase() === "medium") return "medium";
  return fallback;
}

function parseType(raw: string, answer: string): "single" | "multiple" | "blank" | "skip" {
  const s = cleanText(raw);
  if (s.includes("判断") || s.includes("问答") || s.includes("简答")) return "skip";
  if (s.includes("填空")) return "blank";
  if (s.includes("多选")) return "multiple";
  if (s.includes("单选")) return "single";
  const letters = normalizeAnswer("multiple", answer);
  return letters.length > 1 ? "multiple" : "single";
}

export async function POST(req: NextRequest) {
  const auth = await requireApiPermission("question:import");
  if (auth.error) return auth.error;

  try {
    const form = await req.formData();
    const file = form.get("file");
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: "请上传 Word (.docx) 文件" }, { status: 400 });
    }

    const defaultSubjectId = Number(form.get("default_subject_id") || 0) || null;
    const defaultTopicId = Number(form.get("default_topic_id") || 0) || null;
    const defaultDifficultyRaw = String(form.get("default_difficulty") || "medium");
    const defaultDifficulty: "easy" | "medium" | "hard" =
      defaultDifficultyRaw === "easy" || defaultDifficultyRaw === "hard"
        ? defaultDifficultyRaw
        : "medium";
    const defaultExternalAuthor = cleanText(String(form.get("external_author_name") || ""));
    const useAiDedup = String(form.get("use_ai_dedup") || "true") === "true";

    const buf = Buffer.from(await file.arrayBuffer());
    const fileName = file.name || "upload";
    const lowerName = fileName.toLowerCase();

    // Load live dictionaries
    const [subjRes, topicRes] = await Promise.all([
      query<{ id: string; name: string; code: string }>(`SELECT id, name, code FROM subjects`),
      query<{ id: string; subject_id: string; name: string }>(
        `SELECT id, subject_id, name FROM topics`
      ),
    ]);
    const subjectByName = new Map<string, number>();
    for (const s of subjRes.rows) {
      subjectByName.set(s.name.toLowerCase(), Number(s.id));
      subjectByName.set(s.code.toLowerCase(), Number(s.id));
    }
    const topicsBySubj = new Map<number, Array<{ id: number; name: string }>>();
    for (const t of topicRes.rows) {
      const sid = Number(t.subject_id);
      const list = topicsBySubj.get(sid) || [];
      list.push({ id: Number(t.id), name: t.name });
      topicsBySubj.set(sid, list);
    }

    const resolveSubjectAndTopic = (rawSubj: string, rawTopic: string) => {
      let sid = rawSubj ? subjectByName.get(rawSubj.trim().toLowerCase()) ?? null : null;
      if (!sid) sid = defaultSubjectId;
      let tid: number | null = null;
      if (sid) {
        const list = topicsBySubj.get(sid) || [];
        if (rawTopic.trim()) {
          const exact = list.find((t) => t.name.toLowerCase() === rawTopic.trim().toLowerCase());
          const partial = list.find(
            (t) =>
              t.name.toLowerCase().includes(rawTopic.trim().toLowerCase()) ||
              rawTopic.trim().toLowerCase().includes(t.name.toLowerCase())
          );
          tid = exact?.id ?? partial?.id ?? null;
        }
        if (!tid && defaultTopicId && list.some((t) => t.id === defaultTopicId)) {
          tid = defaultTopicId;
        }
      }
      return { sid, tid };
    };

    const items: ParsedPreviewItem[] = [];

    if (!lowerName.endsWith(".docx")) {
      return NextResponse.json({ error: "仅支持 Word (.docx) 格式文件" }, { status: 400 });
    }

    {
      const zip = await JSZip.loadAsync(buf);
      const docXml = (await zip.file("word/document.xml")?.async("text")) || "";
      const relsXml = (await zip.file("word/_rels/document.xml.rels")?.async("text")) || "";

      const ridToTarget = new Map<string, string>();
      for (const m of relsXml.matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)) {
        ridToTarget.set(m[1], m[2]);
      }
      for (const m of relsXml.matchAll(/Target="([^"]+)"[^>]*Id="(rId\d+)"/g)) {
        ridToTarget.set(m[2], m[1]);
      }

      const paras: Array<{ text: string; mediaIds: number[] }> = [];
      for (const m of docXml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
        const inner = m[1];
        const txt = cleanText(
          [
            ...inner.matchAll(
              /<w:t\b(?![^>]*\/>)[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g
            ),
          ]
            .map((t) => {
              if (t[1] !== undefined) {
                return t[1]
                  .replace(/&lt;/g, "<")
                  .replace(/&gt;/g, ">")
                  .replace(/&amp;/g, "&")
                  .replace(/&quot;/g, '"')
                  .replace(/&apos;/g, "'");
              }
              return t[0].startsWith("<w:br") ? "\n" : " ";
            })
            .join("")
        );
        const mediaIds: number[] = [];
        for (const bm of inner.matchAll(/(?:r:embed|r:id)="(rId\d+)"/g)) {
          const target = ridToTarget.get(bm[1]);
          if (!target) continue;
          const zPath = target.startsWith("word/") ? target : `word/${target.replace(/^\/+/, "")}`;
          const f = zip.file(zPath);
          if (f) {
            const imgBuf = await f.async("nodebuffer");
            if (detectImageMime(imgBuf)) {
              const saved = await saveMediaBuffer(imgBuf, { uploadedBy: auth.user.id });
              if (!mediaIds.includes(saved.id)) mediaIds.push(saved.id);
            }
          }
        }
        if (txt || mediaIds.length > 0) paras.push({ text: txt, mediaIds });
      }

      let cur: {
        row_index: number;
        rawType: string;
        rawSubj: string;
        rawTopic: string;
        rawDiff: string;
        rawAns: string;
        stem: string;
        stem_media_ids: number[];
        options: ParsedPreviewItem["options"];
        analysis: string;
        note: string;
      } | null = null;
      let qSeq = 0;

      const flush = () => {
        if (!cur || !cur.stem) return;
        const qType = parseType(cur.rawType, cur.rawAns);
        if (qType === "skip") {
          cur = null;
          return;
        }
        const { sid, tid } = resolveSubjectAndTopic(cur.rawSubj, cur.rawTopic);
        items.push({
          row_index: cur.row_index,
          subject_id: sid,
          subject_name_raw: cur.rawSubj,
          topic_id: tid,
          topic_name_raw: cur.rawTopic,
          question_type: qType,
          difficulty: parseDiff(cur.rawDiff, defaultDifficulty),
          stem: cur.stem,
          stem_media_ids: cur.stem_media_ids,
          options: cur.options,
          correct_answer: normalizeAnswer(qType, cur.rawAns),
          analysis: cur.analysis,
          external_author_name: defaultExternalAuthor,
          internal_note: cur.note,
          errors: [],
          dedup_hits: [],
        });
        cur = null;
      };

      for (const p of paras) {
        const t = p.text;
        if (t.startsWith("SiCert 含图 Word 批量导入模板") || t.startsWith("SiCert Word 批量导入模板")) continue;

        const qHead = t.match(
          /^\d+[\.、．]\s*[（(](单选题|多选题|填空题|判断题|问答题)[）)]\s*(.*)$/
        );
        if (qHead) {
          flush();
          qSeq++;
          cur = {
            row_index: qSeq,
            rawType: qHead[1],
            rawSubj: "",
            rawTopic: "",
            rawDiff: "",
            rawAns: "",
            stem: qHead[2].trim(),
            stem_media_ids: [...p.mediaIds],
            options: [],
            analysis: "",
            note: "",
          };
          continue;
        }

        if (!cur) continue;

        if (!t && p.mediaIds.length > 0) {
          cur.stem_media_ids.push(...p.mediaIds);
          continue;
        }

        const optM = t.match(/^([A-H])[\.、．:：]\s*(.*)$/i);
        if (optM && !cur.rawAns) {
          const lbl = optM[1].toUpperCase() as "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";
          cur.options.push({
            option_label: lbl,
            option_text: optM[2].trim(),
            media_id: p.mediaIds[0] ?? null,
          });
          continue;
        }
        if (/^(?:正确)?答案[:：]/i.test(t)) {
          cur.rawAns = t.replace(/^(?:正确)?答案[:：]/i, "").trim();
          continue;
        }
        if (/^难度[:：]/i.test(t)) {
          cur.rawDiff = t.replace(/^难度[:：]/i, "").trim();
          continue;
        }
        if (/^(?:产品|产品\/技术对象)[:：]/i.test(t)) {
          cur.rawSubj = t.replace(/^(?:产品|产品\/技术对象)[:：]/i, "").trim();
          continue;
        }
        if (/^(?:考点|一级考点)[:：]/i.test(t)) {
          cur.rawTopic = t.replace(/^(?:考点|一级考点)[:：]/i, "").trim();
          continue;
        }
        if (/^(?:答案)?解析[:：]/i.test(t)) {
          cur.analysis = t.replace(/^(?:答案)?解析[:：]/i, "").trim();
          continue;
        }
        if (/^备注[:：]/i.test(t)) {
          cur.note = t.replace(/^备注[:：]/i, "").trim();
          continue;
        }
        if (cur.options.length === 0 && !cur.rawAns) {
          cur.stem = `${cur.stem}\n${t}`.trim();
          cur.stem_media_ids.push(...p.mediaIds);
        }
      }
      flush();
    }

    // Validate every item
    for (const item of items) {
      if (!item.subject_id) item.errors.push("未匹配到产品/技术对象");
      if (!item.topic_id) item.errors.push("未匹配到一级考点");
      if (!item.correct_answer) item.errors.push("缺少正确答案");

      if (item.question_type === "single" || item.question_type === "multiple") {
        const eff = item.options.filter((o) => o.option_text.trim().length > 0 || o.media_id !== null);
        item.options = eff;
        if (eff.length < 4) {
          item.errors.push(`选择题有效选项仅 ${eff.length} 项（硬规范要求 ≥ 4 项）`);
        }
        const labelSet = new Set(eff.map((o) => o.option_label));
        const missing = item.correct_answer.split("").filter((ch) => !labelSet.has(ch as "A"));
        if (missing.length > 0) {
          item.errors.push(`答案包含无效选项 ${missing.join(",")}`);
        }
        if (item.question_type === "single" && item.correct_answer.length !== 1) {
          item.errors.push("单选题答案只能包含 1 个选项字母");
        }
        if (item.question_type === "multiple" && item.correct_answer.length < 2) {
          item.errors.push("多选题答案至少包含 2 个选项字母");
        }
      }
    }

    // Batch lexical dedup (pg_trgm) + blocked/retired check + optional AI judge on top candidates
    let aiJudgedCount = 0;
    for (const item of items) {
      const norm = normalizeStem(item.stem);
      if (!norm) continue;
      const blockedMatches = await findBlockedMatches(norm);
      const hardBlock = blockedMatches.find((m) => m.should_hard_block);
      if (hardBlock) {
        item.errors.push(hardBlock.message);
      }
      if (norm.length < 4) continue;
      const dRes = await query<{
        id: string;
        short_code: string;
        stem: string;
        lexical_score: number;
      }>(
        `SELECT id, short_code, stem, similarity(normalized_stem, $1)::float8 AS lexical_score
         FROM questions
         WHERE review_status <> 'retired'
           AND (normalized_stem = $1 OR similarity(normalized_stem, $1) >= 0.32)
         ORDER BY similarity(normalized_stem, $1) DESC
         LIMIT 5`,
        [norm]
      );
      item.dedup_hits = dRes.rows.map((r) => ({
        id: Number(r.id),
        short_code: r.short_code,
        stem: r.stem,
        lexical_score: Number(r.lexical_score.toFixed(3)),
        ai_verdict: null,
        ai_reason: "",
      }));

      if (useAiDedup && item.dedup_hits.length > 0 && aiJudgedCount < 8) {
        aiJudgedCount++;
        const aiOut = await runSemanticDedupJudge(
          item.stem,
          item.options.map((o) => `${o.option_label}:${o.option_text.slice(0, 20)}`).join(" / "),
          item.dedup_hits.map((h) => ({
            id: h.id,
            short_code: h.short_code,
            stem: h.stem,
            options_summary: "",
          }))
        );
        if (aiOut.ai_used) {
          for (const h of item.dedup_hits) {
            const j = aiOut.judgments.get(h.id);
            if (j) {
              h.ai_verdict = j.verdict;
              h.ai_reason = j.reason;
            }
          }
        }
      }
    }

    const validCount = items.filter((i) => i.errors.length === 0).length;
    return NextResponse.json({
      filename: fileName,
      format: lowerName.endsWith(".docx") ? "word" : "excel",
      total: items.length,
      valid_count: validCount,
      invalid_count: items.length - validCount,
      items,
    });
  } catch (err) {
    console.error("Import preview error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "解析上传文件失败" },
      { status: 500 }
    );
  }
}
