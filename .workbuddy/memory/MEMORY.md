# 英语自学屋 · 项目长期记忆

换设备先读 `docs/项目交接与换设备开发指南.md`（12-12 生成的完整交接资料，含换设备步骤 / 架构 / 同步红线 / 发布 SOP / 待办 / README 过时纠偏），本文件是精简速查；细节看 `README.md`、`docs/需求文档.md`（变更记录与 §10）、`CHANGELOG.md`、`.workbuddy/memory/` 日志。**线上版本以 CHANGELOG 最新条目 / 远端 tag 为准**。本文件 11-26 19:50 再次精简去重（此前超出注入上限）。

## 定位与技术
- 两个孩子（老大五年级 / 老二幼儿园大班）的家庭英语网站：家长后台录内容看报告，孩子端翻卡 / 听写 / SM-2 / 跟读评测 / 单元挑战 / 学分商店。
- Vite 5 + React 18 + TS；dev / preview / 冒烟统一 5173（`scripts/_config.mjs`）。数据默认 localStorage；登录 WorkBuddy 云账号后单行同步 `family_state`（RLS 按 owner_id）：整包 JSON + 2.5s 防抖上传，**写走 CAS、同步走行级合并**；无实时订阅、无服务端历史版本。
- **合并（§10.8）**：`syncMerge.ts` 学习域 12 键行级并集（logs/progress/ledger/dictations/follows/sprints/sprintRewards/sprintStarRewards/daysOff/badges/parentFollows/redemptions；本机为底、冲突保本机，`redemptions` 状态取云端）；内容域 kids/units/items/plans/products 按**业务键**三方 diff；`settings` 逐字段；仅 version/familyName/parentPin 整包裁决。**绝不用随机 `uid()` 做行键**；**kids 行指纹必须登记 `flashMode` / `abilityPenalty` / `streakEnabled`**，plans 登记 `manual`、products 登记 `validDays`，否则家长改档同步不到孩子设备。快照 `english-home-last-sync` 含 hashes + rows + version。
- **CAS**：云端 `version bigint` + `BEFORE UPDATE` 触发器自增；`casUpdate()` 用 `.eq('version',expected)`，0 行 → `smartSync()` 最多 3 次重拉合并；冲突广播 `sync-status: conflict`。
- **删除墓碑**：`AppState.tombstones` 记录删词条 / 清单元 / 删商品 / 删孩子的业务键，合并取并集过滤内容行 → 旧设备整包回传不复活已删数据；重新导入自动摘除。
- **11-11 事故（§10.6）**：学习数据 / 积分被云端旧包覆盖（本机哈希 == 快照被误判「只云端改」）。修复：登录 / 恢复走 `smartSync()`；`replaceState()` 仅在会丢本机独有学习记录时存 `english-home-learning-backup`（家长端一键恢复、按行去重）。`docs/backup-test.json` 是空测试备份、不可用。
- **账号**：家长邮箱验证码 / 邮箱密码两种登录 + 设改密码；必须始终用同一邮箱（手机验证码独立账号入口已下掉）；真多账号 SDK P3 暂缓。PIN 存 `localStorage['xb-role-unlocked-latest']`，切角色必重输，是 UX 锁不是认证边界（明文随整包上云）。
- 云表：`family_state`、`app_settings`（讯飞 ISE 凭证，管理员）、`ise_usage`、`learning_notes`。**笔记独立通道**：文本 localStorage + 逐行 upsert 按 updatedAt 合并，音频 IndexedDB 只在本机永不上传。讯飞 ISE 浏览器直连 WebSocket，ASR 用 Web Speech API；DeepSeek Key 存本机 `english-ai-config`，换设备要重填。

## 内容管理
- 教材双登记：`TEXTBOOK_DEFS`（`src/textbook.ts`）+ `docs/textbooks/index.md`；**单元名前缀是已导入数据主键，不可改**。九本：五上 227、一上 56（`swe-gz-g1a-en`，非教科版）、小芮大班 148、雅思六册 6964 / 72 单元。九本已全部导入账号；补词重跑 `gen-ielts.mjs` 会重排单元边界，须先做数据迁移。
- CSV 7 列，用「选择 CSV 文件」导入（**别复制粘贴**，半角引号被吞）；同单元同名忽略大小写更新不新增；「整册覆盖」只清 `source!=='parent'`，认不出教材拒绝覆盖。教材总览默认折叠，冒烟先点 `.tb-group-head`。双来源 `Item.source`，孩子端 `scopedItems()` 按教材过滤。
- **发音（`speech.tsx`）**：纯单词走有道 `dictvoice` MP3；词组 / 例句优先设备 TTS 整段连读，首次真实点读当能力探测（不做静态属性检测——手机 WebView 常 API 在、`onstart` 永不触发），结论存 `xb-tts-capability`（7 天），`xb-speak-mode` 可强制 tts/chain；真读不出才逐词 MP3 连播。有道对带空格文本全 500、百度有 Referer 防盗链；含空格词组 1623/6964 = 23.3%。

## 学习域与积分
- 单元挑战：同教材多 Unit、整单元过关、写 SM-2（保护未到期 `dueAt`）；每新 Unit 首次通关 +10（`sprintRewards` 幂等，`settings.sprintUnitCredit` 可配、缺省 10），不写 `logs` → 不算今日完成 / 不影响连续打卡。
- **翻卡方向**：家长在「家庭成员」按孩子设 `Kid.flashMode` 两档 `en2zh`（默认，不认汉字的幼儿）/ `random`（认识汉字，按 `item.id` 固定方向、防泄题按卡生效），随云同步；孩子端只读、无切换入口。旧本机键 `english-home-flash-mode:<kidId>` 作废。
- `?` 帮助入口在「今天要做的事」标题行、点开 `.howto-panel`、默认隐藏；**不能复用 `.task-hint` 类名 / 「收起」按钮**（`smoke-start.mjs` 靠它们定位）。
- **积分批次 0+1（§10.14）** 已随第十六次上线：`availableOf()` 统一余额、`decide()` 复用、听写全对 +3 并入 `completeTask` 回调 `(delta,dayTotal)`、孩子端完成轻提示、家长手动奖励、报告今日 / 近 7 天、打卡周期与单元学分可配（默认 7 / 10 不变）。
- **新积分体系（§10.16–§10.18，8 条全拍板）**：三额度 ⭐能力星 / `coin` 成就币 / `heart` 心意分，不可套利；取消积分排行榜改自比较 + 家庭共同目标；等级 8 级 0/20/50/100/200/350/550/800；三层定价 5–20 / 40–100 / 150–500；分 C1/C2/C3 三批各自回归 + 发布。
  - **C1 已随第十七次上线**：`LedgerEntry.kind?`（旧流水归 coin、余额不变）、`addCredits` 第 6 参、`creditBreakdown()`、`availableOf.spendable` 排除能力星（`total` 仍含）；常量 `ABILITY_LEVELS`/`abilityLevelOf`/`HEART_VALUES=[1,3,5,10,-5]`/`HEART_WEEKLY_CAP=30` 不放 Settings（避免扩大同步冲突面）。
  - **C2 / C3 于 11-26 本地完成，已随第十八次发布上线**。C2（§10.17）：`rewardReviewStar`（到期答对 +1 / 答错 −1 仅 `Kid.abilityPenalty=true` 的孩子、日封顶 −5）、`rewardFollowStar`（≥80 或自评 3 → +2）、单元满分 +5（独立幂等键 `sprintStarRewards` + `wrongItemIds`）；`DailyLog.achieved?` 任一任务即达成（旧回退 `allDone`）、`daysOff`（kidId|date）请假透明跳过、`streakEnabled=false` 不计连续、全勤 +3；家长手动奖励改面值下拉 + 自然周 +30 上限。同步：`LEARNING_KEYS` 加 `sprintStarRewards`/`daysOff`，kids 行指纹加 `abilityPenalty`/`streakEnabled`。
  - C3（§10.18）：新纯计算层 `src/creditsView.ts`（只读——周账本排除储蓄罐内部搬移、心意分占比 >50% 预警、按近 4 周产出反推建议价、11 种事实型徽章、能力星按单元、家庭目标进度）；孩子端 HUD（等级环 + 三本账 + 本周收支）、兑换按 `spendable` 判定（修 C1 遗留 `total` bug）、商店三层、成长页徽章墙 / 全家目标 / 星明细（**家庭内榜保留**，取消的是积分排行榜）；家长端三本账仪表盘、货架建议价 + 库存列、`Settings.familyGoal`（唯一新字段，settings 逐字段合并）。
  - 取舍：红线冲突按「允许负分 + 每日 −5 封顶」实现、不做单元下限；行指纹红线只适用内容域（学习域按 id 整键哈希）。**C2+C3 已随第十八次上线；C3 四项原延后功能已于 11-26 20:30 本地补做（见下），未提交未发布。**

## 发布与回归
- 线上 `https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO`（必须带 sharecode）；按本地目录关联应用（appId 见 `.workbuddy/applications.yaml`），发布只覆盖代码、词条靠账号云同步。**每次发布须用户明确说「发布」**；固定链＝**存档（commit + tag + push）→ CHANGELOG 追加 → `npm run build` → 临时 `site/` → 静态托管发布 → 线上校验**；只发布不存档说「只发布」。**发布后不 commit**（否则 HEAD 与线上 commit 比对暂失效，下次发布重建恢复）。
- **当前线上＝第十九次（11-26 20:34，`8cb51bd`，tag `release-20261126-2034`）**：八项拍板全部上线（词量双轨 + C3 四项延后 + 识字选择 + 朗读开关 + 亲子挑战）；`verified:true`，线上 JS 与本地构建逐字节一致。第十八次 `714d89b`（C2 + C3）；第十七次 `3e773fb`（响应式 + C1）；完整发布史见 CHANGELOG。
- **静态托管**：`language=static`，`startCmd` 写死 `python3 -m http.server 3000 --bind 0.0.0.0 --directory site` 并传 `port:3000`（平台 **`$PORT` 不展开**，否则 Python 退回 8000 超时 `SITES_START_FAILED`）；`retryable:false` 的失败禁止自行改参重试，须用户授权；云 SDK 绝对 endpoint + 网关分流 `/.cloud/*`。
- **线上校验**：浏览器会话比对 `window.__BUILD__.commit` 与本地 HEAD、`/src/*` 应 404、云网关探测用 `/.cloud/database/rest/family_state` 或 `/.cloud/llm/models` 应 401（`/.cloud/family_state` 不是真实路由、会 404）、无 pageerror / 4xx；`/assets/*.js` 须在带 sharecode 会话内用 `page.request.get`（裸 fetch 被网关 403），局部函数名被 minify 不能当特征串。`check-online` 首屏「英语自学屋」误判属断言缺陷。
- **回归**：`npm test`（`scripts/test-all.mjs` 自动扫描新增脚本）11-26 20:30 **37/37 全绿**（含 `smoke-c3.mjs` 21 项、`smoke-decisions.mjs` 24 项接线、`smoke-unit` C2/C3 + 词量/撤销/徽章/亲子断言）；`tsc -b` 通过，build 425.28 kB。`check-sign`/`check-ise`/`check-ai`/`list-models` 需真实凭证或云会话，已排除汇总。
- **响应式（§10.15）**：`.shell-parent` 1120/1340px、`.shell-kid` 恒 720px、`.shell-select` 860px；断点 ≤900（2 列）/≤640（手机紧凑）/≤430（单列）/≥1100（报告并排）。10 处表格统一包 `src/TableWrap.tsx`；⚠️ 禁用 `table{display:block;overflow-x:auto}`（thead/tbody 分裂、列宽错位）。`smoke-responsive.mjs` 16 项锁定。

## 多设备 / 技术债 / 待办
- GitHub 私有库 `git@github.com:jt1024/XBE-WB.git`（main）。**Git 仅在用户明确提出提交 / 推送时执行**（含 add/commit/status）；「发布前存档」为预授权固定动作。
- 核心债：**规模假设失效**（283 条单机原型 → 7395 条 / 多设备 / 每天用 / 外部凭证，底层仍是整包 JSON + 全量深拷贝 + 单 chunk）。已关闭：P0-1 代码单点、P0-3 回归基线、真 bug B1–B7、删除墓碑、手机验证码入口、dist 静态托管、git 纳入发布链。
- **剩余 P1 安全**：全局讯飞 `APISecret` 登录用户可读、`ise_usage` 客户端自报、DeepSeek Key 明文；根除需服务端代理（阶段 5，有后端成本）。云端历史版本已明确不做。
- **11-26 20:07 八项拍板已实现并随第十九次上线（§10.19）**：①词量双轨——保留 `Plan`、派生 `dailyTarget` + `STAGE_TARGETS`（幼儿园 3/3/0/2、小学低 4/4/0/3、小学高 5/5/2/3、雅思 8/8/4/4、legacy 5/5/0/3），`Plan.manual` 锁定家长覆盖，复习积压按 目标+max(2,40%) 缓冲、封顶 3 倍；②C3 四项延后全做——即时层申请即到账（当场扣分扣库存）、`Product.validDays` + `Redemption.expiresAt` 到期失效、心意分 24h 撤销写带 `reversalOf` 的负向新流水（原笔保留）、习惯徽章孩子自评→家长确认且挑战徽章可重置（`AppState.badges` 行键 `kidId|code`）；③初始化按孩子问「认汉字吗」定 `flashMode`，全局默认仍 en2zh；④家长「家庭设置」加朗读方式三档（本机 `xb-speak-mode`，孩子端无入口）；⑤亲子同词挑战 `AppState.parentFollows` + `parentChallengeRows`，只并排对比、不进家庭榜 / 不发学分；⑥超纲词轻共享默认不启用但保留口子；⑦小程序 / OCR / 自由对话留待以后；⑧语音笔记升级需求已删除。
- **未开工**：SprintSession 翻面是否统一简化；笔记云同步登录态真实往返未实测（需邮箱 OTP 会话）。P2/P3：内容类型扩展、错词复活赛、成长时间线、AI 学习分析 / 手抄报（超纲词轻共享默认不启用、小程序类留待以后，不算在办）。积分体系上线后 4 周观察指标（主动学习率 / 能力星占比 ≥40% / 奖励到手即弃率 / 家长绕规则频率）尚未开始计。
- 沟通：先结论后依据，方案可落地，欢迎指出前提假设有误与数据口径陷阱；需求讨论自动更新需求文档变更记录与每日日志。
