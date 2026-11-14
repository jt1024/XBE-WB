# 英语自学屋 · 项目长期记忆

换设备先读本文件；细节与逐轮历史看 `README.md`、`docs/需求文档.md`（变更记录）、`.workbuddy/memory/` 每日日志。

## 定位
两个孩子（老大五年级 / 老二幼儿园大班）的家庭英语学习网站：家长后台录内容看报告，孩子端翻卡 / 听写 / SM-2 / 跟读评测 / 单元挑战 / 学分商店。

## 技术与数据（现状）
- Vite 5 + React 18 + TS；dev / preview 均 5173，冒烟脚本统一 `BASE_URL` 默认 5173（`scripts/_config.mjs`）。
- 数据默认 localStorage，登录 WorkBuddy 云账号后单行同步到 `family_state`（RLS 按 owner_id）。**仍是整包 JSON + 2.5s 防抖上传，但 11-11 16:28 起写入走 CAS、同步走行级合并**；无实时订阅、无服务端历史版本。
- **同步现状（16:28，需求文档 §10.8）**：`syncMerge.ts` 学习域 8 键做行级并集（本机为底补云端独有行、冲突保本机，`redemptions` 裁决状态取云端）；内容域 kids/units/items/plans/products 按**业务键**三方 diff（单方改取改的、单方删不复活、双方改取云端内容但**保留本机 id**、双方新增都保留），`settings` 逐字段合并，仅 version/familyName/parentPin 三标量整包裁决。**绝不用随机 `uid()` 做行键**（两设备各导一次同一册会复制两套）；`normalizedRow()` 剔除 id/createdAt、unitId 换单元名；合并后统一 `remapItemUnitIds()`。快照 `english-home-last-sync` 含 `hashes` + `rows`（`hashContentRows()` 约 177KB）+ `version`，旧快照自动退化。
- **CAS**：云端 `family_state` 已加 `version bigint NOT NULL DEFAULT 1` + `BEFORE UPDATE` 触发器 `family_state_bump_version()` 服务端自增（旧客户端 upsert 也会让版本变化，新旧混用可检测并发）；`cloudSync.ts` 的 `casUpdate()` = `.update(payload).eq('version', expected).select(...)`，0 行 → 冲突 → `smartSync()` 最多 3 次重拉合并重试；`casInsert()` 首行；列不存在回落 `updated_at` 条件；`schedulePush()` 也走 CAS，冲突广播 `sync-status: conflict`，`SyncButton.tsx` 有监听与可见提示。**schema 迁移已执行并验证（PostgREST 认得 version），16:41 第十次发布后线上已是新客户端**（8 特征串 `ONLINE_VERIFY_PASS`）。
- **11-11 15:44 事故（需求文档 §10.6）**：孩子点同步后学习数据与积分被云端旧包覆盖。根因：家长设备自动上传带回旧学习域，孩子本机哈希 == 快照被判「只云端改」，旧 `mergeStates` 该分支排在「学习域优先本机」之前 → `ledger` 被换成旧数组、`balanceOf()` 实时累加归零，界面仍显示「已同步 ✓」；`syncOnLogin()` 与登录恢复更无条件 `replaceState`。修复除上述合并外：登录 / 恢复改走 `smartSync()`；`store.ts` 的 `replaceState()` 仅在会丢本机独有学习记录时存 `english-home-learning-backup`（不含词条），家长后台可一键恢复（按行去重、不重复计分、自动上传）；正常并集只增行不写备份。抢救：未刷新的其它标签页内存态仍含旧包，用「数据备份 → 导出 JSON」导出再导入；`docs/backup-test.json` 是空测试备份不可用。
- **剩余第 ④ 层**：云端无历史版本 / 服务端回滚；从未同步的旧设备延迟回传「删除前整包」会复活已删内容，需删除墓碑或历史版本。本机备份只在学习域覆盖时触发。
- **账号**：家长登录三方式（邮箱验证码 / 邮箱密码 / 手机短信）+ 设改密码；首次设密走 `resetPasswordForEmail` + `challenge.updateUser`（`resetPasswordForOld` 需真实旧密码），标记 `english-cloud-has-password`；会话失效自动切邮箱密码 tab。孩子=家庭内子身份。**⚠️ 手机验证码是独立账号，看不到邮箱账号数据，沿用数据必须始终用同一邮箱**。真多账号 SDK 做不到，P3 暂缓。
- **角色 PIN（现状）**：`localStorage['xb-role-unlocked-latest'] = {role:'parent'|'kid', id?, sig}`，进任一角色即覆盖 → 家长 ↔ 孩子互切必重输 PIN；同角色刷新 / 重开免输；改 PIN 后签名失效；旧键兼容读入并清理，旧家长 7 天标记不继承。PIN 是 UX 锁不是认证边界（明文随整包上云）。
- 云端表：`family_state`、`app_settings`（讯飞 ISE 凭证，仅管理员）、`ise_usage`、`learning_notes`（笔记一行一条）。**笔记独立通道**（`notes.ts`）：文本 localStorage + 云端逐行 upsert 按 updatedAt 合并，音频 IndexedDB 只在本机永不上传。讯飞 ISE 浏览器直连 WebSocket（凭证下发到浏览器，彻底隔离需服务端代理）；ASR 用 Web Speech API；`ai.ts` 的 DeepSeek Key 存本机 `english-ai-config`，换设备要重填。

## 内容管理约定
- 教材双登记：`TEXTBOOK_DEFS`（`src/textbook.ts`）+ `docs/textbooks/index.md`，**单元名前缀是已导入数据主键，两处必须一致**；未登记前缀落「自定义单元」。
- 九本：五上 `jkj-gz-g5a-en`（227 条）、一上 `swe-gz-g1a-en`（英语口语 SUCCESS WITH ENGLISH，**非教科版**，56 条）、小芮大班 `home-gz-k3a-en`（148 条，前缀 `小芮大班 · `）；雅思 6.5 六册 `ielts-edu-work-en` / `ielts-env-health-en` / `ielts-tech-science-en` / `ielts-society-gov-en` / `ielts-travel-people-en` / `ielts-arts-food-en`（每册 12 Unit＝2 主题各拆 6，共 72 单元、**6964 条**，前缀 `雅思N · `，受众家长/高中生）。`scripts/gen-ielts.mjs` 按字母序自动拆单元。
- CSV：`docs/textbooks/<id>.csv`，7 列 `单元,类型,英文,中文,音标,例句,例句翻译`；用「选择 CSV 文件」导入（**别复制粘贴**，半角引号会被吞）；同单元同名忽略大小写更新不新增；英文小写、例句句首大写。「整册覆盖」只清官方词条（`source!=='parent'`），认不出教材拒绝覆盖。教材总览默认折叠，冒烟须先点 `.tb-group-head`。双来源 `Item.source`，孩子端 `scopedItems()` 按教材过滤。
- **导入状态（11-11 11:28 用户确认）**：雅思六册 6964 条已全部导入账号；一上 56 / 大班 148 未导入。前缀自此不可改。**补词重跑 `gen-ielts.mjs` 会重排单元边界与已导入主键冲突，须先做数据迁移，勿直接重跑再整册覆盖**。
- **发音链路（11-11 12:30 现状）**：`speech.tsx` 的 `speak()` 纯单词走有道 `dictvoice` MP3；词组/例句优先系统 TTS **整段连读**（电脑不拆词），真发不出声才回落逐词 MP3 连播，全链路无声才弹诊断条。**不做静态属性检测**——手机 WebView 常见「API 在、speak() 成功、onstart 永不触发」静默失败；改为第一次真实点读当探测（同步 `speak()` 保手势，等 `onstart`，1s 未触发 `cancel()` + 回落），结论存 `xb-tts-capability`（7 天有效），`xb-speak-mode` 可强制 tts/chain，诊断条三态循环。硬约束：有道对带空格文本五种参数组合全 500、百度 gettts 有 Referer 防盗链 → 整段只能靠设备 TTS；词组占 1623/6964 = 23.3%。

## 学习域口径
- 单元挑战：同教材多选 Unit、整单元过关、写 SM-2（`recordSprintExposure` 保护未到期 `dueAt`）；每 Unit 首次通关 +10 学分（`sprintRewards` 幂等），不写 `logs` → 不算今日完成 / 不影响连续打卡。
- 翻卡方向（**11-14 15:20 改版，本地未发布，见 §10.12**）：由家长在「家庭设置 → 家庭成员」按孩子设两档 `Kid.flashMode`（进 AppState、随云同步）——`en2zh`（默认，只出英文正面、翻面看中文，适合不认汉字的幼儿）/ `random`（英→中、中→英按卡混合，适合认识汉字）。**孩子端只读受控、无任何切换入口**，只显示「… · 家长设置」chip；独立「中→英」档取消（仍是随机档的一半）。随机档按 `item.id` 固定逐卡方向（`randomDirections()` 两张一组交替 + `useMemo([items, mode])`），`cardDir` 驱动正面语言 / tip / 听原音防泄题，正面有 `.dir-chip`；`SprintSession` 仍单向。**旧本机键 `english-home-flash-mode:<kidId>` 作废**，家长需重新设一次；`syncMerge.ts` 的 kids 行指纹必须登记 `flashMode`，否则改档同步不到孩子设备。翻卡只留「听原音」、导航「下一个 →」、例句带「例句：」；孩子端点「开始」不弹窗（无词内联提示），已完成任务不可重练。
- **24 已实现（11-13 09:35，本地未发布）**：常驻「怎么学」卡片删除，? 按钮在「今天要做的事」标题行，点开 `.howto-panel`；默认隐藏、不做首次自动展开。**面板不能复用 `.task-hint` 类名 / 「收起」按钮**（`smoke-start.mjs` 靠它们计数与唯一定位）。
- **待办（§9 第 21–24 项）**：**24 / 23 已随第十四次发布上线（见 §10.11、§10.12）**；①积分体系优化、②学习/复习/跟读词量改「教材科学配置+人工配置」结合遗忘曲线仍未开工（建议见 §10.10）。23 的分龄问题已由用户拍板「家长按孩子手动设两档」解决，**不再给 `Kid` 加年级字段 / 自动降权**；剩余可选项：是否把 `random` 改成默认。P2/P3：内容类型扩展、错词复活赛、成长时间线、AI 学习分析、AI 手抄报、超纲词轻共享（对外共享需单独确认）。

## 发布与域名
- 线上 `https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO`（必须带 sharecode）；发布按本地目录关联应用（appId 见 `.workbuddy/applications.yaml`），覆盖代码但地址不变，**词条数据靠账号云同步**；**每次发布必须用户明确说「发布」；17:01 起「发布前先存 GitHub」为固定动作**（提交 + tag + push 后再构建发布；用户说「发布」即触发整条链，只发布不存档说「只发布」）。
- 发布史：11-06 三次（20:57 第五次随 commit `d5a0937` 提交 GitHub）→ 11-09 20:36 第六次 → 11-10 11:36 第七次（智能同步+账号体系+同步修复+去弹窗）→ 11-10 19:50 第八次（雅思六册）→ 11-10 20:03 第九次（分组头改名）→ **11-11 16:41 第十次**（11-11 全部改动：首次设密 / 统一 PIN / 发音两轮 / 学习域并集+备份 / 内容域行级合并+CAS；链接不变、`ONLINE_VERIFY_PASS`、云模型正常）→ **11-11 20:53 第十一次**（阶段1 回归基线 A1-A5 + 阶段2 B1-B7 + 回归中修 B2 审批漏置 `status='approved'` 与 `test-all.mjs` `fileURLToPath` 误导入；commit `c141d98` + tag `release-20261111-2053` 已推送 `origin/main`，链接不变、`verified:true`、云模型正常）。**17:08 首次补交完成**：commit `b1adac9`（65 文件 / +18582 行）+ tag `release-20261111-1641` 已推送 `origin/main`，工作区干净。→ **11-12 上午第十二次**（A 删除墓碑 / B 下掉手机验证码入口 / C dist 静态托管；commit `587e0f6` + tag `release-20261111-2355`，`verified:true`、链接不变、`__BUILD__.commit` 与 HEAD 一致）。**远端推送 11-13 08:38 补上**（此前 SSH 密钥读取被权限规则拒绝，`git ls-remote` 已校验远端 main 与 tag 均为 `587e0f6`）→ **11-13 08:38 第十三次**（补推送 + 文档归档 + 按固定链重新部署，业务代码零改动，tag `release-20261113-0838`）→ **11-14 19:29 第十四次**（阶段4 第一批：24 ? 图标 + 23 家长按孩子设翻卡两档；commit `7f0d259` + tag `release-20261114-1929` 已推 `origin/main`，`verified:true`、链接不变、`__BUILD__.commit` 与 HEAD 一致）。
- **当前线上＝第十四次发布（11-14 19:29，commit `7f0d259`，tag `release-20261114-1929`）**：A 删除墓碑 + B 下掉手机验证码入口 + C dist 静态托管 + 阶段4 第一批（24 / 23）全部已上线；线上包实测含 `flashMode` / 「家长设置」/「翻卡方向」/「怎么学」/「随机混合」/「不认汉字」/ `howto-panel`，`/src/*` 404、`/.cloud/*` 401（网关分流）、无 pageerror 与 4xx。**换设备读远端时以 CHANGELOG 最新条目 / 远端 tag 为准**（本条为发布后归档，已随 11-14 19:35 补交入仓）。**19:35 补交后 HEAD 前进，线上 `__BUILD__.commit` 仍是发布时 `7f0d259`，`check-online` 的 HEAD 比对会暂时不一致，属已知口径差异非回归；下次发布重新 build 即恢复**。`verified:true`、链接不变；线上 `window.__BUILD__.commit` 与 HEAD 一致、`/src/*` 返回 404（不再是 dev server，`__COMMIT__` 不再 unknown）、`/.cloud/*` 网关分流正常。**插曲**：首次静态托管发布 `SITES_START_FAILED` 曾致链接临时打不开，用户授权后端口写死 3000 重发恢复（详见 `2026-11-12.md`、CHANGELOG 第十二次条目）。**git 遗留已关闭（11-13 08:38）**：用户明确指令后 `git push origin main --tags` 成功，远端 main 与 tag 均为 `587e0f6`。以下为第十一次发布时的历史口径：阶段1 回归基线（统一 5173 / 自检断言 / `npm test` runner / 构建注入 `window.__BUILD__`）+ 阶段2 B1-B7 全部生效。**发布后未缓存旧页面的设备需刷新一次才会拿到新代码**。遗留：云端无历史版本 / 服务端回滚（删除墓碑已于第十二次上线）。**线上校验走浏览器会话**：`check-online.mjs` 比对 `window.__BUILD__.commit` 与本地 HEAD；⚠️ 部署沙箱无 git 致 `__COMMIT__` 显示 `unknown`、`check-online` 首屏「英语自学屋」误判（无头空 localStorage 落初始化屏），两项均属校验脚本显示/断言缺陷非代码回归；确定性验证＝线上 `/src/kid/speech.tsx` 实时 transform 含 B6 符号且 build time 为发布时刻。**`__COMMIT__` 显示正确需 D3「线上改用 dist」（本地带 git 构建）**。后续每次发布仍需用户明确说「发布」。**静态托管实测坑（11-12）**：平台 `startCmd` 里的 `$PORT` **不会展开**（沙箱实际跑 `python3 -m http.server --bind 0.0.0.0 --directory site` → 默认 8000，平台探测 3000 超时 `SITES_START_FAILED`）；必须写死端口并同步传 `port: 3000`，或加 `serve.py` 自读环境变量 + 兜底 3000。另外 `retryable:false` 的发布失败后平台禁止自行改参重试，须用户明确授权；失败会重启原沙箱，链接可能临时打不开。云 SDK 绝对 endpoint + vite 无 `/.cloud/` proxy 却可用 ⇒ 网关层分流，静态托管不影响登录/同步。
- 回归：`npm test`(`scripts/test-all.mjs`) 自动拉起 vite、汇总 32 个本地冒烟/自检并以非零退出码报错（11-14 15:20 32/32 全绿；`smoke-flashmode` 重写 69 项、`smoke-contentmerge` 39 项、`smoke-help` 24 项；build 390.89 kB）；`smoke-unit.mjs`(17 纯函数，覆盖 B2/B3/B4/B5) + `scripts/_config.mjs` 统一 `BASE_URL` 默认 5173；`check-sign`/`check-ise`/`check-ai` 已补断言与非零退出；build 389.07 kB（20:17 阶段1+阶段2 B1-B7 已落）。`check-sign` 不再「永远 exit 0」。新增 `smoke-contentmerge.mjs`(33)、`smoke-cas.mjs`(16)、`smoke-syncloss.mjs`(16)、`smoke-learning-backup.mjs`(13)。

## 多设备开发
- GitHub 私有仓库 `git@github.com:jt1024/XBE-WB.git`（main）。**Git 仅在用户明确提出提交 / 推送时执行**（含 add/commit/status）。**17:01 更新**：用户已把「发布前存档」预授权为固定动作，之后每次发布前按流程执行；17:08 用户给出明确指令后首次补交已完成（SSH 通道验证可用），以后按固定流程执行。跨设备靠本文件 + README + 每日日志交接。

## 技术债（11-11 13:25 审视，详见需求文档 §10）
- 核心判断：**规模假设失效**（283 条单机原型 → 7395 条 / 多设备 / 孩子每天用 / 外部凭证，底层仍是整包 JSON + 全量深拷贝 + 单 chunk）。
- **P0-1 代码单点（17:08 已消除）**：11-09 起未提交的改动已随 `b1adac9` 推送 GitHub 并打 tag `release-20261111-1641`，本机不再是唯一副本、可按 tag 回滚。
- **P0-3 回归基线（19:58 已修）**：`check-sign`/`check-ise`/`check-ai` 已补断言与非零退出；端口统一 5173（`scripts/_config.mjs`）；新增 `npm test` 汇总 runner + `smoke-unit` 纯函数单测。
- **P1 真 bug（阶段2 B1-B7 已随第十一次发布上线，commit `c141d98`）**：B1 单元挑战跳卡（SprintSession 改 `remaining[0]`）；B2 兑换透支（spendable 预留待审批 + 审批复核余额；**20:50 回归发现 `decide` 重写漏置 `r.status='approved'`（扣分执行了但状态留 pending），已补回**）；B3 听写归一化连字符当空格（`store.ts` normalizeAnswer）；B4 答错提前复习（wrong 不再恢复 dueAt）；B5 `ensureLog` 改计划追溯打断打卡（当天已开始/已完成则不动 tasks 结构，未开始按最新计划重建，最小修复未引 schema 版本）；B6 `speak()` 单例并发挂起（引入 `activeSpeak` 上下文，新朗读先取消上一个确保旧 Promise 必 settle）；B7 新增 `ErrorBoundary` 包裹根避免白屏。**仅剩 P1 安全（11-11 13:25 审视）：全局讯飞 APISecret / `ise_usage` 客户端自报 / DeepSeek Key 明文本机；手机验证码独立账号入口应下掉，根除需服务端代理**。
- **P1 安全**：全局讯飞 APISecret 登录用户可读、`ise_usage` 客户端自报、DeepSeek Key 明文本机；手机验证码独立账号入口应下掉。根除需服务端代理。
- **待拍板（17:01 收敛）**：按 P0→P1 开工？是否加后端代理？线上是否改用 dist 静态托管（现状线上疑似 dev server 部署，dist 从未上线）？**已拍板**：git 提交纳入每次发布固定动作（见「发布与域名」）。

## 沟通约定
- 先给结论再给依据，方案要可落地；欢迎指出前提假设有误、点出数据口径陷阱。
- **需求讨论自动更新需求文档**（含变更记录行）与每日日志，不等提醒。
