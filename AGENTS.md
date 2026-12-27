# AGENTS.md — SiCert 工业自动化认证题库管理系统开发规范（公开仓库脱敏版）

> 本文件是 `sicert` 项目的完整架构、业务口径与工程红线手册，供团队协作与 AI 辅助开发阅读。所有真实服务器 IP、内部域名、数据库凭据路径与题库原件均已脱敏隔离，不包含任何机密信息。

---

## 1. 项目定位与权威文档

- **定位**：SiCert 是一套面向工业自动化产品认证考试（如 KAAS 认证及 2C 取证训练营）的全栈题库管理、一屏一题众评、智能组卷与考试星（`.docx`）交付系统。
- **外部边界**：第三方考试组织方（Partner）**永不登录**本平台；考后争议通过短编号（如 `Q-1200-0048`）或全文检索秒查定位并留存审计日志。
- **权威设计文档（仓库内脱敏同步版）**：
  - [用户使用手册](docs/SiCert_用户使用手册.md) — 覆盖超级管理员、审核管理员、出题老师、评委老师的全流程操作指南；
  - [需求与设计对齐纪要](docs/西门子认证题库管理系统_需求与设计对齐纪要.md) — 业务口径、7 分组 / 33 产品 / 一级考点字典、字段锁定与已否决字段清单、SiCourse 课程代号字典；
  - [系统架构与数据库设计方案](docs/SiCert_系统架构与数据库设计方案.md) — 部署拓扑、4 角色权限矩阵、21 张 PostgreSQL 表列级设计、双引擎查重、KAAS 预设组卷模板与交付路线。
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
│   ├── 003_scoring_analytics_hardening.sql # 活分值与及格线、题目 content_version、服务端盲做与试做实测计分列
│   ├── 004_blocked_question_stems.sql    # 淘汰题目防重导黑名单（含 GIN pg_trgm 索引）
│   ├── 005_kaas_easy_mode.sql            # KAAS 存量老题标记与简单模式开关
│   └── 006_question_created_by.sql       # 区分题目原始创建人 created_by 与维护责任人 author_id（含历史回填）
├── scripts/
│   ├── migrate.ts                   # 幂等迁移执行器（npm run db:migrate）
│   ├── seed.ts                      # 幂等初始化字典、6 套 KAAS 预设模板与初始超管（npm run db:seed）
│   └── import_initial_sources.ts    # 历史多源清洗入库脚本（npm run db:import，需本地原件目录）
├── src/
│   ├── app/
│   │   ├── (app)/                   # 鉴权后业务页面（questions/review/blueprints/papers/pilot/import/dashboard/backup/guide/admin/*）
│   │   ├── api/                     # 全量 REST API（auth/questions/reviews/blueprints/papers/pilot/import/media/dashboard/backup/admin/*）
│   │   ├── login/                   # 登录页（登录后按角色自动跳转首页）
│   │   └── icon.svg                 # SC 矢量 Favicon
│   ├── components/                  # AppShell（侧边栏 + canAccessRoute 同步路由守卫 + Logo 回首页 + 4 项实时待办角标 + 站内手册 + 自主改密弹窗）、QuestionEditor（Ctrl+V 贴图 + 双引擎查重 + 黑名单告警）
│   └── lib/                         # db / auth / permissions / normalize / media / crypto / ai / retire-reasons / blocked-check / paper-similarity / blueprint-schema / scoring / ksx-docx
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

### 3.3 L1–L4 逐级岗位角色权限（防泄题、防越权）
5. 系统采用单选 4 角色逐级包含模型（`L1 ⊂ L2 ⊂ L3 ⊂ L4`，定义于 [src/lib/permissions.ts](src/lib/permissions.ts)），并由 `AppShell` 全局页面路由守卫（`canAccessRoute`）与后端 `403` 双重拦截：
   - **L1 评委老师（`reviewer`）**：登录后直达 `/review`，仅可见「做题式众评（打分 + 提难度建议）」、「考前试做（仅指派给自己的卷）」与站内「用户使用手册」（`/guide`）；**禁止访问** `/questions`、`/api/questions`、`/api/questions/dedup`、`/api/mutex-groups`、`/api/media/upload` 与 `/api/papers`（返回 `403`），且 `/api/dictionaries` 不暴露同事列表与账号；
   - **L2 出题老师（`author`）**：包含 L1 全部 + 题库浏览（只读他人题）、在线出题与维护本人未锁定且未停用题（修改本人已审核题自动退回 `pending` 待审核）、Word 模板导入、待我修改 + 众评（仅禁止自评本人创建/导入题、提难度建议）+ 考前试做；禁止访问 `/api/papers` 与修改他人互斥变式组名；
   - **L3 审核管理员（`manager`）**：包含 L2 全部 + 题库与出题全套（改任意题/难度/状态/锁定、批量改难度、指派维护责任老师）+ 审阅与试做全套（终审与分歧裁决、众评直接改难度）+ 组卷模板 + 试卷管理（查看详情/组卷/换题/指派试做）；**严禁导出考试星 `.docx`、严禁归档/恢复/删除试卷、严禁全库 ZIP 备份、不可看运营与实测看板及系统后台**；
   - **L4 超级管理员（`super_admin`）**：包含 L3 全部，登录后直达顶置独立的「运营与实测看板」（`/dashboard`）；**唯一**拥有考试星导出（`paper:export`）、试卷归档/删除、运营与双维度实测看板（`analytics:manage`）及系统后台（动态字典 / 账号与角色 / AI 模型设置 / 阈值标准 `/admin/thresholds` / 全库备份 `/backup`）。
   - **账号安全、删除保护与便捷入口**：支持手机号登录与中文/拼音姓名；新建账号自动生成 10 位随机初始密码（显隐 + 一键复制凭据）；侧边栏支持全员自主改密（改密后清除其他设备会话）、左上角 Logo 点击返回 `getDefaultHomePath(user)`、底部提供全员可见的极简站内「用户使用手册」（`/guide`）；超管支持安全物理删除**零历史业务记录**的空号（`DELETE /api/admin/users/[id]`，严格校验全库 13 处 `users(id)` 外键并加活跃超管行锁，存在任何记录返回 `409` 并提示改用停用）。

### 3.4 审核、众评与终审闭环
6. **状态与质量**：审核状态为 `draft / pending / approved / needs_revision / retired` + 独立 `is_locked` 开关；只有 `approved` 才可被抽题。**任何人（含超管）均不可手动修改质量汇总**，质量严格由众评投票聚合（每人每题独立 1 票、可改投互不覆盖）：存在未解决差评 → `bad` 并推入终审分歧队列；无未解决差评且满足 `/admin/thresholds` 配置的好评门槛（默认 `好评 ≥ 2 且好评率 ≥ 60%`）→ `good`；其余为 `neutral`。
   - **原始创建人（`created_by`）与维护责任人（`author_id`）分离**：通过 `006_question_created_by.sql` 区分题目原始创建/导入人与后续被指派的维护责任人；非超管角色的防自评规则**仅拦截 `created_by = current_user`**（超级管理员可对全库任意题目投出独立 1 票），解除被管理员批量指派的历史题/AI 题的自评拦截；做题式众评页支持勾选 **「仅看指派给我的题」**（`assigned_to_me=true`）与 **「编辑此题」** 快捷入口（新标签页改完切回后自动刷新最新 `content_version`）；
   - **盲做服务端判分与内容版本平反**：做题式众评默认盲做并支持一键切换明答；盲做答案完全由服务端比对标准答案计算得分率；`questions.content_version` 仅在题干/选项/正确答案实质性变更时递增，争议差评/标疑与后续修订的错题在教师与题目实测分析中自动免责平反；
   - **终审、分歧互斥与详情页闭环**：`/questions` 提供 7 项互斥状态视图（含红色「分歧待复核」虚拟筛选），`/review/adjudicate` 支持「分歧待复核 / 待审核队列 / 已停用」3 页签按 7 大展示分组筛选与每页 25 题分页；做题式众评与角标自动排除未解决分歧题且记忆终审一步审核复选框；单题（含 `PATCH /api/questions/[id]`）或批量退回修改均**强制校验修改意见非空**（空意见返回 `400`）；题目详情页变更产品时自动重算 `short_code` 并在 `legacy_keywords` 追加原编号，保存采用 PostgreSQL `xmin` 行版本乐观锁防并发覆盖；具终审权用户在详情页底部常驻「保存修改并审核通过」；
   - **停用原因 4 选 1 与淘汰防重导黑名单**：停用原因（重复题 / 超出认证考察范围 / 内容过时 / 题目或答案有误）复用 `questions.revision_comment`；超管永久删除停用题自动转入 `blocked_question_stems`（支持移出黑名单）；Word 导入、在线查重与历史清洗脚本全链路按 [src/lib/blocked-check.ts](src/lib/blocked-check.ts) 与 [src/lib/retire-reasons.ts](src/lib/retire-reasons.ts) 拦截（重复题仅精确拦截，其余三类精确 + `pg_trgm ≥ 0.80` 近似拦截）；
   - **侧边栏实时待办角标**：`/api/nav-counts` 实时驱动「待我修改」「做题式众评」「考前试做」「终审与分歧」数字角标。

### 3.5 单一 Word 模板批量导入
7. 自助批量导入统一采用**标准 Word（`.docx`）单模板**（纯文字与含图题通用，下载时自动清除占位媒体）；上传后自动解析题干/选项/答案/解析并拆图入私有媒体库，强制执行 ≥ 4 选项校验与双引擎查重，支持批量设置默认属性与外部供稿人并预览确认入库。

### 3.6 组卷模板、智能抽题与试卷生命周期
8. **组卷模板（`/blueprints`）**：
   - 极简配置：整卷题量与题型配额、整卷难度占比（%）、**活分值与及格线（强制满分 100 分，支持自动配平；默认单 1 分 / 多 2 分 / 及格 60 分；多选题固定规则：全对满分、少选得一半、错/多选 0 分）**、各考点及占比（%），由 [src/lib/blueprint-schema.ts](src/lib/blueprint-schema.ts) 与 [src/lib/scoring.ts](src/lib/scoring.ts) 校验与折算；
   - 支持自定义分类标签（`tags text[]`，如 `KAAS`）、默认折叠 + 每页 10 条分页、单行操作按钮（`编辑 / 归档 / 删除 / 智能组卷`）、活跃/归档页签；
   - **3 态实时轮换容量状态**：综合校验各考点题量、题型与难度库存，结合「避开近 N 期」判定——满足 `(N+1)x` 显示绿色「库存充足」，满足 `1x` 不足 `(N+1)x` 显示琥珀色「可组本套，轮换余量不足」（不阻塞组卷），不足 `1x` 显示红色「库存不足」。
9. **试卷管理、同卷相似题自动避撞与单题换题**：
   - 抽题严格保证各考点题数与卷面满分严格等于 `100` 分，在考点间弹性平衡整卷题型与难度，同时遵守只抽 `approved`、优先抽 `good`、避开近 N 期历史已用题；
   - **同卷相似/变式题自动避撞（[src/lib/paper-similarity.ts](src/lib/paper-similarity.ts)）**：组卷弹窗默认勾选 `avoid_similar_in_paper = true`，程序按 3 条显式题干/选项相似度阈值（同时兼容手工 `mutex_group_id`）自动防止同卷出现相似变式题；遇到冷门考点缺题时支持组卷人取消勾选放行；
   - **单题换题硬校验**：强制同产品、同题型且不与本卷已有题目重复，候选列表自动将无相似冲突题目置顶并对相似候选标出冲突题号；
   - 当日试卷号 `paper_code` 采用 `MAX(后缀) + 1` 生成（防止删卷后再次组卷唯一键冲突）；支持试卷归档/还原（归档试卷重新导出仍保留 `archived` 状态）与任意状态硬删除（自动回退 `exposure_count`）；
   - 考前试做指派下拉框默认空白占位（防误选），全部试做完成后试卷状态展示绿色「试做完成」徽章；试做按试卷快照分值真实计分（100 分制、及格线判定、多选少选得一半分）；单题换题事务内同步更新未完成试做的 `paper_pilot_answers`（含 `question_content_version`）；读取试做与已完成健康报告以 `paper_pilot_answers LEFT JOIN exam_paper_items` 为主，保证后续换题不破坏历史报告；试做页保存单题失败时必须中止切题与交卷。

### 3.7 双引擎 AI 查重、双维度实测看板与考试星 `.docx` 硬规范
10. **两级 AI 查重**：`pg_trgm` 召回 Top 15 + 后台 `/admin/settings` 配置的 OpenAI 兼容模型语义判定 `duplicate / variant / distinct` + 中文理由；支持一键编入互斥变式组；取值顺序为数据库配置 → `.env.local` → 自动降级纯词法。
11. **运营看板与双维度实测分析（`/dashboard`，仅超管）**：包含 ① 库存缺口热力图（产品筛选、单元格纵向合并、`1.5x / 3x / 5x` 安全倍数、自动排除已归档模板、高曝光 ≥ 5 预警）；② 题目实测与难度建议（基于当前 `content_version` 无争议样本与 `/admin/thresholds` 可配阈值，一键采纳）；③ 教师实测水平分析（仅超管私密可见，争议免责 + 修订平反 + 分产品拆解）。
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
  npm run db:seed      # 幂等初始化字典、6 套 KAAS 预设模板与初始超管账号
  ```
