import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import JSZip from "jszip";
import { requireApiPermission } from "@/lib/auth";

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function buildWordTemplate(): Promise<Buffer> {
  const tplPath = path.resolve(
    /*turbopackIgnore: true*/ process.cwd(),
    "templates",
    "ksx_simple.docx"
  );
  const zip = await JSZip.loadAsync(fs.readFileSync(tplPath));

  // Purge any leftover template media files
  for (const name of Object.keys(zip.files)) {
    if (name.startsWith("word/media/")) {
      zip.remove(name);
    }
  }
  const origRels = (await zip.file("word/_rels/document.xml.rels")?.async("text")) || "";
  if (origRels) {
    const cleanedRels = origRels.replace(
      /<Relationship\b[^>]*Type="[^"]*\/image"[^>]*\/>/g,
      ""
    );
    zip.file("word/_rels/document.xml.rels", cleanedRels);
  }

  const origDocXml = (await zip.file("word/document.xml")?.async("text")) || "";
  const sectStart = origDocXml.lastIndexOf("<w:sectPr");
  const sectEnd = origDocXml.lastIndexOf("</w:sectPr>") + "</w:sectPr>".length;
  const sectPr = origDocXml.slice(sectStart, sectEnd);

  const lines = [
    "SiCert Word 批量导入模板（说明：请保留「1.（单选题）」纯文本编号，勿用 Word 自动编号；题干图请直接插在题干段内换行处，选项图直接插在 A、 后；选择题有效选项须 ≥ 4 项；同批导入可在网页端统一指定默认产品/考点，也可在每题后单独写 产品:/考点:）",
    "",
    "1.（单选题）S7-1200 模拟量输入通道组态为 4-20mA 时，对应的规范化数字量范围是？（如需配图，请在本段末尾按 Shift+Enter 换行后直接粘贴图片）",
    "A、0 ~ 27648",
    "B、5530 ~ 27648",
    "C、-27648 ~ 27648",
    "D、0 ~ 32000",
    "答案:A",
    "难度:简单",
    "产品:S7-1200 (含 G2)",
    "考点:基本硬件功能",
    "解析:单极性 4-20mA 额定范围对应 0~27648。",
    "",
    "2.（多选题）关于 SINAMICS G120 接线规范，以下描述正确的有？",
    "A、电机电缆屏蔽层应可靠接地",
    "B、控制线与动力线宜分开敷设",
    "C、外部滤波器应靠近变频器安装",
    "D、输出电抗器是所有工况必备组件",
    "答案:ABC",
    "难度:普通",
    "产品:SINAMICS G120",
    "考点:安装与接线",
    "解析:多选答案请连续大写无逗号；输出电抗器属于选配件。",
    "",
    "3.（填空题）S7-200 SMART 本体集成 RS485 端口的信号正负极针脚分别是（）+ 和（）-。",
    "答案:3|8",
    "难度:简单",
    "产品:S7-200 SMART (含 G2)",
    "考点:通信与集成",
    "解析:多空用 | 分隔，单空同义词用 && 分隔。",
  ];

  const pPr =
    '<w:pPr><w:pStyle w:val="p3"/><w:widowControl/><w:spacing w:line="360" w:lineRule="auto"/></w:pPr>';
  const rPr =
    '<w:rPr><w:rFonts w:ascii="宋体-简" w:eastAsia="宋体-简" w:hAnsi="宋体-简" w:cs="宋体-简" w:hint="eastAsia"/></w:rPr>';
  const bodyParas = lines
    .map((ln) =>
      ln
        ? `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(ln)}</w:t></w:r></w:p>`
        : '<w:p><w:pPr><w:pStyle w:val="p2"/></w:pPr></w:p>'
    )
    .join("");

  const newDocXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    `<w:body>${bodyParas}${sectPr}</w:body></w:document>`;

  zip.file("word/document.xml", newDocXml);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

export async function GET() {
  const auth = await requireApiPermission("question:import");
  if (auth.error) return auth.error;

  const buf = await buildWordTemplate();
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(
        "SiCert_批量导入模板.docx"
      )}`,
    },
  });
}
