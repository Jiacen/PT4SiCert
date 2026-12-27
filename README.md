# SiCert — 工业自动化认证题库与智能组卷系统

> 面向工业自动化产品认证考试（如 KAAS 认证及取证训练营）的全栈题库管理、众评审阅、智能防撞组卷与考试星（`.docx`）交付平台。

基于 **Next.js 16（App Router）+ React 19 + TypeScript + Tailwind CSS v4 + PostgreSQL 18** 构建，私有部署、媒体鉴权隔离、开箱即用。

---

## 快速导航

- 📘 **[用户使用手册（超级管理员 / 审核管理员 / 出题老师 / 评委老师）](docs/SiCert_用户使用手册.md)** — 首次上手与日常运营必读
- 📋 **[需求与设计对齐纪要](docs/西门子认证题库管理系统_需求与设计对齐纪要.md)** — 业务口径、33 产品 / 一级考点字典与字段规范
- 🏗️ **[系统架构与数据库设计方案](docs/SiCert_系统架构与数据库设计方案.md)** — 数据库 ER、API 设计与部署架构
- 🤖 **[工程开发规范（AGENTS.md）](AGENTS.md)** — 不可违背的业务铁律与代码约束

---

## 核心功能全景

### 1. 极简 2 级题库分类与规范短编号
- **两级技术分类**：预置 7 大专业展示分组 / 33 个产品·技术对象 → 标准化一级考点，支持超级管理员在后台「动态字典」按需维护（有题目的产品/考点禁止误删）。
- **规范短编号与自动重算**：每题按产品生成可读短编号（如 `Q-1200-0048`、`Q-HMI-B-0012`）；编辑题目切换所属产品时自动重算新短编号，原编号自动沉淀至历史检索词，考后争议 3 秒反查定位。
- **严格纯净的题目模型**：必填 4 项（产品/技术对象、一级考点、单选/多选/填空题型、简单/普通/困难全库绝对难度尺）+ 选填 3 项（关联课程代号、内部备注、外部供稿人）；选择题强制校验 **≥ 4 个有效选项（文字或图片）**。

### 2. 在线贴图出题、双引擎智能查重与防误丢保护
- **`Ctrl+V` 直接贴图 & 私有媒体隔离**：题干、选项、解析均支持粘贴截图，文件按 SHA-256 去重存入私有目录，仅经鉴权接口 `/api/media/[id]` 输出，杜绝静态公网泄露。
- **在线分级自动查重**：录题/改题时自动执行 PostgreSQL `pg_trgm` 题干 + 选项双路词法查重；当相似度达到阈值自动触发 OpenAI 兼容 AI 语义判官（支持后台加密活配 DeepSeek / Kimi / 阿里云百炼等，未配置或断网时无缝降级纯词法，不阻塞出题）。
- **草稿本地自动暂存 & 未提交提醒**：新题编辑内容按当前登录人实时暂存浏览器本地，意外关闭或刷新页面后可一键恢复；顶部同步提醒尚未提交审核的个人草稿。
- **多人并发编辑冲突保护**：后端对同一题目的并发修改启用乐观锁校验（返回 `409 Conflict` 并提示修改人与时间），前端保留当前未保存内容，由用户选择「刷新最新版本」或「仍覆盖保存」，防止静默覆盖。

### 3. 单一 Word（`.docx`）模板批量导入与淘汰黑名单
- **纯文字 / 含图统一模板**：下载标准 Word 模板即可批量整理纯文字与带图试题，上传后自动拆图入私有库、硬校验选项数量。
- **批内自查 + 现库双路召回 + AI 全量语义判官**：预览页自动识别同批重复、现库重复/跨语种改写与相似变式，按「通过 / 疑似变式 / 高危重复」三态高亮展示并自动取消勾选高危重复题。
- **4 类停用原因 + 淘汰防重导黑名单**：停用题目时可选「重复题 / 超出认证考察范围 / 内容过时·产品迭代 / 题目或答案有误」；超管永久删除停用题自动写入 `blocked_question_stems` 黑名单（支持随时移出），在 Word 批量导入、在线查重与历史脚本全链路自动拦截。

### 4. 做题式众评、分歧终审与质量自治闭环
- **7 项互斥状态视图**：题库页提供「全部 / 已审核 / 待审核 / 分歧待复核 / 待修改 / 草稿 / 已停用」严格互斥视图，与终审队列和侧边栏 4 项实时待办角标 100% 一致。
- **做题式众评（精准防自评 + 服务端真实判分）**：一屏一题支持盲做/明答切换、7 大专业分组筛选、一键标差评/退回与难度校准；区分题目**原始创建人（`created_by`）**与**维护责任人（`author_id`）**，防自评仅拦截本人亲手创建/导入的题目，被管理员指派维护的历史题或 AI 题可勾选 **「仅看指派给我的题」** 逐题审校并点击 **「编辑此题」** 快捷修改（返回众评自动刷新最新版本）；质量汇总（`好 / 中立 / 不好`）完全由独立众评投票按阈值自动聚合，**任何人（含超管）不可手工篡改**。
- **终审连续审题**：终审与分歧页提供「分歧待复核 / 待审核队列 / 已停用」3 页签与每页 25 题分页；详情页支持连续审题导航、常驻「保存修改并审核通过」以及强制填写退回修改意见。

### 5. 智能防撞组卷、考前试做与考试星交付
- **极简组卷模板**：整卷维度配置题型配额、难度占比、100 分活分值配平（默认单选 1 分 / 多选 2 分 / 及格 60 分，多选少选得一半）与各考点占比；预置 6 套 KAAS 标准模板，支持自定义标签、`KAAS 简单模式`（50% 经典老题保底 + 50% 新题避重）与 3 态轮换容量监控（库存充足 / 轮换余量不足 / 库存不足）。
- **同卷相似/变式题自动避撞**：组卷默认开启题干/选项组合规则防撞（覆盖单选/多选/填空跨题型变式），冷门考点缺题时可手动取消放行；单题换题严格校验同产品、同题型、不重复，并将无相似冲突候选置顶。
- **考前试做与考试星 `.docx` 零报错导出**：支持显式选择老师指派考前 100 分制模拟试做（防误选），全部试做完成后自动展示绿色「试做完成」徽章并生成健康报告；导出 `.docx` 严格遵循考试星 OOXML 规范（纯文本编号、内联图片、多选无分隔答案、不定项混排开关），首次导出自动计入曝光度，删除已导出试卷自动回退曝光度。

### 6. L1–L4 逐级岗位角色权限与运营实测驾驶舱
- **严格岗位隔离（`L1 ⊂ L2 ⊂ L3 ⊂ L4`，前后端双层路由守卫）**：

| 级别与角色 | 默认首页 | 核心权限（逐级包含） | 严禁操作 |
| :--- | :---: | :--- | :--- |
| **L1 评委老师** (`reviewer`) | 做题式众评 | 做题式众评、本人被指派的考前试做、站内使用手册 | 不可浏览题库、出题、组卷、查重、看同事列表 |
| **L2 出题老师** (`author`) | 题库管理 | **【包含 L1 全部】** + 浏览题库、在线出题、Word 导入、改本人未锁/未停用题（改已审核题自动退回待审核）、待我修改 | 不可改他人题/审核状态、不可组卷或进后台 |
| **L3 审核管理员** (`manager`) | 题库管理 | **【包含 L2 全部】** + 改任意题/难度/状态/锁定、批量指派维护责任人、终审与分歧、管理组卷模板、组卷/换题/指派考前试做 | **不可导出/归档/删除试卷**、不可看运营看板、不可进系统后台与全库备份 |
| **L4 超级管理员** (`super_admin`) | **运营与实测看板** | **【包含 L3 全部】** + 唯一拥有运营看板、试卷导出/归档/删除、零历史空号安全删除及系统后台（动态字典 / 账号与角色 / AI 模型设置 / 阈值标准 / 全库备份） | 无限制（仅不可手工改写题目质量汇总） |

- **轻量化交互体验**：全员左侧栏底部内置极简站内 **「用户使用手册」（`/guide`）**；点击左上角 **`SC SiCert 题库系统`** Logo 一键返回当前角色默认首页；配备专属 `SC` 矢量 Favicon；超管在「账号与角色」中可安全删除零历史记录的误建/测试空号（已有业务记录的账号自动拦截并引导改用停用）。

- **运营与实测看板（仅超管，侧边栏顶置独立入口）**：
  - **库存缺口热力图**：支持产品筛选、`1.5x / 3x / 5x` 安全倍数切换与高曝光（≥5）预警；
  - **题目实测与难度建议**：仅基于当前 `content_version` 无争议盲做/试做样本触发偏易/偏难/疑似错题双预警，支持一键采纳；
  - **教师实测水平分析**：超管私密视图，争议题与后续修订自动免责平反。

---

## 技术栈

| 层次 | 选型 |
| :--- | :--- |
| 前端与全栈框架 | Next.js 16 (App Router) + React 19 + TypeScript 5.7 |
| 样式与图标 | Tailwind CSS v4 + `lucide-react` |
| 数据库与检索 | PostgreSQL 16 / 18（`pg_trgm` 扩展，预留 `pgvector`）+ 原生 `pg` 连接池 |
| 数据校验与文档 | `zod` + `jszip`（OOXML Word 导入/导出、全库 ZIP 备份）+ `exceljs` |
| 认证与安全 | `crypto.scrypt` 加盐口令 + 数据库会话（SHA-256 Token，`HttpOnly; SameSite=Lax`）+ AES-256-GCM 加密 AI Key |

---

## 目录结构

```text
sicert/
├── AGENTS.md                           # 工程开发规范与业务铁律（脱敏版）
├── README.md                           # 项目总览与快速部署指南
├── docs/
│   ├── SiCert_用户使用手册.md           # 全角色（重点超级管理员）实战操作手册
│   ├── 西门子认证题库管理系统_需求与设计对齐纪要.md
│   └── SiCert_系统架构与数据库设计方案.md
├── db/migrations/                      # 顺序编号幂等 SQL 迁移脚本
│   ├── 001_init_schema.sql             # 20 张核心业务表 + 索引 + CHECK 约束
│   ├── 002_blueprint_tags_archive.sql  # 组卷模板标签（GIN）与归档字段
│   ├── 003_scoring_analytics_hardening.sql # 100 分活分值、content_version、实测计分列
│   ├── 004_blocked_question_stems.sql  # 淘汰题目防重导黑名单（GIN pg_trgm）
│   ├── 005_kaas_easy_mode.sql          # KAAS 经典老题标记与简单模式开关
│   └── 006_question_created_by.sql     # 区分原始创建人 created_by 与维护责任人 author_id
├── scripts/
│   ├── migrate.ts                      # 数据库迁移执行器（npm run db:migrate）
│   ├── seed.ts                         # 初始化字典、6 套 KAAS 预设模板与初始超管（npm run db:seed）
│   └── import_initial_sources.ts       # 历史多源题库清洗导入脚本（需本地原件目录）
├── src/
│   ├── app/
│   │   ├── (app)/                      # 鉴权业务页面（dashboard/questions/review/blueprints/papers/pilot/import/backup/guide/admin/*）
│   │   ├── api/                        # 完整 REST API 路由
│   │   ├── login/                      # 登录页
│   │   └── icon.svg                    # SC 矢量 Favicon
│   ├── components/                     # AppShell（侧边栏 + 路由守卫 + Logo 回首页 + 实时角标 + 站内手册 + 改密弹窗）、QuestionEditor（贴图/查重/乐观锁）
│   └── lib/                            # 数据库、鉴权、L1–L4 角色权限、AI 查重、黑名单、防撞算法、评分、考试星导出
├── templates/
│   └── ksx_simple.docx                 # 考试星官方空白底板（不含真题）
└── .env.example                        # 环境变量配置模板
```

---

## 快速开始（本地开发）

### 1. 环境要求
- **Node.js** `>= 20`（推荐 `v24+`）
- **PostgreSQL** `>= 16`（推荐 `18`，需超级用户为目标库启用扩展：`CREATE EXTENSION IF NOT EXISTS pg_trgm;`）

### 2. 配置环境变量
```bash
cp .env.example .env.local
```
编辑 `.env.local`（已被 `.gitignore` 忽略，**切勿提交到仓库**）：

| 变量名 | 必填 | 说明 |
| :--- | :---: | :--- |
| `DATABASE_URL` | 是 | PostgreSQL 连接串，如 `postgresql://user:pass@127.0.0.1:5432/db_sicert_dev` |
| `SESSION_SECRET` | 是 | 64 位随机十六进制字符串（可用 `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` 生成），同时用于派生 AI API Key 加密密钥 |
| `PRIVATE_MEDIA_ROOT` | 是 | 私有题库图片存储路径（本地如 `./local_private_media`，线上如 `/opt/sicert/private_media`） |
| `INITIAL_ADMIN_PASSWORD` | 首次 seed 必填 | `npm run db:seed` 创建默认超管 `admin` 的初始密码，首次登录后请立即修改 |
| `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` / `DEEPSEEK_API_KEY` | 否 | 兜底 AI 查重配置；推荐直接在系统后台「AI 模型设置」页面加密配置 |

### 3. 安装依赖并初始化数据库
```bash
npm ci
npm run db:migrate
npm run db:seed
```
> `npm run db:migrate` 与 `npm run db:seed` 均已实现幂等，重复执行不会产生脏数据。

### 4. 启动服务
```bash
# 开发模式（热重载，默认端口 3001）
npm run dev

# 生产校验、构建与启动（监听 127.0.0.1:3001）
npm run typecheck
npm run build
npm run start
```
浏览器打开 `http://localhost:3001`，使用默认超管账号 `admin` 及 `INITIAL_ADMIN_PASSWORD` 登录。

---

## 生产部署参考（Linux + PostgreSQL + pm2）

```bash
# 1. 拉取代码并配置生产环境变量
git clone <YOUR_REPO_URL> /opt/sicert
cd /opt/sicert
cp .env.example .env.local
# 修改 .env.local：指向生产库、设置强随机 SESSION_SECRET、PRIVATE_MEDIA_ROOT=/opt/sicert/private_media

# 2. 创建私有媒体目录并收紧权限
mkdir -p /opt/sicert/private_media
chmod 750 /opt/sicert/private_media

# 3. 安装依赖、执行迁移与构建
npm ci
npm run db:migrate
npm run db:seed        # 全新空库时执行；若从测试库转正 pg_restore 则跳过此步
npm run typecheck
npm run build

# 4. 使用 pm2 常驻运行（仅绑定 127.0.0.1:3001，由反向代理对外提供 HTTPS）
pm2 start npm --name sicert -- start
pm2 save
```

**反向代理建议（Nginx）**：
- 配置 `client_max_body_size 50m;`（确保含大量高清图的 Word 批量导入和粘贴贴图不被截断）；
- 配置 `proxy_set_header Host $host;` 与 `proxy_set_header X-Forwarded-Proto $scheme;`；
- 建议配置每日 `pg_dump` 定时备份任务，并定期通过超管「系统后台 → 全库备份」下载带原图的离线 ZIP 包。

---

## 安全与仓库卫生约定

- 题库图片统一存放在 `PRIVATE_MEDIA_ROOT` 私有目录，**严禁**放入 `public/`；
- `.gitignore` 已默认排除 `.env*`（`.env.example` 除外）、`local_private_media/`、`private_media/` 及所有 `.xlsx / .docx / .pdf / .zip / .dump`（仅保留空白官方底板 `templates/ksx_simple.docx`）；
- 严禁向公开仓库提交真实服务器 IP、内部域名、数据库密码、API Key 或真实考试题库原件。
