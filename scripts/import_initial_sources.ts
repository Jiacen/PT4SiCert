import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { Pool } from "pg";
import { cleanText, normalizeAnswer, normalizeStem } from "../src/lib/normalize";
import { detectImageMime, getPrivateMediaRoot } from "../src/lib/media";
import { sha256Hex } from "../src/lib/crypto";
import { isFuzzyBlockedReason, parseRetireReason } from "../src/lib/retire-reasons";

const WORKSPACE_ROOT = path.resolve(process.cwd(), "..");
const REPORT_PATH = path.join(WORKSPACE_ROOT, "清洗剔除与缺图清单.xlsx");

interface OptionDraft {
  label: string;
  text: string;
  imageBuffer?: Buffer;
  imageFilename?: string;
}

interface RawQuestion {
  sourcePriority: number; // 1=KAAS, 2=NocoDB, 3=取证训练营, 4=汇总题库
  sourceTag: string;
  sourceDetail: string;
  reviewStatus: "approved" | "pending";
  isLocked: boolean;
  subjectName: string | null;
  topicName: string | null;
  questionType: "single" | "multiple" | "blank";
  difficulty: "easy" | "medium" | "hard";
  stem: string;
  options: OptionDraft[];
  correctAnswer: string;
  analysis: string;
  legacyKeywords: string;
  internalNote: string;
  stemImages: Array<{ buffer: Buffer; filename: string }>;
}

interface ReportIssue {
  category: "剔除" | "缺图" | "待人工分类" | "缺图已跨源补齐";
  source: string;
  rowRef: string;
  reason: string;
  stem: string;
  extra: string;
}

const issues: ReportIssue[] = [];

function cellStr(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if ("richText" in v && Array.isArray(v.richText)) {
      return cleanText(v.richText.map((r) => r.text).join(""));
    }
    if ("text" in v && typeof v.text === "string") {
      return cleanText(v.text);
    }
    if ("result" in v && v.result !== undefined && v.result !== null) {
      return cleanText(String(v.result));
    }
  }
  return cleanText(String(v));
}

function stripOptionPrefix(text: string, label: string): string {
  const cleaned = cleanText(text);
  const re = new RegExp(`^${label}[\\.、:：\\)\\）\\s]+`, "i");
  return cleaned.replace(re, "").trim();
}

function parseDifficulty(raw: string): "easy" | "medium" | "hard" {
  const s = cleanText(raw);
  if (s.includes("难") || s.toLowerCase() === "hard") return "hard";
  if (s.includes("中") || s.includes("普") || s.toLowerCase() === "medium") return "medium";
  if (s.includes("简") || s.includes("易") || s.toLowerCase() === "easy") return "easy";
  return "medium";
}

function parseQuestionTypeAndAnswer(
  rawType: string,
  rawAnswer: string
): { type: "single" | "multiple" | "blank" | "skip"; answer: string } {
  const t = cleanText(rawType);
  if (t.includes("判断") || t.includes("问答") || t.includes("简答")) {
    return { type: "skip", answer: "" };
  }
  if (t.includes("填空")) {
    const ans = normalizeAnswer("blank", rawAnswer);
    return { type: "blank", answer: ans };
  }
  const letters = normalizeAnswer("multiple", rawAnswer);
  if (letters.length === 0) {
    return { type: t.includes("多") ? "multiple" : "single", answer: "" };
  }
  return {
    type: letters.length === 1 ? "single" : "multiple",
    answer: letters,
  };
}

// =========================================================================
// Standardized Subject & Topic Mapping Helpers (aligned with Doc 5.2 / 5.3)
// =========================================================================

function inferPlcTopicFromText(text: string, subjectName: string): string {
  const s = text.toLowerCase();
  const hwName =
    subjectName === "S7-200 SMART (含 G2)"
      ? "基本硬件功能（含结构、安装接线、存储卡）"
      : "基本硬件功能";
  if (
    /故障|诊断|led|报错|错误代码|停机|stop|bf|sf|error|维护|清除|复位|恢复出厂|强制|监控表|在线诊断|固件/.test(
      s
    )
  ) {
    return "维护与故障诊断";
  }
  if (
    /通信|通讯|profinet|profibus|modbus|s7连接|put|get|tcp|iso|rs485|以太网|opc|自由口|报文|i-device|io设备|pn|dp/.test(
      s
    )
  ) {
    return "通信与集成";
  }
  if (/pid|高速计数|hsc|pto|pwm|运动控制|工艺对象|轴|脉冲|步进|伺服|回零/.test(s)) {
    return "工艺与高级功能";
  }
  if (
    /硬件|模块|接线|电源|模拟量|数字量|ai|ao|di|do|通道|存储卡|sd卡|端子|cpu|电池|信号板|扩展|传感器|漏型|源型|量程|27648|5530/.test(
      s
    )
  ) {
    return hwName;
  }
  return "编程与软件应用";
}

function inferSinamicsTopicFromText(text: string, subjectName: string): string {
  const s = text.toLowerCase();
  const panelName =
    subjectName === "SINAMICS G220"
      ? "操作面板使用（含 Web Server 本地操作）"
      : "操作面板使用";
  if (/故障|报警|诊断|f\d{4}|a\d{4}|备份|恢复|维护|复位|led|报错/.test(s)) {
    return "维护与故障诊断";
  }
  if (/通信|通讯|profinet|profibus|报文|pzd|pkW|fb284|sina|telegram|uss|modbus|plc/.test(s)) {
    return "通信与集成";
  }
  if (/bop|iop|操作面板|按键|显示屏|web\s*server/.test(s)) {
    return panelName;
  }
  if (/startdrive|starter|v-assistant|调试软件|tia|scout|软件/.test(s)) {
    return "调试软件使用";
  }
  if (/接线|安装|端子|布线|接地|屏蔽|制动电阻|电抗器|滤波器|法兰|抱闸|sto|x133|电源/.test(s)) {
    return "安装与接线";
  }
  if (/epos|定位|回零|转矩|矢量|bico|宏|pid|斜坡|多段速|控制模式|速度模式|位置模式|安全|飞车/.test(s)) {
    return "控制模式与进阶功能";
  }
  if (/选型|结构|功率模块|控制单元|cu\d|pm\d|电机模块|帧尺寸|组件|外形|组成|功率/.test(s)) {
    return "硬件结构与选型";
  }
  return "基本参数设置与调试";
}

function mapSinamicsTopicLabel(rawTopic: string, subjectName: string, stem: string): string {
  const t = cleanText(rawTopic);
  const panelName =
    subjectName === "SINAMICS G220"
      ? "操作面板使用（含 Web Server 本地操作）"
      : "操作面板使用";
  if (!t) return inferSinamicsTopicFromText(stem, subjectName);
  if (t.includes("结构") || t.includes("构成") || t.includes("选型")) return "硬件结构与选型";
  if (t.includes("安装") || t.includes("接线")) return "安装与接线";
  if (t.includes("面板") || t.includes("BOP") || t.includes("IOP")) return panelName;
  if (t.includes("软件") || t.includes("Startdrive")) return "调试软件使用";
  if (t.includes("基本参数") || t.includes("参数设置") || t.includes("参数配置")) return "基本参数设置与调试";
  if (t.includes("进阶") || t.includes("控制模式") || t.includes("EPOS") || t.includes("变频器功能"))
    return "控制模式与进阶功能";
  if (t.includes("通信") || t.includes("通讯")) return "通信与集成";
  if (t.includes("维护") || t.includes("诊断") || t.includes("故障") || t.includes("备份"))
    return "维护与故障诊断";
  if (t.includes("基本概念") || t.includes("原理")) return "硬件结构与选型";
  return inferSinamicsTopicFromText(stem, subjectName);
}

function mapNocoDbSubjectAndTopic(
  filePrefix: string,
  rawProd: string,
  rawTopic: string,
  stem: string
): { subjectName: string | null; topicName: string | null } {
  const prod = cleanText(rawProd);
  const topic = cleanText(rawTopic);

  if (filePrefix === "1-1") {
    if (prod === "N/A" || !prod) {
      if (topic.includes("原理")) {
        return { subjectName: "变频与电机通用基础", topicName: "变频驱动与电机基础原理" };
      }
      return { subjectName: "变频与电机通用基础", topicName: "变频系统通用安装与调试基础" };
    }
    const subj =
      prod === "G120"
        ? "SINAMICS G120"
        : prod === "S120"
        ? "SINAMICS S120"
        : prod === "V20"
        ? "SINAMICS V20"
        : null;
    if (!subj) return { subjectName: null, topicName: null };
    if (topic === "驱动与电机原理") {
      return { subjectName: "变频与电机通用基础", topicName: "变频驱动与电机基础原理" };
    }
    return { subjectName: subj, topicName: mapSinamicsTopicLabel(topic, subj, stem) };
  }

  if (filePrefix === "1-2") {
    if (prod === "N/A" || !prod) {
      if (topic.includes("控制模式")) {
        return { subjectName: "伺服驱动通用基础", topicName: "伺服控制模式与运动控制基础" };
      }
      return { subjectName: "伺服驱动通用基础", topicName: "伺服系统组成与基本原理" };
    }
    const subj =
      prod === "V90"
        ? "SINAMICS V90"
        : prod === "S120"
        ? "SINAMICS S120"
        : prod === "S200" || prod === "S210"
        ? "SINAMICS S200 / S210"
        : null;
    if (!subj) return { subjectName: null, topicName: null };
    return { subjectName: subj, topicName: mapSinamicsTopicLabel(topic, subj, stem) };
  }

  if (filePrefix === "2-1") {
    if (topic.includes("自控原理")) {
      return { subjectName: "电气与自控通用基础", topicName: "自动控制原理基础" };
    }
    if (prod === "N/A" || !prod) {
      if (topic.includes("SIMATIC Manager") && !topic.includes("TIA")) {
        return {
          subjectName: "SIMATIC Manager 通用知识",
          topicName: inferPlatformCommonTopic(stem),
        };
      }
      if (topic.includes("TIA Portal")) {
        return {
          subjectName: "TIA Portal 通用知识",
          topicName: inferPlatformCommonTopic(stem),
        };
      }
      if (/s7-1200|1200/i.test(stem)) {
        return { subjectName: "S7-1200 (含 G2)", topicName: inferPlcTopicFromText(stem, "S7-1200 (含 G2)") };
      }
      if (/s7-1500|1500/i.test(stem)) {
        return { subjectName: "S7-1500", topicName: inferPlcTopicFromText(stem, "S7-1500") };
      }
      if (/200\s*smart/i.test(stem)) {
        return {
          subjectName: "S7-200 SMART (含 G2)",
          topicName: inferPlcTopicFromText(stem, "S7-200 SMART (含 G2)"),
        };
      }
      if (/s7-300|s7-400|300\/400/i.test(stem)) {
        return { subjectName: "S7-300 / 400", topicName: inferPlcTopicFromText(stem, "S7-300 / 400") };
      }
      if (topic.includes("硬件") || topic.includes("维护") || topic.includes("通信")) {
        return { subjectName: "电气与自控通用基础", topicName: "工业电气与布线安全基础" };
      }
      return { subjectName: "TIA Portal 通用知识", topicName: inferPlatformCommonTopic(stem) };
    }

    const subj =
      prod === "S7-200 SMART"
        ? "S7-200 SMART (含 G2)"
        : prod === "S7-1200"
        ? "S7-1200 (含 G2)"
        : prod === "S7-1500"
        ? "S7-1500"
        : prod === "S7-300/400"
        ? "S7-300 / 400"
        : null;
    if (!subj) return { subjectName: null, topicName: null };

    const hwName =
      subj === "S7-200 SMART (含 G2)"
        ? "基本硬件功能（含结构、安装接线、存储卡）"
        : "基本硬件功能";
    if (topic.includes("硬件")) return { subjectName: subj, topicName: hwName };
    if (topic.includes("编程")) return { subjectName: subj, topicName: "编程与软件应用" };
    if (topic.includes("通信")) return { subjectName: subj, topicName: "通信与集成" };
    if (topic.includes("高级") || topic.includes("特殊"))
      return { subjectName: subj, topicName: "工艺与高级功能" };
    if (topic.includes("维护") || topic.includes("诊断"))
      return { subjectName: subj, topicName: "维护与故障诊断" };
    return { subjectName: subj, topicName: inferPlcTopicFromText(stem, subj) };
  }

  if (filePrefix === "2-2") {
    // 注意：NocoDB 2-2 把一级考点填在了「产品分类」列里！
    const p = prod || topic;
    const pcs7Map: Record<string, string> = {
      "PCS7系统架构": "PCS 7 系统架构",
      "AS、PC站的基本硬件组态和工作原理": "AS / PC 站基本硬件组态与原理",
      "APL库的作用及常用块功能": "APL 库的作用及常用块功能",
      "CFC/SFC编辑器的使用": "CFC / SFC 编辑器的使用",
      "导入导出助手（IEA）批量组态": "导入导出助手 (IEA) 批量组态",
      "AS-OS通讯": "AS-OS 通信",
      "OS组态": "OS 组态",
      "消息和变量归档": "消息和变量归档",
      "连锁功能与设备运行模式": "连锁功能与设备运行模式",
      "AS-AS通讯": "AS-AS 通信",
      "用户自定义块": "用户自定义块",
      HMI: "OS 组态",
      编程: "CFC / SFC 编辑器的使用",
      软件工具: "PCS 7 系统架构",
    };
    return {
      subjectName: "SIMATIC PCS 7",
      topicName: pcs7Map[p] || "PCS 7 系统架构",
    };
  }

  if (filePrefix === "2-3") {
    const t = topic;
    if (t.includes("操作")) return { subjectName: "SINUMERIK 840D SL", topicName: "系统操作与基本编程" };
    if (t.includes("硬件")) return { subjectName: "SINUMERIK 840D SL", topicName: "基本硬件与网络" };
    if (t.includes("调试")) return { subjectName: "SINUMERIK 840D SL", topicName: "系统调试与配置" };
    if (t.includes("故障") || t.includes("诊断"))
      return { subjectName: "SINUMERIK 840D SL", topicName: "维护与故障诊断" };
    return { subjectName: "SINUMERIK 840D SL", topicName: "系统调试与配置" };
  }

  if (filePrefix === "2-6") {
    // NocoDB 2-6 把主题填在「产品分类」列里
    const p = prod || topic;
    if (p.includes("Basic")) {
      return { subjectName: "Basic 精简系列面板", topicName: inferBasicHmiTopic(stem) };
    }
    if (p.includes("安装")) return { subjectName: "经典 WinCC (V7 / V8)", topicName: "软件安装与环境配置" };
    if (p.includes("使用项目")) return { subjectName: "经典 WinCC (V7 / V8)", topicName: "项目管理与运行" };
    if (p.includes("通信")) return { subjectName: "经典 WinCC (V7 / V8)", topicName: "通信与集成" };
    if (p.includes("画面")) return { subjectName: "经典 WinCC (V7 / V8)", topicName: "图形系统与画面动态化" };
    if (p.includes("消息") || p.includes("报警"))
      return { subjectName: "经典 WinCC (V7 / V8)", topicName: "报警与消息系统" };
    return { subjectName: "经典 WinCC (V7 / V8)", topicName: "项目管理与运行" };
  }

  if (filePrefix === "3-1") {
    const subj = prod === "PROFIBUS" ? "PROFIBUS" : "PROFINET";
    if (topic.includes("概念")) return { subjectName: subj, topicName: "基本概念与协议原理" };
    if (topic.includes("硬件")) return { subjectName: subj, topicName: "硬件组件与网络选型" };
    if (topic.includes("应用") || topic.includes("功能"))
      return { subjectName: subj, topicName: "协议核心功能与应用" };
    if (topic.includes("配置") || topic.includes("操作"))
      return { subjectName: subj, topicName: "网络配置与管理工具" };
    if (topic.includes("维护") || topic.includes("诊断") || topic.includes("故障"))
      return { subjectName: subj, topicName: "维护与故障诊断" };
    return { subjectName: subj, topicName: "基本概念与协议原理" };
  }

  return { subjectName: null, topicName: null };
}

function inferPlatformCommonTopic(stem: string): string {
  const s = stem.toLowerCase();
  if (/ob|fc|fb|db|背景数据块|全局数据块|多重背景|块调用|组织块/.test(s)) {
    return "通用程序结构与块机制（OB/FC/FB/DB）";
  }
  if (/仿真|plcsim|在线|监控|强制|断点|调试|下载|上传/.test(s)) {
    return "通用在线调试与仿真";
  }
  if (/数据类型|int|dint|real|word|dword|bool|string|数组|struct|udt|lad|fbd|scl|graph|存储区|m区|寻址|定时器|计数器/.test(s)) {
    return "通用数据类型、存储区与编程语言（LAD/FBD/SCL/GRAPH）";
  }
  return "编程软件界面与项目管理";
}

function inferBasicHmiTopic(stem: string): string {
  const s = stem.toLowerCase();
  if (/报警|归档|记录|配方/.test(s)) return "报警、归档与数据记录";
  if (/通信|通讯|连接|plc|profinet|变量连接/.test(s)) return "通信与集成";
  if (/下载|备份|恢复|os|固件|诊断|维护|故障|传输/.test(s))
    return "维护与故障诊断（含下载、备份恢复与 OS 更新）";
  if (/选型|硬件|屏幕|尺寸|按键|usb|网口|接口|供电|软件|wincc\s*basic/.test(s))
    return "硬件、选型与软件环境";
  return "项目组态与画面设计";
}

// =========================================================================
// Image Indexing & Matching
// =========================================================================

interface IndexedImage {
  fullPath: string;
  filename: string;
  baseNoExt: string;
  normKey: string;
  optionLabel: string | null; // e.g. 'A'..'H' if ends with "- A.png" or "A.png"
}

function buildImageIndex(dirs: string[]): IndexedImage[] {
  const list: IndexedImage[] = [];
  const walk = (d: string) => {
    if (!fs.existsSync(d)) return;
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(png|jpe?g|webp|gif)$/i.test(entry.name) && entry.name !== "参考信息.png") {
        const baseNoExt = entry.name.replace(/\.[^.]+$/, "");
        let optLabel: string | null = null;
        let stemPart = baseNoExt;

        // Pattern: "...？- A" or "...？A" or "...？A " or "...- B"
        const optMatch = baseNoExt.match(/^(.*?)(?:[\s\-_]*([A-H]))\s*$/);
        if (optMatch) {
          const prevChar = optMatch[1].slice(-1);
          // Only treat trailing single A-H as option label if preceded by punctuation/space/dash or Chinese char
          if (!/[a-zA-Z0-9]/.test(prevChar)) {
            optLabel = optMatch[2].toUpperCase();
            stemPart = optMatch[1];
          }
        }

        // Remove common prefixes like "PLC-编程：" or "使用数_1" or trailing "（单选29题干）"
        const cleanedPart = stemPart
          .replace(/^[^：:]{1,12}[：:]/, "")
          .replace(/^[\u4e00-\u9fa5A-Za-z0-9]{2,5}[_~]\d+/, "")
          .replace(/[（(][^）)]*(?:单选|多选|题干)[^）)]*[）)]$/g, "")
          .split("-")[0]
          .split("~")[0];

        list.push({
          fullPath: full,
          filename: entry.name,
          baseNoExt,
          normKey: normalizeStem(cleanedPart || stemPart),
          optionLabel: optLabel,
        });
      }
    }
  };
  for (const d of dirs) walk(d);
  return list;
}

function matchImagesForStem(
  stem: string,
  index: IndexedImage[],
  hintCol = ""
): { stemImgs: IndexedImage[]; optionImgs: Map<string, IndexedImage> } {
  const norm = normalizeStem(stem);
  const stemImgs: IndexedImage[] = [];
  const optionImgs = new Map<string, IndexedImage>();

  if (!norm || norm.length < 6) return { stemImgs, optionImgs };

  const matched: IndexedImage[] = [];
  const hintNorm = normalizeStem(hintCol.replace(/\(http[^)]+\)/g, ""));

  for (const img of index) {
    if (!img.normKey || img.normKey.length < 6) continue;
    const prefix14 = img.normKey.slice(0, Math.min(14, img.normKey.length));
    const stemPrefix14 = norm.slice(0, Math.min(14, norm.length));

    const isMatch =
      norm.includes(img.normKey) ||
      img.normKey.includes(norm) ||
      (prefix14.length >= 10 && norm.includes(prefix14)) ||
      (stemPrefix14.length >= 10 && img.normKey.includes(stemPrefix14)) ||
      (hintNorm.length >= 6 &&
        (hintNorm.includes(normalizeStem(img.baseNoExt)) ||
          normalizeStem(img.baseNoExt).includes(hintNorm.slice(0, 14))));

    if (isMatch) {
      matched.push(img);
    }
  }

  for (const m of matched) {
    if (m.optionLabel) {
      if (!optionImgs.has(m.optionLabel)) {
        optionImgs.set(m.optionLabel, m);
      }
    } else {
      if (!stemImgs.some((x) => x.fullPath === m.fullPath)) {
        stemImgs.push(m);
      }
    }
  }
  return { stemImgs, optionImgs };
}

// =========================================================================
// Source Parsers
// =========================================================================

function readXlsViaPython(absPath: string): string[][] {
  const py = `
import xlrd, json, sys
wb = xlrd.open_workbook(sys.argv[1])
sh = wb.sheet_by_index(0)
rows = []
for r in range(sh.nrows):
    rows.append([str(sh.cell_value(r, c)) if sh.cell_value(r, c) is not None else '' for c in range(sh.ncols)])
print(json.dumps(rows, ensure_ascii=False))
`;
  const out = execFileSync("python", ["-c", py, absPath], {
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  return JSON.parse(out) as string[][];
}

function parseCsvRows(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const text = content.replace(/^\uFEFF/, "");

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(cell);
        cell = "";
      } else if (ch === "\n") {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
      } else if (ch !== "\r") {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

interface DocxPara {
  text: string;
  hasNumPr: boolean;
  images: Array<{ buffer: Buffer; filename: string }>;
}

async function readDocxParasWithMedia(absPath: string): Promise<DocxPara[]> {
  const zip = await JSZip.loadAsync(fs.readFileSync(absPath));
  const docXml = (await zip.file("word/document.xml")?.async("text")) || "";
  const relsXml = (await zip.file("word/_rels/document.xml.rels")?.async("text")) || "";

  const ridToTarget = new Map<string, string>();
  for (const m of relsXml.matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)) {
    ridToTarget.set(m[1], m[2]);
  }
  for (const m of relsXml.matchAll(/Target="([^"]+)"[^>]*Id="(rId\d+)"/g)) {
    ridToTarget.set(m[2], m[1]);
  }

  const result: DocxPara[] = [];
  for (const m of docXml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    const inner = m[1];
    const hasNumPr = /<w:numPr\b/.test(inner);
    const texts = [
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
      .join("");

    const imgs: Array<{ buffer: Buffer; filename: string }> = [];
    for (const bm of inner.matchAll(/(?:r:embed|r:id)="(rId\d+)"/g)) {
      const target = ridToTarget.get(bm[1]);
      if (!target) continue;
      const zipPath = target.startsWith("word/") ? target : `word/${target.replace(/^\/+/, "")}`;
      const f = zip.file(zipPath);
      if (f) {
        const buf = await f.async("nodebuffer");
        if (detectImageMime(buf)) {
          imgs.push({ buffer: buf, filename: path.basename(zipPath) });
        }
      }
    }

    const cleaned = cleanText(texts);
    if (cleaned || imgs.length > 0) {
      result.push({ text: cleaned, hasNumPr, images: imgs });
    }
  }
  return result;
}

// =========================================================================
// 1. Parse KAAS (11 Exams)
// =========================================================================

async function parseKaasAll(): Promise<RawQuestion[]> {
  const out: RawQuestion[] = [];
  const kaasRoot = path.join(WORKSPACE_ROOT, "KAAS产品认证考试");

  const attachFolderImgs = (
    q: RawQuestion,
    imgIndex: IndexedImage[],
    hint = ""
  ) => {
    const matched = matchImagesForStem(q.stem, imgIndex, hint);
    for (const si of matched.stemImgs) {
      q.stemImages.push({ buffer: fs.readFileSync(si.fullPath), filename: si.filename });
    }
    for (const [lbl, oi] of matched.optionImgs.entries()) {
      let opt = q.options.find((o) => o.label === lbl);
      if (!opt) {
        opt = { label: lbl, text: "" };
        q.options.push(opt);
      }
      opt.imageBuffer = fs.readFileSync(oi.fullPath);
      opt.imageFilename = oi.filename;
    }
    q.options.sort((a, b) => a.label.localeCompare(b.label));
  };

  // 1.1 G120 CSV
  {
    const dir = path.join(kaasRoot, "1.1 西门子 SINAMICS 通用驱动系统认证");
    const file = path.join(dir, "西门子 SINAMICS 通用驱动系统认证说明 - G120（初级）考题 (version 1).csv");
    const imgIdx = buildImageIndex([dir]);
    const rows = parseCsvRows(fs.readFileSync(file, "utf8"));
    let lastTopic = "";
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const rawTopic = cleanText(row[0] || "") || lastTopic;
      if (cleanText(row[0] || "")) lastTopic = rawTopic;
      const subTopic = cleanText(row[1] || "");
      const stem = cleanText(row[2] || "");
      if (!stem) continue;

      const options: OptionDraft[] = [];
      ["A", "B", "C", "D", "E"].forEach((lbl, idx) => {
        const txt = stripOptionPrefix(row[3 + idx] || "", lbl);
        if (txt) options.push({ label: lbl, text: txt });
      });

      const { type, answer } = parseQuestionTypeAndAnswer(row[8] || "", row[9] || "");
      if (type === "skip") continue;

      let subjectName = "SINAMICS G120";
      let topicName = mapSinamicsTopicLabel(rawTopic, subjectName, stem);
      if (rawTopic.includes("变频驱动系统基本原理")) {
        subjectName = "变频与电机通用基础";
        topicName = "变频驱动与电机基础原理";
      }

      const q: RawQuestion = {
        sourcePriority: 1,
        sourceTag: "KAAS-1.1-G120",
        sourceDetail: `KAAS 1.1 CSV 行${r + 1}`,
        reviewStatus: "approved",
        isLocked: false,
        subjectName,
        topicName,
        questionType: type,
        difficulty: parseDifficulty(row[10] || ""),
        stem,
        options,
        correctAnswer: answer,
        analysis: "",
        legacyKeywords: subTopic,
        internalNote: "来源: KAAS 1.1 G120 官方考题",
        stemImages: [],
      };
      attachFolderImgs(q, imgIdx, row[11] || "");
      out.push(q);
    }
  }

  // Helper for standard KAAS XLSX
  const parseStandardKaasXlsx = async (
    subDir: string,
    fileName: string,
    tag: string,
    sheetSelector: (wb: ExcelJS.Workbook) => ExcelJS.Worksheet,
    mapper: (rawTopic: string, stem: string) => { subjectName: string; topicName: string },
    colLayout: "std12" | "kaas41"
  ) => {
    const dir = path.join(kaasRoot, subDir);
    const file = path.join(dir, fileName);
    const imgIdx = buildImageIndex([dir]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    const ws = sheetSelector(wb);

    let lastTopic = "";
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const t0 = cellStr(row.getCell(1));
      const rawTopic = t0 || lastTopic;
      if (t0) lastTopic = t0;
      const subTopic = cellStr(row.getCell(2));
      const stem = cellStr(row.getCell(3));
      if (!stem) continue;

      const options: OptionDraft[] = [];
      ["A", "B", "C", "D", "E"].forEach((lbl, idx) => {
        const txt = stripOptionPrefix(cellStr(row.getCell(4 + idx)), lbl);
        if (txt) options.push({ label: lbl, text: txt });
      });

      const rawType = colLayout === "std12" ? cellStr(row.getCell(9)) : "";
      const rawAns = colLayout === "std12" ? cellStr(row.getCell(10)) : cellStr(row.getCell(9));
      const rawDiff = colLayout === "std12" ? cellStr(row.getCell(11)) : cellStr(row.getCell(10));
      const imgHint = colLayout === "std12" ? cellStr(row.getCell(12)) : "";

      const { type, answer } = parseQuestionTypeAndAnswer(rawType, rawAns);
      if (type === "skip") continue;

      const { subjectName, topicName } = mapper(rawTopic, stem);
      const q: RawQuestion = {
        sourcePriority: 1,
        sourceTag: tag,
        sourceDetail: `${tag} 行${r}`,
        reviewStatus: "approved",
        isLocked: false,
        subjectName,
        topicName,
        questionType: type,
        difficulty: parseDifficulty(rawDiff),
        stem,
        options,
        correctAnswer: answer,
        analysis: "",
        legacyKeywords: subTopic,
        internalNote: `来源: ${tag} 官方考题`,
        stemImages: [],
      };
      attachFolderImgs(q, imgIdx, imgHint);
      out.push(q);
    }
  };

  // 1.2 V90
  await parseStandardKaasXlsx(
    "1.2 西门子 SINAMICS 伺服驱动系统认证",
    "西门子 SINAMICS 伺服驱动系统认证 - V90（初级）考题 (version 1).xlsx",
    "KAAS-1.2-V90",
    (wb) => wb.worksheets[0],
    (rawTopic, stem) => {
      if (rawTopic.includes("伺服系统组成") || rawTopic.startsWith("1.")) {
        return { subjectName: "伺服驱动通用基础", topicName: "伺服系统组成与基本原理" };
      }
      if (rawTopic.includes("主要控制模式") || rawTopic.startsWith("2.")) {
        return { subjectName: "SINAMICS V90", topicName: "控制模式与进阶功能" };
      }
      return {
        subjectName: "SINAMICS V90",
        topicName: mapSinamicsTopicLabel(rawTopic, "SINAMICS V90", stem),
      };
    },
    "std12"
  );

  // 2.3 WinCC
  await parseStandardKaasXlsx(
    "2.3 西门子 SCADA 系统操作和使用认证",
    "西门子 SCADA 系统操作和使用认证 - WinCC（初级）考题 (version 1).xlsx",
    "KAAS-2.3-WINCC",
    (wb) => wb.worksheets[0],
    (rawTopic) => {
      const subj = "经典 WinCC (V7 / V8)";
      if (rawTopic.includes("安装")) return { subjectName: subj, topicName: "软件安装与环境配置" };
      if (rawTopic.includes("使用项目")) return { subjectName: subj, topicName: "项目管理与运行" };
      if (rawTopic.includes("通信")) return { subjectName: subj, topicName: "通信与集成" };
      if (rawTopic.includes("画面")) return { subjectName: subj, topicName: "图形系统与画面动态化" };
      if (rawTopic.includes("消息") || rawTopic.includes("报警"))
        return { subjectName: subj, topicName: "报警与消息系统" };
      return { subjectName: subj, topicName: "项目管理与运行" };
    },
    "std12"
  );

  // 2.5 840D SL
  await parseStandardKaasXlsx(
    "2.5 西门子数控系统应用认证",
    "西门子数控系统应用认证 - SINUMERIK 840D SL（初级）考题（校对版）.xlsx",
    "KAAS-2.5-840D",
    (wb) => wb.getWorksheet("试题") || wb.worksheets[0],
    (rawTopic) => {
      const subj = "SINUMERIK 840D SL";
      if (rawTopic.includes("操作")) return { subjectName: subj, topicName: "系统操作与基本编程" };
      if (rawTopic.includes("硬件")) return { subjectName: subj, topicName: "基本硬件与网络" };
      if (rawTopic.includes("调试")) return { subjectName: subj, topicName: "系统调试与配置" };
      return { subjectName: subj, topicName: "维护与故障诊断" };
    },
    "std12"
  );

  // 3.1 PROFINET
  await parseStandardKaasXlsx(
    "3.1 西门子现场总线认证",
    "西门子现场总线认证 - PROFINET（初级）考题 (version 2).xlsx",
    "KAAS-3.1-PN",
    (wb) => wb.worksheets[0],
    (rawTopic) => {
      const subj = "PROFINET";
      if (rawTopic.includes("概念")) return { subjectName: subj, topicName: "基本概念与协议原理" };
      if (rawTopic.includes("硬件")) return { subjectName: subj, topicName: "硬件组件与网络选型" };
      if (rawTopic.includes("功能")) return { subjectName: subj, topicName: "协议核心功能与应用" };
      if (rawTopic.includes("配置") || rawTopic.includes("操作"))
        return { subjectName: subj, topicName: "网络配置与管理工具" };
      return { subjectName: subj, topicName: "维护与故障诊断" };
    },
    "std12"
  );

  // 3.2 SCALANCE
  await parseStandardKaasXlsx(
    "3.2 西门子工业以太网认证",
    "西门子工业以太网认证 - SCALANCE（初级）考题 (version 2).xlsx",
    "KAAS-3.2-SCALANCE",
    (wb) => wb.worksheets[0],
    (rawTopic) => {
      const subj = "SCALANCE 工业以太网";
      if (rawTopic.includes("基础") || rawTopic.includes("协议"))
        return { subjectName: subj, topicName: "工业以太网基础与协议" };
      if (rawTopic.includes("交换") || rawTopic.includes("路由"))
        return { subjectName: subj, topicName: "交换与路由技术" };
      if (rawTopic.includes("硬件") || rawTopic.includes("配置"))
        return { subjectName: subj, topicName: "设备硬件与配置管理（含 IWLAN / SINEC NMS）" };
      if (rawTopic.includes("安全"))
        return { subjectName: subj, topicName: "工业网络安全与防护（SCALANCE S / VPN / NAT / DMZ）" };
      return { subjectName: subj, topicName: "维护与故障诊断" };
    },
    "std12"
  );

  // 4.1 数字化转型
  await parseStandardKaasXlsx(
    "4.1 西门子数字化转型认证",
    "西门子数字化转型认证 - 工厂自动化方向（初级）考题 (version 2).xlsx",
    "KAAS-4.1-DIGI",
    (wb) => wb.worksheets[0],
    (rawTopic) => {
      const subj = "数字化工程与工厂自动化";
      if (rawTopic.includes("标准化")) return { subjectName: subj, topicName: "标准化基础与编程规范" };
      if (rawTopic.includes("持续集成") || rawTopic.includes("自动化"))
        return { subjectName: subj, topicName: "持续集成与工程流程自动化" };
      if (rawTopic.includes("仿真")) return { subjectName: subj, topicName: "虚拟仿真与调试技术" };
      return { subjectName: subj, topicName: "机器连接与 IT/OT 融合" };
    },
    "kaas41"
  );

  // 2.2.1 & 2.2.2 S7-1200 (.xls via Python xlrd)
  for (const cfg of [
    {
      subDir: "2.2.1 西门子中型电气自动化以及系统认证",
      file: "西门子中型电气自动化系统认证 - S7-1200（初级）考题.xls",
      tag: "KAAS-2.2.1-S1200-SYS",
    },
    {
      subDir: "2.2.2 西门子中型电气自动化认证",
      file: "西门子中型电气自动化认证 - S7-1200（初级）考题.xls",
      tag: "KAAS-2.2.2-S1200",
    },
  ]) {
    const dir = path.join(kaasRoot, cfg.subDir);
    const imgIdx = buildImageIndex([dir]);
    const rows = readXlsViaPython(path.join(dir, cfg.file));
    let lastTopic = "";
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const rawTopic = cleanText(row[0] || "") || lastTopic;
      if (cleanText(row[0] || "")) lastTopic = rawTopic;
      const subTopic = cleanText(row[1] || "");
      const stem = cleanText(row[2] || "");
      if (!stem) continue;

      const options: OptionDraft[] = [];
      ["A", "B", "C", "D", "E"].forEach((lbl, idx) => {
        const txt = stripOptionPrefix(row[3 + idx] || "", lbl);
        if (txt) options.push({ label: lbl, text: txt });
      });

      const { type, answer } = parseQuestionTypeAndAnswer("", row[8] || "");
      if (type === "skip") continue;

      let subjectName = "S7-1200 (含 G2)";
      let topicName = "编程与软件应用";
      if (rawTopic.includes("Basic")) {
        subjectName = "Basic 精简系列面板";
        topicName = inferBasicHmiTopic(stem);
      } else if (rawTopic.includes("G120")) {
        subjectName = "SINAMICS G120";
        topicName = inferSinamicsTopicFromText(stem, "SINAMICS G120");
      } else if (rawTopic.includes("硬件")) {
        topicName = "基本硬件功能";
      } else if (rawTopic.includes("诊断")) {
        topicName = "维护与故障诊断";
      } else {
        topicName = /通信|通讯|profinet|modbus|put|get|s7连接|tcp|i-device/i.test(stem + subTopic)
          ? "通信与集成"
          : "编程与软件应用";
      }

      const q: RawQuestion = {
        sourcePriority: 1,
        sourceTag: cfg.tag,
        sourceDetail: `${cfg.tag} 行${r + 1}`,
        reviewStatus: "approved",
        isLocked: false,
        subjectName,
        topicName,
        questionType: type,
        difficulty: parseDifficulty(row[9] || ""),
        stem,
        options,
        correctAnswer: answer,
        analysis: "",
        legacyKeywords: subTopic,
        internalNote: `来源: ${cfg.tag} 官方考题`,
        stemImages: [],
      };
      attachFolderImgs(q, imgIdx);
      out.push(q);
    }
  }

  // 2.4 PCS7 (.xls via Python xlrd)
  {
    const dir = path.join(kaasRoot, "2.4 西门子过程控制系统应用认证");
    const imgIdx = buildImageIndex([dir]);
    const rows = readXlsViaPython(path.join(dir, "西门子过程控制系统应用认证 - PCS7（初级）考题.xls"));
    const pcs7Map: Array<[RegExp, string]> = [
      [/架构/, "PCS 7 系统架构"],
      [/硬件组态/, "AS / PC 站基本硬件组态与原理"],
      [/APL/, "APL 库的作用及常用块功能"],
      [/CFC|SFC/, "CFC / SFC 编辑器的使用"],
      [/IEA|导入导出/, "导入导出助手 (IEA) 批量组态"],
      [/AS-OS/, "AS-OS 通信"],
      [/OS组态/, "OS 组态"],
      [/消息|归档/, "消息和变量归档"],
      [/连锁/, "连锁功能与设备运行模式"],
      [/AS-AS/, "AS-AS 通信"],
      [/自定义块/, "用户自定义块"],
    ];
    let lastTopic = "";
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const rawTopic = cleanText(row[0] || "") || lastTopic;
      if (cleanText(row[0] || "")) lastTopic = rawTopic;
      const subTopic = [cleanText(row[1] || ""), cleanText(row[2] || "")].filter(Boolean).join(" / ");
      const stem = cleanText(row[3] || "");
      if (!stem) continue;

      const options: OptionDraft[] = [];
      ["A", "B", "C", "D", "E", "F", "G", "H"].forEach((lbl, idx) => {
        const txt = stripOptionPrefix(row[4 + idx] || "", lbl);
        if (txt) options.push({ label: lbl, text: txt });
      });

      const { type, answer } = parseQuestionTypeAndAnswer("", row[12] || "");
      if (type === "skip") continue;

      let topicName = "PCS 7 系统架构";
      for (const [re, name] of pcs7Map) {
        if (re.test(rawTopic)) {
          topicName = name;
          break;
        }
      }

      const q: RawQuestion = {
        sourcePriority: 1,
        sourceTag: "KAAS-2.4-PCS7",
        sourceDetail: `KAAS 2.4 行${r + 1}`,
        reviewStatus: "approved",
        isLocked: false,
        subjectName: "SIMATIC PCS 7",
        topicName,
        questionType: type,
        difficulty: parseDifficulty(row[13] || ""),
        stem,
        options,
        correctAnswer: answer,
        analysis: "",
        legacyKeywords: subTopic,
        internalNote: "来源: KAAS 2.4 PCS7 官方考题",
        stemImages: [],
      };
      attachFolderImgs(q, imgIdx);
      out.push(q);
    }
  }

  // 2.1 S7-200 SMART (.docx)
  {
    const dir = path.join(kaasRoot, "2.1 西门子小型电气自动化认证");
    const file = path.join(dir, "西门子小型电气自动化认证 - S7-200 SMART（初级）考题 .docx");
    const imgIdx = buildImageIndex([dir]);
    const paras = await readDocxParasWithMedia(file);

    let current: {
      stem: string;
      options: OptionDraft[];
      answer: string;
      rawTopic: string;
      subTopic: string;
      difficulty: string;
      stemImages: Array<{ buffer: Buffer; filename: string }>;
    } | null = null;
    let qIdx = 0;

    const flush = () => {
      if (!current || !current.stem) return;
      qIdx++;
      const { type, answer } = parseQuestionTypeAndAnswer("", current.answer);
      if (type === "skip") return;
      const t = current.rawTopic;
      let topicName = inferPlcTopicFromText(current.stem + current.subTopic, "S7-200 SMART (含 G2)");
      if (t.includes("结构") || t.includes("安装") || t.includes("存储卡")) {
        topicName = "基本硬件功能（含结构、安装接线、存储卡）";
      } else if (t.includes("编程")) {
        topicName = "编程与软件应用";
      } else if (t.includes("通信")) {
        topicName = "通信与集成";
      } else if (t.includes("高级") || t.includes("工艺")) {
        topicName = "工艺与高级功能";
      } else if (t.includes("故障") || t.includes("诊断")) {
        topicName = "维护与故障诊断";
      }

      const q: RawQuestion = {
        sourcePriority: 1,
        sourceTag: "KAAS-2.1-200SMART",
        sourceDetail: `KAAS 2.1 DOCX 第${qIdx}题`,
        reviewStatus: "approved",
        isLocked: false,
        subjectName: "S7-200 SMART (含 G2)",
        topicName,
        questionType: type,
        difficulty: parseDifficulty(current.difficulty),
        stem: current.stem,
        options: current.options,
        correctAnswer: answer,
        analysis: "",
        legacyKeywords: current.subTopic,
        internalNote: "来源: KAAS 2.1 S7-200 SMART 官方考题",
        stemImages: [...current.stemImages],
      };
      if (q.stemImages.length === 0) {
        attachFolderImgs(q, imgIdx);
      }
      out.push(q);
      current = null;
    };

    for (const p of paras) {
      const t = p.text;
      if (
        !t &&
        p.images.length > 0 &&
        current
      ) {
        if (current.options.length > 0 && !current.options[current.options.length - 1].imageBuffer && !current.options[current.options.length - 1].text) {
          current.options[current.options.length - 1].imageBuffer = p.images[0].buffer;
          current.options[current.options.length - 1].imageFilename = p.images[0].filename;
        } else {
          current.stemImages.push(...p.images);
        }
        continue;
      }
      if (
        /^(Quiz Example|Table of contents|\d*\.?\s*S7-200 SMART PLC Questions|单选|多选|\d+\.$)/i.test(
          t
        ) &&
        t.length < 55
      ) {
        continue;
      }
      if (/^(正确)?答案\s*[:：]/i.test(t) && current) {
        current.answer = t.replace(/^(正确)?答案\s*[:：]/i, "").trim();
        continue;
      }
      if (/^一级(知识点|分类)\s*[:：]/i.test(t) && current) {
        current.rawTopic = t.replace(/^一级(知识点|分类)\s*[:：]/i, "").trim();
        continue;
      }
      if (/^二级(知识点|分类)\s*[:：]/i.test(t) && current) {
        current.subTopic = t.replace(/^二级(知识点|分类)\s*[:：]/i, "").trim();
        continue;
      }
      if (/^难度\s*[:：]/i.test(t) && current) {
        current.difficulty = t.replace(/^难度\s*[:：]/i, "").trim();
        flush();
        continue;
      }
      const optM = t.match(/^([A-H])[\.．、:：\)\）]\s*(.*)$/);
      if (optM && current) {
        const opt: OptionDraft = {
          label: optM[1].toUpperCase(),
          text: optM[2].trim(),
        };
        if (p.images.length > 0) {
          opt.imageBuffer = p.images[0].buffer;
          opt.imageFilename = p.images[0].filename;
        }
        current.options.push(opt);
        continue;
      }
      if (p.hasNumPr && current && !current.answer && current.options.length < 8) {
        const label = String.fromCharCode(65 + current.options.length);
        const opt: OptionDraft = {
          label,
          text: t,
        };
        if (p.images.length > 0) {
          opt.imageBuffer = p.images[0].buffer;
          opt.imageFilename = p.images[0].filename;
        }
        current.options.push(opt);
        continue;
      }
      // Otherwise: new stem (or continuation if current has no options yet)
      if (current && current.options.length === 0 && !current.answer) {
        current.stem += "\n" + t;
        current.stemImages.push(...p.images);
      } else {
        if (current) flush();
        current = {
          stem: t.replace(/^\d+[\.．、]\s*/, ""),
          options: [],
          answer: "",
          rawTopic: "",
          subTopic: "",
          difficulty: "",
          stemImages: [...p.images],
        };
      }
    }
    if (current) flush();
  }

  return out;
}

// =========================================================================
// 2. Parse NocoDB (15 xlsx files + 2-题库图片)
// =========================================================================

async function parseNocoDbAll(): Promise<RawQuestion[]> {
  const out: RawQuestion[] = [];
  const nocoDir = path.join(WORKSPACE_ROOT, "nocodb", "1-题库明细");
  const nocoImgRoot = path.join(WORKSPACE_ROOT, "nocodb", "2-题库图片");

  for (const fn of fs.readdirSync(nocoDir).filter((x) => x.endsWith(".xlsx")).sort()) {
    const filePrefix = fn.slice(0, 3);
    const subImgDir = path.join(nocoImgRoot, filePrefix);
    const imgIdx = buildImageIndex([subImgDir, nocoImgRoot]);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(nocoDir, fn));
    const ws = wb.worksheets[0];

    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const stem = cellStr(row.getCell(1));
      if (!stem || stem === "仪器仪表test") continue;

      const options: OptionDraft[] = [];
      ["A", "B", "C", "D", "E"].forEach((lbl, idx) => {
        const txt = stripOptionPrefix(cellStr(row.getCell(2 + idx)), lbl);
        if (txt) options.push({ label: lbl, text: txt });
      });

      const rawAns = cellStr(row.getCell(7));
      const analysis = cellStr(row.getCell(8));
      const rawTopic = cellStr(row.getCell(9));
      const rawDiff = cellStr(row.getCell(10));
      const imgCol = cellStr(row.getCell(11));
      const rawProd = cellStr(row.getCell(12));
      const rawType = cellStr(row.getCell(13));
      const lockedRaw = cellStr(row.getCell(17));
      const creator = cellStr(row.getCell(18));

      const { type, answer } = parseQuestionTypeAndAnswer(rawType, rawAns);
      if (type === "skip") continue;

      const { subjectName, topicName } = mapNocoDbSubjectAndTopic(filePrefix, rawProd, rawTopic, stem);
      const isLocked = /^(true|1|yes|是|已锁定|locked|☑|✓)$/i.test(lockedRaw);

      const q: RawQuestion = {
        sourcePriority: 2,
        sourceTag: `NocoDB-${filePrefix}`,
        sourceDetail: `${fn} 行${r}`,
        reviewStatus: "approved",
        isLocked,
        subjectName,
        topicName,
        questionType: type,
        difficulty: parseDifficulty(rawDiff),
        stem,
        options,
        correctAnswer: answer,
        analysis,
        legacyKeywords: "",
        internalNote: `来源: NocoDB ${fn}${creator ? ` | 原创建人: ${creator}` : ""}`,
        stemImages: [],
      };

      if (imgCol) {
        const matched = matchImagesForStem(stem, imgIdx, imgCol);
        for (const si of matched.stemImgs) {
          q.stemImages.push({ buffer: fs.readFileSync(si.fullPath), filename: si.filename });
        }
        for (const [lbl, oi] of matched.optionImgs.entries()) {
          let opt = q.options.find((o) => o.label === lbl);
          if (!opt) {
            opt = { label: lbl, text: "" };
            q.options.push(opt);
          }
          opt.imageBuffer = fs.readFileSync(oi.fullPath);
          opt.imageFilename = oi.filename;
        }
        q.options.sort((a, b) => a.label.localeCompare(b.label));

        // Check expected image count from NocoDB imgCol (comma-separated dltemp links)
        const expectedImgs = (imgCol.match(/\(http/gi) || []).length;
        const foundImgs = q.stemImages.length + matched.optionImgs.size;
        if (foundImgs < Math.max(1, expectedImgs)) {
          issues.push({
            category: "缺图",
            source: `NocoDB ${fn}`,
            rowRef: `第 ${r} 行`,
            reason: `原表登记 ${expectedImgs} 张图，本地仅匹配到 ${foundImgs} 张（若 KAAS 含完整图将在合并时自动补齐）`,
            stem: stem.slice(0, 80),
            extra: imgCol.slice(0, 140),
          });
        }
      }

      out.push(q);
    }
  }

  return out;
}

// =========================================================================
// 3. Parse 取证训练营 (.docx)
// =========================================================================

function splitInlineOptions(line: string): OptionDraft[] {
  const regex = /(?:^|\s)([A-H])[\.、．:：]\s*/g;
  const hits: Array<{ label: string; start: number; contentStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = regex.exec(line)) !== null) {
    // Avoid matching things like "A.0" inside numbers unless preceded by start/space/chinese
    hits.push({
      label: m[1].toUpperCase(),
      start: m.index,
      contentStart: m.index + m[0].length,
    });
  }
  if (hits.length === 0) return [];
  const res: OptionDraft[] = [];
  for (let i = 0; i < hits.length; i++) {
    const end = i + 1 < hits.length ? hits[i + 1].start : line.length;
    const text = line.slice(hits[i].contentStart, end).trim();
    res.push({ label: hits[i].label, text });
  }
  return res;
}

async function parseTrainingCampAll(): Promise<RawQuestion[]> {
  const out: RawQuestion[] = [];
  const campDir = path.join(WORKSPACE_ROOT, "取证训练营考试试题");

  for (const fn of fs.readdirSync(campDir).filter((x) => x.endsWith(".docx")).sort()) {
    const paras = await readDocxParasWithMedia(path.join(campDir, fn));
    const isElite = fn.includes("精英");
    let section: "none" | "choice" | "blank" | "skip" = "none";

    let curChoice: {
      stem: string;
      options: OptionDraft[];
      answer: string;
      difficulty: string;
      stemImages: Array<{ buffer: Buffer; filename: string }>;
    } | null = null;
    let qNum = 0;

    const inferSubject = (stem: string): { subjectName: string; topicName: string } => {
      if (!isElite) {
        return {
          subjectName: "S7-1200 (含 G2)",
          topicName: inferPlcTopicFromText(stem, "S7-1200 (含 G2)"),
        };
      }
      if (/s7-1500|1500/i.test(stem)) {
        return { subjectName: "S7-1500", topicName: inferPlcTopicFromText(stem, "S7-1500") };
      }
      if (/s7-1200|1200/i.test(stem)) {
        return {
          subjectName: "S7-1200 (含 G2)",
          topicName: inferPlcTopicFromText(stem, "S7-1200 (含 G2)"),
        };
      }
      if (/tia|step7|博途|v16|v17|v18|v15/i.test(stem)) {
        return {
          subjectName: "TIA Portal 通用知识",
          topicName: inferPlatformCommonTopic(stem),
        };
      }
      return {
        subjectName: "S7-1200 (含 G2)",
        topicName: inferPlcTopicFromText(stem, "S7-1200 (含 G2)"),
      };
    };

    const flushChoice = () => {
      if (!curChoice || !curChoice.stem) return;
      qNum++;
      // Extract inline answer from parentheses in stem like （  A B D  ） if not given separately
      let ans = curChoice.answer;
      let cleanStem = curChoice.stem;
      if (!ans) {
        const inlineAns = cleanStem.match(/[（(]\s*([A-H](?:\s*[A-H])*)\s*[）)]\s*[。．.]?\s*$/i);
        if (inlineAns) {
          ans = inlineAns[1];
          cleanStem = cleanStem.replace(
            /[（(]\s*[A-H](?:\s*[A-H])*\s*[）)](\s*[。．.]?\s*)$/i,
            "（  ）$1"
          );
        }
      }

      const { type, answer } = parseQuestionTypeAndAnswer("", ans);
      if (type === "skip") {
        curChoice = null;
        return;
      }
      const { subjectName, topicName } = inferSubject(cleanStem);
      out.push({
        sourcePriority: 3,
        sourceTag: `训练营-${fn.replace(/\.docx$/i, "")}`,
        sourceDetail: `${fn} 选择第${qNum}题`,
        reviewStatus: "approved",
        isLocked: false,
        subjectName,
        topicName,
        questionType: type,
        difficulty: parseDifficulty(curChoice.difficulty),
        stem: cleanStem.trim(),
        options: curChoice.options,
        correctAnswer: answer,
        analysis: "",
        legacyKeywords: "取证训练营不定项",
        internalNote: `来源: 取证训练营 ${fn}（原不定项按答案数拆为单/多选）`,
        stemImages: [...curChoice.stemImages],
      });
      curChoice = null;
    };

    for (let i = 0; i < paras.length; i++) {
      const p = paras[i];
      const t = p.text;

      if (/^[一二三四五六]、\s*选择题|^多选题\(|^单选题\(/i.test(t)) {
        flushChoice();
        section = "choice";
        continue;
      }
      if (/^[一二三四五六]、\s*填空题|^填空题\(/i.test(t)) {
        flushChoice();
        section = "blank";
        continue;
      }
      if (/^[一二三四五六]、\s*(判断|简答|问答|编程)|^(判断|简答|问答)题\(/i.test(t)) {
        flushChoice();
        section = "skip";
        continue;
      }
      if (section === "none" || section === "skip") continue;

      if (section === "choice") {
        if (!t && p.images.length > 0 && curChoice) {
          curChoice.stemImages.push(...p.images);
          continue;
        }
        if (/^(?:参考)?答案[:：]/i.test(t) && curChoice) {
          curChoice.answer = t.replace(/^(?:参考)?答案[:：]/i, "").trim();
          continue;
        }
        if (/^难度[:：]/i.test(t) && curChoice) {
          curChoice.difficulty = t.replace(/^难度[:：]/i, "").trim();
          continue;
        }
        if (/^[A-H][\.、．:：]/i.test(t) && curChoice) {
          const opts = splitInlineOptions(t);
          if (opts.length > 0) {
            if (opts.length === 1 && p.images.length > 0) {
              opts[0].imageBuffer = p.images[0].buffer;
              opts[0].imageFilename = p.images[0].filename;
            }
            for (const o of opts) {
              if (!curChoice.options.some((x) => x.label === o.label)) {
                curChoice.options.push(o);
              }
            }
            continue;
          }
        }
        const qStart = t.match(/^(\d+)[\.、．]\s*(?:\(\s*[\d.]+分\s*\))?\s*(.+)$/);
        if (qStart) {
          flushChoice();
          curChoice = {
            stem: qStart[2].trim(),
            options: [],
            answer: "",
            difficulty: "普通",
            stemImages: [...p.images],
          };
          continue;
        }
        if (curChoice && curChoice.options.length === 0) {
          curChoice.stem += "\n" + t;
          curChoice.stemImages.push(...p.images);
        }
      } else if (section === "blank") {
        // Parse numbered blank questions that carry explicit 答案 line in next paragraph
        const qStart = t.match(/^(\d+)[\.、．]\s*(?:\(\s*[\d.]+分\s*\))?\s*(.+)$/);
        if (qStart) {
          const stem = qStart[2].trim();
          const imgs = [...p.images];
          let ans = "";
          let diff = "普通";
          let j = i + 1;
          while (j < paras.length && j <= i + 3) {
            const nt = paras[j].text;
            if (/^(?:参考)?答案[:：]/i.test(nt)) {
              ans = nt.replace(/^(?:参考)?答案[:：]/i, "").trim();
              j++;
            } else if (/^难度[:：]/i.test(nt)) {
              diff = nt.replace(/^难度[:：]/i, "").trim();
              j++;
            } else if (!nt && paras[j].images.length > 0) {
              imgs.push(...paras[j].images);
              j++;
            } else {
              break;
            }
          }
          i = j - 1;

          // Normalize answer separator for multi-blank (顿号/分号/逗号 → |)
          const normalizedBlankAns = ans
            .replace(/[;；、]/g, "|")
            .replace(/\s*\|\s*/g, "|")
            .trim();
          const { subjectName, topicName } = inferSubject(stem);
          out.push({
            sourcePriority: 3,
            sourceTag: `训练营-${fn.replace(/\.docx$/i, "")}`,
            sourceDetail: `${fn} 填空第${qStart[1]}题`,
            reviewStatus: "approved",
            isLocked: false,
            subjectName,
            topicName,
            questionType: "blank",
            difficulty: parseDifficulty(diff),
            stem,
            options: [],
            correctAnswer: normalizeAnswer("blank", normalizedBlankAns),
            analysis: "",
            legacyKeywords: "取证训练营填空",
            internalNote: `来源: 取证训练营 ${fn}`,
            stemImages: imgs,
          });
        }
      }
    }
    flushChoice();
  }

  return out;
}

// =========================================================================
// 4. Parse 汇总题库.xlsx (单选题 & 多选题; skip 判断题)
// =========================================================================

function mapHuizongSubjectAndTopic(
  cat: string,
  line: string,
  tag: string,
  stem: string,
  sourceCol: string
): { subjectName: string | null; topicName: string | null; unmappedReason?: string } {
  const combinedMeta = `${cat} ${line} ${tag}`.trim();
  const metaLower = combinedMeta.toLowerCase();
  const stemLower = stem.toLowerCase();
  const srcLower = sourceCol.toLowerCase();

  // Explicit SIMOTION (topics intentionally empty by design -> manual review queue)
  if (/simotion/i.test(combinedMeta) || /simotion/i.test(stem)) {
    return {
      subjectName: null,
      topicName: null,
      unmappedReason: "SIMOTION 一级考点按设计暂空，待专业讲师补充考点后归类",
    };
  }

  // Deterministic mapping from metadata first, then unambiguous stem product token
  const pickPlc = (subj: string) => ({
    subjectName: subj,
    topicName: inferPlcTopicFromText(stem + " " + cat, subj),
  });
  const pickDrv = (subj: string) => ({
    subjectName: subj,
    topicName: inferSinamicsTopicFromText(stem + " " + cat, subj),
  });

  if (/200\s*smart/i.test(combinedMeta)) return pickPlc("S7-200 SMART (含 G2)");
  if (/1500t/i.test(combinedMeta)) {
    return { subjectName: "S7-1500T", topicName: "运动控制与工艺对象" };
  }
  if (/1500f/i.test(combinedMeta)) {
    return { subjectName: "S7-1500F", topicName: "故障安全核心功能与验收" };
  }
  if (/s7-1500|1500/i.test(combinedMeta)) return pickPlc("S7-1500");
  if (/s7-1200|1200/i.test(combinedMeta)) return pickPlc("S7-1200 (含 G2)");
  if (/s7-300|s7-400|300\/400/i.test(combinedMeta)) return pickPlc("S7-300 / 400");
  if (/step7\s*v5|simatic\s*manager/i.test(combinedMeta)) {
    return { subjectName: "SIMATIC Manager 通用知识", topicName: inferPlatformCommonTopic(stem) };
  }
  if (/tia\s*portal|tia\s*selection/i.test(combinedMeta)) {
    return { subjectName: "TIA Portal 通用知识", topicName: inferPlatformCommonTopic(stem) };
  }
  if (/自控原理/.test(combinedMeta)) {
    return { subjectName: "电气与自控通用基础", topicName: "自动控制原理基础" };
  }
  if (/pcs\s*7/i.test(combinedMeta)) {
    return { subjectName: "SIMATIC PCS 7", topicName: "PCS 7 系统架构" };
  }
  if (/g120/i.test(combinedMeta)) return pickDrv("SINAMICS G120");
  if (/g220/i.test(combinedMeta)) return pickDrv("SINAMICS G220");
  if (/v90/i.test(combinedMeta)) return pickDrv("SINAMICS V90");
  if (/v20/i.test(combinedMeta)) return pickDrv("SINAMICS V20");
  if (/s200|s210/i.test(combinedMeta)) return pickDrv("SINAMICS S200 / S210");
  if (/s120/i.test(combinedMeta)) return pickDrv("SINAMICS S120");
  if (/驱动基础|变频器/.test(combinedMeta)) {
    return { subjectName: "变频与电机通用基础", topicName: "变频驱动与电机基础原理" };
  }
  if (/profinet/i.test(combinedMeta)) {
    return { subjectName: "PROFINET", topicName: "基本概念与协议原理" };
  }
  if (/profibus/i.test(combinedMeta)) {
    return { subjectName: "PROFIBUS", topicName: "基本概念与协议原理" };
  }
  if (/wincc/i.test(combinedMeta)) {
    return { subjectName: "经典 WinCC (V7 / V8)", topicName: "项目管理与运行" };
  }
  if (/panel|hmi/i.test(combinedMeta)) {
    if (/comfort|精智/i.test(stem)) {
      return { subjectName: "Comfort 精智系列面板", topicName: "项目组态与画面设计" };
    }
    if (/unified/i.test(stem)) {
      return { subjectName: "WinCC Unified", topicName: "项目组态与画面设计" };
    }
    return { subjectName: "Basic 精简系列面板", topicName: inferBasicHmiTopic(stem) };
  }
  if (/数字化/.test(combinedMeta)) {
    return { subjectName: "数字化工程与工厂自动化", topicName: "标准化基础与编程规范" };
  }
  if (/840d/i.test(combinedMeta)) {
    return { subjectName: "SINUMERIK 840D SL", topicName: "系统调试与配置" };
  }

  // Fallback: check unambiguous product mention directly in stem
  if (/s7-200\s*smart|200\s*smart/i.test(stemLower)) return pickPlc("S7-200 SMART (含 G2)");
  if (/s7-1500t/i.test(stemLower)) return { subjectName: "S7-1500T", topicName: "运动控制与工艺对象" };
  if (/s7-1500f/i.test(stemLower)) return { subjectName: "S7-1500F", topicName: "故障安全核心功能与验收" };
  if (/s7-1500/i.test(stemLower)) return pickPlc("S7-1500");
  if (/s7-1200/i.test(stemLower)) return pickPlc("S7-1200 (含 G2)");
  if (/s7-300|s7-400/i.test(stemLower)) return pickPlc("S7-300 / 400");
  if (/\bg120\b|cu240|cu250|pm240/i.test(stemLower)) return pickDrv("SINAMICS G120");
  if (/\bv90\b/i.test(stemLower)) return pickDrv("SINAMICS V90");
  if (/\bv20\b/i.test(stemLower)) return pickDrv("SINAMICS V20");
  if (/\bs120\b|cu320|cu310/i.test(stemLower)) return pickDrv("SINAMICS S120");
  if (/\bs200\b|\bs210\b/i.test(stemLower)) return pickDrv("SINAMICS S200 / S210");
  if (/pcs\s*7/i.test(stemLower)) return { subjectName: "SIMATIC PCS 7", topicName: "PCS 7 系统架构" };
  if (/840d/i.test(stemLower)) return { subjectName: "SINUMERIK 840D SL", topicName: "系统调试与配置" };
  if (/scalance/i.test(stemLower)) return { subjectName: "SCALANCE 工业以太网", topicName: "工业以太网基础与协议" };
  if (/profinet/i.test(stemLower)) return { subjectName: "PROFINET", topicName: "基本概念与协议原理" };
  if (/profibus/i.test(stemLower)) return { subjectName: "PROFIBUS", topicName: "基本概念与协议原理" };
  if (/wincc\s*unified/i.test(stemLower)) return { subjectName: "WinCC Unified", topicName: "项目组态与画面设计" };
  if (/wincc/i.test(stemLower)) return { subjectName: "经典 WinCC (V7 / V8)", topicName: "项目管理与运行" };
  if (/tia\s*portal|博途/i.test(stemLower)) {
    return { subjectName: "TIA Portal 通用知识", topicName: inferPlatformCommonTopic(stem) };
  }
  if (/step\s*7\s*v5|simatic\s*manager/i.test(stemLower)) {
    return { subjectName: "SIMATIC Manager 通用知识", topicName: inferPlatformCommonTopic(stem) };
  }
  if (/精简面板|basic\s*面板|ktp\d{3}/i.test(stemLower)) {
    return { subjectName: "Basic 精简系列面板", topicName: inferBasicHmiTopic(stem) };
  }
  if (/精智面板|comfort|tp\d{3,4}/i.test(stemLower)) {
    return { subjectName: "Comfort 精智系列面板", topicName: "项目组态与画面设计" };
  }
  if (/startdrive|sizer/i.test(metaLower) || /startdrive/i.test(stemLower)) {
    return { subjectName: "SINAMICS G120", topicName: "调试软件使用" };
  }
  if (/变频器|异步电机|额定转矩|功率因数|pwm|v\/f/i.test(stemLower)) {
    return { subjectName: "变频与电机通用基础", topicName: "变频驱动与电机基础原理" };
  }
  if (/伺服电机|编码器|电子齿轮|惯量比/i.test(stemLower)) {
    return { subjectName: "伺服驱动通用基础", topicName: "伺服系统组成与基本原理" };
  }
  if (/工业现场总线|现场总线/.test(metaLower)) {
    return { subjectName: "PROFIBUS", topicName: "基本概念与协议原理" };
  }
  if (/plc|ob\d|fc|fb|db\d|寻址|梯形图|scl/i.test(stemLower) && /plc|故障诊断|硬件/.test(metaLower)) {
    return { subjectName: "TIA Portal 通用知识", topicName: inferPlatformCommonTopic(stem) };
  }
  if (/s7-200|200smart/.test(srcLower)) return pickPlc("S7-200 SMART (含 G2)");
  if (/s7-1200|1200/.test(srcLower)) return pickPlc("S7-1200 (含 G2)");
  if (/s7-1500|1500/.test(srcLower)) return pickPlc("S7-1500");

  return {
    subjectName: null,
    topicName: null,
    unmappedReason: `原表分类/产品线缺失且题干无明确西门子产品型号（分类=${cat || "空"}, 产品线=${line || "空"}）`,
  };
}

async function parseHuizongAll(): Promise<{
  rows: RawQuestion[];
  unmappedMap: Map<string, string>;
}> {
  const out: RawQuestion[] = [];
  const unmappedMap = new Map<string, string>();
  const file = path.join(WORKSPACE_ROOT, "汇总题库.xlsx");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);

  for (const sheetName of ["单选题", "多选题"]) {
    const ws = wb.getWorksheet(sheetName);
    if (!ws) continue;

    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const stem = cellStr(row.getCell(1));
      if (!stem) continue;

      const options: OptionDraft[] = [];
      ["A", "B", "C", "D", "E", "F", "G", "H"].forEach((lbl, idx) => {
        const txt = stripOptionPrefix(cellStr(row.getCell(2 + idx)), lbl);
        if (txt) options.push({ label: lbl, text: txt });
      });

      const rawAns = cellStr(row.getCell(10));
      const analysis = cellStr(row.getCell(11));
      const cat = cellStr(row.getCell(12));
      const rawDiff = cellStr(row.getCell(13));
      const tag = cellStr(row.getCell(14));
      const line = cellStr(row.getCell(16));
      const srcCol = cellStr(row.getCell(17));

      const { type, answer } = parseQuestionTypeAndAnswer(sheetName, rawAns);
      if (type === "skip") continue;

      const mapped = mapHuizongSubjectAndTopic(cat, line, tag, stem, srcCol);
      const detail = `汇总题库.xlsx [${sheetName}] 第${r}行`;
      if (mapped.unmappedReason) {
        unmappedMap.set(detail, mapped.unmappedReason);
      }

      out.push({
        sourcePriority: 4,
        sourceTag: "汇总题库",
        sourceDetail: detail,
        reviewStatus: "pending",
        isLocked: false,
        subjectName: mapped.subjectName,
        topicName: mapped.topicName,
        questionType: type,
        difficulty: parseDifficulty(rawDiff),
        stem,
        options,
        correctAnswer: answer,
        analysis,
        legacyKeywords: [cat, line, tag].filter(Boolean).join(" / "),
        internalNote: `来源: 汇总题库.xlsx (${sheetName})${srcCol ? ` | ${srcCol}` : ""}`,
        stemImages: [],
      });
    }
  }

  return { rows: out, unmappedMap };
}

// =========================================================================
// Main Merge, Validate, Persist (Batched), and Export Report
// =========================================================================

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("缺少环境变量 DATABASE_URL");

  console.log("1/5 正在解析 4 大数据源...");
  const [kaasRows, nocoRows, campRows, hz] = await Promise.all([
    parseKaasAll(),
    parseNocoDbAll(),
    parseTrainingCampAll(),
    parseHuizongAll(),
  ]);
  console.log(
    `  原始解析数: KAAS=${kaasRows.length}, NocoDB=${nocoRows.length}, 取证训练营=${campRows.length}, 汇总题库(单+多)=${hz.rows.length}`
  );

  // 2. Cross-source deduplication by normalized_stem
  console.log("2/5 正在跨源去重合并、回填解析与校验硬规则...");
  const allRaw = [...kaasRows, ...nocoRows, ...campRows, ...hz.rows].sort(
    (a, b) => a.sourcePriority - b.sourcePriority
  );

  const mergedByNorm = new Map<string, RawQuestion>();
  let dupMergedCount = 0;
  let analysisBackfillCount = 0;

  for (const item of allRaw) {
    const norm = normalizeStem(item.stem);
    if (!norm) continue;

    const existing = mergedByNorm.get(norm);
    if (!existing) {
      mergedByNorm.set(norm, item);
      continue;
    }

    dupMergedCount++;
    // Backfill analysis (especially from 汇总题库 into NocoDB/KAAS)
    if (!existing.analysis && item.analysis) {
      existing.analysis = item.analysis;
      analysisBackfillCount++;
    }
    // Preserve locked flag if NocoDB locked it
    if (item.isLocked) {
      existing.isLocked = true;
    }
    // Keep richer images
    const existingImgCnt =
      existing.stemImages.length + existing.options.filter((o) => o.imageBuffer).length;
    const itemImgCnt =
      item.stemImages.length + item.options.filter((o) => o.imageBuffer).length;
    if (itemImgCnt > existingImgCnt) {
      if (item.stemImages.length > existing.stemImages.length) {
        existing.stemImages = item.stemImages;
      }
      for (const opt of item.options) {
        if (opt.imageBuffer) {
          const targetOpt = existing.options.find((o) => o.label === opt.label);
          if (targetOpt && !targetOpt.imageBuffer) {
            targetOpt.imageBuffer = opt.imageBuffer;
            targetOpt.imageFilename = opt.imageFilename;
          } else if (!targetOpt) {
            existing.options.push(opt);
          }
        }
      }
      existing.options.sort((a, b) => a.label.localeCompare(b.label));
    }
    // Backfill legacy_keywords
    if (!existing.legacyKeywords && item.legacyKeywords) {
      existing.legacyKeywords = item.legacyKeywords;
    }
    // Backfill answer if missing on higher priority
    if (!existing.correctAnswer && item.correctAnswer) {
      existing.correctAnswer = item.correctAnswer;
      if (existing.questionType !== "blank") {
        existing.questionType = item.correctAnswer.length === 1 ? "single" : "multiple";
      }
    }
  }

  // Validate merged records
  const validToImport: RawQuestion[] = [];
  let rejectedCount = 0;
  let unmappedCount = 0;

  for (const q of mergedByNorm.values()) {
    // Check answer
    if (!q.correctAnswer) {
      rejectedCount++;
      issues.push({
        category: "剔除",
        source: q.sourceTag,
        rowRef: q.sourceDetail,
        reason: "缺少正确答案（如无答案原卷）",
        stem: q.stem.slice(0, 80),
        extra: "",
      });
      continue;
    }

    // Check choice options >= 4 (hard rule)
    if (q.questionType === "single" || q.questionType === "multiple") {
      const effectiveOptions = q.options.filter(
        (o) => Boolean(o.text.trim()) || Boolean(o.imageBuffer)
      );
      if (effectiveOptions.length < 4) {
        rejectedCount++;
        issues.push({
          category: "剔除",
          source: q.sourceTag,
          rowRef: q.sourceDetail,
          reason: `选择题有效选项仅 ${effectiveOptions.length} 项（硬规范要求 ≥ 4 项）`,
          stem: q.stem.slice(0, 80),
          extra: `选项: ${effectiveOptions.map((o) => o.label).join(",")}`,
        });
        continue;
      }
      q.options = effectiveOptions;

      const labelSet = new Set(effectiveOptions.map((o) => o.label));
      const rawChars = q.correctAnswer.split("");
      const missingChars = rawChars.filter((ch) => !labelSet.has(ch));
      if (rawChars.length === 0 || missingChars.length > 0) {
        rejectedCount++;
        issues.push({
          category: "剔除",
          source: q.sourceTag,
          rowRef: q.sourceDetail,
          reason: `正确答案「${q.correctAnswer}」包含缺失选项 ${missingChars.join(",")}（有效选项仅 ${Array.from(labelSet).join(",")}）`,
          stem: q.stem.slice(0, 80),
          extra: "",
        });
        continue;
      }
      q.correctAnswer = rawChars.join("");
      q.questionType = rawChars.length === 1 ? "single" : "multiple";
    }

    // Check subject/topic mapping (do NOT guess unmapped!)
    if (!q.subjectName || !q.topicName) {
      unmappedCount++;
      issues.push({
        category: "待人工分类",
        source: q.sourceTag,
        rowRef: q.sourceDetail,
        reason: hz.unmappedMap.get(q.sourceDetail) || "无法确定标准产品或一级考点，按规则不猜测",
        stem: q.stem.slice(0, 100),
        extra: q.legacyKeywords,
      });
      continue;
    }

    validToImport.push(q);
  }

  console.log(
    `  跨源合并去重=${dupMergedCount}, 解析回填=${analysisBackfillCount}, 校验通过待入库=${validToImport.length}, 剔除=${rejectedCount}, 待人工分类=${unmappedCount}`
  );

  // 3. Persist to DB (batched for fast SSH tunnel performance)
  console.log("3/5 正在连接开发库加载字典并写入私有图片...");
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    const adminRes = await client.query<{ id: string }>(`SELECT id FROM users WHERE username = 'admin' LIMIT 1`);
    const subjRes = await client.query<{ id: string; name: string; code: string }>(`SELECT id, name, code FROM subjects`);
    const topicRes = await client.query<{ id: string; subject_id: string; name: string }>(
      `SELECT id, subject_id, name FROM topics`
    );
    const existingQRes = await client.query<{ id: string; normalized_stem: string; analysis: string; short_code: string }>(
      `SELECT id, normalized_stem, analysis, short_code FROM questions`
    );
    const hasBlockedTableRes = await client.query<{ tbl: string | null }>(
      `SELECT to_regclass('public.blocked_question_stems')::text AS tbl`
    );
    const blockedNormSet = new Set<string>();
    const hasBlockedTable = Boolean(hasBlockedTableRes.rows[0]?.tbl);
    if (hasBlockedTable) {
      const bRes = await client.query<{ normalized_stem: string }>(
        `SELECT normalized_stem FROM blocked_question_stems`
      );
      for (const r of bRes.rows) blockedNormSet.add(r.normalized_stem);
    }

    if (adminRes.rows.length === 0) throw new Error("未找到初始超管 admin，请先运行 npm run db:seed");
    const adminId = Number(adminRes.rows[0].id);

    const subjectByName = new Map<string, { id: number; code: string }>();
    const subjectNameById = new Map<number, string>();
    for (const r of subjRes.rows) {
      subjectByName.set(r.name, { id: Number(r.id), code: r.code });
      subjectNameById.set(Number(r.id), r.name);
    }

    const topicByKey = new Map<string, number>();
    for (const r of topicRes.rows) {
      const sName = subjectNameById.get(Number(r.subject_id));
      if (sName) topicByKey.set(`${sName}::${r.name}`, Number(r.id));
    }

    const existingByNorm = new Map<string, { id: number; analysis: string }>();
    const maxSeqBySubjectCode = new Map<string, number>();
    for (const r of existingQRes.rows) {
      existingByNorm.set(r.normalized_stem, { id: Number(r.id), analysis: r.analysis });
      const m = r.short_code.match(/^Q-([A-Z0-9_-]+)-(\d+)$/);
      if (m) {
        const num = Number(m[2]);
        if (num > (maxSeqBySubjectCode.get(m[1]) || 0)) {
          maxSeqBySubjectCode.set(m[1], num);
        }
      }
    }

    // 3a. Save all unique image buffers to disk + batch upsert media_assets
    const mediaRoot = getPrivateMediaRoot();
    fs.mkdirSync(mediaRoot, { recursive: true });
    const uniqueMediaMap = new Map<
      string,
      { sha256: string; storagePath: string; mimeType: string; fileSize: number }
    >();

    const registerBuffer = (buf: Buffer): string | null => {
      const mime = detectImageMime(buf);
      if (!mime) return null;
      const hash = sha256Hex(buf);
      if (!uniqueMediaMap.has(hash)) {
        const ext = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "gif";
        const subDir = path.join(hash.slice(0, 2), hash.slice(2, 4));
        const relPath = `${hash.slice(0, 2)}/${hash.slice(2, 4)}/${hash}.${ext}`;
        const absDir = path.join(mediaRoot, subDir);
        const absPath = path.join(mediaRoot, relPath);
        fs.mkdirSync(absDir, { recursive: true });
        if (!fs.existsSync(absPath)) fs.writeFileSync(absPath, buf);
        uniqueMediaMap.set(hash, {
          sha256: hash,
          storagePath: relPath,
          mimeType: mime,
          fileSize: buf.length,
        });
      }
      return hash;
    };

    const qImageHashes = new Map<RawQuestion, { stemHashes: string[]; optHashes: Map<string, string> }>();
    for (const q of validToImport) {
      const stemHashes: string[] = [];
      for (const si of q.stemImages) {
        const h = registerBuffer(si.buffer);
        if (h && !stemHashes.includes(h)) stemHashes.push(h);
      }
      const optHashes = new Map<string, string>();
      for (const o of q.options) {
        if (o.imageBuffer) {
          const h = registerBuffer(o.imageBuffer);
          if (h) optHashes.set(o.label, h);
        }
      }
      qImageHashes.set(q, { stemHashes, optHashes });
    }

    const mediaIdBySha = new Map<string, number>();
    const mediaList = Array.from(uniqueMediaMap.values());
    if (mediaList.length > 0) {
      const mRes = await client.query<{ id: string; sha256: string }>(
        `INSERT INTO media_assets (sha256, storage_path, mime_type, file_size, uploaded_by)
         SELECT u.sha256, u.storage_path, u.mime_type, u.file_size, $5
         FROM unnest($1::text[], $2::text[], $3::text[], $4::bigint[]) AS u(sha256, storage_path, mime_type, file_size)
         ON CONFLICT (sha256) DO UPDATE SET storage_path = media_assets.storage_path
         RETURNING id, sha256`,
        [
          mediaList.map((m) => m.sha256),
          mediaList.map((m) => m.storagePath),
          mediaList.map((m) => m.mimeType),
          mediaList.map((m) => m.fileSize),
          adminId,
        ]
      );
      for (const r of mRes.rows) {
        mediaIdBySha.set(r.sha256, Number(r.id));
      }
    }
    console.log(`  私有图片去重入库：${mediaIdBySha.size} 张`);

    // 4. Filter out already-existing questions (idempotent re-run) & batch insert new ones
    console.log("4/5 正在批量写入题目与选项...");
    const toInsert: Array<{
      q: RawQuestion;
      shortCode: string;
      subjectId: number;
      topicId: number;
      normStem: string;
      stemMediaIds: number[];
      optMediaIds: Map<string, number>;
    }> = [];
    let skippedExisting = 0;
    let skippedBlocked = 0;

    // Also pre-check fuzzy (>=0.85) match against non-duplicate blocked_question_stems for new candidates
    const candidateNewNorms: string[] = [];
    for (const q of validToImport) {
      const norm = normalizeStem(q.stem);
      if (!existingByNorm.has(norm) && !blockedNormSet.has(norm)) {
        candidateNewNorms.push(norm);
      }
    }
    const fuzzyBlockedNorms = new Set<string>();
    if (candidateNewNorms.length > 0) {
      if (hasBlockedTable) {
        const fbRes = await client.query<{ cand: string }>(
          `SELECT DISTINCT u.cand
           FROM unnest($1::text[]) AS u(cand)
           JOIN blocked_question_stems b
             ON b.reason_type IN ('out_of_scope', 'outdated', 'defective')
            AND b.normalized_stem % u.cand
            AND similarity(b.normalized_stem, u.cand) >= 0.80`,
          [candidateNewNorms]
        );
        for (const r of fbRes.rows) fuzzyBlockedNorms.add(r.cand);
      }
      const retiredRows = await client.query<{ id: string; revision_comment: string }>(
        `SELECT id, revision_comment FROM questions WHERE review_status = 'retired'`
      );
      const fuzzyRetiredIds = retiredRows.rows
        .filter((r) => isFuzzyBlockedReason(parseRetireReason(r.revision_comment).reason_type))
        .map((r) => Number(r.id));
      if (fuzzyRetiredIds.length > 0) {
        const frRes = await client.query<{ cand: string }>(
          `SELECT DISTINCT u.cand
           FROM unnest($1::text[]) AS u(cand)
           JOIN questions q
             ON q.id = ANY($2::bigint[])
            AND q.normalized_stem % u.cand
            AND similarity(q.normalized_stem, u.cand) >= 0.80`,
          [candidateNewNorms, fuzzyRetiredIds]
        );
        for (const r of frRes.rows) fuzzyBlockedNorms.add(r.cand);
      }
    }

    for (const q of validToImport) {
      const norm = normalizeStem(q.stem);
      if (existingByNorm.has(norm)) {
        skippedExisting++;
        continue;
      }
      if (blockedNormSet.has(norm) || fuzzyBlockedNorms.has(norm)) {
        skippedBlocked++;
        continue;
      }
      const subj = subjectByName.get(q.subjectName!);
      const topicId = topicByKey.get(`${q.subjectName}::${q.topicName}`);
      if (!subj || !topicId) {
        unmappedCount++;
        issues.push({
          category: "待人工分类",
          source: q.sourceTag,
          rowRef: q.sourceDetail,
          reason: `字典中未找到 ${q.subjectName} -> ${q.topicName}`,
          stem: q.stem.slice(0, 80),
          extra: "",
        });
        continue;
      }

      const nextSeq = (maxSeqBySubjectCode.get(subj.code) || 0) + 1;
      maxSeqBySubjectCode.set(subj.code, nextSeq);
      const shortCode = `Q-${subj.code}-${String(nextSeq).padStart(4, "0")}`;

      const hashes = qImageHashes.get(q)!;
      const stemMediaIds = hashes.stemHashes
        .map((h) => mediaIdBySha.get(h))
        .filter((id): id is number => Boolean(id));
      const optMediaIds = new Map<string, number>();
      for (const [lbl, h] of hashes.optHashes.entries()) {
        const mid = mediaIdBySha.get(h);
        if (mid) optMediaIds.set(lbl, mid);
      }

      toInsert.push({
        q,
        shortCode,
        subjectId: subj.id,
        topicId,
        normStem: norm,
        stemMediaIds,
        optMediaIds,
      });
    }

    await client.query("BEGIN");
    const CHUNK = 120;
    let insertedQuestions = 0;
    let insertedOptions = 0;

    for (let start = 0; start < toInsert.length; start += CHUNK) {
      const batch = toInsert.slice(start, start + CHUNK);
      const vals: unknown[] = [];
      const tuples = batch.map((item, idx) => {
        const b = idx * 16;
        vals.push(
          item.shortCode,
          item.subjectId,
          item.topicId,
          item.q.questionType,
          item.q.difficulty,
          item.q.stem,
          item.stemMediaIds,
          item.normStem,
          item.q.correctAnswer,
          item.q.analysis,
          item.q.internalNote,
          item.q.legacyKeywords,
          adminId,
          item.q.reviewStatus,
          item.q.isLocked,
          item.q.sourcePriority === 1
        );
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7}::bigint[],$${b + 8},$${b + 9},$${b + 10},$${b + 11},$${b + 12},$${b + 13},$${b + 14},$${b + 15},$${b + 16})`;
      });

      const qRes = await client.query<{ id: string; short_code: string }>(
        `INSERT INTO questions (
           short_code, subject_id, topic_id, question_type, difficulty,
           stem, stem_media_ids, normalized_stem, correct_answer, analysis,
           internal_note, legacy_keywords, author_id, review_status, is_locked, is_kaas_legacy
         ) VALUES ${tuples.join(",")}
         RETURNING id, short_code`,
        vals
      );
      insertedQuestions += qRes.rows.length;

      const qIdByCode = new Map(qRes.rows.map((r) => [r.short_code, Number(r.id)]));

      // Batch insert options
      const optVals: unknown[] = [];
      const optTuples: string[] = [];
      for (const item of batch) {
        const qId = qIdByCode.get(item.shortCode)!;
        item.q.options.forEach((opt, oIdx) => {
          const base = optVals.length;
          optVals.push(
            qId,
            opt.label,
            opt.text,
            item.optMediaIds.get(opt.label) ?? null,
            oIdx + 1
          );
          optTuples.push(`($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5})`);
        });
      }
      if (optTuples.length > 0) {
        await client.query(
          `INSERT INTO question_options (question_id, option_label, option_text, media_id, sort_order)
           VALUES ${optTuples.join(",")}`,
          optVals
        );
        insertedOptions += optTuples.length;
      }

      // Batch insert audit logs
      const logVals: unknown[] = [];
      const logTuples = batch.map((item) => {
        const qId = qIdByCode.get(item.shortCode)!;
        const base = logVals.length;
        logVals.push(qId, adminId, "import", `首批 4 源清洗导入（${item.q.sourceTag}）`);
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4})`;
      });
      await client.query(
        `INSERT INTO question_audit_logs (question_id, actor_id, action, summary)
         VALUES ${logTuples.join(",")}`,
        logVals
      );
    }

    await client.query("COMMIT");

    const statsRes = await client.query<{
      total: string;
      approved: string;
      pending: string;
      with_media: string;
      with_analysis: string;
    }>(`
      SELECT
        count(*)::text AS total,
        count(*) FILTER (WHERE review_status = 'approved')::text AS approved,
        count(*) FILTER (WHERE review_status = 'pending')::text AS pending,
        count(*) FILTER (WHERE cardinality(stem_media_ids) > 0 OR EXISTS (
          SELECT 1 FROM question_options o WHERE o.question_id = questions.id AND o.media_id IS NOT NULL
        ))::text AS with_media,
        count(*) FILTER (WHERE length(trim(analysis)) > 0)::text AS with_analysis
      FROM questions
    `);
    const st = statsRes.rows[0];
    console.log(
      `  本次写入: 新题目 ${insertedQuestions} 道, 选项 ${insertedOptions} 条, 幂等跳过已存在 ${skippedExisting} 道, 淘汰黑名单拦截 ${skippedBlocked} 道`
    );
    console.log(
      `  当前库内总计: ${st.total} 题（已审核 ${st.approved} / 待审核 ${st.pending} / 含图 ${st.with_media} / 含解析 ${st.with_analysis}）`
    );

    // 5. Generate 《清洗剔除与缺图清单.xlsx》
    console.log("5/5 正在生成《清洗剔除与缺图清单.xlsx》...");
    const reportWb = new ExcelJS.Workbook();
    const overview = reportWb.addWorksheet("统计概览");
    overview.columns = [
      { header: "统计项", key: "k", width: 34 },
      { header: "数量 / 说明", key: "v", width: 32 },
    ];
    overview.addRows([
      { k: "KAAS 原始解析题数", v: kaasRows.length },
      { k: "NocoDB 原始解析题数（已剔除占位行）", v: nocoRows.length },
      { k: "取证训练营原始解析题数（单/多/填空）", v: campRows.length },
      { k: "汇总题库原始解析题数（单/多，跳过判断）", v: hz.rows.length },
      { k: "跨源合并去重条数", v: dupMergedCount },
      { k: "汇总题库回填老题解析条数", v: analysisBackfillCount },
      { k: "当前数据库总题数", v: Number(st.total) },
      { k: "  其中：已审核 (approved)", v: Number(st.approved) },
      { k: "  其中：待审核 (pending)", v: Number(st.pending) },
      { k: "  其中：含配图题目数", v: Number(st.with_media) },
      { k: "  其中：含解析题目数", v: Number(st.with_analysis) },
      { k: "私有图片去重入库总数", v: mediaIdBySha.size },
      { k: "清洗剔除题数（缺答案 / 有效选项<4）", v: rejectedCount },
      { k: "待人工分类题数（无明确产品或空考点产品）", v: unmappedCount },
      { k: "缺图记录条数", v: issues.filter((x) => x.category === "缺图").length },
    ]);

    const rejectSheet = reportWb.addWorksheet("剔除与缺图清单");
    rejectSheet.columns = [
      { header: "类型", key: "category", width: 14 },
      { header: "数据来源", key: "source", width: 28 },
      { header: "定位", key: "rowRef", width: 26 },
      { header: "原因说明", key: "reason", width: 46 },
      { header: "题干摘要", key: "stem", width: 60 },
      { header: "附加信息", key: "extra", width: 40 },
    ];
    rejectSheet.addRows(issues.filter((i) => i.category === "剔除" || i.category === "缺图"));

    const manualSheet = reportWb.addWorksheet("待人工分类清单");
    manualSheet.columns = [
      { header: "数据来源", key: "source", width: 22 },
      { header: "定位", key: "rowRef", width: 28 },
      { header: "未自动归类原因", key: "reason", width: 48 },
      { header: "题干摘要", key: "stem", width: 70 },
      { header: "原表标签/关键词", key: "extra", width: 32 },
    ];
    manualSheet.addRows(issues.filter((i) => i.category === "待人工分类"));

    await reportWb.xlsx.writeFile(REPORT_PATH);
    console.log(`报告已生成: ${REPORT_PATH}`);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("清洗导入脚本执行失败:", err);
  process.exit(1);
});
