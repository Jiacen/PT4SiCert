"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { BookOpen, ArrowRight, ShieldCheck, Lightbulb } from "lucide-react";
import { getUserRole, ROLE_DEFINITIONS, RoleKey } from "@/lib/permissions";

interface FlowStep {
  title: string;
  desc: string;
  href?: string;
  linkLabel?: string;
}

const ROLE_FLOWS: Record<RoleKey, { headline: string; steps: FlowStep[] }> = {
  reviewer: {
    headline: "专注做题式众评打分与考前试做，不接触全库列表",
    steps: [
      {
        title: "进入「做题式众评」选擅长领域",
        desc: "顶部按 7 大专业分组或产品筛选，默认盲做模式先作答再看答案与解析，也可切明答快审。",
        href: "/review",
        linkLabel: "去众评",
      },
      {
        title: "每题投独立 1 票（好 / 中立 / 不好）",
        desc: "发现错题、答案有误或表述歧义直接点「不好」写一句原因，系统自动推给管理员复核；也可顺手提难度建议。",
      },
      {
        title: "完成指派给您的「考前试做」",
        desc: "左侧「考前试做」亮起蓝色角标即有待测卷，按 100 分制真实作答并对疑似问题题点「标疑」后交卷。",
        href: "/pilot",
        linkLabel: "看试做",
      },
    ],
  },
  author: {
    headline: "领域专家：审核校对指派给自己的历史/AI 题目，并补充新题",
    steps: [
      {
        title: "审校指派给自己的题目",
        desc: "在「做题式众评」勾选「仅看指派给我的题」一屏一题刷题打分；发现需要修改时直接点卡片右上角「编辑此题」改完保存即可。",
        href: "/review",
        linkLabel: "去做题式众评",
      },
      {
        title: "处理「待我修改」退回题",
        desc: "侧边栏「待我修改」出现红色角标时，点进去按审核意见修改并重新提交审核。",
        href: "/my-revisions",
        linkLabel: "待我修改",
      },
      {
        title: "在线出题或 Word 批量导入（按需）",
        desc: "在线出题支持 Ctrl+V 直接粘贴截图并自动查重；批量导题请下载标准 Word 单模板上传预览入库。",
        href: "/questions/new",
        linkLabel: "在线出题",
      },
      {
        title: "参与考前试做验卷",
        desc: "收到试做指派后在「考前试做」完成模拟答题并标疑，协助守门人考前排雷。",
        href: "/pilot",
        linkLabel: "考前试做",
      },
    ],
  },
  manager: {
    headline: "技术守门人：终审分歧与待审题、给专家派题、组卷换题与派试做",
    steps: [
      {
        title: "优先清零「终审与分歧」红点",
        desc: "先处理「分歧待复核」，再清「待审核队列」；详情页底部支持一键「保存修改并审核通过」，退回修改需填明意见。",
        href: "/review/adjudicate",
        linkLabel: "终审与分歧",
      },
      {
        title: "在「题库管理」批量指派专家维护",
        desc: "按产品筛选后一键批量指派维护/审校责任人（不阻断对方在众评里刷历史/AI 导题），也可批量调难度或锁定经典题。",
        href: "/questions",
        linkLabel: "题库管理",
      },
      {
        title: "维护「组卷模板」并一键智能组卷",
        desc: "核对各考点占比与 100 分活分值，确认轮换容量灯（绿色充足 / 琥珀色可组本套）后生成候选试卷。",
        href: "/blueprints",
        linkLabel: "组卷模板",
      },
      {
        title: "指派考前试做并做单题换题",
        desc: "在「试卷管理」进入详情指派老师试做、查看健康报告并替换标疑题；验卷通过后通知超级管理员导出考试星。",
        href: "/papers",
        linkLabel: "试卷管理",
      },
    ],
  },
  super_admin: {
    headline: "最高权限：统筹全库水位、AI 与阈值配置、考试星交付与备份",
    steps: [
      {
        title: "先看「运营与实测看板」掌全局",
        desc: "用库存缺口热力图定补题方向，看题目实测与难度建议一键校准难度、排查低分疑似错题。",
        href: "/dashboard",
        linkLabel: "运营看板",
      },
      {
        title: "开账号与配好系统后台",
        desc: "在「账号与角色」按 L1–L4 开通团队账号；在「AI 模型设置」测试 DeepSeek 连通性；按需微调「阈值标准」。",
        href: "/admin/users",
        linkLabel: "账号与角色",
      },
      {
        title: "KAAS 考前组卷 → 试做 → 导出考试星",
        desc: "在「组卷模板」智能抽题（支持同卷相似避撞与 KAAS 简单模式）→ 试做换题 → 在「试卷与导出」下载考试星 .docx。",
        href: "/papers",
        linkLabel: "试卷与导出",
      },
      {
        title: "淘汰黑名单与定期离线备份",
        desc: "停用并永久删除废题自动进入防重导黑名单；建议每月到「全库备份」下载一份含原图的离线 ZIP。",
        href: "/backup",
        linkLabel: "全库备份",
      },
    ],
  },
};

const QUICK_TIPS = [
  {
    title: "指派维护人 vs 防自评",
    body: "仅对本人亲手新建/导入的题目防自评；管理员把历史题或 AI 导入题指派给专家后，对方仍可在「做题式众评」中正常刷题打分并点「编辑此题」。",
  },
  {
    title: "质量由众评自动聚合",
    body: "任何人（含超管）不可手工改质量。存在未解决差评自动标「不好」进终审；无差评且达标（默认 ≥2 好评且 ≥60%）自动升「好」。",
  },
  {
    title: "出题与改题硬规范",
    body: "选择题至少 4 个有效选项（支持 Ctrl+V 直接贴图）；出题老师改自己名下「已审核」题会自动退回待审核；改所属产品会自动重算短编号且旧号仍可检索。",
  },
  {
    title: "智能组卷与防撞保护",
    body: "组卷强制满分 100 分（多选少选得一半），默认开启同卷相似/变式题自动避撞；琥珀色「轮换余量不足」不阻塞本套组卷。",
  },
  {
    title: "考试星导入小贴士",
    body: "仅超管可导出考试星 .docx（首次导出自动累加题目曝光度）。导入考试星后按单选大题 / 多选大题分别一键批量设分即可。",
  },
];

export default function UserGuidePage() {
  const [myRole, setMyRole] = useState<RoleKey>("reviewer");
  const [activeRole, setActiveRole] = useState<RoleKey>("reviewer");
  const userPickedRoleRef = useRef(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => {
        if (active && d?.user) {
          const r = getUserRole(d.user);
          setMyRole(r);
          if (!userPickedRoleRef.current) {
            setActiveRole(r);
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const currentFlow = ROLE_FLOWS[activeRole];

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-[#007a7c]" />
            SiCert 平台使用指南
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            极简速查：核心操作流程、L1–L4 角色权限递进关系与 5 条高频提示（点击左上角 SC Logo 可随时回首页）
          </p>
        </div>
      </div>

      {/* 1. 核心操作流程（按角色切换，默认定位当前角色） */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">一、核心操作流程</h2>
            <p className="text-xs text-slate-500 mt-0.5">{currentFlow.headline}</p>
          </div>
          <div className="inline-flex flex-wrap gap-1.5">
            {ROLE_DEFINITIONS.map((r) => {
              const active = activeRole === r.key;
              return (
                <button
                  key={r.key}
                  type="button"
                  onClick={() => {
                    userPickedRoleRef.current = true;
                    setActiveRole(r.key);
                  }}
                  className={`px-2.5 py-1 rounded-full text-xs border transition-colors cursor-pointer ${
                    active
                      ? "bg-[#007a7c] text-white border-[#007a7c] font-medium"
                      : "bg-white text-slate-600 border-slate-200 hover:border-teal-400"
                  }`}
                >
                  {r.level} {r.label}
                  {myRole === r.key ? "（我）" : ""}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {currentFlow.steps.map((step, i) => (
            <div
              key={step.title}
              className="rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 flex items-start gap-3"
            >
              <div className="w-6 h-6 rounded-full bg-[#007a7c] text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                {i + 1}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-900">{step.title}</div>
                  {step.href && activeRole === myRole && (
                    <Link
                      href={step.href}
                      className="shrink-0 inline-flex items-center gap-0.5 text-xs text-[#007a7c] hover:underline font-medium"
                    >
                      {step.linkLabel} <ArrowRight className="w-3 h-3" />
                    </Link>
                  )}
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{step.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 2. 四级角色权限速览 */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#007a7c]" />
          <h2 className="text-sm font-semibold text-slate-900">
            二、4 角色权限关系（从 L1 到 L4 严格逐级包含）
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-y border-slate-200 text-slate-600 text-left">
                <th className="py-2 px-3 font-medium w-36">岗位角色</th>
                <th className="py-2 px-3 font-medium">包含权限与核心职责</th>
                <th className="py-2 px-3 font-medium w-60">权限边界</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ROLE_DEFINITIONS.map((r) => {
                const isMine = myRole === r.key;
                return (
                  <tr key={r.key} className={isMine ? "bg-teal-50/50" : ""}>
                    <td className="py-2.5 px-3 align-top">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium ${r.badgeCls}`}
                      >
                        {r.level} {r.label}
                      </span>
                      {isMine && (
                        <div className="text-[11px] text-[#007a7c] font-medium mt-1">当前账号角色</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700 leading-relaxed">{r.allowedMenus}</td>
                    <td className="py-2.5 px-3 text-slate-500 leading-relaxed">{r.restrictions}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. 5 条高频小贴士 */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Lightbulb className="w-4 h-4 text-amber-500" />
          <h2 className="text-sm font-semibold text-slate-900">三、5 条高频使用小贴士</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {QUICK_TIPS.map((tip) => (
            <div
              key={tip.title}
              className="rounded-lg border border-slate-200 px-3.5 py-2.5 bg-slate-50/40 space-y-1"
            >
              <div className="text-xs font-semibold text-slate-900">{tip.title}</div>
              <p className="text-xs text-slate-600 leading-relaxed">{tip.body}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
