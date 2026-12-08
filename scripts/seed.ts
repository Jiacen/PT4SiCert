import { Pool } from "pg";
import { hashPassword } from "../src/lib/crypto";
import { ALL_PERMISSION_KEYS } from "../src/lib/permissions";

const DISPLAY_GROUPS = [
  "PLC 控制系统",
  "HMI 与 SCADA",
  "过程控制系统",
  "数控系统",
  "驱动与运动控制",
  "工业网络与识别",
  "数字化与行业标准",
];

const PLC_STD_TOPICS = [
  "基本硬件功能",
  "编程与软件应用",
  "通信与集成",
  "工艺与高级功能",
  "维护与故障诊断",
];

const SINAMICS_STD_TOPICS = [
  "硬件结构与选型",
  "安装与接线",
  "操作面板使用",
  "调试软件使用",
  "基本参数设置与调试",
  "控制模式与进阶功能",
  "通信与集成",
  "维护与故障诊断",
];

const BUS_STD_TOPICS = [
  "基本概念与协议原理",
  "硬件组件与网络选型",
  "协议核心功能与应用",
  "网络配置与管理工具",
  "维护与故障诊断",
];

const CNC_STD_TOPICS = [
  "系统操作与基本编程",
  "基本硬件与网络",
  "系统调试与配置",
  "维护与故障诊断",
];

const PLATFORM_COMMON_TOPICS = [
  "编程软件界面与项目管理",
  "通用数据类型、存储区与编程语言（LAD/FBD/SCL/GRAPH）",
  "通用程序结构与块机制（OB/FC/FB/DB）",
  "通用在线调试与仿真",
];

interface SubjectSeed {
  group: string;
  code: string;
  name: string;
  topics: string[];
}

const SUBJECTS: SubjectSeed[] = [
  // 1. PLC 控制系统
  {
    group: "PLC 控制系统",
    code: "200SMART",
    name: "S7-200 SMART (含 G2)",
    topics: [
      "基本硬件功能（含结构、安装接线、存储卡）",
      "编程与软件应用",
      "通信与集成",
      "工艺与高级功能",
      "维护与故障诊断",
    ],
  },
  { group: "PLC 控制系统", code: "1200", name: "S7-1200 (含 G2)", topics: PLC_STD_TOPICS },
  { group: "PLC 控制系统", code: "1500", name: "S7-1500", topics: PLC_STD_TOPICS },
  {
    group: "PLC 控制系统",
    code: "1500F",
    name: "S7-1500F",
    topics: [
      "基本硬件功能（含 F-CPU / F-I/O）",
      "编程与软件应用（含安全程序）",
      "通信与集成（含 PROFIsafe）",
      "故障安全核心功能与验收",
      "维护与故障诊断",
    ],
  },
  {
    group: "PLC 控制系统",
    code: "1500T",
    name: "S7-1500T",
    topics: [
      "基本硬件功能",
      "编程与软件应用",
      "通信与集成（含 IRT / 驱动报文）",
      "运动控制与工艺对象",
      "维护与故障诊断",
    ],
  },
  { group: "PLC 控制系统", code: "300_400", name: "S7-300 / 400", topics: PLC_STD_TOPICS },
  { group: "PLC 控制系统", code: "TIA", name: "TIA Portal 通用知识", topics: PLATFORM_COMMON_TOPICS },
  { group: "PLC 控制系统", code: "STEP7", name: "SIMATIC Manager 通用知识", topics: PLATFORM_COMMON_TOPICS },
  {
    group: "PLC 控制系统",
    code: "ELEC",
    name: "电气与自控通用基础",
    topics: ["自动控制原理基础", "工业电气与布线安全基础"],
  },

  // 2. HMI 与 SCADA
  {
    group: "HMI 与 SCADA",
    code: "HMI-B",
    name: "Basic 精简系列面板",
    topics: [
      "硬件、选型与软件环境",
      "项目组态与画面设计",
      "通信与集成",
      "报警、归档与数据记录",
      "维护与故障诊断（含下载、备份恢复与 OS 更新）",
    ],
  },
  {
    group: "HMI 与 SCADA",
    code: "HMI-C",
    name: "Comfort 精智系列面板",
    topics: [
      "硬件、选型与软件环境",
      "项目组态与画面设计",
      "通信与集成",
      "报警、归档与数据记录",
      "维护与故障诊断",
    ],
  },
  {
    group: "HMI 与 SCADA",
    code: "UNIFIED",
    name: "WinCC Unified",
    topics: [
      "硬件、选型与软件环境",
      "项目组态与画面设计",
      "通信与集成",
      "报警、归档与数据记录",
      "脚本、安全与扩展功能",
      "维护与故障诊断",
    ],
  },
  {
    group: "HMI 与 SCADA",
    code: "WINCC",
    name: "经典 WinCC (V7 / V8)",
    topics: [
      "软件安装与环境配置",
      "项目管理与运行",
      "通信与集成",
      "图形系统与画面动态化",
      "报警与消息系统",
      "归档、脚本与用户管理",
      "维护与故障诊断",
    ],
  },

  // 3. 过程控制系统
  {
    group: "过程控制系统",
    code: "PCS7",
    name: "SIMATIC PCS 7",
    topics: [
      "PCS 7 系统架构",
      "AS / PC 站基本硬件组态与原理",
      "APL 库的作用及常用块功能",
      "CFC / SFC 编辑器的使用",
      "导入导出助手 (IEA) 批量组态",
      "AS-OS 通信",
      "OS 组态",
      "消息和变量归档",
      "连锁功能与设备运行模式",
      "AS-AS 通信",
      "用户自定义块",
    ],
  },
  {
    group: "过程控制系统",
    code: "PCSNEO",
    name: "SIMATIC PCS neo",
    topics: [
      "系统架构与 Web 工程环境",
      "硬件组态与 AS 工程",
      "工艺库与 CFC / SFC 组态",
      "OS 监控、报警与归档",
      "通信与集成",
      "维护与故障诊断",
    ],
  },

  // 4. 数控系统
  { group: "数控系统", code: "SINU-840", name: "SINUMERIK 840D SL", topics: CNC_STD_TOPICS },
  { group: "数控系统", code: "SINU-ONE", name: "SINUMERIK ONE", topics: CNC_STD_TOPICS },

  // 5. 驱动与运动控制
  { group: "驱动与运动控制", code: "G120", name: "SINAMICS G120", topics: SINAMICS_STD_TOPICS },
  {
    group: "驱动与运动控制",
    code: "G220",
    name: "SINAMICS G220",
    topics: [
      "硬件结构与选型",
      "安装与接线",
      "操作面板使用（含 Web Server 本地操作）",
      "调试软件使用",
      "基本参数设置与调试",
      "控制模式与进阶功能",
      "通信与集成",
      "维护与故障诊断",
    ],
  },
  { group: "驱动与运动控制", code: "V20", name: "SINAMICS V20", topics: SINAMICS_STD_TOPICS },
  { group: "驱动与运动控制", code: "V90", name: "SINAMICS V90", topics: SINAMICS_STD_TOPICS },
  { group: "驱动与运动控制", code: "S200", name: "SINAMICS S200 / S210", topics: SINAMICS_STD_TOPICS },
  { group: "驱动与运动控制", code: "S120", name: "SINAMICS S120", topics: SINAMICS_STD_TOPICS },
  { group: "驱动与运动控制", code: "SIMOTION", name: "SIMOTION", topics: [] },
  {
    group: "驱动与运动控制",
    code: "VFDGEN",
    name: "变频与电机通用基础",
    topics: ["变频驱动与电机基础原理", "变频系统通用安装与调试基础"],
  },
  {
    group: "驱动与运动控制",
    code: "SRVGEN",
    name: "伺服驱动通用基础",
    topics: ["伺服系统组成与基本原理", "伺服控制模式与运动控制基础"],
  },

  // 6. 工业网络与识别
  { group: "工业网络与识别", code: "PN", name: "PROFINET", topics: BUS_STD_TOPICS },
  { group: "工业网络与识别", code: "PB", name: "PROFIBUS", topics: BUS_STD_TOPICS },
  {
    group: "工业网络与识别",
    code: "SCALANCE",
    name: "SCALANCE 工业以太网",
    topics: [
      "工业以太网基础与协议",
      "交换与路由技术",
      "设备硬件与配置管理（含 IWLAN / SINEC NMS）",
      "工业网络安全与防护（SCALANCE S / VPN / NAT / DMZ）",
      "维护与故障诊断",
    ],
  },
  {
    group: "工业网络与识别",
    code: "SEC",
    name: "工业控制信息安全",
    topics: [
      "工控信息安全基础与标准（IEC 62443 / 纵深防御）",
      "自动化系统安全配置与防护",
      "安全运维与审计诊断",
    ],
  },
  {
    group: "工业网络与识别",
    code: "RFID",
    name: "RFID 工业射频识别",
    topics: [
      "RFID 基本原理与选型",
      "系统硬件、天线与安装",
      "组态、通信集成与编程",
      "维护与故障诊断",
    ],
  },

  // 7. 数字化与行业标准
  {
    group: "数字化与行业标准",
    code: "DIGI",
    name: "数字化工程与工厂自动化",
    topics: [
      "标准化基础与编程规范",
      "持续集成与工程流程自动化",
      "虚拟仿真与调试技术",
      "机器连接与 IT/OT 融合",
      "工业数据、IIoT 与工业 AI",
    ],
  },
  { group: "数字化与行业标准", code: "SICAR", name: "SICAR", topics: [] },
];

interface CourseSeed {
  group: string;
  code: string;
  title: string;
}

const COURSES: CourseSeed[] = [
  // PLC 控制系统
  { group: "PLC 控制系统", code: "A7811", title: "S7-1500 综合" },
  { group: "PLC 控制系统", code: "A7812", title: "S7-1500 高级维护" },
  { group: "PLC 控制系统", code: "A7813", title: "S7-1500 高级编程" },
  { group: "PLC 控制系统", code: "A7816", title: "S7-1500/TIA 升级" },
  { group: "PLC 控制系统", code: "A7821", title: "S7-SCL" },
  { group: "PLC 控制系统", code: "A7822", title: "S7-GRAPH" },
  { group: "PLC 控制系统", code: "A7823", title: "S7-1500F 安全" },
  { group: "PLC 控制系统", code: "A7824", title: "S7-1500/1500T 运动控制" },
  { group: "PLC 控制系统", code: "A7115", title: "S7-1200 系统" },
  { group: "PLC 控制系统", code: "A7827", title: "S7-1200 G2 运动控制" },
  { group: "PLC 控制系统", code: "A7117", title: "S7-200 SMART G2 运动控制" },
  { group: "PLC 控制系统", code: "A7111", title: "S7-300/400 综合" },
  { group: "PLC 控制系统", code: "A7112", title: "S7 高级维护" },
  { group: "PLC 控制系统", code: "A7113", title: "S7 高级编程" },
  { group: "PLC 控制系统", code: "A7122", title: "S7-300/400 安全" },
  { group: "PLC 控制系统", code: "F4033", title: "OPC UA" },

  // HMI 与 SCADA
  { group: "HMI 与 SCADA", code: "A1479", title: "经典 WinCC 系统" },
  { group: "HMI 与 SCADA", code: "A7851", title: "WinCC SCADA (TIA)" },
  { group: "HMI 与 SCADA", code: "A7852", title: "WinCC 操作员面板" },
  { group: "HMI 与 SCADA", code: "A7855", title: "WinCC Unified 及精智面板" },
  { group: "HMI 与 SCADA", code: "A7856", title: "WinCC Unified PC" },
  { group: "HMI 与 SCADA", code: "A7857", title: "WinCC Unified PC 宝马定制" },
  { group: "HMI 与 SCADA", code: "A7858", title: "WinCC Unified 升级转换" },

  // 过程控制系统
  { group: "过程控制系统", code: "A1501", title: "PCS 7 系统" },
  { group: "过程控制系统", code: "A1503", title: "PCS 7 高级" },
  { group: "过程控制系统", code: "A7121", title: "PCS 7 SIS 过程安全" },
  { group: "过程控制系统", code: "A1507", title: "过程自动化 SIMIT 仿真" },
  { group: "过程控制系统", code: "A7501", title: "PCS neo 系统" },
  { group: "过程控制系统", code: "A7431", title: "BRAUMAT/SISTAR V8" },

  // 数控系统
  { group: "数控系统", code: "T8411", title: "SINUMERIK ONE 维修调试" },
  { group: "数控系统", code: "T8412", title: "ONE 升级" },
  { group: "数控系统", code: "T8413", title: "ONE PLC 组态编程" },
  { group: "数控系统", code: "T8401", title: "840D SL 维修调试" },
  { group: "数控系统", code: "T8402", title: "840D SL PLC 基础" },
  { group: "数控系统", code: "T8403", title: "840D SL 安全集成" },
  { group: "数控系统", code: "T8404", title: "840D SL 刀具管理" },
  { group: "数控系统", code: "T8407", title: "840D SL 高级维护" },
  { group: "数控系统", code: "T8408", title: "ONE/840D SL 操作编程" },
  { group: "数控系统", code: "T8409", title: "ONE/840D SL NC 高级编程" },
  { group: "数控系统", code: "T8421", title: "五轴安装调试" },

  // 驱动与运动控制
  { group: "驱动与运动控制", code: "D7401", title: "通用变频器基础" },
  { group: "驱动与运动控制", code: "D7210", title: "G120 服务调试" },
  { group: "驱动与运动控制", code: "D7227", title: "G120 高级" },
  { group: "驱动与运动控制", code: "D7313", title: "G220 服务调试" },
  { group: "驱动与运动控制", code: "D7310", title: "V90 服务调试" },
  { group: "驱动与运动控制", code: "D7311", title: "S210 服务调试" },
  { group: "驱动与运动控制", code: "D7312", title: "S200 服务调试" },
  { group: "驱动与运动控制", code: "D7212", title: "S120 伺服 (Starter)" },
  { group: "驱动与运动控制", code: "D7232", title: "S120 伺服 (Startdrive)" },
  { group: "驱动与运动控制", code: "D7213", title: "S120 CM 矢量 (Starter)" },
  { group: "驱动与运动控制", code: "D7233", title: "S120 CM 矢量 (Startdrive)" },
  { group: "驱动与运动控制", code: "D7219", title: "S120 诊断维护 (Starter)" },
  { group: "驱动与运动控制", code: "D7239", title: "S120 诊断维护 (Startdrive)" },
  { group: "驱动与运动控制", code: "D7223", title: "驱动安全" },
  { group: "驱动与运动控制", code: "D7111", title: "DCM 6RA80" },
  { group: "驱动与运动控制", code: "A3101", title: "SIMOTION 基础" },
  { group: "驱动与运动控制", code: "A3102", title: "SIMOTION 进阶" },
  { group: "驱动与运动控制", code: "A3108", title: "SIMOTION 诊断维护" },

  // 工业网络与识别
  { group: "工业网络与识别", code: "A7831", title: "PROFINET (TIA)" },
  { group: "工业网络与识别", code: "A7225", title: "PROFINET (STEP7)" },
  { group: "工业网络与识别", code: "A7241", title: "工业以太网基础" },
  { group: "工业网络与识别", code: "A7242", title: "SCALANCE 交换路由" },
  { group: "工业网络与识别", code: "A7243", title: "SCALANCE 工业安全" },
  { group: "工业网络与识别", code: "A7244", title: "工业无线局域网" },
  { group: "工业网络与识别", code: "A7246", title: "SCALANCE 监视管理" },
  { group: "工业网络与识别", code: "A7835", title: "工控信息安全" },
  { group: "工业网络与识别", code: "F4019", title: "工控网络基础设施" },
  { group: "工业网络与识别", code: "A7414", title: "RFID 基础" },
  { group: "工业网络与识别", code: "A7245", title: "RFID UHF" },

  // 数字化与行业标准
  { group: "数字化与行业标准", code: "F4011", title: "价值流生产管理" },
  { group: "数字化与行业标准", code: "F4012", title: "设备生命周期管理" },
  { group: "数字化与行业标准", code: "F4013", title: "AF 标准化框架" },
  { group: "数字化与行业标准", code: "F4014", title: "IIoT 实践" },
  { group: "数字化与行业标准", code: "F4015", title: "数据分析基础" },
  { group: "数字化与行业标准", code: "F4016", title: "预测应用实践" },
  { group: "数字化与行业标准", code: "F4017", title: "工业 AI" },
  { group: "数字化与行业标准", code: "F4018", title: "数智产线实战" },
  { group: "数字化与行业标准", code: "F4022", title: "自动工程" },
  { group: "数字化与行业标准", code: "F4023", title: "TIA 项目标准化" },
  { group: "数字化与行业标准", code: "F4024", title: "虚拟调试" },
  { group: "数字化与行业标准", code: "F4025", title: "数字化技术导论" },
  { group: "数字化与行业标准", code: "F4031", title: "SIMIT 仿真" },
  { group: "数字化与行业标准", code: "F4032", title: "Openness 编程" },
  { group: "数字化与行业标准", code: "F4034", title: "SIMATIC Edge" },
  { group: "数字化与行业标准", code: "F4005", title: "TIA 数字化工程" },
  { group: "数字化与行业标准", code: "A7825", title: "团队工程组态" },
  { group: "数字化与行业标准", code: "V3001", title: "SICAR 标准" },
];

interface BlueprintRuleSeed {
  displayLabel: string;
  subjectName: string;
  topicNames: string[]; // 空数组表示该产品全部一级考点
  single: number;
  multiple: number;
  blank: number;
  easy: number;
  medium: number;
  hard: number;
  balanceAcrossTopics: boolean;
}

interface BlueprintSeed {
  code: string;
  name: string;
  description: string;
  rules: BlueprintRuleSeed[];
}

const PRESET_BLUEPRINTS: BlueprintSeed[] = [
  {
    code: "KAAS-G120",
    name: "SINAMICS 通用驱动系统认证 G120（初级）",
    description: "KAAS 官方 70 题标准蓝图（≥10% 考点单独成行，<10% 考点合并混合随机；40 单选 + 30 多选）",
    rules: [
      { displayLabel: "变频驱动与电机基础原理", subjectName: "变频与电机通用基础", topicNames: ["变频驱动与电机基础原理"], single: 6, multiple: 4, blank: 0, easy: 5, medium: 3, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "G120 硬件结构与选型", subjectName: "SINAMICS G120", topicNames: ["硬件结构与选型"], single: 8, multiple: 6, blank: 0, easy: 7, medium: 5, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "G120 安装与接线", subjectName: "SINAMICS G120", topicNames: ["安装与接线"], single: 4, multiple: 3, blank: 0, easy: 4, medium: 2, hard: 1, balanceAcrossTopics: false },
      { displayLabel: "G120 操作面板使用", subjectName: "SINAMICS G120", topicNames: ["操作面板使用"], single: 4, multiple: 3, blank: 0, easy: 4, medium: 2, hard: 1, balanceAcrossTopics: false },
      { displayLabel: "G120 调试软件使用", subjectName: "SINAMICS G120", topicNames: ["调试软件使用"], single: 6, multiple: 5, blank: 0, easy: 5, medium: 4, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "G120 基本参数设置与调试", subjectName: "SINAMICS G120", topicNames: ["基本参数设置与调试"], single: 6, multiple: 5, blank: 0, easy: 5, medium: 4, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "G120 控制模式与进阶功能、通信与集成、维护与故障诊断", subjectName: "SINAMICS G120", topicNames: ["控制模式与进阶功能", "通信与集成", "维护与故障诊断"], single: 6, multiple: 4, blank: 0, easy: 5, medium: 3, hard: 2, balanceAcrossTopics: false },
    ],
  },
  {
    code: "KAAS-V90",
    name: "SINAMICS 伺服驱动系统认证 V90（初级）",
    description: "KAAS 官方 70 题标准蓝图（≥10% 考点单独成行，<10% 考点合并混合随机；40 单选 + 30 多选）",
    rules: [
      { displayLabel: "伺服驱动通用基础（全部）", subjectName: "伺服驱动通用基础", topicNames: [], single: 2, multiple: 2, blank: 0, easy: 2, medium: 1, hard: 1, balanceAcrossTopics: false },
      { displayLabel: "V90 硬件结构与选型", subjectName: "SINAMICS V90", topicNames: ["硬件结构与选型"], single: 4, multiple: 3, blank: 0, easy: 3, medium: 2, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "V90 安装与接线、基本参数设置与调试、操作面板使用、调试软件使用", subjectName: "SINAMICS V90", topicNames: ["安装与接线", "基本参数设置与调试", "操作面板使用", "调试软件使用"], single: 8, multiple: 7, blank: 0, easy: 7, medium: 5, hard: 3, balanceAcrossTopics: false },
      { displayLabel: "V90 控制模式与进阶功能", subjectName: "SINAMICS V90", topicNames: ["控制模式与进阶功能"], single: 12, multiple: 9, blank: 0, easy: 12, medium: 6, hard: 3, balanceAcrossTopics: false },
      { displayLabel: "V90 通信与集成", subjectName: "SINAMICS V90", topicNames: ["通信与集成"], single: 10, multiple: 7, blank: 0, easy: 8, medium: 7, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "V90 维护与故障诊断", subjectName: "SINAMICS V90", topicNames: ["维护与故障诊断"], single: 4, multiple: 2, blank: 0, easy: 3, medium: 2, hard: 1, balanceAcrossTopics: false },
    ],
  },
  {
    code: "KAAS-200SMART",
    name: "小型电气自动化认证 S7-200 SMART（初级）",
    description: "KAAS 官方 70 题标准蓝图（5 大考点均 ≥10% 独立成行；40 单选 + 30 多选）",
    rules: [
      { displayLabel: "基本硬件功能（含存储卡）", subjectName: "S7-200 SMART (含 G2)", topicNames: ["基本硬件功能（含结构、安装接线、存储卡）"], single: 8, multiple: 6, blank: 0, easy: 7, medium: 4, hard: 3, balanceAcrossTopics: false },
      { displayLabel: "编程与软件应用", subjectName: "S7-200 SMART (含 G2)", topicNames: ["编程与软件应用"], single: 10, multiple: 7, blank: 0, easy: 8, medium: 6, hard: 3, balanceAcrossTopics: false },
      { displayLabel: "通信与集成", subjectName: "S7-200 SMART (含 G2)", topicNames: ["通信与集成"], single: 8, multiple: 6, blank: 0, easy: 7, medium: 5, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "工艺与高级功能", subjectName: "S7-200 SMART (含 G2)", topicNames: ["工艺与高级功能"], single: 8, multiple: 6, blank: 0, easy: 7, medium: 5, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "维护与故障诊断", subjectName: "S7-200 SMART (含 G2)", topicNames: ["维护与故障诊断"], single: 6, multiple: 5, blank: 0, easy: 6, medium: 3, hard: 2, balanceAcrossTopics: false },
    ],
  },
  {
    code: "KAAS-1200-SYS",
    name: "中型电气自动化以及系统认证 S7-1200（初级）",
    description: "KAAS 官方 70 题标准蓝图（S7-1200 + Basic 面板 + G120 系统认证；≥10% 单独成行，<10% 合并混合随机）",
    rules: [
      { displayLabel: "S7-1200 基本硬件功能", subjectName: "S7-1200 (含 G2)", topicNames: ["基本硬件功能"], single: 7, multiple: 5, blank: 0, easy: 6, medium: 4, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "S7-1200 编程与软件应用", subjectName: "S7-1200 (含 G2)", topicNames: ["编程与软件应用"], single: 15, multiple: 11, blank: 0, easy: 13, medium: 8, hard: 5, balanceAcrossTopics: false },
      { displayLabel: "S7-1200 通信与集成、工艺与高级功能、维护与故障诊断", subjectName: "S7-1200 (含 G2)", topicNames: ["通信与集成", "工艺与高级功能", "维护与故障诊断"], single: 7, multiple: 5, blank: 0, easy: 6, medium: 4, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "Basic 精简系列面板（全部）", subjectName: "Basic 精简系列面板", topicNames: [], single: 6, multiple: 4, blank: 0, easy: 5, medium: 3, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "SINAMICS G120 核心考点", subjectName: "SINAMICS G120", topicNames: ["硬件结构与选型", "基本参数设置与调试", "控制模式与进阶功能", "维护与故障诊断"], single: 5, multiple: 5, blank: 0, easy: 5, medium: 4, hard: 1, balanceAcrossTopics: false },
    ],
  },
  {
    code: "KAAS-1200",
    name: "中型电气自动化认证 S7-1200（初级）",
    description: "KAAS 官方 70 题标准蓝图（S7-1200 单产品认证；≥10% 单独成行，<10% 合并混合随机）",
    rules: [
      { displayLabel: "S7-1200 基本硬件功能", subjectName: "S7-1200 (含 G2)", topicNames: ["基本硬件功能"], single: 10, multiple: 8, blank: 0, easy: 8, medium: 7, hard: 3, balanceAcrossTopics: false },
      { displayLabel: "S7-1200 编程与软件应用", subjectName: "S7-1200 (含 G2)", topicNames: ["编程与软件应用"], single: 20, multiple: 14, blank: 0, easy: 18, medium: 10, hard: 6, balanceAcrossTopics: false },
      { displayLabel: "S7-1200 通信与集成、工艺与高级功能", subjectName: "S7-1200 (含 G2)", topicNames: ["通信与集成", "工艺与高级功能"], single: 4, multiple: 4, blank: 0, easy: 4, medium: 3, hard: 1, balanceAcrossTopics: false },
      { displayLabel: "S7-1200 维护与故障诊断", subjectName: "S7-1200 (含 G2)", topicNames: ["维护与故障诊断"], single: 6, multiple: 4, blank: 0, easy: 5, medium: 3, hard: 2, balanceAcrossTopics: false },
    ],
  },
  {
    code: "KAAS-WINCC",
    name: "SCADA 系统操作和使用认证 WinCC（初级）",
    description: "KAAS 官方 70 题标准蓝图（经典 WinCC V7/V8；5 大考点均 ≥10% 独立成行，40 单选 + 30 多选）",
    rules: [
      { displayLabel: "WinCC 软件安装与环境配置", subjectName: "经典 WinCC (V7 / V8)", topicNames: ["软件安装与环境配置"], single: 4, multiple: 3, blank: 0, easy: 4, medium: 2, hard: 1, balanceAcrossTopics: false },
      { displayLabel: "WinCC 项目管理与运行", subjectName: "经典 WinCC (V7 / V8)", topicNames: ["项目管理与运行"], single: 8, multiple: 6, blank: 0, easy: 7, medium: 5, hard: 2, balanceAcrossTopics: false },
      { displayLabel: "WinCC 通信与集成", subjectName: "经典 WinCC (V7 / V8)", topicNames: ["通信与集成"], single: 12, multiple: 9, blank: 0, easy: 10, medium: 7, hard: 4, balanceAcrossTopics: false },
      { displayLabel: "WinCC 图形系统与画面动态化", subjectName: "经典 WinCC (V7 / V8)", topicNames: ["图形系统与画面动态化"], single: 12, multiple: 9, blank: 0, easy: 10, medium: 7, hard: 4, balanceAcrossTopics: false },
      { displayLabel: "WinCC 报警与消息系统", subjectName: "经典 WinCC (V7 / V8)", topicNames: ["报警与消息系统"], single: 4, multiple: 3, blank: 0, easy: 4, medium: 2, hard: 1, balanceAcrossTopics: false },
    ],
  },
];

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("缺少环境变量 DATABASE_URL");

  const rawInitPwd = (process.env.INITIAL_ADMIN_PASSWORD || "").trim();
  const forbiddenPlaceholders = new Set([
    "ChangeMe@2026",
    "REPLACE_WITH_STRONG_PASSWORD",
    "admin123",
    "123456",
  ]);
  if (SUBJECTS.length !== 33) {
    throw new Error(`产品/技术对象数量应为 33，实际为 ${SUBJECTS.length}`);
  }

  // 自检预设蓝图配额
  for (const bp of PRESET_BLUEPRINTS) {
    let s = 0, m = 0, b = 0, e = 0, md = 0, h = 0;
    for (const r of bp.rules) {
      if (r.single + r.multiple + r.blank !== r.easy + r.medium + r.hard) {
        throw new Error(`蓝图 ${bp.code} 规则行「${r.displayLabel}」题型总数与难度总数不一致`);
      }
      s += r.single; m += r.multiple; b += r.blank;
      e += r.easy; md += r.medium; h += r.hard;
    }
    if (s !== 40 || m !== 30 || b !== 0 || e !== 35 || md !== 23 || h !== 12) {
      throw new Error(
        `蓝图 ${bp.code} 合计校验失败: 单${s}/多${m}/填${b}, 简${e}/普${md}/难${h}`
      );
    }
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // 1. 初始超级管理员（拒绝弱口令或示例口令；若 admin 已存在则跳过口令创建，避免覆盖线上已改密码）
    const existingAdmin = await client.query<{ id: string }>(
      `SELECT id FROM users WHERE username = 'admin' LIMIT 1`
    );
    let adminId: number;
    if (existingAdmin.rows.length > 0) {
      adminId = Number(existingAdmin.rows[0].id);
    } else {
      if (!rawInitPwd || rawInitPwd.length < 8 || forbiddenPlaceholders.has(rawInitPwd)) {
        throw new Error(
          "初始化超级管理员必须在环境变量中设置强口令 INITIAL_ADMIN_PASSWORD（至少 8 位且不可使用示例口令）"
        );
      }
      const passwordHash = hashPassword(rawInitPwd);
      const adminRes = await client.query<{ id: string }>(
        `INSERT INTO users (username, display_name, email, password_hash, is_super_admin, permissions, is_active)
         VALUES ('admin', '系统管理员', 'admin@sicert.local', $1, true, $2, true)
         RETURNING id`,
        [passwordHash, ALL_PERMISSION_KEYS]
      );
      adminId = Number(adminRes.rows[0].id);
    }

    // 2. 7 个界面展示分组（批量 UNNEST）
    const groupIdByName = new Map<string, number>();
    const gRes = await client.query<{ id: string; name: string }>(
      `INSERT INTO display_groups (name, sort_order)
       SELECT u.name, u.sort_order
       FROM unnest($1::text[], $2::int[]) AS u(name, sort_order)
       ON CONFLICT (name) DO UPDATE SET sort_order = EXCLUDED.sort_order
       RETURNING id, name`,
      [DISPLAY_GROUPS, DISPLAY_GROUPS.map((_, i) => i + 1)]
    );
    for (const r of gRes.rows) {
      groupIdByName.set(r.name, Number(r.id));
    }

    // 3. 33 个产品/技术对象（批量 UNNEST）
    const subjectIdByName = new Map<string, number>();
    const sGroupIds = SUBJECTS.map((s) => {
      const gid = groupIdByName.get(s.group);
      if (!gid) throw new Error(`未找到分组: ${s.group}`);
      return gid;
    });
    const sRes = await client.query<{ id: string; name: string }>(
      `INSERT INTO subjects (display_group_id, code, name, sort_order, is_active)
       SELECT u.group_id, u.code, u.name, u.sort_order, true
       FROM unnest($1::bigint[], $2::text[], $3::text[], $4::int[]) AS u(group_id, code, name, sort_order)
       ON CONFLICT (name) DO UPDATE
         SET display_group_id = EXCLUDED.display_group_id,
             code = EXCLUDED.code,
             sort_order = EXCLUDED.sort_order
       RETURNING id, name`,
      [
        sGroupIds,
        SUBJECTS.map((s) => s.code),
        SUBJECTS.map((s) => s.name),
        SUBJECTS.map((_, i) => i + 1),
      ]
    );
    for (const r of sRes.rows) {
      subjectIdByName.set(r.name, Number(r.id));
    }

    // 3b. 全部标准化一级考点（批量 UNNEST）
    const topicSubjectIds: number[] = [];
    const topicNames: string[] = [];
    const topicSortOrders: number[] = [];
    const subjectNameById = new Map<number, string>();
    for (const [name, id] of subjectIdByName.entries()) {
      subjectNameById.set(id, name);
    }
    for (const subj of SUBJECTS) {
      const sid = subjectIdByName.get(subj.name)!;
      for (let j = 0; j < subj.topics.length; j++) {
        topicSubjectIds.push(sid);
        topicNames.push(subj.topics[j]);
        topicSortOrders.push(j + 1);
      }
    }
    const topicIdByKey = new Map<string, number>();
    const tRes = await client.query<{ id: string; subject_id: string; name: string }>(
      `INSERT INTO topics (subject_id, name, sort_order, is_active)
       SELECT u.subject_id, u.name, u.sort_order, true
       FROM unnest($1::bigint[], $2::text[], $3::int[]) AS u(subject_id, name, sort_order)
       ON CONFLICT (subject_id, name) DO UPDATE SET sort_order = EXCLUDED.sort_order
       RETURNING id, subject_id, name`,
      [topicSubjectIds, topicNames, topicSortOrders]
    );
    for (const r of tRes.rows) {
      const sName = subjectNameById.get(Number(r.subject_id))!;
      topicIdByKey.set(`${sName}::${r.name}`, Number(r.id));
    }
    const totalTopics = tRes.rows.length;

    // 4. SiCourse 课程代号（批量 UNNEST）
    await client.query(
      `INSERT INTO courses (code, title, display_group_id, is_active)
       SELECT u.code, u.title, u.group_id, true
       FROM unnest($1::text[], $2::text[], $3::bigint[]) AS u(code, title, group_id)
       ON CONFLICT (code) DO UPDATE
         SET title = EXCLUDED.title,
             display_group_id = EXCLUDED.display_group_id`,
      [
        COURSES.map((c) => c.code),
        COURSES.map((c) => c.title),
        COURSES.map((c) => groupIdByName.get(c.group) ?? null),
      ]
    );

    // 5. KAAS 预设活蓝图（批量插入规则，幂等）
    const existingBps = await client.query<{ id: string; code: string; rule_cnt: string }>(
      `SELECT b.id, b.code, count(r.id)::text AS rule_cnt
       FROM exam_blueprints b
       LEFT JOIN exam_blueprint_rules r ON r.blueprint_id = b.id
       WHERE b.code = ANY($1::text[])
       GROUP BY b.id, b.code`,
      [PRESET_BLUEPRINTS.map((b) => b.code)]
    );
    const existingBpMap = new Map(
      existingBps.rows.map((r) => [r.code, { id: Number(r.id), ruleCnt: Number(r.rule_cnt) }])
    );

    let createdBlueprints = 0;
    const ruleRows: Array<{
      blueprintId: number;
      sortOrder: number;
      displayLabel: string;
      subjectId: number;
      topicIds: number[];
      single: number;
      multiple: number;
      blank: number;
      easy: number;
      medium: number;
      hard: number;
      balanceAcrossTopics: boolean;
    }> = [];

    for (const bp of PRESET_BLUEPRINTS) {
      const found = existingBpMap.get(bp.code);
      let blueprintId: number;
      if (found) {
        if (found.ruleCnt > 0) continue;
        blueprintId = found.id;
      } else {
        const bRes = await client.query<{ id: string }>(
          `INSERT INTO exam_blueprints (
             code, name, description, total_questions,
             target_single, target_multiple, target_blank,
             target_easy, target_medium, target_hard,
             score_single, score_multiple, score_blank, pass_score,
             prefer_good_quality, avoid_recent_papers, export_as_indefinite,
             is_preset, is_active, tags, is_archived, created_by
           ) VALUES ($1,$2,$3,70,40,30,0,35,23,12,1,2,2,60,true,2,false,true,true,ARRAY['KAAS']::text[],false,$4)
           RETURNING id`,
          [bp.code, bp.name, bp.description, adminId]
        );
        blueprintId = Number(bRes.rows[0].id);
        createdBlueprints++;
      }

      for (let i = 0; i < bp.rules.length; i++) {
        const r = bp.rules[i];
        const subjectId = subjectIdByName.get(r.subjectName);
        if (!subjectId) throw new Error(`蓝图 ${bp.code} 找不到产品: ${r.subjectName}`);
        const topicIds = r.topicNames.map((tName) => {
          const tid = topicIdByKey.get(`${r.subjectName}::${tName}`);
          if (!tid) throw new Error(`蓝图 ${bp.code} 找不到一级考点: ${r.subjectName} -> ${tName}`);
          return tid;
        });
        ruleRows.push({
          blueprintId,
          sortOrder: i + 1,
          displayLabel: r.displayLabel,
          subjectId,
          topicIds,
          single: r.single,
          multiple: r.multiple,
          blank: r.blank,
          easy: r.easy,
          medium: r.medium,
          hard: r.hard,
          balanceAcrossTopics: r.balanceAcrossTopics,
        });
      }
    }

    if (ruleRows.length > 0) {
      const vals: unknown[] = [];
      const placeholders = ruleRows.map((r, idx) => {
        const base = idx * 12;
        vals.push(
          r.blueprintId,
          r.sortOrder,
          r.displayLabel,
          r.subjectId,
          r.topicIds,
          r.single,
          r.multiple,
          r.blank,
          r.easy,
          r.medium,
          r.hard,
          r.balanceAcrossTopics
        );
        return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5}::bigint[],$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11},$${base + 12})`;
      });
      await client.query(
        `INSERT INTO exam_blueprint_rules (
           blueprint_id, sort_order, display_label, subject_id, topic_ids,
           single_count, multiple_count, blank_count,
           easy_count, medium_count, hard_count, balance_across_topics
         ) VALUES ${placeholders.join(", ")}`,
        vals
      );
    }

    await client.query("COMMIT");
    console.log(
      `种子数据初始化完成：分组 ${DISPLAY_GROUPS.length}、产品 ${SUBJECTS.length}、一级考点 ${totalTopics}、课程代号 ${COURSES.length}、预设蓝图 ${PRESET_BLUEPRINTS.length}（本次新建 ${createdBlueprints}）、初始超管 admin (id=${adminId})`
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("种子脚本失败:", err);
  process.exit(1);
});
