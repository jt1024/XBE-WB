# 英语自学屋（kids-english-home）

给两个孩子（小学五年级 / 幼儿园）做的家庭英语学习网站。家长在后台录内容、看报告，孩子在孩子端翻卡学词、听写、跟读评测。

- 线上地址：<https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO>（链接必须带 `?sharecode=...`）
- 技术栈：Vite 5 + React 18 + TypeScript，无后端框架
- 数据：默认存本机 localStorage；登录 WorkBuddy 云账号后整包 JSON 同步到云端 `family_state` 表

## 功能一览

| 模块 | 说明 |
|---|---|
| 翻卡学新词 | 卡片式学习，支持上一个 / 下一个导航，回退可改答案 |
| 听写 | 播放发音 → 孩子拼写 → 判分，答案归一化比对 |
| 复习（SM-2） | 每个条目维护 `interval / ease / reps / lapses / dueAt`，到期自动安排 |
| 跟读评测 | 浏览器直连科大讯飞「语音评测（流式版）」WebSocket，`crypto.subtle` 本地签名，16k PCM，出总分/准确度/流利度/完整度 + 逐词纠错；无凭证时回落「自评」 |
| 学分商店 | 完成任务得学分，孩子兑换奖励 |
| 家长后台 | 内容录入（年级/教材/单元/类型 + 智能补全翻译/音标/例句）、学习报告、云同步、备份导入导出 |
| 凭证集中配置 | 讯飞评测凭证由管理员写入云端 `app_settings`，所有已登录设备自动拉取，按孩子记次到 `ise_usage` |
| 手机端 | 邮箱验证码登录即可从云端恢复；听单词优先有道在线 MP3，失败降级系统 TTS |

## 快速开始

```bash
npm install        # 首次
npm run dev        # 开发预览，http://127.0.0.1:5173/
npm run build      # 编译 + 构建生产包（tsc -b && vite build）
npm run preview    # 预览生产包，端口 4173
```

Node 建议 18+。开发服务固定端口 5173（strictPort），默认只监听 `127.0.0.1`；设置了 `PORT` 环境变量时监听 `0.0.0.0`（托管发布用）。

## 目录结构

```
src/
  types.ts        数据模型（Item / Kid / ItemProgress / FollowRecord ...）
  store.ts        状态抽象层 + localStorage 持久化（含 SM-2、听写、报告、快照回退）
  csv.ts          CSV 导入导出
  ai.ts           智能补全（WorkBuddy 云端 LLM / DeepSeek 直连）
  ise.ts          讯飞语音评测客户端（签名、分帧、XML 解析）
  centralIse.ts   云端集中配置与用量上报
  cloud.ts        WorkBuddy Cloud SDK 封装
  cloudSync.ts    整包 JSON 云同步（schedulePush / pullState / syncOnLogin）
  cloudConfig.ts  云服务配置
  textbook.ts     教材/单元结构
  App.tsx         入口 + 初始化 + 首次运行/恢复面板
  parent/         家长后台（录入、报告、云同步、评测管理、备份）
  kid/            孩子端（翻卡、听写、跟读、商店）
  speech.tsx      朗读（有道 MP3 优先 + speechSynthesis 降级）、录音
scripts/          Playwright 冒烟脚本（smoke-*.mjs / check-*.mjs）
docs/             需求文档与截图
```

## 云端表结构（WorkBuddy Cloud）

- `family_state`：每个家庭一行的整包状态（JSONB），RLS 仅本人可读写。
- `app_settings`：全局管理员配置，`key='ise_config'` 存讯飞凭证；登录用户可读，仅管理员（指定 uid）可写。
- `ise_usage`：每次有效评测一行（家庭/孩子/条目/分数），本人可写，管理员可看全部。

管理员凭邮箱 `cctvjiatao@163.com` 在家长后台「家庭设置 → 跟读语音评测 → 管理员配置」写入凭证。

## 凭证与配置

| 配置 | 存放位置 | 说明 |
|---|---|---|
| 讯飞 ISE（评测） | 云端 `app_settings` + 本机缓存 | 领取地址 xfyun.cn/services/ise，免费额度 500 次/日、1 万次/90 天 |
| DeepSeek API Key | 本机 `english-ise-config` / `english-ai-config`（localStorage） | 仅智能补全用，可不开通 |
| 云同步 | WorkBuddy Cloud | 邮箱验证码登录 |

> 注意：评测凭证会下发到每个已登录浏览器（讯飞要求浏览器直连签名），RLS 解决的是「未登录拿不到、只有管理员能改」，不是密钥不出客户端。彻底隔离需要服务端代理，属后续规模化项。

## 发布

由 WorkBuddy 托管发布（`workbuddy_sites_deploy`），域名前缀 `kids-english-home`。重新发布会覆盖线上但地址不变；本地改动不会自动同步到线上，需显式发布。`jiatao.vip` 自定义域名需备案，暂缓。

## 多设备开发（公司 ↔ 家里）

代码用**私有 Git 仓库**同步。`.gitignore` 已排除 `node_modules/`、`dist/`、`*.tsbuildinfo`、`.env*`；`package-lock.json` 必须提交，保证两台机器依赖版本一致。另一台机器首次开工：

```bash
git clone git@github.com:jt1024/XBE-WB.git XBE-WB
cd XBE-WB
npm ci          # 按 lock 文件还原依赖，别用 npm install 改动版本
npm run dev     # http://127.0.0.1:5173/
```

> 上面是 SSH 地址，仓库已设为私有。家里电脑若没配过 GitHub SSH key，先 `ssh-keygen -t ed25519 -C "你的邮箱"`，把 `~/.ssh/id_ed25519.pub` 加到 GitHub → Settings → SSH and GPG keys；或改用 `https://github.com/jt1024/XBE-WB.git` 克隆（私有仓库需 Personal Access Token 代替密码）。

日常节奏：开工 `git pull`，收工 `git add -A && git commit -m "..." && git push`（`main` 已跟踪 `origin/main`）。避免两台机器同时改同一个文件。

**不会跟着代码走的东西：**

| 项目 | 存放位置 | 换机器后 |
|---|---|---|
| 词条、学习进度、PIN、学分 | 浏览器 localStorage / 云端 `family_state` | 用同一邮箱 OTP 登录，云同步自动恢复；建议先在原机器导出一次 JSON 备份 |
| 讯飞评测凭证 | 云端 `app_settings` | 登录后自动拉取，无需重填 |
| DeepSeek / 智能补全 Key | 本机 localStorage `english-ai-config` | 需在新机器重新填写 |
| 发布关联 | `.workbuddy/applications.yaml` 的 `locator` | 已随仓库提交；发布按本地目录关联应用，换机器后重新发布前先确认复用同一个 appId。`.genie` 应用卡含本机绝对路径，已排除不进仓库 |

> 仓库请设为**私有**：内含 `publishableKey`、管理员邮箱、`docs/` 界面截图与教材词表。若公司电脑不允许把代码推到外部托管，可先「拷贝源码目录（排除 `node_modules/`、`dist/`）+ 网盘」一次性搬运，落地后仍建议补建 Git 仓库。

## 教材内容与整册导入

课本为 2024 版《义务教育教科书·英语》五年级上册（教育科学出版社），目录是 **Unit 1-7 + Review**，书末两个附录：Word List（p93-96）、Chunks and Sentence Stems（p97-101）。`src/textbook.ts` 按此维护 `MODULES` 与课本标题。

| 文件 | 对应附录 | 条数 |
|---|---|---|
| **`docs/textbook-full.csv`** | 整册合并、单表头（**导入用这个**） | 227 条 |
| `docs/textbook-wordlist-full.csv` | Word List | 99 个单词（含音标、例句、翻译） |
| `docs/textbook-chunks-full.csv` | Chunks and Sentence Stems | 128 条（72 词组 + 56 句型；词组配例句，句型配同类句型） |

导入方法：打开 `docs/textbook-full.csv` 全选复制 → 家长后台「内容管理」→ 任选一个单元 →「CSV 批量导入」→ 粘贴到**该卡片内的输入框** → 点「导入」。CSV 每行自带完整单元名，会自动分发到 Unit 1-7 和 Review；同单元同名会更新而非重复新增，已导入过的 Unit 1-4 单词不会变多。

改数据请编辑 `scripts/gen-textbook-csv.mjs` 后重跑 `node scripts/gen-textbook-csv.mjs`（它会读入早期两份 CSV 并重新生成上表三个文件）。

> 早期版本曾把教材误设为 Unit 1-12、并用了另一套课本标题，已按目录页校正；`TEXTBOOKS` 名称保持不变，因为它是已导入数据的单元名主键。

**关于卡片上的「待补全」**：它统计该单元缺音标（只算单词）或缺「例句 / 同类句型」的词条数。点进单元详情，词条表里这一列显示「—」的就是它，可逐条删除，或用 CSV 更新补齐。

若整册导入后出现「待补全」，通常是**复制 CSV 时半角双引号被编辑器、表格预览或聊天窗口吃掉了**——含英文逗号的行被拆列，例句字段错位，还会留下 `Yes`、`Hello`、`Next` 这类半个词的残缺词条。这时**别直接重导**：残缺词条英文名对不上，会被当成新词重复堆积。正确做法：

1. 先在「家庭设置」导出一次备份（覆盖会清掉教材单元的学习进度）；
2. 从 `docs/textbook-full.csv` **原样复制全文**，不要经 Excel / 表格预览 / 聊天窗口；
3. 单元详情 →「CSV 批量导入」→ 勾选「**整册覆盖**」→ 粘贴 → 点「导入」。

勾选后会先清空 Unit 1-7 + Review 的全部词条（保留单元与自定义单元），再整册导入，条数回到 227、待补全归零。默认不勾选，且每次覆盖都有二次确认。

## 常用冒烟脚本（scripts/）

```bash
node scripts/smoke.mjs          # 基础流程
node scripts/smoke-ise.mjs      # 孩子端跟读评测链路
node scripts/smoke-central.mjs  # 集中配置/管理员面板
node scripts/smoke-restore.mjs  # 邮箱恢复流程
node scripts/smoke-textbook.mjs # 整册 CSV 导入 + 单元结构回归
node scripts/check-online.mjs   # 线上可用性
```

（脚本依赖本地 dev 已在 5173 启动；部分脚本含截图输出到 `docs/`。）浏览器由 `scripts/browser.mjs` 自动探测 Chrome / Edge 的常见安装位置，装在别处可设环境变量 `CHROME_PATH` 指向可执行文件；换机器不必再改脚本里的路径。
