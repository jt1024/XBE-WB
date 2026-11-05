# 英语自学屋 · 项目长期记忆

换设备 / 新任务时先读本文件，再按需看 `README.md` 与每日日志。

## 定位
给两个孩子（小学五年级 / 幼儿园）的家庭英语学习网站。家长后台录内容、看报告；孩子端翻卡、听写、SM-2 复习、跟读评测、学分商店。

## 技术与数据
- Vite 5 + React 18 + TypeScript，无后端框架。`npm ci` 还原依赖，`npm run dev` 固定 5173。
- 默认存 localStorage；登录 WorkBuddy 云账号后整包 JSON 同步到 `family_state`（RLS 仅本人）。换设备用同一邮箱 OTP 登录即可恢复词条 / 进度 / PIN / 学分。
- 云端表：`family_state`、`app_settings`（`key='ise_config'` 存讯飞凭证，仅管理员可写）、`ise_usage`（按孩子记次）。
- 讯飞 ISE 为浏览器直连 WebSocket + HMAC 签名，凭证会下发到浏览器；RLS 不是密钥隔离，彻底隔离需服务端代理。
- 智能补全在 `src/ai.ts`：OpenAI 兼容 LLM 自动分类 word / phrase / sentence。DeepSeek Key 存本机 localStorage `english-ai-config`，换设备要重填。

## 内容管理约定
- 教材：教科版（广州）五年级上册，Unit 1-12，`src/textbook.ts` 含 `UNIT_TITLES`。
- CSV 协议 7 列：`单元,类型,英文,中文,音标,例句,例句翻译`；含英文逗号的字段用引号包裹；单元列留空归当前单元；同单元同名英文（忽略大小写）更新而非新增。
- 工作流：用户发教材截图 → 整理成 CSV → 在单元详情粘贴导入。词组要配例句，例句要配同类句型，可无音标。
- 内容管理 A+C：单元总览（Unit 1-12 卡片：条数 / 类型分布 / 完整度）→ 单元详情（快速添加 / CSV 高级导入 / 词条表 / 表格底部清空本单元）。
- 已录：`docs/wordlist-unit1-4-full.csv`（51 词，含音标例句）、`docs/wordlist-unit1-3-phrases.csv`（56 条词组 / 句型）。Unit 4-12 待用户发截图继续录，目标是整册一次性录完。

## 发布与域名
- 线上：`https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO`（链接必须带 sharecode）。
- 发布按本地目录关联应用，appId 见 `.workbuddy/applications.yaml`；重新发布会覆盖线上但地址不变；本地改动不会自动上线，需显式发布。`.genie` 应用卡含本机绝对路径，已排除不进仓库。
- `jiatao.vip` 未备案，且平台托管发布没有绑定自有域名的入口，暂缓。备案不是当前第一道卡点，先换部署链路（EdgeOne Pages）才谈得上绑域名。
- 线上版本滞后：11-05 之后的 PIN 优化、CSV 增强、内容管理 A+C 重构**尚未发布**，线上仍是 11-03 集中配置版。发布需用户明确同意。

## 多设备开发
- 代码在 GitHub 私有仓库 `git@github.com:jt1024/XBE-WB.git`（分支 main）。家里需配 SSH key，或改用 HTTPS + Personal Access Token。
- 日常：开工 `git pull`，收工 `git add -A && git commit -m "..." && git push`。
- 冒烟脚本浏览器路径由 `scripts/browser.mjs` 自动探测（支持 `CHROME_PATH`）；`BASE_URL` 可覆盖默认 4173。
- WorkBuddy 任务分本地 / 云端两种：本地任务数据存本机、可访问工作空间；云端任务存云端但不能选工作空间、读写本机文件。本项目开发属本地任务，对话不跨设备；跨设备靠本文件 + README + 每日日志交接。

## 沟通约定
先给结论再给依据，方案要可落地；欢迎指出前提假设有误、点出数据口径陷阱与文章没说的部分。
