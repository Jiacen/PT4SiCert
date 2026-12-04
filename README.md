# SiCert — 工业自动化认证题库与智能组卷系统

SiCert 是一套基于 Next.js 16 + PostgreSQL 18 的全栈题库管理、做题式众评、智能组卷与考试星（`.docx`）交付系统，适用于认证考试、取证训练营及内部测评场景。

---

## 核心特性

- **极简 2 级题库分类**：33 个产品/技术对象 → 标准化一级考点，支持后台动态字典维护。
- **在线 `Ctrl+V` 贴图出题**：题干、选项与解析均支持直接粘贴截图，图片存入私有目录并经鉴权 API（`/api/media/[id]`）输出，杜绝公网直链泄露；选择题强制 ≥ 4 有效选项校验。
- **双引擎智能查重**：PostgreSQL `pg_trgm` 词法召回 + 可配置 AI 语义判官（支持后台加密配置任意 OpenAI 兼容服务商，如 DeepSeek / Kimi / 阿里云百炼；未配置时自动降级纯词法）。
- **做题式众评与分歧终审**：支持盲做/明答切换、每人独立投票（好 / 中立 / 不好）与难度建议；终审队列按 7 大专业分组筛选、每页 25 题分页；退回修改直接推送至提交人「待我修改」工作台。
- **Word 模板批量导入**：统一下载标准 `.docx` 模板（纯文字与含图题通用），上传自动拆图入私有库、硬校验选项并执行双引擎查重。
- **组卷模板与智能抽题**：每套模板只需配置「整卷题量与题型」「整体难度占比」「考点及占比」，支持自定义分类标签、折叠浏览、归档删除、避重轮换容量监控、考前试做验卷、单题换题。
- **4 选 1 岗位角色权限**：评委老师、出题老师、审核管理员、超级管理员；**考试星 `.docx` 导出、全库 ZIP 备份、库存缺口看板与系统后台仅限超级管理员**，防止题库与试卷外泄。

---

## 目录结构

```text
.
├── AGENTS.md                   # 工程规范与业务规则说明（脱敏版）
├── docs/                       # 需求对齐纪要与系统架构/数据库设计文档（脱敏版）
├── db/migrations/              # PostgreSQL 顺序编号 SQL 迁移脚本
├── scripts/                    # 迁移器、基础字典种子脚本、历史题源清洗导入脚本
├── src/
│   ├── app/                    # Next.js App Router 页面与 API 路由
│   ├── components/             # 全局布局壳与在线富文本出题编辑器
│   └── lib/                    # DB 连接池、认证、4 角色权限、AI 查重、组卷换算、考试星导出
├── templates/
│   └── ksx_simple.docx         # 考试星官方空白底板（不含真题）
└── .env.example                # 环境变量配置模板
```

---

## 快速开始

### 1. 环境准备
- Node.js >= 20（推荐 v24+）
- PostgreSQL >= 16（需启用 `pg_trgm` 扩展）

### 2. 配置环境变量
```bash
cp .env.example .env.local
# 编辑 .env.local，填写 DATABASE_URL、64 位随机十六进制 SESSION_SECRET 等
```

### 3. 安装依赖并初始化数据库
```bash
npm ci
npm run db:migrate
npm run db:seed
```

### 4. 启动应用
```bash
# 本地开发（http://localhost:3001）
npm run dev

# 生产构建与启动（127.0.0.1:3001）
npm run typecheck
npm run build
npm run start
```

---

## 生产部署参考（Linux + pm2）

```bash
git clone <YOUR_REPO_URL> /opt/sicert
cd /opt/sicert
cp .env.example .env.local   # 填写生产数据库连接串、PRIVATE_MEDIA_ROOT=/opt/sicert/private_media 等
npm ci
npm run db:migrate
npm run db:seed
npm run build
pm2 start npm --name sicert -- start
pm2 save
```

---

## 文档索引

- [需求与设计对齐纪要](docs/西门子认证题库管理系统_需求与设计对齐纪要.md)
- [系统架构与数据库设计方案](docs/SiCert_系统架构与数据库设计方案.md)
- [工程规范（AGENTS.md）](AGENTS.md)
