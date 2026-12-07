# AGENTS.md — SiCert 工业自动化认证题库管理系统开发规范（公开仓库脱敏版）

> 本文件是 `sicert` 项目的完整架构、业务口径与工程红线手册，供团队协作与 AI 辅助开发阅读。所有真实服务器 IP、内部域名、数据库凭据路径与题库原件均已脱敏隔离，不包含任何机密信息。

---

## 1. 项目定位与权威文档

- **定位**：SiCert 是一套面向工业自动化产品认证考试（如 KAAS 认证及 2C 取证训练营）的全栈题库管理、一屏一题众评、智能组卷与考试星（`.docx`）交付系统。
- **外部边界**：第三方考试组织方（Partner）**永不登录**本平台；考后争议通过短编号（如 `Q-S1200-0048`）或全文检索秒查定位并留存审计日志。
- **权威设计文档（仓库内脱敏同步版）**：
  - [需求与设计对齐纪要](docs/西门子认证题库管理系统_需求与设计对齐纪要.md) — 业务口径、7 分组 / 33 产品 / 一级考点字典、字段锁定与已否决字段清单、SiCourse 课程代号字典；
  - [系统架构与数据库设计方案](docs/SiCert_系统架构与数据库设计方案.md) — 部署拓扑、4 角色权限矩阵、21 张 PostgreSQL 表列级设计、双引擎查重、5 套 KAAS 预设组卷模板与交付路线。
- 文档冲突时：业务口径以**纪要**为准，表结构与实现细节以**设计方案**及现有代码为准；拿不准时务必先向负责人确认，绝不擅自增删业务字段或合并/拆分产品字典。

---

## 2. 技术栈与目录地图

- **框架与语言**：Next.js 16（App Router）+ React 19 + TypeScript + Tailwind CSS v4
- **数据库与迁移**：PostgreSQL 16/18（需启用 `pg_trgm` 扩展，可选 `vector`）+ 原生 `pg` 连接池 + 顺序编号 SQL 迁移脚本
- **文档与导入导出**：`jszip`（考试星 `.docx` OOXML 生成、Word 模板解析、全库 ZIP 备份）+ `exceljs` + `zod`
- **认证与加密**：`crypto.scrypt` 加盐密码哈希 + 数据库会话表（SHA-256 Token）+ `HttpOnly; SameSite=Lax` Cookie；AI Provider API Key 使用 AES-256-GCM 加密（密钥由 `SESSION_SECRET` 派生）

```text
sicert/
├── db/migrations/
│   ├── 001_init_schema.sql               # 20 张业务表 + 索引 + CHECK 约束（+ schema_migrations 共 21 表）
│   ├── 002_blueprint_tags_archive.sql    # 组卷模板 tags text[]（GIN 索引）与 is_archived 归档列
│   └── 003_scoring_analytics_hardening.sql # 活分值与及格线、题目 content_version、服务端盲做与试做实测计分列
├── scripts/
│   ├── migrate.ts                   # 幂等迁移执行器（npm run db:migrate）
│   ├── seed.ts                      # 幂等初始化字典、5 套 KAAS 预设模板与初始超管（npm run db:seed）
│   └── import_initial_sources.ts    # 历史多源清洗入库脚本（npm run db:import，需本地原件目录）
├── src/
│   ├── app/
│   │   ├── (app)/                   # 鉴权后业务页面（questions/review/blueprints/papers/pilot/import/dashboard/backup/admin/*）
│   │   ├── api/                     # 全量 REST API（auth/questions/reviews/blueprints/papers/pilot/import/media/dashboard/backup/admin/*）
│   │   └── login/                   # 登录页（登录后按角色自动跳转首页）
│   ├── components/                  # AppShell（侧边栏 + 4 项实时待办角标 + 自主改密弹窗）、QuestionEditor（Ctrl+V 贴图 + 双引擎查重）
│   └── lib/                         # db / auth / permissions / normalize / media / crypto / ai-dedup / blueprint-schema / ksx-docx
└── templates/
    └── ksx_simple.docx              # 考试星官方空白底板（不含任何真题）
```

---

## 3. 不可违背的业务规则（10 条铁律）

### 3.1 极简 2 级技术分类与纯净字段
1. 每题只有 2 级技术分类：**`产品/技术对象`**（预置 33 项，后台动态可维护）→ **`一级考点`**，均必选单选。`display_groups`（7 大专业展示分组）仅为界面筛选与字典分组，**不写入 `questions` 表**。后台删除有题目的产品或考点必须阻止。
2. 题目字段严格纯净：
   - **必填 4 项**：`产品/技术对象`、`一级考点`、`题型`（仅 `single` 单选 / `multiple` 多选 / `blank` 填空）、`难度`（`easy` 简单 / `medium` 普通 / `hard` 困难，全库统一绝对难度尺）；
   - **选填项**：`关联课程代号`（多选）、`内部备注`、`外部供稿人`；
   - **严禁引入已否决字段**：二级知识点、技术领域作题目字段、判断/问答/不定项题型、能力层级 L1–L3、适用范围/专属项目、岗位画像、软件/固件版本、A/B/C/D 质量等级与多维质量诊断标签。旧库 `子知识点` 仅作只读搜索词（`legacy_keywords`）。

### 3.2 选项硬校验与不定项考法
3. **选择题有效选项（文字或图片）≥ 4**：在线出题、Word 模板导入、历史清洗脚本均硬性校验。
4. **不定项考法**：底层仍按答案个数拆为单选/多选入库；仅在组卷模板/导出层提供「选择题不定项混排导出（`export_as_indefinite`）」开关，导出考试星时统一输出为多选题。

### 3.3 4 选 1 岗位角色权限（防泄题、防越权）
5. 系统采用单选 4 角色模型（定义于 [src/lib/permissions.ts](src/lib/permissions.ts)）：
   - **评委老师（`reviewer`）**：登录后直达 `/review`，仅可见「做题式众评（打分 + 提难度建议）」与「考前试做（仅指派给自己的卷）」；**禁止访问** `/questions`、`/api/questions`、`/api/questions/dedup`、`/api/mutex-groups`、`/api/media/upload` 与 `/api/papers`（返回 `403`），且 `/api/dictionaries` 不暴露同事列表与账号；
   - **出题老师（`author`）**：题库浏览（只读他人题）、在线出题与维护本人未锁定且未停用题（修改本人已审核题自动退回 `pending` 待审核）、Word 模板导入、待我修改 + 众评（禁止自评、提难度建议）+ 考前试做；禁止访问 `/api/papers` 与修改他人互斥变式组名；
   - **审核管理员（`manager`）**：题库与出题全套（改任意题/难度/状态/锁定、批量改难度、指派责任老师）+ 审阅与试做全套（终审与分歧裁决、众评直接改难度）+ 组卷模板 + 试卷管理（组卷/换题/归档/删除/指派试做）；**严禁导出考试星 `.docx`、严禁全库 ZIP 备份、不可看库存缺口/实测看板与系统后台**；
   - **超级管理员（`super_admin`）**：登录后直达 `/dashboard`；全部功能，**唯一**拥有考试星导出（`paper:export`）、全库 ZIP 备份、运营看板与双维度实测分析（`analytics:manage`）及系统后台（动态字典 / 账号权限 / AI 模型与分析阈值设置）。
   - **账号安全与体验**：支持手机号登录与中文/拼音姓名；新建账号自动生成 10 位随机初始密码（显隐 + 一键复制凭据）；侧边栏支持全员自主改密（改密后清除其他设备会话）。

### 3.4 审核、众评与终审闭环
6. **状态与质量**：审核状态为 `draft / pending / approved / needs_revision / retired` + 独立 `is_locked` 开关；只有 `approved` 才可被抽题。**任何人（含超管）均不可手动修改质量汇总**，质量严格由众评投票聚合（每人每题独立 1 票、可改投互不覆盖；非超管角色禁止对本人提交题自评，**超级管理员可对全库任意题目投出独立 1 票质量评分**）：存在未解决差评 → `bad` 并推入终审分歧队列；无未解决差评且满足 `/admin/settings` 配置的好评门槛（默认 `好评 ≥ 2 且好评率 ≥ 60%`）→ `good`；其余为 `neutral`。
   - **盲做服务端判分与内容版本平反**：做题式众评默认盲做并支持一键切换明答；盲做答案完全由服务端比对标准答案计算得分率；`questions.content_version` 仅在题干/选项/正确答案实质性变更时递增，争议差评/标疑与后续修订的错题在教师与题目实测分析中自动免责平反；
   - **终审、详情页质量反馈与智能返回**：`/review/adjudicate` 支持按 7 大展示分组筛选与每页 25 题后端分页且状态同步至 URL，数量与侧边栏角标一致；单题或批量退回修改（`needs_revision`）**强制校验修改意见非空**（空意见返回 `400`）；题目详情页展示全部众评明细并支持直接提交个人 1 票质量评分（明答审阅不计入盲做得分率），且记住来源页与筛选状态智能返回（从终审进入时支持一键通过/退回并返回队列）；提交人在「待我修改」工作台修订，草稿与退回题在详情页均可保存并提交审核；
   - **侧边栏实时待办角标**：`/api/nav-counts` 实时驱动「待我修改」「做题式众评」「考前试做」「终审与分歧」数字角标。

### 3.5 单一 Word 模板批量导入
7. 自助批量导入统一采用**标准 Word（`.docx`）单模板**（纯文字与含图题通用，下载时自动清除占位媒体）；上传后自动解析题干/选项/答案/解析并拆图入私有媒体库，强制执行 ≥ 4 选项校验与双引擎查重，支持批量设置默认属性与外部供稿人并预览确认入库。

### 3.6 组卷模板、智能抽题与试卷生命周期
8. **组卷模板（`/blueprints`）**：
   - 极简配置：整卷题量与题型配额、整卷难度占比（%）、**活分值与及格线（强制满分 100 分，支持自动配平；默认单 1 分 / 多 2 分 / 及格 60 分；多选题固定规则：全对满分、少选得一半、错/多选 0 分）**、各考点及占比（%），由 [src/lib/blueprint-schema.ts](src/lib/blueprint-schema.ts) 与 [src/lib/scoring.ts](src/lib/scoring.ts) 校验与折算；
   - 支持自定义分类标签（`tags text[]`，如 `KAAS`）、默认折叠 + 每页 10 条分页、单行操作按钮（`编辑 / 归档 / 删除 / 智能组卷`）、活跃/归档页签；
   - **3 态实时轮换容量状态**：综合校验各考点题量、题型与难度库存，结合「避开近 N 期」判定——满足 `(N+1)x` 显示绿色「库存充足」，满足 `1x` 不足 `(N+1)x` 显示琥珀色「可组本套，轮换余量不足」（不阻塞组卷），不足 `1x` 显示红色「库存不足」。
9. **试卷管理、单题换题与考前试做**：
   - 抽题严格保证各考点题数、并在考点间弹性平衡整卷题型与难度，同时遵守只抽 `approved`、优先抽 `good`、避开近 N 期历史已用题、互斥变式组同卷最多 1 题；
   - 当日试卷号 `paper_code` 采用 `MAX(后缀) + 1` 生成（防止删卷后再次组卷唯一键冲突）；支持试卷归档/还原（归档试卷重新导出仍保留 `archived` 状态）与任意状态硬删除（自动回退 `exposure_count`）；
   - 考前试做按试卷快照分值真实计分（100 分制、及格线判定、多选少选得一半分）；单题换题事务内同步更新未完成试做的 `paper_pilot_answers`（含 `question_content_version`）；读取试做与已完成健康报告以 `paper_pilot_answers LEFT JOIN exam_paper_items` 为主，保证后续换题不破坏历史报告；试做页保存单题失败时必须中止切题与交卷。

### 3.7 双引擎 AI 查重、双维度实测看板与考试星 `.docx` 硬规范
10. **两级 AI 查重**：`pg_trgm` 召回 Top 15 + 后台 `/admin/settings` 配置的 OpenAI 兼容模型语义判定 `duplicate / variant / distinct` + 中文理由；支持一键编入互斥变式组；取值顺序为数据库配置 → `.env.local` → 自动降级纯词法。
11. **运营看板与双维度实测分析（`/dashboard`，仅超管）**：包含 ① 库存缺口热力图（产品筛选、单元格纵向合并、`1.5x / 3x / 5x` 安全倍数、自动排除已归档模板、高曝光 ≥ 5 预警）；② 题目实测与难度建议（基于当前 `content_version` 无争议样本与 `/admin/settings` 可配阈值，一键采纳）；③ 教师实测水平分析（仅超管私密可见，争议免责 + 修订平反 + 分产品拆解）。
12. **考试星 `.docx` 导出硬规范（[src/lib/ksx-docx.ts](src/lib/ksx-docx.ts)）**：去掉模板说明与大题标题，从 `1.（单选题）...` 直接开始；纯文本题号与选项（零 `<w:numPr>`）；图片全部 `<wp:inline>` 内联在对应题干/选项同一 `<w:p>` 内（题干后 `<w:br/>` 再插图）；`[Content_Types].xml` 与 `document.xml.rels` 正确登记且 `docPr/cNvPr` id 全文档唯一；多选答案连续大写无分隔；填空多空 `|`、同义词 `&&`；省略 `试题标签:`。

---

## 4. 安全、数据库与工程红线

- **私有媒体隔离**：题库图片**严禁**放入 `public/`，统一存入 `PRIVATE_MEDIA_ROOT` 私有目录，仅经鉴权接口 `/api/media/[id]` 输出（按 `sha256` 去重）。
- **零敏感信息入库**：**严禁**提交 `.env*`（`.env.example` 除外）、`local_private_media/`、真实题库文件（`.xlsx`/`.docx`）或任何真实服务器 IP、内部域名、密码、API Key。
- **PostgreSQL 规范**：主键统一 `bigint generated always as identity`；时间 `timestamptz`；字符串 `text` + `CHECK` 枚举；**所有外键列显式建 B-Tree 索引**；`GIN(normalized_stem gin_trgm_ops)`；抽题部分索引 `WHERE review_status = 'approved'`；迁移文件置于 `db/migrations/` 按序编号并保证幂等。
- **变更验证**：每次修改代码后必须通过以下校验再提交/发布：
  ```bash
  npm run typecheck
  npm run build
  ```
- **常用数据库命令**：
  ```bash
  npm run db:migrate   # 执行全部未应用的顺序 SQL 迁移
  npm run db:seed      # 幂等初始化字典、5 套 KAAS 预设模板与初始超管账号
  ```
