# 发布记录（CHANGELOG）

每次发布前在顶部追加一条。线上地址固定：`https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO`。  
发布前固定动作见 README「发布前固定动作」：git 存档 + tag + 本文件追加 + build + 托管发布 + 线上校验。

## 2026-11-11 16:41 · 第十次发布（release-20261111-1641）

- 账号：首次设密码（邮箱验证码 / 邮箱密码 / 手机短信）；家长↔孩子统一 PIN 锁定
- 发音：整段 TTS 优先 + 真发声探测 + 静默才逐词 MP3 回落
- 同步：学习域行级并集；内容域业务键三方逐行合并；云端 version + CAS + 冲突重试
- 事故修复：同步覆盖本机学习/积分 → 改 smartSync + 覆盖前学习备份 + 一键恢复
- 校验：第十次发布后线上已为新客户端，走 CAS 与行级合并

## 2026-11-11 20:53 · 第十一次发布（release-20261111-2053）

- 阶段1 回归基线：统一 BASE_URL 默认 5173 + 抽 `scripts/_config.mjs` 共享配置（修复 23 个脚本端口分裂）；
  三个自检脚本（sign/ise/ai）补断言与非零退出；新增 `npm test` 汇总 runner（自动起 vite、跑 27 个本地套件、汇总退出码）；
  新增 `smoke-unit.mjs` 纯函数单测；构建注入 commit/buildTime 清单（`window.__BUILD__`）；线上校验改用构建清单比对；
  `check-online-backup.mjs` 破坏性 `localStorage.clear()` 加 `ONLINE_RESET=1` 守卫
- 阶段2 P1 真 bug（B1–B4）：单元挑战跳卡修复（SprintSession 改 `remaining[0]`）；兑换统一 `spendable` 并审批复核余额（待审批占用可用额、不足自动拒绝并记 `note`）；
  听写归一化保留连字符/破折号（`ice-cream`≡`ice cream`）；答错词次日进复习（`recordSprintExposure` 仅非答错非到期才恢复原 `dueAt`）
- 阶段2 P1 真 bug（B5–B7）：`ensureLog` 改计划追溯打断打卡（当天已开始/已完成则不动 tasks 结构）；
  `speak()` 单例并发挂起修复（引入 `activeSpeak` 上下文，新朗读先取消上一个确保旧 Promise 必 settle）；
  新增 `ErrorBoundary` 包裹根，避免单组件异常整页白屏
- 回归中暴露并修复：B2 审批逻辑漏置 `status='approved'`（余额复核通过却不置状态，导致待审批态）；`test-all.mjs` 误从 `node:path` 导入 `fileURLToPath`（属 `node:url`）
- 本地浏览器套件回归 27/27 全绿（含主流程 `smoke.mjs` 兑换审批）；`tsc -b` 与 `npm run build` 通过

## 2026-11-12 上午上线 · 第十二次发布（commit / tag 11-11 23:55，release-20261111-2355）

- **A 删除墓碑（第 ④ 层根除）**：`AppState.tombstones` 业务键集合，删除词条 / 清空单元 / 删商品 / 删孩子自动登记；
  合并时取双方并集并按墓碑过滤内容行——旧设备回传「删除前整包」不再复活已删内容（此前唯一不可逆生产风险）；
  重新导入 / 重加同一词条自动摘除墓碑，整册覆盖与家长重加不受阻；新增 `smoke-tombstone.mjs` 18 项回归
- **B 下掉手机验证码独立登录入口**：手机验证码是与邮箱互相隔离的独立账号（看不到邮箱账号数据），入口已移除，
  登录仅保留「邮箱验证码 / 邮箱密码」两种；`smoke-account` / `smoke-sync` 断言同步更新
- **C 线上改用 dist 静态托管**：发布链改为本地 `npm run build`（git 可用 → `__COMMIT__` 正确注入）→ 托管 dist 静态产物，
  根治线上 `window.__BUILD__.commit` 显示 `unknown`、`check-online` 无法确定性校验的问题
- `test-all.mjs` 将 `list-models.mjs` 移入 EXCLUDE（需真实云登录会话才有 `/.cloud/llm/models` 响应，与 check-online 同类）
- 本地回归 31/31 全绿（新增 smoke-tombstone；smoke-syncmerge 补 tombstones 字段写回条件后 13 项全过）；`tsc -b` 通过
- 发布方式改为 dist 静态托管：本地 `npm run build` 产物复制到 `site/`，沙箱用 `python3 -m http.server --directory site` 服务；`window.__BUILD__.commit` = `587e0f6`，线上可确定性比对
- **发布状态（11-12 上午，已上线）**：`verified:true`，链接不变（sharecode `3ON7DDCKUO`）。浏览器会话校验：HTTP 200 / 标题「英语自学屋」/ `window.__BUILD__.commit` 与本地 HEAD 一致 / 无 pageerror 与 4xx；`/src/kid/speech.tsx` 返回 404 证明线上已不是 dev server；`/.cloud/llm/models` 由网关返回 401 JSON（非静态 404）证明云通道分流仍在。**插曲**：首次发布 `SITES_START_FAILED`（`startCmd` 里 `$PORT` 未展开 → Python 退回默认 8000，平台探测 3000 超时），失败重启了原沙箱致链接临时不可用；用户明确授权后把端口写死 3000 重发恢复。**遗留已于 11-13 08:38 关闭**：用户明确指令「提交github」后权限放行，`git push origin main --tags` 成功，远端 main = `587e0f6`、远端已有 tag `release-20261111-2355`（此前因读 `~/.ssh/` 密钥被权限规则拒绝）。

## 2026-11-13 08:38 · 第十三次发布（release-20261113-0838）

- **性质**：补推送 + 文档归档 + 按固定链重新部署，**业务代码零改动**（与第十二次 `587e0f6` 同一份源码）。
- 归档内容：第十二次发布状态从「未上线」更正为「已上线」并关闭 git 遗留；需求文档 §10.9 与变更记录同步；README 新增「静态托管发布要点」（端口写死 3000、`site/` 临时目录、`$PORT` 不展开、失败会重启沙箱）；项目 MEMORY.md 与 11-12 / 11-13 每日日志入仓。
- 发布方式沿用静态托管：`npm run build` → 复制 dist 到临时 `site/` → `python3 -m http.server 3000 --bind 0.0.0.0 --directory site`（`language=static`、`port=3000`、复用 appId）。因 HEAD 变化重新构建，让 `window.__BUILD__.commit` 与本次提交一致。
- 线上校验结果在本条发布完成后以会话为准；**发布后不再 commit**，避免本地 HEAD 变化使线上构建清单失去确定性比对能力。

## 2026-11-14 19:29 · 第十四次发布（release-20261114-1929）

- **阶段 4 第一批上线**：§9 第 24 项「怎么学」改为标题行圆形 `?` 按钮、默认隐藏点开才展开（新增 `.howto-panel`，不复用 `.task-hint` / 不放「收起」按钮，避开 `smoke-start.mjs` 定位契约）；说明文案写明三档方向与中→英正面不播原音的原因。新增 `smoke-help.mjs` 24 项。
- **§9 第 23 项最终形态（用户 11-14 15:20 拍板改版）**：翻卡方向从「孩子端会话内切换」改为**家长按孩子设两档**、孩子端只读受控。家长「家庭设置 → 家庭成员」新增「翻卡方向」列：`en2zh`（默认，只出英文正面、翻面看中文，适合不认汉字的幼儿）/ `random`（英→中、中→英按卡混合，适合认识汉字）。独立「中→英」档取消，仍作为随机档的一半存在；随机档按 `item.id` 固定逐卡方向，`cardDir` 驱动正面语言 / tip / 听原音防泄题（中文正面不播原音），正面有 `.dir-chip`；`SprintSession` 仍单向。
- **数据模型**：方向偏好从本机 `localStorage['english-home-flash-mode:<kidId>']` 迁到 `Kid.flashMode`（进 AppState、随云同步，换设备生效）；`syncMerge.ts` 的 kids 行指纹登记该字段，否则家长改档被云同步判「无变化」。旧数据无字段按 `en2zh`，**无需迁移**；**旧本机键作废，家长需重新设一次**。
- **回归**：`smoke-flashmode.mjs` 重写为 69 项（家长设置驱动 / 按孩子隔离 / 孩子端零切换入口 / 随机档逐卡防泄题 / 改档刷新生效）；`smoke-contentmerge.mjs` 33 → 39 项（kids 行指纹与三方合并）；`smoke-help.mjs` 24 项。`npm test` **32/32 全绿**、`tsc -b` 通过、`npm run build` 390.89 kB；浏览器目视验收家长表格 5 列无溢出、孩子端两档只读标签清晰。回归重绘的 `docs/shot-*.png` 随本次一并归档。
- **发布方式**：沿用静态托管（`npm run build` → 复制 dist 到临时 `site/` → `python3 -m http.server 3000 --bind 0.0.0.0 --directory site`，复用 appId、链接不变）；因 HEAD 变化重新构建，`window.__BUILD__.commit` 与本次提交一致。
- **发布后不再 commit**：校验结果与每日日志留到下次发布前归档，避免本地 HEAD 变化使线上构建清单失去确定性比对能力。

## 2026-11-14 19:37 · 第十五次发布（release-20261114-1937）

- **性质**：按固定链重新部署，**业务代码零改动**（与第十四次 `7f0d259` 同一份源码）。触发原因：19:35 用户「提交github」补交了发布后归档，本地/远端 HEAD 前进到 `bf1f08c`，而线上 `window.__BUILD__.commit` 仍是发布时的 `7f0d259`，`check-online.mjs` 的 HEAD 确定性比对失效（口径差异，非回归）。
- 本轮动作：CHANGELOG 追加本条 + 需求文档变更记录 19:37 行 → commit + tag `release-20261114-1937` + 推送 → 按新 HEAD 重新 `npm run build` → dist 静态托管发布（端口写死 3000、复用 appId、链接不变）→ 线上校验 `window.__BUILD__.commit` 与当前 HEAD 一致。
- **不改变**：线上功能、词条数据、分享链接、云同步行为；第十四次 tag `release-20261114-1929` 仍指 `7f0d259`，作为阶段 4 第一批功能发布的回滚点保留。
- **发布后不再 commit**，避免再次出现 HEAD 与线上构建清单不一致。

## 2026-11-20 08:56 · 第十六次发布（release-20261120-0856）

- **性质**：§9 第 21 项「积分体系优化」的**批次 0 + 批次 1** 上线（详见需求文档 §10.14）。批次 2（分龄）/ 批次 3（按正确率给分、每日上限等规则重构）**未动**。
- **批次 0 · 修口径 + 补网**：
  - `store.ts` 新增 `availableOf(s, kidId, excludeRedemptionId?)` 统一余额口径（`total - saved - 待审批兑换`，pending 可排除本笔、函数内不钳位）；`balanceOf.spendable = Math.max(0, availableOf(...))`。
  - `ParentApp.decide()` 原先重实现了一遍 balanceOf（无 `Math.max` 钳位、直接 `ledger.push` 不走 `addCredits`，与 store 有口径漂移风险）→ 改为复用 `availableOf(d, r.kidId, r.id)` 复核余额、通过后走 `addCredits` 扣分。
  - `completeTask` 的 `creditsEarnedHint` 回调签名从 `(n: number)` 改为 `(delta: number, dayTotal: number)`：旧版只回传 `log.creditsEarned`（**当天累计**），直接拿它弹「+N 学分」会把累计当本次增量显示错；现在回传本次增量与当天累计两个数。听写全对那笔 +3 仍在 `completeTask` 之外单独发，但已合并进同一条提示。
- **批次 1 · 激励闭环**（零数据模型改动，只加两个可选 Settings 字段）：
  - 孩子端完成任务弹紫色轻提示 `.earn-toast`「⭐ +N 学分 · 今日共 X 分」（顶部居中固定层、4 秒自动消失、**不弹 dialog**，不干扰冒烟对弹窗的断言）；翻卡/复习、跟读、听写三处完成点全部接入；听写全对 +3 合并进同一条 delta，不漏报也不弹两次。
  - 家长「学分商店」底部新增「手动奖励 / 扣分」卡片：选孩子 / 分值 ±50（0 与超限拦截）/ **必填理由** / `window.confirm` 二次确认 / `reason` 前缀「家长奖励：」。卡片放在**页面末尾**（避免新增 input 打乱 `smoke.mjs` 用 `locator('input').nth(4/5)` 定位商品字段的索引），同时给商品名称、所需学分、奖励分值补 `aria-label`，把 `smoke.mjs` 改为语义定位。
  - 学习报告 `KidReport` 标题行加 chip「今日 +X · 近7天 +Y 分」；`reportFor` 新增 `creditsToday` / `credits7`，读已有 `log.creditsEarned`。**口径边界**：这是「任务获得」，不含单元挑战 +10（不写 log）与家长手动奖励（写 ledger 不写 log）。
  - `Settings` 新增可选字段 `streakDays` / `sprintUnitCredit`（默认 7 / 10，0 / 负数 / 缺省回落默认），派生 `streakDaysOf(s)` / `sprintUnitCreditOf(s)`；`completeTask` 的 `streak % 7`、`awardSprintCredits` 的固定 10、孩子端单元挑战全部展示文案同步改走派生值。**默认值一个没改**，故 6 个硬编码分值的既有冒烟脚本无需调整。
- **已知同步边界**：新增 `Settings` 字段会被 `syncMerge` 字段级指纹自动覆盖，但旧快照无该字段指纹时退化为「以云端为准」；两台设备都改且值不同会弹「积分规则」冲突提示。因字段可选且有默认值兜底，影响可控。
- **回归**：`smoke-unit.mjs` 扩断言约 20 项（availableOf 排除本笔 / 钳位一致、completeTask 幂等与 delta-dayTotal 自洽、可配字段回落与生效、awardSprintCredits 用可配学分且幂等）；新增 `smoke-credit.mjs` 浏览器接线冒烟 13 项（手动奖励写入 ledger / 理由必填拦截 / 可配字段 UI / 报告今日学分 / 孩子端轻提示文案）。`npm test` **33/33 全绿**、`tsc -b` 通过、`npm run build` 393.52 kB；学分商店 6 规则字段 + 底部奖励卡片、孩子端轻提示均截图目视验收通过。回归重绘的 9 张 `docs/shot-*.png` 随本次一并归档。
- **发布方式**：沿用静态托管（`npm run build` → 复制 dist 到临时 `site/` → `python3 -m http.server 3000 --bind 0.0.0.0 --directory site`，`language=static`、`port:3000`、复用 appId、链接不变）；因 HEAD 变化重新构建，`window.__BUILD__.commit` 与本次提交一致。
- **发布后不再 commit**，避免再次出现 HEAD 与线上构建清单不一致。

## 2026-11-26 14:40 · 第十七次发布（release-20261126-1440）

- **性质**：两批改动一并上线——① 用户 11-20 指令的**响应式适配**（直接改代码，此前本地完成未发布）；② 积分体系重新设计的 **C1 结构层**（用户 11-26 对方案 8 条全部拍板，按第 7 条分 C1/C2/C3 三批、每批单独回归 + 发布）。C2 规则层 / C3 呈现层**未动**。
- **响应式适配**（详见需求文档 §10.15）：根因是 `#root` 写死 `max-width:760px`，1920px 屏两侧各空 580px。改为按角色分容器：`.shell-parent` 宽屏 1120px（≥1100）/ 1340px（≥1500），`.shell-kid` 始终 720px（翻卡专注学习不拉宽），`.shell-select` 860px。断点：≤900px 栅格降 2 列 + 表格滚动、≤640px 手机紧凑、≤430px `.grid2` 单列、≥1100px 报告页多孩子并排（`.report-grid` 纯 CSS）。10 处表格统一包 `src/TableWrap.tsx` 真实滚动容器（`<table>` 不能只靠 `display:block`，会把列压成竖排）。新增 `smoke-responsive.mjs` 16 项断言（375/768/1280/1920 四档无横向溢出、单元格宽度、容器宽度、报告并排）。
- **C1 结构层**（详见 `docs/积分体系设计方案.md` 与需求文档 §10.16）：`LedgerEntry` 加可选 `kind: 'ability'|'coin'|'heart'`，旧流水无字段一律归 `coin` → **历史余额与口径一分不变**；`addCredits` 加第 6 个可选参数 `kind`（默认 coin，现有发分点零改动）；新增 `creditBreakdown()` 三本账拆分、`kindOf()` 兼容助手；`availableOf`/`balanceOf.spendable` **排除能力星**（能力星不可消费），`balanceOf.total` 仍含全部三类供 HUD；家长手动奖励显式归 `heart`（仍可花，余额不变）；导出 `ABILITY_LEVELS`（8 级 0/20/50/100/200/350/550/800）、`abilityLevelOf()`、`HEART_VALUES=[1,3,5,10,-5]`、`HEART_WEEKLY_CAP=30`。等级表与面值枚举用模块常量**不放 Settings**，避免扩大 syncMerge 字段冲突面（C3 HUD 直接用常量）。
- **同步口径更正**：方案原文写「C1 需在 syncMerge 学习域登记行指纹」，核查后不适用——ledger 属学习域，用 `id` 做行键、整键哈希 + 行级并集，新增字段自动进哈希，无需登记行指纹（那是内容域 kids/plans 等才需要的）。
- **回归**：`smoke-unit.mjs` 新增 C1 共 19 项断言（kind 缺省兼容、三本账拆分、能力星不可花/不可存、旧数据余额不变、等级表 8 级阈值与进度、心意分枚举与周上限）；`npm test` **34/34 全绿**、`tsc -b` 通过、`npm run build` 通过。
- **发布方式**：沿用静态托管（新 HEAD 重新 build → 临时 `site/` → 端口写死 3000 → 复用 appId、链接不变）。**发布后不再 commit**，校验记录与日志留到下次发布前归档。

## 2026-11-26 19:53 · 第十八次发布（release-20261126-1953）

- **性质**：积分体系重新设计的 **C2 规则层 + C3 呈现层**一并上线（用户 11-26 对方案 8 条全部拍板，按第 7 条分 C1/C2/C3 三批各自回归 + 发布；C1 已随第十七次上线）。HEAD `714d89b`，两批本地完成代码经全套回归后发布。
- **C2 规则层**（详见需求文档 §10.17）：新增三个能力星 ⭐ 发放点——复习到期答对 +1（未到期不发，防提前刷）、答错 −1 仅对家长开启 `abilityPenalty` 的孩子生效且每日累计封顶 −5（允许负分，不做单元下限）；跟读评测 ≥80 或自评「很好」+2；单元挑战全程无「再看看」时每新 Unit 另发 +5，独立幂等键 `sprintStarRewards` 与成就币发分互不占用。连续打卡改「任一任务即达成」（`DailyLog.achieved`，旧数据回退 `allDone` 不追溯），请假写 `daysOff`（`kidId|date`）透明跳过，`streakEnabled=false` 的孩子不计连续，全部完成额外「今日全勤」+3。心意分 💛 家长手动奖励从 ±50 自由输入改为 +1/+3/+5/+10/−5 面值下拉，自然周累计上限 +30 并显示已发额度。
- **C3 呈现层**（详见需求文档 §10.18）：新增只读纯计算层 `src/creditsView.ts`——周账本排除储蓄罐内部搬移、心意分占可消费来源 >50% 通胀预警、按近 4 周产出反推三层建议价、11 种事实型徽章、能力星按单元聚合、全家目标进度。孩子端学分页加等级环 + 三本账 + 本周收支 HUD；兑换判定从 `total` 改为 `spendable`，修掉 C1 遗留的「不可花的能力星被当可兑换额度」bug；商店按三层分区；成长页加徽章墙、全家目标、能力星明细。家长端学分商店置顶三本账仪表盘与通胀预警、货架建议价 + 可编辑库存（库存 0 孩子端不显示）、规则台加 `Settings.familyGoal`。家庭内榜 / 最佳曲线 / 闯关地图保留——拍板取消的是积分排行榜，不是同词 PK。
- **同步边界**：`LEARNING_KEYS` 加 `sprintStarRewards` / `daysOff` 行级并集；kids 行指纹登记 `abilityPenalty` / `streakEnabled`（与 `flashMode` 同理，不登记则家长改档同步不到孩子设备）；唯一新持久化字段 `Settings.familyGoal` 走 settings 逐字段合并。旧云包缺新字段按缺省兼容。
- **取舍**：即时层仍走家长审批；`Product` 未加有效期字段；心意分 24h 撤销未做（现在只能家长再发一笔 −5 冲正、留痕）；习惯型 / 挑战型徽章未做（需新同步键）。方案原文与实现的差异已写入方案 §5 / §8。
- **回归**：`npm test` **36/36 全绿**（新增 `smoke-c2.mjs` 与 `smoke-c3.mjs` 浏览器接线冒烟，`smoke-unit.mjs` 补 C2/C3 纯函数断言；credit/follow/sprint/contentmerge/syncmerge 断言按新口径调整）；`tsc -b` 通过，`npm run build` 412.60 kB。手机与宽屏截图目视验收通过。
- **发布方式**：沿用静态托管（新 HEAD 重新 build → 临时 `site/` → 端口写死 3000 → 复用 appId、链接不变），线上 `window.__BUILD__.commit` 应为 `714d89b`。
- **发布后不再 commit**，避免 HEAD 与线上构建清单不一致；校验记录与日志留到下次发布前归档。

## 2026-11-26 20:34 · 第十九次发布（release-20261126-2034）

- **性质**：8 项拍板事项一次性上线（详见需求文档 §10.19）。HEAD `8cb51bd`，代码经全套回归 37/37 后发布。
- **词量双轨（§9 第 22 项）**：保留 `Plan` 结构不动，新增派生 `dailyTarget` + 学段默认表 `STAGE_TARGETS`（幼儿园 3/3/0/2、小学低 4/4/0/3、小学高 5/5/2/3、雅思 8/8/4/4、无教材走旧口径 5/5/0/3）。新增唯一字段 `Plan.manual`：家长手改任一词量即锁定为「家长设定」，可一键「恢复学段默认」。复习量不再等于「今天到期数」——积压时按 `目标 + max(2, 40%)` 缓冲、封顶 3 倍，避免某些天爆量。`Plan` 未拆教材、未加 `textbookId`（避免多设备各存一套计划互相打架）。
- **C3 四项延后功能全做**：①**即时层自动到账**——申请即通过、当场扣分扣库存，特权 / 大件仍走家长审批；②**商品有效期**——`Product.validDays` + `Redemption.expiresAt`，批准时写入到期时间，孩子端与审批表显示「已过期」；③**心意分 24h 撤销**——写一条带 `reversalOf` 的负向新流水（原笔保留、可审计），重复撤销与超 24h 均拦截；④**习惯 / 挑战型徽章**——习惯型孩子自评 → 家长确认，挑战型达成即亮、家长可重置，状态存 `AppState.badges`（行键固定 `kidId|code`）。
- **初始化识字选择**：首次建家庭时按孩子问「认汉字吗」，认字 → `flashMode='random'`；全局默认仍 `en2zh`，家长端仍可改。
- **朗读方式常驻开关**：家长「家庭设置」三档（自动 / 整句 / 逐词），写本机 `xb-speak-mode`，**不新增同步字段、孩子端无入口**（属家长排障工具）。
- **亲子同词挑战**：家长在学习报告登记 0–100 分，孩子成长页并排对比两人成绩；**不进家庭榜、不发学分、不计任务**。
- **同步边界**：学习域新增 `badges` / `parentFollows` 行级并集；内容域新增 `Plan.manual` / `Product.validDays` 行指纹（不登记则家长改档同步不到孩子设备）。
- **同步机制实测**：本次新增的云端登录态往返与笔记本历史版本未做实测（需真实邮箱 OTP 会话 + 真实云服务环境），沿用既有路径与既有安全边界。
- **回归**：新增 `scripts/smoke-decisions.mjs` 24 项接线断言；`smoke-unit.mjs` 补词量 / 撤销 / 徽章 / 亲子挑战纯函数断言，`smoke-syncmerge` / `smoke-contentmerge` 补新键与行指纹；`smoke.mjs` 改为显式选特权层以保留审批链路。`npm test` **37/37 全绿**、`tsc -b` 通过、`npm run build` 通过。
- **发布方式**：沿用静态托管（新 HEAD 重新 build → 临时 `site/` → 端口写死 3000 → 复用 appId、链接不变），线上 `window.__BUILD__.commit` 应为 `8cb51bd`。
- **发布后不再 commit**，避免 HEAD 与线上构建清单不一致；校验记录与日志留到下次发布前归档。

## 2026-12-12 14:52 · 第二十次发布（release-20261212-1452）

- **性质**：业务代码零改动（源码与第十九次 `8cb51bd` 完全一致）。本次把 11-26 发布后的归档与换设备交接资料补交 GitHub，并按固定链重新部署，让线上 `window.__BUILD__.commit` 对应新的 HEAD，恢复确定性校验口径。
- **归档内容**：新增 `docs/项目交接与换设备开发指南.md`（11 章：30 秒速览 / 换设备操作手册 / 功能地图 / 架构与关键文件 / 同步五条红线 / 教材管理 / 积分与词量口径 / 开发发布 SOP / 待办与技术债 / 文档索引与 README 纠偏 / 当前工作区状态）；README 的 5 处过时描述在指南第十章集中纠偏；`docs/需求文档.md` 与 `docs/积分体系设计方案.md` 的状态描述校正；项目 MEMORY.md、11-26 与 12-12 日志入仓。
- **12-12 实测复核**（距上次发布 16 天，未凭记忆写）：本地 HEAD、远端 `main` 与 tag `release-20261126-2034` 一致；浏览器带 sharecode 会话读线上 `window.__BUILD__.commit` == `8cb51bd`、`buildTime=2026-11-26T12:34:41.429Z`；`npm test` **37/37 全绿**、`tsc -b` 通过。再次确认裸 `curl` 抓线上资源返回 403 属网关口径（须带 sharecode 浏览器会话用 `page.request.get`），非线上故障。
- **回归副产物**：8 张 `docs/shot-*.png` 由 `npm test` 重绘，字节变化、内容等价，随本次归档一并入库。
- **发布方式**：沿用静态托管（新 HEAD 重新 build → 临时 `site/` → 端口写死 3000 → 复用 appId、链接不变）；线上 `window.__BUILD__.commit` 应为本次新 HEAD。
- **发布后不再 commit**，避免 HEAD 与线上构建清单不一致；本次校验结果与日志留到下次发布前归档。
