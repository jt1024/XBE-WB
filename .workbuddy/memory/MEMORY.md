# 英语自学屋 · 项目长期记忆

换设备 / 新任务时先读本文件，再按需看 `README.md` 与每日日志。

## 定位
给两个孩子（小学五年级 / 幼儿园）的家庭英语学习网站。家长后台录内容、看报告；孩子端翻卡、听写、SM-2 复习、跟读评测、学分商店。

## 技术与数据
- Vite 5 + React 18 + TypeScript，无后端框架。`npm ci` 还原依赖，`npm run dev` 固定 5173。
- 默认存 localStorage；登录 WorkBuddy 云账号后整包 JSON 同步到 `family_state`（RLS 仅本人）。换设备用同一邮箱 OTP 登录即可恢复词条 / 进度 / PIN / 学分。
- 云同步是**整包覆盖、无合并 / 无版本号 / 无冲突检测**：本机改动 2.5 秒防抖上传整包，登录时云端整包覆盖本机，没有实时订阅。多设备同时改会互相盖掉；安全操作顺序（先退出其他设备 → 单机改 → 立即同步 → 其他设备退出后重新登录拉取 / 点「从云端恢复」）与同步 / 不同步清单见 README「云同步机制与多设备使用」。
- **20:36 云同步简化**：登录成功（`App.tsx` 的 `RestorePanel` 与 `ParentApp.tsx` 的 `SyncPanel` 两处）把邮箱写入本机 `localStorage['english-cloud-email']`；`SyncPanel` 判定「已登录」= SDK 真会话 **或** 本机记住的邮箱，满足其一即直接显示「立即同步」、不再弹验证码登录；「立即同步」**只上传本机到云端**（不反向整包覆盖，防丢刚改内容），云端拉取改由显式「从云端恢复」按钮（带确认框）负责；令牌真失效（上传报 auth 类错误）才清掉本机邮箱并回落验证码登录。`scripts/smoke-sync.mjs` 验证两条路径；本地已生效、未发布、未执行 git 命令。
- 云端表：`family_state`、`app_settings`（`key='ise_config'` 存讯飞凭证，仅管理员可写）、`ise_usage`（按孩子记次）、**`learning_notes`**（11-06 新增：一条笔记一行，`owner_id TEXT DEFAULT auth.uid()`，4 条 RLS 策略全限定本人）。
- **学习笔记走独立通道，不是整包**：`src/notes.ts` —— 文本在 localStorage `english-home-notes-v1`（`AppState` 里没有 notes 字段）、音频 Blob 在 IndexedDB `english-home-audio-v1` **只在本机永不上传**、云端逐行 upsert 按 `updatedAt` 行级合并 + 软删除。未登录照常写本机，登录 / `auth-changed` 由 `initNotesSync()` 拉取补传。上面「整包覆盖」的限制**不适用于笔记文本**，但换设备拿不到录音。
- ASR 用浏览器 Web Speech API（中英可切，零凭证），不支持 / 被拒时保留音频 + `asrStatus='failed'` + 手工补文字；升级到讯飞 RTASR 或云端音频需另立留存与儿童录音策略。
- 讯飞 ISE 为浏览器直连 WebSocket + HMAC 签名，凭证会下发到浏览器；RLS 不是密钥隔离，彻底隔离需服务端代理。
- 智能补全在 `src/ai.ts`：OpenAI 兼容 LLM 自动分类 word / phrase / sentence。DeepSeek Key 存本机 localStorage `english-ai-config`，换设备要重填。

## 内容管理约定
- 教材：2024 版《义务教育教科书·英语》五年级上册（教育科学出版社），目录只有 **Unit 1-7 + Review（Let's Go Camping!）**。早期误设 Unit 1-12、标题取自另一套教材，已按目录页校正；`src/textbook.ts` 现在以 **`TEXTBOOK_DEFS` 登记表**为准，`MODULES` / `TEXTBOOKS` / `unitTitle()` 只是兼容旧调用的导出。单元名前缀是已导入数据的主键，两处登记表（`src/textbook.ts` + `docs/textbooks/index.md`）必须同步且前缀一致。
- 五上整册内容：**导入用 `docs/textbooks/jkj-gz-g5a-en.csv`**（11-06 15:04 从 `docs/textbook-full.csv` 归位，227 条 = 99 词 + 128 词组/句型）。在单元详情 CSV 卡片用「选择 CSV 文件」一次导入（**别复制粘贴**，半角引号会被吞导致字段错位），同名更新不重复；`scripts/smoke-textbook.mjs` 做端到端回归。**`scripts/gen-textbook-csv.mjs` 已退役并加了拒绝执行护栏**，直接编辑 CSV 本身即可，不要用脚本覆盖手工修改。
- CSV 协议 7 列：`单元,类型,英文,中文,音标,例句,例句翻译`；含英文逗号的字段用引号包裹；单元列留空归当前单元；同单元同名英文（忽略大小写）更新而非新增。
- 工作流：用户发教材截图 → 整理成 CSV → 在单元详情用「选择 CSV 文件」导入。词组要配例句，例句要配同类句型，可无音标。
- 内容管理 A+C：**教材总览**（19:33 由「单元总览」改名；按教材分组、**默认折叠**，点分组头展开该教材全部单元，折叠头显示单元数 / 词条数 / 完整度；展开状态由 `ContentTab` 持有，从单元详情返回后不丢）→ 单元详情（快速添加 / CSV 高级导入 / 词条表 / 表格底部清空本单元）。CSV 自动建的单元若用完整教材名会补齐 textbook/term，避免总览重复显示为「自定义单元」。**默认折叠后，冒烟脚本点单元卡前必须先点 `.tb-group-head` 展开**（9 个脚本已适配）。
- 「待补全」= 缺音标（仅 word）/ 缺 example 的条数。CSV 复制时半角双引号被吃掉会让含英文逗号的行错位、残留 `Yes`/`Hello` 半个词；此时直接重导会重复堆积，应勾选单元详情 CSV 卡片的「**整册覆盖**」重导对应教材 CSV（从本次 CSV 单元名推导教材范围，**只清该教材 `source!=='parent'` 的官方词条**，保留家长补充 / 其它教材 / 自定义单元；认不出教材时拒绝覆盖；默认不勾选 + 二次确认）。「清空本单元」是另一回事，会连家长补充一起清。11-06 本地 5173 与线上均已完成重导，两端 227 条、8 单元全「内容完整 ✓」。
- **双来源已落地**：`Item.source?: 'official'|'parent'` + `parentNote`。单元详情「入库为」下拉 + 「单条手动添加」（不调 LLM、离线可用）；CSV 固定 official；家长补充与官方同名**并列不覆盖**；词条表有来源徽标与筛选。一上 CSV 的音标/例句/翻译属于「官方条目上的补充字段」，不是家长补充条目。孩子端「📖 学习单元」下拉（`Kid.activeUnit`）让所有 `pick*Items` 再收窄到单个 Unit，换教材自动清空。
- 已确认（11-06 用户对照课本）：Word List p95 的 hotel / photo / ride 印在无单元标签的浅黄小框里，按底色归入 **Unit 6 是正确的**，CSV 与生成脚本都无需调整，此项不再列为待办。

## 发布与域名
- 线上：`https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO`（链接必须带 sharecode）。
- 发布按本地目录关联应用，appId 见 `.workbuddy/applications.yaml`；重新发布会覆盖线上但地址不变；本地改动不会自动上线，需显式发布。`.genie` 应用卡含本机绝对路径，已排除不进仓库。
- `jiatao.vip` 未备案，且平台托管发布没有绑定自有域名的入口，暂缓。备案不是当前第一道卡点，先换部署链路（EdgeOne Pages）才谈得上绑域名。
- **11-06 15:39 已把 P0+P1 发布到线上**（用户导出备份后明确同意；`userAskedToPublish=true`、`startCmd=npm run dev`），链接不变、verified=true；抓取线上 4 个模块确认含新特征串。旧版「整册覆盖」误删另一本教材的风险解除。**11-06 18:57 用户再次明确同意，追加发布「报告按教材拆分 + P2 四项」**，链接不变、verified=true；线上 `store.ts / growth.ts / kid/Growth.tsx / parent/WeeklyPage.tsx / ParentApp.tsx / KidApp.tsx` 6 个模块特征串全命中（itemsForTextbook / familyBoard / bestCurve / unitStages / weeklySummary / 每周一页 / 成长 Tab）。至此**本地与线上代码一致**，之后每次发布仍需用户明确同意。发布覆盖的是**代码**，词条数据靠云同步按账号走。
- 云表 `learning_notes` 已于 11-06 15:00 建好（含 RLS），线上新版会读；但「登录后真实读写往返」尚未实测（需邮箱 OTP 会话）。

## 多设备开发
- 代码在 GitHub 私有仓库 `git@github.com:jt1024/XBE-WB.git`（分支 main）。家里需配 SSH key，或改用 HTTPS + Personal Access Token。
- 日常节奏（**仅在用户明确提出提交 / 推送时才执行**）：开工 `git pull`，收工 `git add -A && git commit -m "..." && git push`。
- 冒烟脚本浏览器路径由 `scripts/browser.mjs` 自动探测（支持 `CHROME_PATH`）；`BASE_URL` 可覆盖默认 4173。
- WorkBuddy 任务分本地 / 云端两种：本地任务数据存本机、可访问工作空间；云端任务存云端但不能选工作空间、读写本机文件。本项目开发属本地任务，对话不跨设备；跨设备靠本文件 + README + 每日日志交接。

## 需求与规划
- `docs/需求文档.md` 是**活文档**：每次需求讨论后由 AI 自动把讨论要点、结论、未决问题优化进对应章节，并在文档开头「变更记录」追加一行；原始构想保留在附录 A 不删。11-06 已按需求 1-7 整体重构（四域分层 / 多教材模型 / 双来源 / 学习笔记 / 跟读公域榜 / P0-P3 排期 / 10 项延伸设想 / 9 条待确认）。
- **11-06 11:51 三条拍板（已写进需求文档 §0/§3/§5/§8/§9）**：①支持 / 不限于**不同年级、不同出版社**的多本教材（原文「不含」「出版本」确认为笔误，歧义关闭）；②**一年级上册为 Unit 1-6**（6 个单元，与五上 Unit 1-7 + Review 的 8 个不同，坐实单元结构必须来自登记表，不能全局写死）；③跟读打分**走替代路径**——本期不做公域录音榜，改做家庭内榜 + 个人最佳曲线（P2），超纲词轻共享因仍属对外共享需单独确认；原 P0 合规决策项消解、公域方案与合规议题一并冻结。
- **11-06 13:56 教材身份修正（重要）**：一年级这本**不是教科版**，此前误记为「教科版（广州）一年级上册」。按封面确认为**广州市九年义务教育教科书《英语口语》SUCCESS WITH ENGLISH 一年级 第一册（供第一学期使用）**，广州市教育研究院编，广州出版社 / 福建教育出版社，2025 年复审通过；全套四册每学期一册供小学一二年级。目录：Unit 1-6（标题 HELLO, I'M ANDY / I HAVE A NEW BAG / COUNT FROM ONE TO TEN / I LIKE GREEN / HERE'S MY SCOOTER / I CAN JUMP）+ Revision (I) p25、Revision (II) p51、English Names p52-53、VOCABULARY p54。
- **已落地文件**：`docs/textbooks/swe-gz-g1a-en.csv`（56 条：Unit 1 取课文页 5 句口语，Unit 2-6 取 p54 词汇表 51 词；音标/例句/翻译为系统补充，非教材原文；7 列校验通过、0 待补全）、`docs/textbooks/index.md`（教材登记表 = 单一事实源，含命名规则、两本教材身份、目录、导入限制）。需求文档 §0/§2/§3.1/§3.4/§7.2/§8.1/§9 与 README 已同步修正。
- CSV 命名规则（**首段是系列/书名代号，不是出版社**）：`docs/textbooks/<系列>-<地区>-<年级><册次>-<学科>.csv`；**两本已全部归位**（11-06 15:04）：`jkj-gz-g5a-en.csv`（五上，原 `textbook-full.csv`）、`swe-gz-g1a-en.csv`（一上）。纯 ASCII、不放年份与 full/final。一上单元名前缀 `英语口语（广州） 一年级上册 · Unit N`；五上 `教科版（广州） 五年级上册 · Unit N` 是已导入 227 条的主键，不可改。
- 关键架构结论：教材登记表 `index.md` 是内容域单一事实源；录音当前**不落盘**（16k PCM 实时送讯飞，`ise_usage` 只记 text+score）；笔记 / 录音 / 公域数据必须与 `family_state` 整包物理隔离。
- **11-06 14:13 P0 五处硬编码已全部修复**（详见需求文档 §7.2）：①代码层 `src/textbook.ts` 建 `TEXTBOOK_DEFS` 登记表（ID / 显示名 / 单元前缀 / 单元结构 / 课本标题 / 文件名），与 `index.md` 一一对应，**新增教材必须两处同改且前缀一致**；②单元识别改 `findTextbookByUnitName()` 按前缀匹配，旧数据启动时按名字幂等补 `textbookId`；③整册覆盖从本次 CSV 单元名推导教材范围，只清该教材官方词条，保留 `source=parent` 家长补充、其它教材与自定义单元，识别不出教材时拒绝覆盖；④总览按登记表逐本分组建卡（五上 8 / 一上 6）；⑤`Kid.textbookIds`（家长授权，默认全部）+ `activeTextbookId`（孩子端下拉），`store.ts` 新增 `scopedItems()`，`pick*Items` 与 `dueCount` 全部按当前教材过滤。`Item.source?: 'official'|'parent'` 已加。
- **迁移口径**：老孩子未设 `activeTextbookId` 时默认学五上，避免升级后突然混进一上词；未登记教材的自定义单元归入默认教材，旧词条不消失。家长后台「家庭设置 → 家庭成员」勾选授权，孩子端首页「📚 当前教材」切换。
- **验证**：`scripts/smoke-textbook.mjs` 重写为多教材回归（25 项全过）——两本各导入 227 / 56 条、合计 283、无自定义重复区、覆盖一上后五上一条不少、孩子切教材只取对应教材的词；`smoke` / `smoke-stage2` / `smoke-nav` / `smoke-follow` / `smoke-backup` / `check-sign` / `npm run build` 全过。P0+P1 已于 15:39 发布、报告拆分与 P2 四项已于 18:57 发布，旧版覆盖风险解除；之后每次发布仍需用户明确同意。
- **14:13 三条拍板**：一上只 Unit 1-6（Revision / English Names 不建单元）、Unit 1 无其它生词、教材与孩子多对多（两个孩子都能选任意教材）。需求文档 §8.1 P0 已标完成、§9 三项关闭。
- **11-06 15:04「按这个排期执行」→ P0 收尾 + P1 完成，P2/P3 未开工**：P0 剩余两项（五上 CSV 归位、孩子选 Unit）已做完；P1 学习笔记闭环 + `source` 双来源全部落地。`src/notes.ts` / `src/kid/Notes.tsx` / `src/parent/NotesTimeline.tsx` 为新增文件；家长端新增「学习笔记」Tab、孩子端新增「我的笔记」Tab。`scripts/smoke-notes.mjs` 24 项全过（笔记不进 family_state、修改追加留痕、家长只读、覆盖保留家长补充、孩子选 Unit）。需求文档 §8.3 标完成、§8.4 明确写「本轮按门槛排队，下一轮从 P2 低成本项开始」。**§9 已关闭「报告按教材拆分」与「何时发布 P0+P1」**；18:57 另关闭「报告拆分+P2 四项何时发布」（已上线）。仍开放：ASR 升级/音频留存、超纲词轻共享、一上 56 条账号导入、笔记云端往返实测、家长是否参战。
- **11-06 15:39 四条指令已执行**：①发布 P0+P1；②线上新版导入链路回归通过（24/25，唯一失败为脚本「空数组=默认全部教材」旧断言，已兼容），但**一上 56 条账号数据仍需用户本人在已登录会话导入**（云同步按 owner_id 隔离，AI 用独立会话代劳只会产生孤立数据），README 有 6 步指引；③学习报告按教材拆分（`itemsForTextbook()` + `reportFor(s,kid,textbookId?)`，默认「全部教材」历史口径，词条分母与听写正确率随教材收窄，连续打卡全局）；④P2 四项：`src/growth.ts` 纯计算 + `src/kid/Growth.tsx`（🎯 成长 Tab：家庭内榜 / 个人最佳曲线 / 闯关地图）+ `src/parent/WeeklyPage.tsx`（每周一页、规则生成、可打印），只用本机 follows/progress/dictations/notes，不新增云表、不上传分数。`scripts/smoke-growth.mjs` 21 项全过、既有 7 个冒烟 + check-sign + build 全过（smoke-stage2 改为按内容定位报告卡）。**报告拆分与 P2 四项已于 18:57 经用户明确同意追加发布、线上 6 个模块特征串全命中；未执行任何 git 命令**。
- **P2 剩余 / P3 仍按门槛排队**：内容类型扩展与渲染器、错词复活赛、成长时间线、AI 学习方法分析（需笔记攒数周）、AI 手抄报（先过零 AI 打印模板）、超纲词轻共享（对外共享需单独确认）。
- **11-06 19:52 新需求「按 Unit 一天学完 / 一天多 Unit」→ 20:07 已按 5 项拍板落地**：五上 Unit 1 实测 11 单词 + 9 词组 + 9 例句 = 29 条（其它单元 25-34 条，一上 5-14 条）。孩子端已有「📖 学习单元」**单选**下拉与 `scopedItems()` 单元过滤，四个练习组件都吃任意 Item[]；卡点是 `Plan` 配额（`newWords=5` 等 `.slice(0,n)`）、`DayTask.done` 后禁用、`completeTask()` 把任务与学分 / `allDone` / 连续打卡绑死。**新增「单元冲刺」独立通道**（孩子端「🚀 冲刺」Tab + `UnitSprint` 数据 + `itemsForUnits() / recordSprintExposure()`）：多选同教材 Unit、整单元全量翻卡过关、进度条、中途退出保存 `doneItemIds` 续接、完成后清算。5 项拍板全部落地：①多选 Unit 只给冲刺用（日常任务仍单选 `activeUnit`）；②冲刺写 SM-2 进度；③**不计学分、不算今日完成、不影响连续打卡**；④**不跨教材**（切教材即清空）；⑤「复习完一个 Unit」按「单元自测 / 过关」（`mode='review'`）实现。`recordSprintExposure` 对**未到期且已有 `dueAt` 的词保护 `dueAt` 不往前移**，从根上规避「一天过完 29 条 → 明天 29 条同时到期」雪崩；新词与已到期词照常调度；answer() 只调 `recordSprintExposure`+`upsertSprint`，不调 `completeTask`/`addCredits`。`scripts/smoke-sprint.mjs` 17 项全过；全套 11 冒烟 + check-ai + check-sign + build 无回归。**本地已生效、线上仍是 18:57 版（连同 19:33 教材总览折叠均未发布）、未执行任何 git 命令**；需求文档 §4.1.1 改【已实现】、§8.4 冲刺移入【已完成】、§9 第 9-13 项改【已落地】并关闭。

## 沟通约定
先给结论再给依据，方案要可落地；欢迎指出前提假设有误、点出数据口径陷阱与文章没说的部分。
- **Git 操作需明确指令**：只有用户明确说「提交到 GitHub / 推送」时才做，默认不执行任何 git 命令（含 add / commit / push / status / diff / log），不主动提交、不反复追问。
- **需求讨论自动更新需求文档**：每轮讨论完直接改 `docs/需求文档.md` + 追加变更记录，不等提醒。
