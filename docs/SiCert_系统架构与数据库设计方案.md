# SiCert 西门子认证题库管理系统 — 系统架构与 PostgreSQL 数据库设计方案

- **项目代号 / 域名**：`SiCert`（`https://<YOUR_DOMAIN>`）
- **版本**：v2.1（已完成 4 角色权限深化审计与加固、迁移 `003`、100 分活分值自动配平、多选少选计分、争议免责与 `content_version` 平反及超管双维度实测分析）
- **编制日期**：2026-12-04
- **运行环境**：阿里云 ECS（Ubuntu 26.04.1 LTS, 4C8G）+ PostgreSQL 18.6（已部署就绪）+ Next.js 16 + `pm2`
- **安全约定**：本文档**不记录**任何 API Key / 数据库密码；密钥仅存放于被 `.gitignore` 排除的 `sicert/.env.local` 与 ECS `<SERVER_SECURE_CREDENTIALS_FILE>`。

---

## 一、系统总体架构与部署拓扑

```text
用户浏览器 (西门子内部同事；第三方 Partner 不开放登录)
  │  HTTPS (443)
  ▼
AWS：Nginx (server_name <YOUR_DOMAIN>; client_max_body_size 50m; proxy_set_header Host $host)
  │  proxy_pass http://<FRPS_INTERNAL_IP>:8080
  ▼
AWS：FRPS (vhost HTTP 8080，按 Host 分流 book / sicert)
  │  FRP 隧道
  ▼
阿里云 ECS：FRPC (customDomains = ["<YOUR_DOMAIN>"] → 127.0.0.1:3001)
  ▼
阿里云 ECS：pm2 托管 Next.js 16 (127.0.0.1:3001，与 <OTHER_APP_DOMAIN>:3000 并存)
  ├── 私有媒体：/opt/sicert/private_media/（严禁放 public/，全部经鉴权 API 输出）
  └── PostgreSQL 18.6 (127.0.0.1:5432，同机直连，不暴露公网)
        ├── db_sicert_dev  (账号 sicert_dev，本地 Windows 经 SSH 隧道开发联调)
        └── db_sicert      (账号 sicert_prod，线上生产；已撤销 PUBLIC 权限)
```

### 技术栈（与 `<OTHER_APP_DOMAIN>` 同构）
- Next.js 16（App Router）+ React 19 + TypeScript + Tailwind CSS v4
- 数据库访问：原生 `pg` 连接池 + 顺序编号 SQL 迁移脚本（`db/migrations/*.sql`）
- 导入导出：`jszip`（考试星 `.docx` 生成、Word 模板解析、全库 ZIP 备份）+ `exceljs`
- 认证：账号密码（`crypto.scrypt` 加盐）+ 数据库会话表 + `HttpOnly; SameSite=Lax` Cookie
- 本地开发：`localhost:3001` 经 SSH 隧道 `ssh -N -o ServerAliveInterval=60 -L 5432:127.0.0.1:5432 <SSH_USER>@<APP_SERVER_IP>` 连 `db_sicert_dev`，图片存本地 `local_private_media/`

---

## 二、权限体系：4 选 1 岗位角色权限模型（防泄题、防越权）

账号管理页（`/admin/users`）采用清晰的 **4 选 1 单选岗位角色**，取代早期复杂的 13 项自由复选框（底层 `permissions text[]` 存储 `role:<key>`，同时向后兼容历史原子权限 Key）；支持手机号登录、中文/拼音姓名、10 位随机初始密码生成与复制凭据、全员侧边栏自主改密（改密自动踢除其他设备会话）。

| 岗位角色 | 角色 Key | 登录后首页 | 允许使用的模块与操作 | 严格禁止（防泄题红线） |
| :--- | :--- | :--- | :--- | :--- |
| **评委老师** | `reviewer` | `/review` | 仅「做题式众评」（打分 + 提难度建议）、「考前试做」（仅被指派给自己的卷） | 禁止访问题库管理、在线出题、批量导入、组卷模板、试卷列表/详情（API 返回 `403`）、导出、看板与后台 |
| **出题老师** | `author` | `/questions` | 题库浏览（只读他人题）、在线出题与维护本人未锁定题、Word 批量导入、待我修改、做题式众评（提难度建议）、考前试做 | 不可修改他人题目/难度/审核状态，禁止访问试卷列表/详情、组卷、导出、看板与后台 |
| **审核管理员** | `manager` | `/questions` | 题库与出题全套（改任意题/难度/状态/锁定、指派责任老师）、审阅与试做全套（终审与分歧裁决、直接改难度）、组卷模板、试卷管理（组卷/换题/归档/删除/指派试做） | **严禁导出考试星 `.docx`、严禁全库 ZIP 备份、不可查看库存缺口看板与系统后台** |
| **超级管理员** | `super_admin` | `/dashboard` | 全部功能：**唯一**拥有考试星 `.docx` 导出、全库 ZIP 备份、库存缺口看板、系统后台（动态字典 / 账号与角色 / AI 模型设置） | 无限制（建议仅开放给 1–2 位核心负责人） |

### 底层内部能力 Key 映射（API 鉴权层）
- `reviewer` → `review:vote`, `paper:pilot`
- `author` → `question:create_own`, `question:view_all`, `question:import`, `review:vote`, `paper:pilot`
- `manager` → 上述全部 + `question:edit_any`, `review:adjudicate`, `question:lock_retire`, `paper:manage`
- `super_admin` → 全部能力 + `paper:export`, `analytics:manage`, `dict:manage`, `user:manage`

---

## 三、PostgreSQL 18 表结构（21 张表，含 `001` + `002` + `003` 迁移）

> 规范：主键统一 `bigint generated always as identity`；时间统一 `timestamptz not null default now()`；字符串用 `text` + `CHECK` 约束枚举；**所有外键列显式建 B-Tree 索引**；目标库只落已锁定的标准字段，不引入旧表杂乱列。下表中 `FK→` 表示外键（均需建索引）；`PK` 为主键；未特别说明的列均为 `not null`。

### 3.1 迁移、设置与用户（4 张）
- **`system_settings`**（后台可改的系统设置，含 AI 模型与 Key）：`key text PK`，`value_json jsonb`，`updated_by FK→users null`，`updated_at timestamptz default now()`。AI 配置存于 `key='ai_provider'`，其中 API Key 以 AES-256-GCM 加密后存入。
- **`schema_migrations`**：`filename text PK`，`applied_at timestamptz default now()`。
- **`users`**：`id PK`，`username text unique`，`display_name text`，`email text unique null`，`password_hash text`（`salt:hash`，scrypt），`is_super_admin boolean default false`，`permissions text[] default '{}'`，`is_active boolean default true`，`last_login_at timestamptz null`，`created_at`，`updated_at`。
- **`user_sessions`**：`id PK`，`user_id FK→users on delete cascade`，`token_hash text unique`（仅存 SHA-256），`expires_at timestamptz`，`created_at`。索引：`user_id`、`expires_at`。

### 3.2 动态字典（4 张）
- **`display_groups`**：`id PK`，`name text unique`，`sort_order int default 0`，`created_at`。（纯界面分组，**不被题目表引用**）
- **`subjects`**（产品/技术对象，预置 33 项）：`id PK`，`display_group_id FK→display_groups`，`code text unique`（短码，用于短编号），`name text unique`，`sort_order int`，`is_active boolean default true`，`created_at`。
- **`topics`**（标准化一级考点）：`id PK`，`subject_id FK→subjects`，`name text`，`description text default ''`，`sort_order int`，`is_active boolean default true`，`created_at`；`unique(subject_id, name)`。
- **`courses`**（SiCourse 课程代号）：`id PK`，`code text unique`，`title text`，`display_group_id FK→display_groups null`，`is_active boolean default true`，`created_at`。

### 3.3 媒体与变式组（2 张）
- **`media_assets`**：`id PK`，`sha256 text unique`（同图去重），`storage_path text`（相对私有目录），`mime_type text check in ('image/png','image/jpeg','image/webp','image/gif')`，`file_size bigint`，`width int null`，`height int null`，`uploaded_by FK→users null`，`created_at`。
- **`mutex_groups`**（互斥变式组：同组单卷最多 1 题）：`id PK`，`name text`，`subject_id FK→subjects`，`notes text default ''`，`created_by FK→users null`，`created_at`。

### 3.4 题库核心（5 张）
- **`questions`**：
  - 标识：`id PK`，`short_code text unique`（如 `Q-S1200-0048`，前缀取 `subjects.code`）。
  - **4 必填分类**：`subject_id FK→subjects`，`topic_id FK→topics`，`question_type text check in ('single','multiple','blank')`，`difficulty text check in ('easy','medium','hard')`。
  - 内容：`stem text`，`stem_media_ids bigint[] default '{}'`，`normalized_stem text`（去空白/标点/小写，用于查重），`correct_answer text`（单选 `A`；多选大写无分隔 `ACD`；填空多空 `|`、同义词 `&&`），`analysis text default ''`，`analysis_media_ids bigint[] default '{}'`。
  - 扩展：`internal_note text default ''`（迁移时记录来源），`external_author_name text default ''`，`legacy_keywords text default ''`（旧 `子知识点`，仅搜索）。
  - 审核与责任：`author_id FK→users`，`review_status text default 'pending' check in ('draft','pending','approved','needs_revision','retired')`，`is_locked boolean default false`，`revision_comment text default ''`，`last_adjudicated_by FK→users null`，`last_adjudicated_at timestamptz null`。
  - 众评聚合：`good_count int default 0`，`neutral_count int default 0`，`bad_count int default 0`，`quality_summary text default 'neutral' check in ('good','neutral','bad')`，`has_unresolved_dispute boolean default false`。
  - 使用与预留：`exposure_count int default 0`，`last_used_at timestamptz null`，`content_version int not null default 1`（迁移 `003`：仅题干/选项/正确答案实质性变更时递增，用于旧作答平反与难度重算），`mutex_group_id FK→mutex_groups on delete set null`，`exam_attempt_count int default 0`，`exam_correct_rate numeric(5,4) null`，`exam_discrimination numeric(5,4) null`，`exam_alert_flags text[] default '{}'`，`embedding vector(1024) null`（Phase 2 预留）。
  - 时间：`created_at`，`updated_at`，`updated_by FK→users null`。
  - 索引：全部外键列；`GIN (normalized_stem gin_trgm_ops)`；抽题部分索引 `(subject_id, topic_id, question_type, difficulty, quality_summary, exposure_count) WHERE review_status = 'approved'`；审阅队列 `(review_status, has_unresolved_dispute, updated_at DESC)`。
- **`question_options`**：`id PK`，`question_id FK→questions on delete cascade`，`option_label text check in ('A'..'H')`，`option_text text default ''`，`media_id FK→media_assets null`，`sort_order int`；`unique(question_id, option_label)`。业务层：选择题有效选项（文字或图片）≥ 4。
- **`question_courses`**：`question_id FK→questions on delete cascade`，`course_id FK→courses on delete cascade`，`PK(question_id, course_id)`，索引 `course_id`。
- **`question_reviews`**：`id PK`，`question_id FK→questions on delete cascade`，`reviewer_id FK→users`，`vote text check in ('good','neutral','bad')`，`comment text default ''`，`blind_answer text null`，`is_blind_correct boolean null`（服务端比对标准答案计算），`blind_score_ratio numeric(4,2) null`（迁移 `003`：`1.00` 全对 / `0.50` 多选少选 / `0.00` 错答），`question_content_version int not null default 1`（迁移 `003`），`elapsed_seconds int null`，`is_dispute_resolved boolean default false`，`created_at`，`updated_at`；`unique(question_id, reviewer_id)`；禁止自评（`reviewer_id <> author_id`）。
- **`question_audit_logs`**：`id PK`，`question_id FK→questions on delete cascade`，`actor_id FK→users null`，`action text`（create/edit/status_change/lock/adjudicate/import/reassign…），`summary text`，`diff_json jsonb null`，`created_at`。

### 3.5 组卷模板、试卷与试做（6 张）
- **`exam_blueprints`**（组卷模板，含迁移 `002`、`003` 新增列）：`id PK`，`code text unique`，`name text`，`description text default ''`，`total_questions int default 70`，`target_single int`，`target_multiple int`，`target_blank int default 0`，`target_easy int`，`target_medium int`，`target_hard int`，`score_single numeric(5,2) default 1.00`，`score_multiple numeric(5,2) default 2.00`，`score_blank numeric(5,2) default 2.00`，`pass_score numeric(5,2) default 60.00`（强制卷面满分 100 分，支持自动配平），`prefer_good_quality boolean default true`，`avoid_recent_papers int default 2`，`export_as_indefinite boolean default false`，`is_preset boolean default false`，`is_active boolean default true`，`tags text[] not null default '{}'`（自定义分类标签，建 GIN 索引），`is_archived boolean not null default false`（归档开关，建 `(is_archived, is_preset DESC, id)` 索引），`created_by FK→users null`，`created_at`，`updated_at`。
- **`exam_blueprint_rules`**：`id PK`，`blueprint_id FK→exam_blueprints on delete cascade`，`sort_order int`，`display_label text default ''`，`subject_id FK→subjects`，`topic_ids bigint[] default '{}'`（空=该产品全部一级考点），`single_count/multiple_count/blank_count int default 0`，`easy_count/medium_count/hard_count int default 0`，`balance_across_topics boolean default true`；`CHECK (single_count + multiple_count + blank_count = easy_count + medium_count + hard_count)`。前端按「整卷题量与题型」「整卷难度占比（%）」「活分值与及格线」「考点占比（%）」录入，保存时通过 Hamilton 最大余数法与双向矩阵自动折算各规则行配额。
- **`exam_papers`**：`id PK`，`paper_code text unique`（`P-YYYYMMDD-NNN`，采用当日 `MAX(后缀) + 1` 生成防止删卷后唯一冲突），`title text`，`blueprint_id FK→exam_blueprints on delete set null`，`blueprint_snapshot jsonb`，`export_as_indefinite boolean default false`，`score_single/score_multiple/score_blank/pass_score/total_score numeric`（迁移 `003` 快照），`status text default 'draft' check in ('draft','piloting','locked','exported','archived')`（归档卷重新导出保留 `archived` 状态），`created_by FK→users`，`locked_at null`，`exported_at null`，`created_at`，`updated_at`。支持归档/还原及任意状态删除（删除时自动回退所含题目 `exposure_count`）。
- **`exam_paper_items`**：`id PK`，`paper_id FK→exam_papers on delete cascade`，`question_id FK→questions`，`rule_index int null`，`seq_no int`；`unique(paper_id, question_id)`，`unique(paper_id, seq_no)`；索引 `question_id`（单题出卷历史与避重依赖它）。单题换题时同步更新进行中（`assigned`/`in_progress`）试做的 `paper_pilot_answers`。
- **`paper_pilot_runs`**：`id PK`，`paper_id FK→exam_papers on delete cascade`，`tester_id FK→users`，`status text default 'assigned' check in ('assigned','in_progress','completed')`，`total_seconds int null`，`correct_count int default 0`，`total_count int default 0`，`flagged_count int default 0`，`obtained_score numeric(6,2) default 0`，`max_score numeric(6,2) default 100`，`pass_score numeric(5,2) default 60`，`is_passed boolean null`（迁移 `003` 真实分值计分），`started_at null`，`completed_at null`，`created_at`。
- **`paper_pilot_answers`**：`id PK`，`run_id FK→paper_pilot_runs on delete cascade`，`question_id FK→questions`，`question_content_version int not null default 1`，`submitted_answer text default ''`，`is_correct boolean null`，`earned_score numeric(5,2) default 0`，`max_score numeric(5,2) default 0`，`score_ratio numeric(4,2) null`（多选全对 `1.00` / 少选 `0.50` / 错多选 `0.00`），`elapsed_seconds int null`，`is_flagged boolean default false`，`flag_comment text default ''`，`answered_at null`；`unique(run_id, question_id)`。读取试做详情与已完成健康报告时以 `paper_pilot_answers LEFT JOIN exam_paper_items` 为主，保证后续换题不破坏历史报告。

> 合计：`system_settings`、`schema_migrations`、`users`、`user_sessions`、`display_groups`、`subjects`、`topics`、`courses`、`media_assets`、`mutex_groups`、`questions`、`question_options`、`question_courses`、`question_reviews`、`question_audit_logs`、`exam_blueprints`、`exam_blueprint_rules`、`exam_papers`、`exam_paper_items`、`paper_pilot_runs`、`paper_pilot_answers` = 21 张（含迁移记录表 `schema_migrations`；业务表 20 张）。

---

## 四、Phase 1 新并入能力

### 4.1 双引擎查重（#10）
1. **第一级：`pg_trgm` 词法召回**（零成本、毫秒级）：按同产品/考点召回 Top 15 相似候选；
2. **第二级：`deepseek-flash` 语义判官**（OpenAI 兼容 `/v1/chat/completions`）：对候选逐一判定 `duplicate`（重复）/ `variant`（变式，建议编入互斥变式组）/ `distinct`（不同），并给出一句中文理由；未配置 Key 或调用失败时**自动降级**为纯词法查重，不阻塞录题；
3. 互斥变式组：查重弹窗可一键编入同一 `mutex_groups`；组卷引擎保证同组单卷最多 1 题并跨期轮换。

#### 活的 AI 模型与 Key 配置（`/admin/settings`）
- 页面仅超级管理员（或持 `user:manage`）可访问；支持任意 **OpenAI 兼容**服务商：`base_url`、`model`、`api_key`、启用/停用开关；提供 DeepSeek / Kimi / 阿里云百炼 / 自定义 的快速填充预设，以及 **「测试连通性」** 按钮。
- API Key 在 `system_settings` 中用 **AES-256-GCM** 加密存储（密钥由 `SESSION_SECRET` 派生）；界面只显示脱敏值（如 `sk-****xxxx`），明文不回传浏览器。
- 运行时取值顺序：数据库 `system_settings` → `.env.local`（`DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` / `DEEPSEEK_API_KEY`）→ 仍无配置或调用失败则自动降级为纯 `pg_trgm` 词法查重。
- 换模型、换 Key 只需在页面里改，不用改代码、不用重启服务。

### 4.2 运营看板与双维度实测分析（#11，仅超级管理员可见）
- **库存缺口热力图**：33 产品 × 一级考点 × 题型 × 难度 的库存热力图（支持按产品筛选、同产品单元格纵向合并 `rowSpan`、区分 `已审核` / `待审核`）；对照所有活跃（自动排除已归档）组卷模板配额，支持切换安全倍数（`1.5x` / `3x` / `5x`，默认 `3x`）标红缺口；高曝光题预警（阈值 `≥ 5`，无数据时隐藏卡片）；
- **题目实测与难度建议**（`/api/dashboard/performance`）：仅统计当前最新 `content_version` 的无争议盲做/试做样本（排除差评与标疑），达到最小样本（默认 `5` 人次）按 `/admin/settings` 可配阈值（默认 `≥85%` 建议简单 / `≤55%` 建议困难 / `<30%` 疑似错题双预警 / 多选漏选集中预警）产出只读建议，管理员可一键采纳；
- **教师实测水平分析（仅超管私密可见）**：按盲做有效得分率、考前试做 100 分制均分与及格率、纠错标疑贡献（含推动修订数）与分产品线擅长领域拆解展示；争议差评/标疑及事后被证实修订的错题自动免责平反。

---

## 五、5 套 KAAS 预设组卷模板（均为 70 题：40 单选 + 30 多选；35 简单 + 23 普通 + 12 困难）

- 5 套预设模板均自动打上 `KAAS` 分类标签，并已去掉原始文件夹数字编号前缀；模板页默认折叠显示、每页 10 条分页、单行操作按钮（`编辑` / `归档` / `删除` / `智能组卷`），支持自定义分类标签筛选与新建模板。
- **3 态实时轮换容量状态**：综合校验各考点总题量、题型配额及难度分布——满足 `(避重期数 N + 1) ×` 轮换容量显示绿色「库存充足」；满足 `1×` 但不足 `(N+1)×` 显示琥珀色「可组本套，轮换余量不足」（不阻塞组卷）；不足 `1×` 显示红色「库存不足」。
- 种子脚本按**名称**解析 `subject_id` 与 `topic_ids`，并自检合计严格等于 `40单+30多=70`、`35简+23普+12难=70`。

### 5.1 `KAAS-G120` — SINAMICS 通用驱动系统认证 G120（初级）
| # | 产品 / 技术对象 | 一级考点 | 单 | 多 | 简 | 普 | 难 | 小计 |
| :-: | :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| 1 | 变频与电机通用基础 | 变频驱动与电机基础原理 | 6 | 4 | 5 | 3 | 2 | 10 |
| 2 | SINAMICS G120 | 硬件结构与选型 | 8 | 6 | 7 | 5 | 2 | 14 |
| 3 | SINAMICS G120 | 安装与接线 | 4 | 3 | 4 | 2 | 1 | 7 |
| 4 | SINAMICS G120 | 操作面板使用 | 4 | 3 | 4 | 2 | 1 | 7 |
| 5 | SINAMICS G120 | 调试软件使用 | 6 | 5 | 5 | 4 | 2 | 11 |
| 6 | SINAMICS G120 | 基本参数设置与调试 | 6 | 5 | 5 | 4 | 2 | 11 |
| 7 | SINAMICS G120 | 控制模式与进阶功能、通信与集成（均衡） | 4 | 3 | 3 | 2 | 2 | 7 |
| 8 | SINAMICS G120 | 维护与故障诊断 | 2 | 1 | 2 | 1 | 0 | 3 |
| | **合计** | | **40** | **30** | **35** | **23** | **12** | **70** |

### 5.2 `KAAS-V90` — SINAMICS 伺服驱动系统认证 V90（初级）
| # | 产品 / 技术对象 | 一级考点 | 单 | 多 | 简 | 普 | 难 | 小计 |
| :-: | :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| 1 | 伺服驱动通用基础 | 全部（伺服系统组成与基本原理、伺服控制模式与运动控制基础，均衡） | 2 | 2 | 2 | 1 | 1 | 4 |
| 2 | SINAMICS V90 | 硬件结构与选型 | 4 | 3 | 3 | 2 | 2 | 7 |
| 3 | SINAMICS V90 | 安装与接线、基本参数设置与调试（均衡） | 6 | 5 | 5 | 4 | 2 | 11 |
| 4 | SINAMICS V90 | 操作面板使用、调试软件使用（均衡） | 2 | 2 | 2 | 1 | 1 | 4 |
| 5 | SINAMICS V90 | 控制模式与进阶功能 | 12 | 9 | 12 | 6 | 3 | 21 |
| 6 | SINAMICS V90 | 通信与集成 | 10 | 7 | 8 | 7 | 2 | 17 |
| 7 | SINAMICS V90 | 维护与故障诊断 | 4 | 2 | 3 | 2 | 1 | 6 |
| | **合计** | | **40** | **30** | **35** | **23** | **12** | **70** |

### 5.3 `KAAS-200SMART` — 小型电气自动化认证 S7-200 SMART（初级）
| # | 产品 / 技术对象 | 一级考点 | 单 | 多 | 简 | 普 | 难 | 小计 |
| :-: | :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| 1 | S7-200 SMART (含 G2) | 基本硬件功能（含存储卡） | 8 | 6 | 7 | 4 | 3 | 14 |
| 2 | S7-200 SMART (含 G2) | 编程与软件应用 | 10 | 7 | 8 | 6 | 3 | 17 |
| 3 | S7-200 SMART (含 G2) | 通信与集成 | 8 | 6 | 7 | 5 | 2 | 14 |
| 4 | S7-200 SMART (含 G2) | 工艺与高级功能 | 8 | 6 | 7 | 5 | 2 | 14 |
| 5 | S7-200 SMART (含 G2) | 维护与故障诊断 | 6 | 5 | 6 | 3 | 2 | 11 |
| | **合计** | | **40** | **30** | **35** | **23** | **12** | **70** |

### 5.4 `KAAS-S1200-SYS` — 中型电气自动化以及系统认证 S7-1200（初级）
| # | 产品 / 技术对象 | 一级考点 | 单 | 多 | 简 | 普 | 难 | 小计 |
| :-: | :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| 1 | S7-1200 (含 G2) | 基本硬件功能 | 7 | 5 | 6 | 4 | 2 | 12 |
| 2 | S7-1200 (含 G2) | 编程与软件应用、通信与集成（均衡） | 18 | 14 | 16 | 10 | 6 | 32 |
| 3 | S7-1200 (含 G2) | 维护与故障诊断 | 4 | 2 | 3 | 2 | 1 | 6 |
| 4 | Basic 精简系列面板 | 全部一级考点（均衡） | 6 | 4 | 5 | 3 | 2 | 10 |
| 5 | SINAMICS G120 | 硬件结构与选型、基本参数设置与调试、控制模式与进阶功能、维护与故障诊断（均衡） | 5 | 5 | 5 | 4 | 1 | 10 |
| | **合计** | | **40** | **30** | **35** | **23** | **12** | **70** |

### 5.5 `KAAS-S1200` — 中型电气自动化认证 S7-1200（初级）
| # | 产品 / 技术对象 | 一级考点 | 单 | 多 | 简 | 普 | 难 | 小计 |
| :-: | :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: |
| 1 | S7-1200 (含 G2) | 基本硬件功能 | 10 | 8 | 8 | 7 | 3 | 18 |
| 2 | S7-1200 (含 G2) | 编程与软件应用、通信与集成（均衡） | 24 | 18 | 22 | 13 | 7 | 42 |
| 3 | S7-1200 (含 G2) | 维护与故障诊断 | 6 | 4 | 5 | 3 | 2 | 10 |
| | **合计** | | **40** | **30** | **35** | **23** | **12** | **70** |

> 说明：以上配额依据 5 份官方考试手册的章节配额，并对个别章节 1 题的算术笔误作了修正，使各卷严格满足 40+30=70、35+23+12=70；其中 `2.2.1` 的 S7-1200 行把原手册“TIA 编程 45%”与通信类合并后保持 32 题。页面中所有参数均可编辑。

---

## 六、首批 4 大来源清洗建库方案

1. 数据源仅限：`nocodb/`、`KAAS产品认证考试/`、`取证训练营考试试题/`、`汇总题库.xlsx`；
2. 只提取单选 / 多选 / 填空；跳过判断题与问答题；选择题有效选项 **< 4 的一律剔除**，并输出《清洗剔除与缺图清单.xlsx》；
3. 跨源按 `normalized_stem` 去重合并，保留图/解析更全版本，并用 `汇总题库.xlsx` 的解析回填重合老题；
4. 标准 3 源 → `已审核 + 中立`；`汇总题库.xlsx` 净增约 550 题 → `待审核 + 中立`（`internal_note` 标注来源）；
5. 迁移脚本幂等可重复：先在 `db_sicert_dev` 验证，上线时对空 `db_sicert` 重跑一遍；
6. 取证训练营卷为「不定项」考法，底层仍按答案个数拆为单选 / 多选，出卷时由蓝图开关 `export_as_indefinite` 混排导出。

---

## 七、Phase 1 三阶段交付路线（当前状态）

| 阶段 | 状态 | 交付内容 | 验收标准 |
| :---: | :---: | :--- | :--- |
| **Stage 1**<br>底座 + 真题 + 查重 + 看板 | ✅ 已验收 | 工程底座 + 建表（21 表含 `system_settings`）+ 字典与 5 套预设模板 + 登录认证 + 动态字典 + 4 源清洗 1,671 题与 84 张私有图片 + 题库管理与 `Ctrl+V` 在线出题 + 双引擎查重 & 互斥变式组 + `/admin/settings` 活 AI 配置 + 库存缺口热力图看板 | 登录/字典可用；清洗后 1,671 题与配图正常展示；贴图出题触发双引擎查重；缺口热力图清晰标红可直接派单 |
| **Stage 2**<br>审阅 + 导入 + 模板组卷 + 导出 | ✅ 已验收 | 4 选 1 岗位角色权限 + 侧边栏待办角标 + 一屏一题众评（盲做快退/难度调整）+ 终审 7 分组 25/页 + 「待我修改」+ Word 单模板自助导入 + 组卷模板（标签/折叠/分页/归档删除/3 态轮换容量）+ 智能组卷/换题/归档删除 + 考前试做验卷 + 考试星 `.docx` 导出（含不定项开关）+ 全库 ZIP 备份 + Codex 交叉复核 7 项 Bug 修复 | 双账号众评、差评退回与修改重提闭环跑通；Word 模板导入无误；预设模板组 70 题、试做、换题、导出考试星零报错；全库备份可下载 |
| **Stage 3**<br>阿里云正式上线 | ⏳ 待开工 | 灌入空生产库 `db_sicert` + 同步私有图片至 `/opt/sicert/private_media/` + 阿里云 `pm2` / `frpc` / AWS Nginx 上线 `<YOUR_DOMAIN>` + 每日 `pg_dump` 自动备份 | `https://<YOUR_DOMAIN>` 正常使用、图片鉴权、导出正常、定时备份就绪 |

**Phase 2**：#9 考试星考后分析回流；#12 其余历史非标散题清洗与 `<OTHER_APP_DOMAIN>` 联动。
