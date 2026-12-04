import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { cleanText, normalizeAnswer } from "./normalize";

const EMU_PER_PX = 9525;
const MAX_STEM_WIDTH_EMU = 4_600_000;
const MAX_OPT_WIDTH_EMU = 3_000_000;

const FONT_RPR =
  '<w:rPr><w:rFonts w:ascii="宋体-简" w:eastAsia="宋体-简" w:hAnsi="宋体-简" w:cs="宋体-简" w:hint="eastAsia"/></w:rPr>';
const P_PR =
  '<w:pPr><w:pStyle w:val="p3"/><w:widowControl/><w:spacing w:line="360" w:lineRule="auto"/><w:rPr><w:rFonts w:ascii="宋体-简" w:eastAsia="宋体-简" w:hAnsi="宋体-简" w:cs="宋体-简"/></w:rPr></w:pPr>';

export interface KsxImageInput {
  buffer: Buffer;
  mimeType: string;
}

export interface KsxQuestionInput {
  seqNo: number;
  questionType: "single" | "multiple" | "blank";
  stem: string;
  stemImages: KsxImageInput[];
  options: Array<{
    label: string;
    text: string;
    image?: KsxImageInput | null;
  }>;
  correctAnswer: string;
  analysis: string;
  difficulty: "easy" | "medium" | "hard";
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function readImageDimensions(buf: Buffer, mimeType: string): { width: number; height: number } {
  try {
    if (mimeType === "image/png" && buf.length >= 24) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (mimeType === "image/gif" && buf.length >= 10) {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    if (mimeType === "image/jpeg" && buf.length >= 4) {
      let offset = 2;
      while (offset + 9 < buf.length) {
        if (buf[offset] !== 0xff) break;
        const marker = buf[offset + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          return {
            height: buf.readUInt16BE(offset + 5),
            width: buf.readUInt16BE(offset + 7),
          };
        }
        const segLen = buf.readUInt16BE(offset + 2);
        if (segLen < 2) break;
        offset += 2 + segLen;
      }
    }
    if (mimeType === "image/webp" && buf.length >= 30) {
      const chunk = buf.subarray(12, 16).toString("ascii");
      if (chunk === "VP8X") {
        const w = 1 + buf.readUIntLE(24, 3);
        const h = 1 + buf.readUIntLE(27, 3);
        return { width: w, height: h };
      }
      if (chunk === "VP8 " && buf.length >= 30) {
        return {
          width: buf.readUInt16LE(26) & 0x3fff,
          height: buf.readUInt16LE(28) & 0x3fff,
        };
      }
    }
  } catch {
    // Fallback below
  }
  return { width: 480, height: 300 };
}

function extFromMime(mime: string): string {
  if (mime === "image/jpeg") return "jpeg";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "png";
}

function textRunsWithLineBreaks(raw: string): string {
  const lines = cleanText(raw).split("\n");
  return lines
    .map(
      (line, idx) =>
        `${idx > 0 ? `<w:r>${FONT_RPR}<w:br/></w:r>` : ""}<w:r>${FONT_RPR}<w:t xml:space="preserve">${xmlEscape(
          line
        )}</w:t></w:r>`
    )
    .join("");
}

function brRun(): string {
  return `<w:r>${FONT_RPR}<w:br/></w:r>`;
}

function makeP(innerXml: string): string {
  return `<w:p>${P_PR}${innerXml}</w:p>`;
}

function emptyP(): string {
  return '<w:p><w:pPr><w:pStyle w:val="p2"/></w:pPr></w:p>';
}

export async function buildKaoshixingDocx(
  questions: KsxQuestionInput[],
  options: { exportAsIndefinite: boolean }
): Promise<Buffer> {
  const tplPath = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "templates", "ksx_simple.docx");
  const zin = await JSZip.loadAsync(fs.readFileSync(tplPath));

  const origDocXml = (await zin.file("word/document.xml")?.async("text")) || "";
  const origCtXml = (await zin.file("[Content_Types].xml")?.async("text")) || "";
  const origRelsXml = (await zin.file("word/_rels/document.xml.rels")?.async("text")) || "";

  const sectStart = origDocXml.lastIndexOf("<w:sectPr");
  const sectEnd = origDocXml.lastIndexOf("</w:sectPr>") + "</w:sectPr>".length;
  const sectPrXml = origDocXml.slice(sectStart, sectEnd);

  const mediaFiles: Array<{ rid: string; name: string; buffer: Buffer }> = [];
  let nextRid = 10;
  let nextDocPrId = 100;

  const registerImage = (img: KsxImageInput, maxWidthEmu: number): string => {
    const dim = readImageDimensions(img.buffer, img.mimeType);
    let cx = Math.max(1, dim.width) * EMU_PER_PX;
    let cy = Math.max(1, dim.height) * EMU_PER_PX;
    if (cx > maxWidthEmu) {
      const scale = maxWidthEmu / cx;
      cx = Math.round(cx * scale);
      cy = Math.round(cy * scale);
    }

    const rid = `rId${nextRid++}`;
    const docPrId = nextDocPrId++;
    const idxNum = mediaFiles.length + 1;
    const ext = extFromMime(img.mimeType);
    const mediaName = `image${String(idxNum).padStart(3, "0")}.${ext}`;
    mediaFiles.push({ rid, name: mediaName, buffer: img.buffer });

    return (
      `<w:r>${FONT_RPR}<w:drawing>` +
      `<wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
      `<wp:extent cx="${cx}" cy="${cy}"/>` +
      `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
      `<wp:docPr id="${docPrId}" name="Picture ${idxNum}"/>` +
      `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
      `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
      `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:nvPicPr><pic:cNvPr id="${docPrId + 10000}" name="${mediaName}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
    );
  };

  const diffLabel = { easy: "简单", medium: "普通", hard: "困难" } as const;
  const paragraphs: string[] = [];

  for (const q of questions) {
    // 不定项混排开关开启时，单选与多选统一按考试星（多选题）输出
    const typeText =
      q.questionType === "blank"
        ? "填空题"
        : options.exportAsIndefinite
        ? "多选题"
        : q.questionType === "single"
        ? "单选题"
        : "多选题";

    // 1. 题干段（题号纯文本 + 题干 + 同段 <w:br/> + 内联图）
    let stemRuns = textRunsWithLineBreaks(`${q.seqNo}.（${typeText}）${cleanText(q.stem)}`);
    for (const si of q.stemImages) {
      stemRuns += brRun() + registerImage(si, MAX_STEM_WIDTH_EMU);
    }
    paragraphs.push(makeP(stemRuns));

    // 2. 选项段（纯文本 A、..H、，同段内联图）
    if (q.questionType !== "blank") {
      for (const opt of q.options) {
        const cleanedOptText = cleanText(opt.text);
        let optRuns: string;
        if (opt.image && cleanedOptText) {
          optRuns =
            textRunsWithLineBreaks(`${opt.label}、${cleanedOptText}`) +
            brRun() +
            registerImage(opt.image, MAX_OPT_WIDTH_EMU);
        } else if (opt.image) {
          optRuns =
            textRunsWithLineBreaks(`${opt.label}、`) + registerImage(opt.image, MAX_OPT_WIDTH_EMU);
        } else {
          optRuns = textRunsWithLineBreaks(`${opt.label}、${cleanedOptText}`);
        }
        paragraphs.push(makeP(optRuns));
      }
    }

    // 3. 答案（多选彻底去逗号/空格/_x000D_；填空保留 | 与 &&）
    const cleanedAns = normalizeAnswer(q.questionType, q.correctAnswer);
    paragraphs.push(makeP(textRunsWithLineBreaks(`答案:${cleanedAns}`)));

    // 4. 解析（有则输出）
    const cleanedAnalysis = cleanText(q.analysis);
    if (cleanedAnalysis) {
      paragraphs.push(makeP(textRunsWithLineBreaks(`解析:${cleanedAnalysis}`)));
    }

    // 5. 难度（严格输出 简单/普通/困难；省略 试题标签:）
    paragraphs.push(makeP(textRunsWithLineBreaks(`难度:${diffLabel[q.difficulty]}`)));

    // 6. 题间空段
    paragraphs.push(emptyP());
  }

  const newDocXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<w:document ' +
    'xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" ' +
    'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" ' +
    'xmlns:o="urn:schemas-microsoft-com:office:office" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" ' +
    'xmlns:v="urn:schemas-microsoft-com:vml" ' +
    'xmlns:wp14="http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:w10="urn:schemas-microsoft-com:office:word" ' +
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" ' +
    'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup" ' +
    'xmlns:wpi="http://schemas.microsoft.com/office/word/2010/wordprocessingInk" ' +
    'xmlns:wne="http://schemas.microsoft.com/office/word/2006/wordml" ' +
    'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" ' +
    'mc:Ignorable="w14 wp14">' +
    `<w:body>${paragraphs.join("")}${sectPrXml}</w:body></w:document>`;

  let ctAdditions = "";
  if (!origCtXml.includes('Extension="png"')) {
    ctAdditions += '<Default Extension="png" ContentType="image/png"/>';
  }
  if (!origCtXml.includes('Extension="jpeg"')) {
    ctAdditions += '<Default Extension="jpeg" ContentType="image/jpeg"/>';
  }
  if (!origCtXml.includes('Extension="jpg"')) {
    ctAdditions += '<Default Extension="jpg" ContentType="image/jpeg"/>';
  }
  if (!origCtXml.includes('Extension="webp"')) {
    ctAdditions += '<Default Extension="webp" ContentType="image/webp"/>';
  }
  if (!origCtXml.includes('Extension="gif"')) {
    ctAdditions += '<Default Extension="gif" ContentType="image/gif"/>';
  }
  const newCtXml = origCtXml.replace("</Types>", `${ctAdditions}</Types>`);

  // Remove any leftover example media files & image rels from base template
  for (const fname of Object.keys(zin.files)) {
    if (fname.startsWith("word/media/")) {
      zin.remove(fname);
    }
  }
  const cleanedOrigRelsXml = origRelsXml.replace(
    /<Relationship\b[^>]*Type="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/image"[^>]*\/>/g,
    ""
  );

  const relAdditions = mediaFiles
    .map(
      (m) =>
        `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`
    )
    .join("");
  const newRelsXml = cleanedOrigRelsXml.replace("</Relationships>", `${relAdditions}</Relationships>`);

  zin.file("word/document.xml", newDocXml);
  zin.file("[Content_Types].xml", newCtXml);
  zin.file("word/_rels/document.xml.rels", newRelsXml);
  for (const m of mediaFiles) {
    zin.file(`word/media/${m.name}`, m.buffer);
  }

  return zin.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
