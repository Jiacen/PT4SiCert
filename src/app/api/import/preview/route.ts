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
    option_score: number;
    match_source: "stem" | "option" | "topic_fallback";
    ai_verdict: "duplicate" | "variant" | "distinct" | null;
    ai_reason: string;
  }>;
  batch_dup_hits: Array<{
    row_index: number;
    stem: string;
    stem_sim: number;
    option_sim: number;
  }>;
  dedup_level: "clean" | "variant" | "duplicate";
  auto_uncheck_reason: string;
}

const MIN_OPTION_SIG_LEN = 12;

function buildSortedOptionSig(texts: string[]): string {
  return texts
    .map((t) => t.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ""))
    .filter(Boolean)
    .sort()
    .join("");
}

function buildTrigrams(s: string): Set<string> {
  const padded = `  ${s} `;
  const set = new Set<string>();
  for (let i = 0; i < padded.length - 2; i++) {
    set.add(padded.slice(i, i + 3));
  }
  return set;
}

function trigramSim(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) {
    if (b.has(t)) inter++;
  }
  return inter / (a.size + b.size - inter);
}

function isMostlyEnglish(text: string): boolean {
  const latin = (text.match(/[a-zA-Z]/g) || []).length;
  const cjk = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
  return latin >= 12 && latin / Math.max(1, latin + cjk) >= 0.4;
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
          batch_dup_hits: [],
          dedup_level: "clean",
          auto_uncheck_reason: "",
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

    // 1. 批内自查（同一份 Word 内部两两比对：题干 >= 40% 或 选项排序合并 >= 40%）
    const normStems = items.map((it) => normalizeStem(it.stem));
    const stemTrgms = normStems.map((s) => (s.length >= 4 ? buildTrigrams(s) : new Set<string>()));
    const optSigs = items.map((it) =>
      it.question_type === "blank"
        ? ""
        : buildSortedOptionSig(it.options.map((o) => o.option_text))
    );
    const optTrgms = optSigs.map((s) =>
      s.length >= MIN_OPTION_SIG_LEN ? buildTrigrams(s) : new Set<string>()
    );

    for (let i = 1; i < items.length; i++) {
      for (let k = 0; k < i; k++) {
        const sSim =
          normStems[i] && normStems[i] === normStems[k]
            ? 1
            : trigramSim(stemTrgms[i], stemTrgms[k]);
        const oSim =
          optSigs[i].length >= MIN_OPTION_SIG_LEN && optSigs[k].length >= MIN_OPTION_SIG_LEN
            ? optSigs[i] === optSigs[k]
              ? 1
              : trigramSim(optTrgms[i], optTrgms[k])
            : 0;
        if (sSim >= 0.4 || oSim >= 0.4) {
          items[i].batch_dup_hits.push({
            row_index: items[k].row_index,
            stem: items[k].stem,
            stem_sim: Number(sSim.toFixed(3)),
            option_sim: Number(oSim.toFixed(3)),
          });
        }
      }
      items[i].batch_dup_hits.sort(
        (a, b) => Math.max(b.stem_sim, b.option_sim) - Math.max(a.stem_sim, a.option_sim)
      );
    }

    // 2. 现库宽双路召回（题干 >= 18% + 选项排序合并 >= 25%，外加全英文题同考点兜底）+ 黑名单硬拦截
    const dbOptionsSummaryByHitKey = new Map<string, string>();
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      const norm = normStems[idx];
      if (!norm) continue;
      const blockedMatches = await findBlockedMatches(norm);
      const hardBlock = blockedMatches.find((m) => m.should_hard_block);
      if (hardBlock) {
        item.errors.push(hardBlock.message);
      }

      const optSig = optSigs[idx];
      const hasOptSig = optSig.length >= MIN_OPTION_SIG_LEN;
      if (norm.length < 2 && !hasOptSig) continue;

      const dRes = await query<{
        id: string;
        short_code: string;
        stem: string;
        lexical_score: number;
        option_score: number;
        options_summary: string;
      }>(
        `WITH base AS (
           SELECT q.id, q.short_code, q.stem,
                  similarity(q.normalized_stem, $1)::float8 AS lexical_score,
                  CASE
                    WHEN $3::boolean THEN COALESCE((
                      SELECT similarity(
                        string_agg(
                          regexp_replace(lower(o.option_text), '[^a-z0-9\\u4e00-\\u9fa5]+', '', 'g'),
                          '' ORDER BY regexp_replace(lower(o.option_text), '[^a-z0-9\\u4e00-\\u9fa5]+', '', 'g')
                        ),
                        $2
                      )::float8
                      FROM question_options o
                      WHERE o.question_id = q.id AND trim(o.option_text) <> ''
                      HAVING length(
                        string_agg(regexp_replace(lower(o.option_text), '[^a-z0-9\\u4e00-\\u9fa5]+', '', 'g'), '')
                      ) >= ${MIN_OPTION_SIG_LEN}
                    ), 0)
                    ELSE 0
                  END AS option_score,
                  COALESCE((
                    SELECT string_agg(o.option_label || ':' || left(o.option_text, 60), ' / ' ORDER BY o.sort_order)
                    FROM question_options o WHERE o.question_id = q.id
                  ), '') AS options_summary
           FROM questions q
           WHERE q.review_status <> 'retired'
             AND (
               q.normalized_stem = $1
               OR similarity(q.normalized_stem, $1) >= 0.18
               OR $3::boolean
             )
         )
         SELECT id, short_code, stem, lexical_score, option_score, options_summary
         FROM base
         WHERE lexical_score >= 0.18
            OR ($3::boolean AND option_score >= 0.25)
         ORDER BY GREATEST(lexical_score, option_score) DESC
         LIMIT 6`,
        [norm, optSig, hasOptSig]
      );

      item.dedup_hits = dRes.rows.map((r) => {
        const lex = Number(r.lexical_score.toFixed(3));
        const opt = Number(r.option_score.toFixed(3));
        dbOptionsSummaryByHitKey.set(`${item.row_index}:${r.id}`, r.options_summary);
        return {
          id: Number(r.id),
          short_code: r.short_code,
          stem: r.stem,
          lexical_score: lex,
          option_score: opt,
          match_source: opt > lex ? "option" : "stem",
          ai_verdict: null,
          ai_reason: "",
        };
      });

      // 全英文题同考点兜底：若双路词法均 0 命中且题干为英文，拉取同产品/同考点旧题供 AI 跨语言比对
      if (
        item.dedup_hits.length === 0 &&
        useAiDedup &&
        item.errors.length === 0 &&
        item.subject_id &&
        isMostlyEnglish(item.stem)
      ) {
        const fbRes = await query<{
          id: string;
          short_code: string;
          stem: string;
          options_summary: string;
        }>(
          `SELECT q.id, q.short_code, q.stem,
                  COALESCE((
                    SELECT string_agg(o.option_label || ':' || left(o.option_text, 60), ' / ' ORDER BY o.sort_order)
                    FROM question_options o WHERE o.question_id = q.id
                  ), '') AS options_summary
           FROM questions q
           WHERE q.review_status <> 'retired'
             AND q.subject_id = $1
             ${item.topic_id ? "AND q.topic_id = $2" : ""}
           ORDER BY q.id DESC
           LIMIT 6`,
          item.topic_id ? [item.subject_id, item.topic_id] : [item.subject_id]
        );
        item.dedup_hits = fbRes.rows.map((r) => {
          dbOptionsSummaryByHitKey.set(`${item.row_index}:${r.id}`, r.options_summary);
          return {
            id: Number(r.id),
            short_code: r.short_code,
            stem: r.stem,
            lexical_score: 0,
            option_score: 0,
            match_source: "topic_fallback",
            ai_verdict: null,
            ai_reason: "",
          };
        });
      }
    }

    // 3. AI 语义判官（批量导入专用：全量把关 + 省 Token 过滤精确重复 + 5 路并发）
    const aiEligible = items.filter((item) => {
      if (!useAiDedup || item.errors.length > 0 || item.dedup_hits.length === 0) return false;
      // 已经 >= 95% 精确同题干/同选项的跳过 AI（0 Token 本地直判重复）
      const topHit = item.dedup_hits[0];
      if (topHit && (topHit.lexical_score >= 0.95 || (topHit.option_score >= 0.95 && topHit.lexical_score >= 0.6))) {
        return false;
      }
      // 已命中批内高重复的跳过 AI
      const topBatch = item.batch_dup_hits[0];
      if (topBatch && (topBatch.stem_sim >= 0.85 || topBatch.option_sim >= 0.85)) {
        return false;
      }
      return true;
    }).slice(0, 150);

    let aiSucceededCount = 0;
    let aiFallbackReason: string | null = null;
    let aiModelUsed: string | null = null;

    if (aiEligible.length > 0) {
      const CONCURRENCY = 5;
      let cursor = 0;
      const runWorker = async () => {
        while (cursor < aiEligible.length) {
          const currentIdx = cursor++;
          const item = aiEligible[currentIdx];
          const aiOut = await runSemanticDedupJudge(
            item.stem,
            item.options
              .filter((o) => o.option_text.trim())
              .map((o) => `${o.option_label}:${o.option_text.slice(0, 60)}`)
              .join(" / "),
            item.dedup_hits.map((h) => ({
              id: h.id,
              short_code: h.short_code,
              stem: h.stem,
              options_summary: dbOptionsSummaryByHitKey.get(`${item.row_index}:${h.id}`) || "",
            }))
          );
          if (aiOut.ai_used) {
            aiSucceededCount++;
            if (aiOut.ai_model) aiModelUsed = aiOut.ai_model;
            for (const h of item.dedup_hits) {
              const j = aiOut.judgments.get(h.id);
              if (j) {
                h.ai_verdict = j.verdict;
                h.ai_reason = j.reason;
              }
            }
            const verdictRank: Record<string, number> = { duplicate: 0, variant: 1, distinct: 2 };
            item.dedup_hits.sort((a, b) => {
              const ra = a.ai_verdict ? verdictRank[a.ai_verdict] : 3;
              const rb = b.ai_verdict ? verdictRank[b.ai_verdict] : 3;
              if (ra !== rb) return ra - rb;
              return Math.max(b.lexical_score, b.option_score) - Math.max(a.lexical_score, a.option_score);
            });
            // 过滤掉英文同考点兜底且 AI 判定完全无关的条目，保持界面干净
            item.dedup_hits = item.dedup_hits.filter(
              (h) => !(h.match_source === "topic_fallback" && h.ai_verdict === "distinct")
            );
          } else if (!aiFallbackReason && aiOut.fallback_reason) {
            aiFallbackReason = aiOut.fallback_reason;
          }
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, aiEligible.length) }, () => runWorker())
      );
    }

    // 4. 三态分流（红 duplicate 自动取消勾选 / 黄 variant 提醒 / 绿 clean 放行）
    for (const item of items) {
      const topBatch = item.batch_dup_hits[0];
      const aiDup = item.dedup_hits.find((h) => h.ai_verdict === "duplicate");
      const aiVar = item.dedup_hits.find((h) => h.ai_verdict === "variant");
      const unjudgedHigh = item.dedup_hits.find(
        (h) =>
          h.ai_verdict === null &&
          (h.lexical_score >= 0.75 || h.option_score >= 0.75)
      );
      const unjudgedMid = item.dedup_hits.find(
        (h) =>
          h.ai_verdict === null &&
          (h.lexical_score >= 0.35 || h.option_score >= 0.4)
      );

      if (topBatch && (topBatch.stem_sim >= 0.8 || topBatch.option_sim >= 0.8)) {
        item.dedup_level = "duplicate";
        const pct = Math.round(Math.max(topBatch.stem_sim, topBatch.option_sim) * 100);
        const dim = topBatch.option_sim > topBatch.stem_sim ? "选项" : "题干";
        item.auto_uncheck_reason = `与本批第 ${topBatch.row_index} 题高度重复（${dim} ${pct}%）`;
      } else if (aiDup) {
        item.dedup_level = "duplicate";
        item.auto_uncheck_reason = `AI 判定与 ${aiDup.short_code} 高度重复${aiDup.ai_reason ? `（${aiDup.ai_reason}）` : ""}`;
      } else if (unjudgedHigh) {
        item.dedup_level = "duplicate";
        const pct = Math.round(Math.max(unjudgedHigh.lexical_score, unjudgedHigh.option_score) * 100);
        const dim = unjudgedHigh.option_score > unjudgedHigh.lexical_score ? "选项" : "题干";
        item.auto_uncheck_reason = `与现库 ${unjudgedHigh.short_code} 高度相似（${dim} ${pct}%）`;
      } else if (aiVar || topBatch || unjudgedMid) {
        item.dedup_level = "variant";
      } else {
        item.dedup_level = "clean";
      }
    }

    const validCount = items.filter((i) => i.errors.length === 0).length;
    const duplicateCount = items.filter((i) => i.errors.length === 0 && i.dedup_level === "duplicate").length;
    const variantCount = items.filter((i) => i.errors.length === 0 && i.dedup_level === "variant").length;
    const cleanCount = items.filter((i) => i.errors.length === 0 && i.dedup_level === "clean").length;

    return NextResponse.json({
      filename: fileName,
      format: lowerName.endsWith(".docx") ? "word" : "excel",
      total: items.length,
      valid_count: validCount,
      invalid_count: items.length - validCount,
      clean_count: cleanCount,
      variant_count: variantCount,
      duplicate_count: duplicateCount,
      ai_summary: {
        enabled: useAiDedup,
        called_count: aiEligible.length,
        succeeded_count: aiSucceededCount,
        model: aiModelUsed,
        fallback_reason: aiFallbackReason,
      },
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
