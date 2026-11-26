# 英语自学屋 · 项目长期记忆

换设备先读本文件；细节与逐轮历史看 `README.md`、`docs/需求文档.md`（变更记录）、`CHANGELOG.md`、`.workbuddy/memory/` 每日日志。**线上版本以 CHANGELOG 最新条目 / 远端 tag 为准**。本文件 11-14 19:40 做过一次精简去重（此前超出注入上限被截断）。

## 定位
两个孩子（老大五年级 / 老二幼儿园大班）的家庭英语学习网站：家长后台录内容看报告，孩子端翻卡 / 听写 / SM-2 / 跟读评测 / 单元挑战 / 学分商店。

## 技术与数据
- Vite 5 + React 18 + TS；dev / preview 与冒烟统一 5173（`scripts/_config.mjs` 的 `BASE_URL`）。
- 数据默认 localStorage，登录 WorkBuddy 云账号后单行同步到 `family_state`（RLS 按 owner_id）：整包 JSON + 2.5s 防抖上传，**写入走 CAS、同步走行级合并**；无实时订阅、无服务端历史版本。
- **合并（§10.8）**：`syncMerge.ts` 学习域 8 键行级并集（本机为底、冲突保本机，`redemptions` 状态取云端）；内容域 kids/units/items/plans/products 按**业务键**三方 diff（单方改取改的、单方删不复活、双方改取云端内容但保本机 id、双方新增都留）；`settings` 逐字段合并；仅 version/familyName/parentPin 三标量整包裁决。**绝不用随机 `uid()` 做行键**。`normalizedRow()` 剔除 id/createdAt、unitId 换单元名；**kids 行指纹必须登记 `flashMode`**，否则家长改档同步不到孩子设备。快照 `english-home-last-sync` 含 hashes + rows + version。
- **CAS**：云端 `family_state.version bigint` + `BEFORE UPDATE` 触发器自增；`casUpdate()` = `.update().eq('version',expected).select()`，0 行 → `smartSync()` 最多 3 次重拉合并重试；`schedulePush()` 冲突广播 `sync-status: conflict`。
- **删除墓碑（第十二次上线）**：`AppState.tombstones` 业务键集合，删词条 / 清空单元 / 删商品 / 删孩子登记，合并取双方并集并过滤内容行 → 旧设备整包回传不复活已删内容；重新导入自动摘除。
- **11-11 事故（§10.6）**：孩子同步后学习数据 / 积分被云端旧包覆盖（本机哈希 == 快照被判「只云端改」→ `ledger` 被换、`balanceOf()` 归零却显示「已同步 ✓」）。修复：登录 / 恢复改 `smartSync()`；`replaceState()` 仅在会丢本机独有学习记录时存 `english-home-learning-backup`（家长后台一键恢复，按行去重不重复计分）。抢救靠未刷新标签页「数据备份 → 导出 JSON」；`docs/backup-test.json` 是空测试备份不可用。
- **账号**：家长登录**两方式**（邮箱验证码 / 邮箱密码）+ 设改密码；首次设密走 `resetPasswordForEmail` + `challenge.updateUser`，标记 `english-cloud-has-password`；会话失效自动切邮箱密码 tab。**手机验证码独立账号入口已于第十二次下掉**（它是独立账号、看不到邮箱数据）；⚠️ 沿用数据必须始终用同一邮箱。真多账号 SDK 做不到，P3 暂缓。
- **角色 PIN**：`localStorage['xb-role-unlocked-latest'] = {role,id?,sig}`，进任一角色即覆盖 → 家长 ↔ 孩子互切必重输 PIN；同角色刷新 / 重开免输；改 PIN 后签名失效。PIN 是 UX 锁不是认证边界（明文随整包上云）。
- 云端表：`family_state`、`app_settings`（讯飞 ISE 凭证，仅管理员）、`ise_usage`、`learning_notes`。**笔记独立通道**（`notes.ts`）：文本 localStorage + 云端逐行 upsert 按 updatedAt 合并，音频 IndexedDB 只在本机永不上传。讯飞 ISE 浏览器直连 WebSocket（凭证下发到浏览器）；ASR 用 Web Speech API；DeepSeek Key 存本机 `english-ai-config`，换设备要重填。

## 内容管理
- 教材双登记：`TEXTBOOK_DEFS`（`src/textbook.ts`）+ `docs/textbooks/index.md`，**单元名前缀是已导入数据主键，两处必须一致**；未登记前缀落「自定义单元」。
- 九本：五上 `jkj-gz-g5a-en`(227)、一上 `swe-gz-g1a-en`（英语口语 SUCCESS WITH ENGLISH，**非教科版**，56）、小芮大班 `home-gz-k3a-en`(148，前缀 `小芮大班 · `)；雅思 6.5 六册 `ielts-*-en`（每册 12 Unit，共 72 单元 / **6964 条**，前缀 `雅思N · `）。`scripts/gen-ielts.mjs` 按字母序拆单元。**九本已全部导入账号（11-11 用户确认）**，前缀自此不可改；补词重跑 `gen-ielts.mjs` 会重排单元边界与已导入主键冲突，须先做数据迁移。
- CSV：`docs/textbooks/<id>.csv`，7 列；用「选择 CSV 文件」导入（**别复制粘贴**，半角引号被吞）；同单元同名忽略大小写更新不新增；英文小写、例句句首大写。「整册覆盖」只清 `source!=='parent'`，认不出教材拒绝覆盖。教材总览默认折叠，冒烟须先点 `.tb-group-head`。双来源 `Item.source`，孩子端 `scopedItems()` 按教材过滤。
- **发音**：`speech.tsx` 的 `speak()` 纯单词走有道 `dictvoice` MP3；词组 / 例句优先系统 TTS 整段连读，真发不出声才回落逐词 MP3 连播。**不做静态属性检测**（手机 WebView 常「API 在、speak 成功、onstart 永不触发」），改第一次真实点读当探测，结论存 `xb-tts-capability`（7 天）、`xb-speak-mode` 可强制 tts/chain。有道对带空格文本全 500、百度有 Referer 防盗链 → 整段只能靠设备 TTS；词组占 1623/6964 = 23.3%。

## 学习域口径
- 单元挑战：同教材多选 Unit、整单元过关、写 SM-2（保护未到期 `dueAt`）；每 Unit 首次通关默认 +10 学分（`sprintRewards` 幂等，**11-19 起可配 `settings.sprintUnitCredit`、缺省 10**，对应 `sprintUnitCreditOf(s)`），不写 `logs` → 不算今日完成 / 不影响连续打卡。
- **积分体系（11-19 批次 0+1 已实现，11-20 随第十六次发布上线，§10.14）**：`availableOf(s,kidId,excludeId?)` 统一余额口径（balanceOf 与家长 decide 都复用，decide 走 addCredits）；`completeTask` 回调改 `(delta, dayTotal)`（旧值只回传当天累计会显示错数），听写全对 +3 并入同一提示；孩子端完成弹紫色 `.earn-toast`「+N 学分 · 今日共 X」4 秒消失；家长学分商店底部加「手动奖励/扣分」（选孩子/±50/必填理由/二次确认/reason 前缀「家长奖励：」，放末尾避免打乱 `smoke.mjs` 的 input nth 索引，商品字段已补 aria-label 改语义定位）；报告加「今日 +X · 近7天 +Y」（读 `log.creditsEarned` 任务口径，不含单元挑战与手动奖励）；`settings.streakDays`/`sprintUnitCredit` 可配（默认 7/10，0/负/缺省回落），**默认值一个没改**故 6 个硬编码分值冒烟不用动。新增 `smoke-credit.mjs`。新增 Settings 字段的同步边界：旧快照无字段指纹退化「以云端为准」，两设备都改不同值弹「积分规则」冲突。**批次 2 分龄 / 批次 3 规则重构仍未拍板**。
- **翻卡方向（11-14 已上线，§10.12）**：家长在「家庭设置 → 家庭成员」按孩子设两档 `Kid.flashMode`（进 AppState、随云同步）：`en2zh`（默认，只出英文正面、翻面看中文，适合不认汉字的幼儿）/ `random`（英→中、中→英按卡混合，适合认识汉字）。**孩子端只读受控、无任何切换入口**，只显示「… · 家长设置」chip；独立「中→英」档取消（仍是随机档的一半）。随机档按 `item.id` 固定逐卡方向（`randomDirections()` 两张一组交替 + `useMemo`），`cardDir` 驱动正面语言 / tip / 听原音防泄题，正面有 `.dir-chip`；`SprintSession` 仍单向。**旧本机键 `english-home-flash-mode:<kidId>` 作废，家长需重新设一次**。翻卡只留「听原音」、导航「下一个 →」、例句带「例句：」；点「开始」不弹窗，已完成任务不可重练。
- **24 已上线**：常驻「怎么学」卡片删除，? 按钮在「今天要做的事」标题行，点开 `.howto-panel`；默认隐藏、不自动展开。**面板不能复用 `.task-hint` 类名 / 「收起」按钮**（`smoke-start.mjs` 靠它们计数与唯一定位）。
- **待办（§9 21–24）**：24 / 23 已上线；①积分体系批次 0+1 已上线（见上），批次 2 分龄 / 批次 3 规则重构仍待拍板；②学习 / 复习 / 跟读词量改「教材科学配置 + 人工配置」结合遗忘曲线仍未开工（建议见 §10.10）。23 分龄问题由用户拍板「家长手动设两档」解决，**不再给 `Kid` 加年级字段 / 自动降权**；剩余可选项：`random` 是否改默认。P2/P3：内容类型扩展、错词复活赛、成长时间线、AI 学习分析、AI 手抄报、超纲词轻共享（对外共享需单独确认）。

## 发布与域名
- 线上 `https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO`（必须带 sharecode）；按本地目录关联应用（appId 见 `.workbuddy/applications.yaml`），覆盖代码但地址不变，**词条数据靠账号云同步**。**每次发布必须用户明确说「发布」**；固定链＝**发布前存档（commit + tag + push）→ CHANGELOG 追加 → `npm run build` → 临时 `site/` → 静态托管发布 → 线上校验**；只发布不存档说「只发布」。
- **当前线上＝第十六次发布（11-20 08:56，commit `e3abc4f`，tag `release-20261120-0856`）**：上线积分体系批次 0+1（`availableOf` 统一余额口径 + `decide()` 复用、`completeTask` 回调改 `(delta, dayTotal)` 修显示错数、孩子端完成弹「+N 学分 · 今日共 X」轻提示、家长手动奖励/扣分、报告今日与近 7 天学分、打卡周期与单元学分可配且默认值仍 7/10）。`verified:true`、链接不变、线上 11 项功能特征串全命中。
- 发布史（较早略）：11-06 第五次 `d5a0937` → 11-11 第十次 `b1adac9` / 第十一次 `c141d98`（阶段 1 回归基线 A1-A5 + 阶段 2 B1-B7）→ 11-12 第十二次 `587e0f6`（A/B/C）→ 11-13 第十三次 `6a29c2f` → 11-14 第十四次 `7f0d259`（阶段 4 第一批功能，tag `release-20261114-1929` 是功能回滚点）→ 第十五次 `f0cc40b` → **第十六次 `e3abc4f`**。详细以 CHANGELOG 为准。
- **静态托管**：`language=static`，`startCmd` 必须写死端口 `python3 -m http.server 3000 --bind 0.0.0.0 --directory site` 并同步传 `port:3000` —— 平台 **`$PORT` 不会展开**（否则 Python 退回 8000，探测 3000 超时 `SITES_START_FAILED`）；`retryable:false` 的失败禁止自行改参重试，须用户明确授权；失败会重启沙箱，链接可能临时打不开。云 SDK 用绝对 endpoint + 网关层分流 `/.cloud/*`，静态托管不影响登录 / 同步。
- **线上校验**：走浏览器会话比对 `window.__BUILD__.commit` 与本地 HEAD、`/src/*` 应 404、`/.cloud/*` 应 401、无 pageerror/4xx；线上 JS 特征串可证明功能确实上线。**裸 `fetch` 取 `/assets/*.js` 会被网关 403**，须在带 sharecode 的会话内用 `page.request.get`；局部函数名被 minify 改掉，不能当特征串。⚠️ `check-online` 首屏「英语自学屋」误判（无头空 localStorage 落初始化屏）属断言缺陷。**发布后不 commit**：否则 HEAD 前进而线上 commit 仍是发布时的，比对暂时失效（口径差异非回归，11-14 19:35→19:37 就走过一轮），下次发布重新 build 即恢复。
- **回归**：`npm test`（`scripts/test-all.mjs`）自动拉起 vite、汇总 34 个本地冒烟 / 自检；11-20 09:40 34/34 全绿（`smoke-flashmode` 69 项、`smoke-contentmerge` 39 项、`smoke-help` 24 项、`smoke-unit` 约 37 项纯函数、`smoke-credit` 13 项接线冒烟、新增 `smoke-responsive` 16 项响应式断言）；`tsc -b` 通过，build 393.89 kB。`check-sign` / `check-ise` / `check-ai` / `list-models` 需真实凭证或云会话，已排除出汇总。

## 响应式（11-20 改造，§10.15）
- **容器分角色**（`src/App.tsx` 的 `.shell`）：`.shell-parent` 宽屏 1120px（≥1100）/ 1340px（≥1500）；`.shell-kid` **始终 720px**（翻卡听写是专注学习，宽屏拉宽反而不好）；`.shell-select` 860px。原先 `#root` 固定 760px 是「宽屏两侧全空」的根因。
- **断点**：≤900px 栅格降 2 列 + 表格滚动；≤640px 手机紧凑（body 15→14px、卡片 padding 18→14、任务卡/topbar 允许换行）；≤430px `.grid2` 降单列；≥1100px 报告页 `.report-grid` 多孩子并排（纯 CSS grid，未改组件结构）。
- **表格**：10 处表格统一包 `src/TableWrap.tsx`（`<TableWrap wide>` = 窄屏保持 560–620px 可读列宽并左右滑动）。⚠️ **不要用 `table{display:block;overflow-x:auto}`** —— thead/tbody 会生成两个独立匿名 table 导致列宽错位、列被压成竖排，必须用真实滚动容器包 `<table>`。
- `smoke-responsive.mjs` 16 项断言锁死：手机逐页无横向溢出、词条单元格宽度 ≥90px、平板栅格 2 列、宽屏家长容器 ≥1200px、宽屏孩子容器 ≤760px。

## 多设备开发
- GitHub 私有仓库 `git@github.com:jt1024/XBE-WB.git`（main）。**Git 仅在用户明确提出提交 / 推送时执行**（含 add/commit/status）；17:01 起「发布前存档」预授权为固定动作。跨设备靠本文件 + README + CHANGELOG + 每日日志交接。

## 技术债（详见需求文档 §10）
- 核心判断：**规模假设失效**（283 条单机原型 → 7395 条 / 多设备 / 孩子每天用 / 外部凭证，底层仍是整包 JSON + 全量深拷贝 + 单 chunk）。
- **已关闭**：P0-1 代码单点（已推 GitHub 可按 tag 回滚）、P0-3 回归基线、P1 真 bug B1–B7、删除墓碑、手机验证码独立入口、dist 静态托管、git 纳入发布固定动作。
- **剩余 P1 安全**：全局讯飞 `APISecret` 登录用户可读、`ise_usage` 客户端自报、DeepSeek Key 明文本机；根除需服务端代理（阶段 5，有后端成本）。
- **未拍板**：21 积分优化目标与层级、22「按学段默认表 vs 逐册建模 / 是否按教材分计划」、讯飞 / DeepSeek 服务端代理、云端历史版本（已明确不做服务端回滚）。
- 22 的坑：`dueAt` 只排序不定量、`pickReviewItems` 未到期补齐会重置 `dueAt`、`Plan` 加 `textbookId` 会让两台设备各存一套计划、`TextbookDef` 无词条数元数据；建议保留 `Plan` 不动，新增派生 `dailyTarget` + 学段默认表。任何新增字段都必须登记 `syncMerge` 行指纹。

## 沟通约定
- 先给结论再给依据，方案要可落地；欢迎指出前提假设有误、点出数据口径陷阱。
- **需求讨论自动更新需求文档**（含变更记录行）与每日日志，不等提醒。
