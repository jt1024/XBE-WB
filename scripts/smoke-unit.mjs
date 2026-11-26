// 纯函数单测：覆盖阶段2 四个 P1 bug 的修复点（归一化连字符 / 兑换可用额预留待审批 / 答错提前复习）。
// 用 esbuild 把 src/store.ts 打包成 node 可加载的 ESM 后运行，不依赖浏览器。
import { build } from 'esbuild'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'

const dir = join(fileURLToPath(import.meta.url), '..')
const root = join(dir, '..')
const bundle = join(dir, '.tmp-store-bundle.mjs')
const viewBundle = join(dir, '.tmp-view-bundle.mjs')
const growthBundle = join(dir, '.tmp-growth-bundle.mjs')

try {
  await build({
    entryPoints: [join(root, 'src', 'store.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: bundle,
    logLevel: 'error',
  })
  await build({
    entryPoints: [join(root, 'src', 'creditsView.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: viewBundle,
    logLevel: 'error',
  })
  await build({
    entryPoints: [join(root, 'src', 'growth.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: growthBundle,
    logLevel: 'error',
  })
} catch (e) {
  console.error('esbuild 打包纯函数模块失败:', e?.message ?? e)
  process.exit(1)
}

const store = await import(pathToFileURL(bundle).href)
const view = await import(pathToFileURL(viewBundle).href)
const growth = await import(pathToFileURL(growthBundle).href)
const {
  normalizeAnswer, balanceOf, availableOf, recordSprintExposure, ensureLog,
  completeTask, streakDaysOf, sprintUnitCreditOf, awardSprintCredits,
  kindOf, creditBreakdown, addCredits, abilityLevelOf, ABILITY_LEVELS, HEART_VALUES, HEART_WEEKLY_CAP,
  ABILITY_REWARD, abilityPenaltyToday, rewardReviewStar, rewardFollowStar, heartWeeklyUsed, heartGrantError,
  dayOffKey, isDayOff, setDayOff, streakOf, FULL_ATTENDANCE_BONUS,
  defaultState, stageOfTextbook, stageOfKid, dailyTargetOf, reviewTargetOf, STAGE_TARGETS,
  revokeHeart, heartReversalError, HEART_REVERSE_WINDOW_MS, requestBadge, confirmBadge, resetBadge, badgeRowId, fmtDate, addParentFollow,
} = store

const KID = 'k1'
const mkProg = (itemId, dueAt, extra = {}) => ({
  kidId: KID, itemId, seen: 1, known: 0, wrong: 0, weak: false,
  lastAt: Date.now(), ease: 2.5, reps: 0, interval: 1, dueAt, ...extra,
})

let failed = 0
const check = (name, cond) => {
  console.log(`${cond ? '✅' : '❌'} ${name}`)
  if (!cond) failed++
}
const day = 86400000

// ---- B3：听写归一化保留连字符（ice-cream 与 ice cream 等价）----
check('B3 ice-cream === ice cream', normalizeAnswer('ice-cream') === normalizeAnswer('ice cream'))
check('B3 大小写/标点容错', normalizeAnswer('Ice-Cream!') === 'ice cream')
check('B3 撇号仍忽略', normalizeAnswer("don't") === 'dont')
check('B3 多余空格折叠', normalizeAnswer('  multiple   spaces ') === 'multiple spaces')

// ---- B2：balanceOf 预留待审批兑换，且不出现负可用额 ----
const baseState = () => ({
  ledger: [
    { id: 'a', kidId: KID, ts: 1, delta: 10, reason: 'x' },
    { id: 'b', kidId: KID, ts: 2, delta: 3, reason: 'y', saved: true },
  ],
  redemptions: [],
  progress: [],
})
let s = baseState()
check('B2 无待审批：total=13, saved=3, spendable=10', (() => {
  const b = balanceOf(s, KID)
  return b.total === 13 && b.saved === 3 && b.spendable === 10
})())
s = baseState()
s.redemptions = [{ id: 'r1', kidId: KID, productId: 'p1', productName: '冰淇淋', cost: 4, ts: 3, status: 'pending' }]
check('B2 有待审批：spendable 预留 4 → 6', balanceOf(s, KID).spendable === 6)
s.redemptions[0].cost = 100
check('B2 待审批超额：spendable 不为负 → 0', balanceOf(s, KID).spendable === 0)
s = baseState()
s.redemptions = [{ id: 'r1', kidId: KID, productId: 'p1', productName: 'x', cost: 4, ts: 3, status: 'approved' }]
check('B2 已审批不占额：spendable 仍 10', balanceOf(s, KID).spendable === 10)

// ---- B4：单元挑战答错必须提前复习；认识/再看看保持原 dueAt（防雪崩）----
const farDue = Date.now() + 100 * day
let sp = { progress: [mkProg('i1', farDue)] }
recordSprintExposure(sp, KID, 'i1', 'wrong')
const afterWrong = sp.progress[0].dueAt
check('B4 答错：dueAt 从远期提前到近 2 天内', afterWrong <= Date.now() + 2 * day && afterWrong < farDue)

sp = { progress: [mkProg('i2', farDue)] }
recordSprintExposure(sp, KID, 'i2', 'known')
check('B4 认识(非到期)：保持原 dueAt 不雪崩', sp.progress[0].dueAt === farDue)

const dueSoon = Date.now() - day
sp = { progress: [mkProg('i3', dueSoon)] }
recordSprintExposure(sp, KID, 'i3', 'known')
check('B4 认识(已到期)：dueAt 顺延到未来', sp.progress[0].dueAt > dueSoon)

// ---- B5：ensureLog 不追溯打断已开始/已完成的当天打卡 ----
const s5 = { plans: [], logs: [] }
const k5 = { id: KID, name: 't', avatar: 'x', pin: '1234' }
const DATE = '2026-11-11'
let l5 = ensureLog(s5, k5, DATE)
check('B5 新建当天：learn/review/follow 三类齐全', l5.tasks.length === 3 && l5.tasks.map((t) => t.key).join(',') === 'learn,review,follow')
check('B5 新建当天：allDone=false', l5.allDone === false)

// 模拟孩子完成第一个任务（当天已开始）
l5.tasks[0].done = true
const before5 = l5.tasks.map((t) => t.key).join(',')
ensureLog(s5, k5, DATE) // 已开始 → 必须保持原结构，不被追溯改
const after5 = l5.tasks.map((t) => t.key).join(',')
check('B5 已开始当天：ensureLog 不重建/不增删任务', before5 === after5)
check('B5 已开始当天：已完成任务保留 done', l5.tasks[0].done === true)
check('B5 已开始当天：allDone 不被误置（仍有未完成任务）', l5.allDone === false)

// 反向：未开始的旧记录（手动退化成只含 learn）→ ensureLog 按当前计划重建为完整三类
const s5b = { plans: [], logs: [] }
let l5b = ensureLog(s5b, k5, '2026-11-12')
l5b.tasks = l5b.tasks.filter((t) => t.key === 'learn') // 模拟旧数据/旧计划只剩 learn
l5b.allDone = false
ensureLog(s5b, k5, '2026-11-12') // 未开始 → 重建为完整三类
check('B5 未开始当天：按最新计划重建为三类', l5b.tasks.length === 3)

// ---- 批次0：availableOf 统一余额口径（decide 复用，排除本笔）----
check('availableOf 无待审批：10', availableOf(baseState(), KID) === 10)
s = baseState()
s.redemptions = [
  { id: 'r1', kidId: KID, productId: 'p', productName: 'x', cost: 4, ts: 3, status: 'pending' },
  { id: 'r2', kidId: KID, productId: 'p', productName: 'y', cost: 3, ts: 4, status: 'pending' },
]
check('availableOf 两笔待审批：10-4-3=3', availableOf(s, KID) === 3)
check('availableOf 排除本笔 r1：10-3=7（审批复核用）', availableOf(s, KID, 'r1') === 7)
check('balanceOf.spendable 与 availableOf 钳位一致', balanceOf(s, KID).spendable === Math.max(0, availableOf(s, KID)))

// ---- 批次0：completeTask 回调回传 (本次增量, 当天累计)，而非只有累计 ----
const ctState = {
  plans: [], redemptions: [],
  ledger: [], logs: [],
  settings: { baseCredit: 10, taskCredit: 2, streakBonus: 5, dictationBonus: 3 },
}
const ctKid = { id: KID, name: 't', avatar: 'x', pin: '1234' }
const CT_DATE = '2026-11-13'
ensureLog(ctState, ctKid, CT_DATE)
const calls = []
completeTask(ctState, ctKid, CT_DATE, 'learn', (delta, dayTotal) => calls.push({ delta, dayTotal }))
check('completeTask 首任务：回调 delta=2（本次增量，非累计）', calls.length === 1 && calls[0].delta === 2)
check('completeTask 首任务：dayTotal=2', calls[0].dayTotal === 2)
completeTask(ctState, ctKid, CT_DATE, 'learn', (d, t) => calls.push({ delta: d, dayTotal: t }))
check('completeTask 同任务重复完成：不再回调（幂等）', calls.length === 1)

// 默认计划三类任务（learn/review/follow）：C2 起「任一任务完成即当日达成」，全部完成再给 baseCredit + 今日全勤 +3
completeTask(ctState, ctKid, CT_DATE, 'review', (delta, dayTotal) => calls.push({ delta, dayTotal }))
check('completeTask 未完成全部：delta 仅 taskCredit=2', calls[calls.length - 1].delta === 2 && calls[calls.length - 1].dayTotal === 4)
completeTask(ctState, ctKid, CT_DATE, 'follow', (delta, dayTotal) => calls.push({ delta, dayTotal }))
const last = calls[calls.length - 1]
const fullDelta = 2 + ctState.settings.baseCredit + FULL_ATTENDANCE_BONUS
check(`completeTask 全部完成：delta=taskCredit+baseCredit+全勤=${fullDelta}`, last.delta === fullDelta)
check(`completeTask 全部完成：dayTotal=4+${fullDelta}=${4 + fullDelta}`, last.dayTotal === 4 + fullDelta)
check('completeTask 累计求和 = 最终 dayTotal（口径自洽）', calls.reduce((a, c) => a + c.delta, 0) === last.dayTotal)
check('C2 今日达成 achieved=true（任一任务完成口径）', ctState.logs[0].achieved === true)

// ---- 批次1：连续周期 / 单元学分可配，默认值不动 ----
check('streakDaysOf 缺省回落 7', streakDaysOf({ settings: {} }) === 7)
check('streakDaysOf 配置生效', streakDaysOf({ settings: { streakDays: 3 } }) === 3)
check('streakDaysOf 0 / 负数回落 7', streakDaysOf({ settings: { streakDays: 0 } }) === 7 && streakDaysOf({ settings: { streakDays: -2 } }) === 7)
check('sprintUnitCreditOf 缺省回落 10', sprintUnitCreditOf({ settings: {} }) === 10)
check('sprintUnitCreditOf 配置生效', sprintUnitCreditOf({ settings: { sprintUnitCredit: 15 } }) === 15)
const spState = {
  ledger: [], sprintRewards: [],
  units: [{ id: 'u1', name: 'Unit 1' }], items: [{ id: 'i1', unitId: 'u1' }],
  settings: { sprintUnitCredit: 15 },
}
const earned = awardSprintCredits(spState, { id: 'sp1', kidId: KID, textbookId: 'jkj-gz-g5a-en', unitNames: ['Unit 1'] })
check('awardSprintCredits 用可配学分发分 =15', earned === 15 && spState.ledger[0].delta === 15)
check('awardSprintCredits 幂等：同单元再发 =0', awardSprintCredits(spState, { id: 'sp1', kidId: KID, textbookId: 'jkj-gz-g5a-en', unitNames: ['Unit 1'] }) === 0)

// ---- C1 结构层：三额度拆分，旧数据兼容 ----
check('C1 旧流水无 kind 归 coin', kindOf({ delta: 5 }) === 'coin')
check('C1 显式 ability / heart 保留', kindOf({ kind: 'ability' }) === 'ability' && kindOf({ kind: 'heart' }) === 'heart')

const c1s = { ledger: [], redemptions: [] }
addCredits(c1s, KID, 10, '任务', false)                       // coin（默认）
addCredits(c1s, KID, 3, '听写全对', false, 'ability')          // ability 星
addCredits(c1s, KID, 5, '家长奖励', false, 'heart')            // heart
const bd = creditBreakdown(c1s, KID)
check('C1 三本账拆分正确 10/3/5', bd.coin === 10 && bd.ability === 3 && bd.heart === 5)
check('C1 balanceOf.total 含全部三类 =18', balanceOf(c1s, KID).total === 18)
check('C1 spendable 排除能力星 =15', balanceOf(c1s, KID).spendable === 15)
check('C1 availableOf 排除能力星 =15', availableOf(c1s, KID) === 15)
// 储蓄罐只能存可花额度：能力星存进去也不该增加储蓄 / 减少可用
c1s.ledger.push({ id: 'sv', kidId: KID, ts: 1, delta: 2, reason: '存星', saved: true, kind: 'ability' })
check('C1 能力星进储蓄不计入 saved', balanceOf(c1s, KID).saved === 0)
check('C1 能力星进储蓄不减 spendable', availableOf(c1s, KID) === 15)
// 旧数据整包：所有条目无 kind → 余额与 C1 前完全一致
const legacy = { ledger: [{ id: 'a', kidId: KID, ts: 1, delta: 10, reason: '旧任务' }, { id: 'b', kidId: KID, ts: 2, delta: -4, reason: '旧兑换' }], redemptions: [] }
check('C1 旧数据 total 不变 =6', balanceOf(legacy, KID).total === 6)
check('C1 旧数据 spendable 不变 =6', availableOf(legacy, KID) === 6)
check('C1 旧数据三本账全归 coin', (() => { const b = creditBreakdown(legacy, KID); return b.coin === 6 && b.ability === 0 && b.heart === 0 })())

// ---- C1 等级表与面值枚举（拍板数值）----
check('C1 等级表 8 级且阈值 0/20/50/100/200/350/550/800', ABILITY_LEVELS.length === 8 && ABILITY_LEVELS.map((l) => l.min).join(',') === '0,20,50,100,200,350,550,800')
check('C1 等级 L1 学徒 @0', abilityLevelOf(0).level === 1 && abilityLevelOf(0).name === '学徒')
check('C1 等级 L5 精通 @200', abilityLevelOf(200).level === 5 && abilityLevelOf(200).name === '精通')
check('C1 等级 L8 宗师 @800', abilityLevelOf(800).level === 8 && abilityLevelOf(800).next === null)
check('C1 等级负分按 0 不降级', abilityLevelOf(-5).level === 1)
check('C1 等级进度 50 星在 L3 起点', abilityLevelOf(50).level === 3 && abilityLevelOf(50).progress === 0)
check('C1 心意分面值枚举含 1/3/5/10/-5', HEART_VALUES.join(',') === '1,3,5,10,-5')
check('C1 心意分周上限 30', HEART_WEEKLY_CAP === 30)

// ---- C2 规则层：能力星发放点 / 分龄开关 / 每日扣分封顶 ----
const c2s = () => ({ ledger: [], redemptions: [], settings: { taskCredit: 2, streakBonus: 5 } })
const elder = { id: KID, name: '老大', abilityPenalty: true }
const little = { id: 'k2', name: '老二' } // 缺省 = 不扣
const DUE = Date.now() - day
const FUTURE = Date.now() + 5 * day

let r = rewardReviewStar(c2s(), elder, 'i1', 'known', DUE)
check('C2 复习到期答对 +1 ⭐', r === 1)
r = rewardReviewStar({ ledger: [], redemptions: [] }, elder, 'i2', 'known', FUTURE)
check('C2 未到期答对不发星（防提前刷）', r === 0)
r = rewardReviewStar({ ledger: [], redemptions: [] }, little, 'i3', 'wrong', DUE)
check('C2 老二答错不扣星（缺省禁用）', r === 0)

// 老大答错：单条 −1，每日累计封顶 −5，且不低于该单元起点（这里验证日封顶）
const penaltyState = c2s()
let penaltySum = 0
for (let i = 0; i < 8; i++) penaltySum += rewardReviewStar(penaltyState, elder, `w${i}`, 'wrong', DUE)
check('C2 老大答错逐次 −1、当日累计封顶 −5', penaltySum === -5 && abilityPenaltyToday(penaltyState, KID) === 5)
check('C2 能力星为负不做余额钳位（真实信号）', creditBreakdown(penaltyState, KID).ability === -5)
check('C2 能力星不可消费（负星不减额）', availableOf({ ...penaltyState, ledger: penaltyState.ledger }, KID) === 0)

const followState = c2s()
check('C2 跟读评测 ≥80 发 +2 ⭐', rewardFollowStar(followState, KID, 'f1', { itemId: 'f1', selfScore: 2, score: 82 }) === 2)
check('C2 跟读评测 <80 不发星', rewardFollowStar(followState, KID, 'f2', { itemId: 'f2', selfScore: 3, score: 60 }) === 0)
check('C2 无评测分自评「很好」=3 发 +2 ⭐', rewardFollowStar(followState, KID, 'f3', { itemId: 'f3', selfScore: 3 }) === 2)

// 心意分面值枚举 + 周上限（自然周）
const heartState = c2s()
addCredits(heartState, KID, 10, '奖励1', false, 'heart')
addCredits(heartState, KID, 10, '奖励2', false, 'heart')
addCredits(heartState, KID, 10, '奖励3', false, 'heart')
check('C2 心意分本周累计 =30', heartWeeklyUsed(heartState, KID) === 30)
check('C2 面值 8 不在枚举 → 拒绝', heartGrantError(heartState, KID, 8) !== null)
check('C2 本周已满 30 → +10 被拒', heartGrantError(heartState, KID, 10) !== null)
check('C2 −5 扣分不受周上限限制', heartGrantError(heartState, KID, -5) === null)
const freshHeart = c2s()
check('C2 本周未满：+10 通过', heartGrantError(freshHeart, KID, 10) === null)

// 请假日键：跨日不打断由 streakOf 覆盖（日历依赖真实日期，这里只验集合操作）
const offState = c2s()
setDayOff(offState, KID, '2026-11-26', true)
check('C2 请假日写入并按 kid|date 隔离', isDayOff(offState, KID, '2026-11-26') && !isDayOff(offState, 'k2', '2026-11-26'))
check('C2 请假键格式 kidId|date', (offState.daysOff ?? [])[0] === dayOffKey(KID, '2026-11-26'))
setDayOff(offState, KID, '2026-11-26', false)
check('C2 取消请假后可恢复', !isDayOff(offState, KID, '2026-11-26'))
check('C2 关闭 streakEnabled 的孩子不计连续打卡', streakOf({ kids: [{ id: KID, streakEnabled: false }], logs: [], daysOff: [] }, KID) === 0)

// ---- C3 呈现层：三本账周账本 / 通胀占比 / 建议价 / 派生徽章 / 家庭目标 ----
const {
  weekLedger, heartShare, priceSuggestion, badgesOf, abilityByUnit,
  familyGoalProgress, GOAL_KIND_LABEL,
} = view
const now = new Date()
const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
const c3s = {
  ledger: [], redemptions: [], daysOff: [],
  progress: [{ kidId: KID, itemId: 'i1', seen: 3, known: 2, wrong: 0, weak: false, lastAt: now.getTime(), reps: 2 }],
  logs: [{ kidId: KID, date: todayStr, tasks: [], creditsEarned: 0, allDone: true, achieved: true }],
  sprints: [{ kidId: KID, finishedAt: now.getTime() }],
  sprintStarRewards: [`${KID}|jkj-gz-g5a-en|Unit 1`],
  dictations: [], follows: [],
  units: [{ id: 'u1', name: 'Unit 1' }],
  items: [{ id: 'i1', unitId: 'u1' }],
  settings: { taskCredit: 2, baseCredit: 10, streakBonus: 5 },
  kids: [{ id: KID }],
}
addCredits(c3s, KID, 5, '存入储蓄', true)
check('C3 储蓄罐内部搬移不计入本周收支', weekLedger(c3s, KID).earnedTotal === 0 && weekLedger(c3s, KID).spentTotal === 0)
addCredits(c3s, KID, 10, '任务')
addCredits(c3s, KID, -3, '兑换')
addCredits(c3s, KID, 4, '家长奖励', false, 'heart')
addCredits(c3s, KID, -2, '复习答错：i1', false, 'ability')
addCredits(c3s, KID, 1, '复习掌握：i1', false, 'ability')
const w = weekLedger(c3s, KID)
check('C3 本周收入含能力星 =15（分账 coin10 / heart4 / ability1）', w.earnedTotal === 15 && w.earned.coin === 10 && w.earned.heart === 4 && w.earned.ability === 1)
check('C3 本周消费不含能力星扣分 =3', w.spentTotal === 3 && w.spent.ability === 2)
check('C3 心意分占比排除能力星与储蓄 =4/14', Math.abs(heartShare(c3s, KID) - 4 / 14) < 1e-9)
const bigPrice = priceSuggestion(c3s, KID, 'big')
check('C3 大件建议价钳在 150–500 且为 5 的倍数', bigPrice.mid >= 150 && bigPrice.mid <= 500 && bigPrice.mid % 5 === 0)
check('C3 即时小确幸建议价钳在 5–20', priceSuggestion(c3s, KID, 'instant').mid >= 5 && priceSuggestion(c3s, KID, 'instant').mid <= 20)
const badges = badgesOf(c3s, KID).map((b) => b.id)
check('C3 徽章从现有数据派生（首词 / 复习 / 满分单元）', ['first', 'review', 'perfect'].every((id) => badges.includes(id)))
check('C3 未达成徽章不出现（听写十全）', !badges.includes('dict10'))
const rows = abilityByUnit(c3s, KID)
check('C3 能力星按单元聚合（含扣分）', rows.length === 1 && rows[0].unit === 'Unit 1' && rows[0].stars === -1 && rows[0].count === 2)
const prefixedUnits = {
  ...c3s,
  units: [{ id: 'u1', name: 'jkj-gz-g5a-en · Unit 1' }],
  ledger: [
    { kidId: KID, ts: now.getTime(), delta: 5, reason: '单元挑战：五上 · Unit 1', kind: 'ability' },
    { kidId: KID, ts: now.getTime(), delta: 1, reason: '复习掌握：i1', kind: 'ability' },
  ],
}
const mergedRows = abilityByUnit(prefixedUnits, KID)
check('C3 单元挑战短名与复习完整名合并同一单元', mergedRows.length === 1 && mergedRows[0].unit === 'jkj-gz-g5a-en · Unit 1' && mergedRows[0].stars === 6)
check('C3 家庭目标标签三种类型齐全', GOAL_KIND_LABEL.days === '全家本周学习天数')
check('C3 家庭目标 days 本周进度 =1', familyGoalProgress(c3s, { kind: 'days', target: 5, reward: '出游' }).current === 1)
check('C3 家庭目标 words 本周进度 =1', familyGoalProgress(c3s, { kind: 'words', target: 5, reward: '' }).current === 1)
check('C3 家庭目标 stars 只算正向能力星 =1', familyGoalProgress(c3s, { kind: 'stars', target: 5, reward: '' }).current === 1)
check('C3 家庭目标达成判定与封顶 100%', familyGoalProgress(c3s, { kind: 'days', target: 1, reward: '' }).done && familyGoalProgress(c3s, { kind: 'days', target: 1, reward: '' }).pct === 100)

// 11-26 词量双轨：学段默认表 + 派生 dailyTarget + 复习缓冲
const ts0 = defaultState()
ts0.kids = [{ id: KID, name: '小达', avatar: '🐱', pin: '', activeTextbookId: 'jkj-gz-g5a-en' }]
check('词量学段识别：幼儿园大班 → preschool，雅思 → exam，未知 → legacy',
  stageOfTextbook('home-gz-k3a-en') === 'preschool' && stageOfTextbook('ielts-tech-science-en') === 'exam' && stageOfTextbook('nope') === 'legacy')
check('词量默认走学段表（五上 = 新5/复习5/跟读3/听写2）',
  dailyTargetOf(ts0, KID).source === 'stage' && dailyTargetOf(ts0, KID).newWords === 5 && dailyTargetOf(ts0, KID).dictationWords === 2)
check('词量学段默认值与常量表一致', STAGE_TARGETS.preschool.newWords === 3 && STAGE_TARGETS['primary-low'].newWords === 4 && STAGE_TARGETS.exam.newWords === 8)
ts0.plans = [{ kidId: KID, ...{ newWords: 9, reviewWords: 7, dictationWords: 1, dictationRepeats: 2, playIntervalSec: 15, followCount: 4, dialogMinutes: 5 }, manual: true }]
check('家长手工值锁定后覆盖学段默认', dailyTargetOf(ts0, KID).source === 'parent' && dailyTargetOf(ts0, KID).newWords === 9 && dailyTargetOf(ts0, KID).dictationWords === 1)
const dueState = { ...ts0, units: [{ id: 'u1', name: 'Unit 1' }],
  items: Array.from({ length: 30 }, (_, i) => ({ id: 'p' + i, unitId: 'u1', type: 'word', en: 'p' + i, zh: '测试', createdAt: 0 })),
  progress: Array.from({ length: 30 }, (_, i) => mkProg('p' + i, Date.now() - 86400000)) }
check('复习缓冲：无积压按目标 7，积压 30 个只给 7+3=10 不爆量',
  reviewTargetOf(ts0, KID) === 7 && reviewTargetOf(dueState, KID) === 10)
check('复习目标为 0 时不安排复习', reviewTargetOf(ts0, KID, 0) === 0)

// 11-26 补做：心意分 24h 撤销（只增不改，带 reversalOf 留痕）
const hs = defaultState()
hs.kids = [{ id: KID, name: '小达', avatar: '🐱', pin: '' }]
hs.ledger = [{ id: 'h1', kidId: KID, ts: Date.now(), delta: 10, reason: '家长奖励：整理书桌', kind: 'heart' }]
check('心意分 24h 撤销：写负值新流水并标记 reversalOf，原笔保留',
  revokeHeart(hs, KID, 'h1') === null && hs.ledger.length === 2 && hs.ledger[1].delta === -10 && hs.ledger[1].reversalOf === 'h1')
check('同一笔心意分不能撤销两次', (heartReversalError(hs, KID, 'h1') ?? '').includes('已经撤销'))
const hsOld = { ...hs, ledger: [{ ...hs.ledger[0], id: 'h2', ts: Date.now() - HEART_REVERSE_WINDOW_MS - 1000 }] }
check('超过 24h 的心意分拒绝撤销', (heartReversalError(hsOld, KID, 'h2') ?? '').includes('24 小时'))

// 11-26 补做：习惯徽章自评 + 家长确认，挑战徽章可重置
const bs = defaultState()
bs.kids = [{ id: KID, name: '小达', avatar: '🐱', pin: '' }]
bs.logs = Array.from({ length: 7 }, (_, i) => {
  const d = new Date(); d.setDate(d.getDate() - i)
  return { kidId: KID, date: fmtDate(d), tasks: [], creditsEarned: 0, allDone: false, achieved: true }
})
bs.follows = Array.from({ length: 5 }, (_, i) => {
  const d = new Date(); d.setDate(d.getDate() - i)
  return { id: 'f' + i, kidId: KID, date: fmtDate(d), ts: d.getTime(), entries: [{ itemId: 'i1', score: 90 }] }
})
bs.progress = Array.from({ length: 100 }, (_, i) => mkProg('b' + i, 0))
const habitBefore = badgesOf(bs, KID).find((b) => b.id === 'habit7')
check('习惯徽章达成但可申请（available）', habitBefore?.kind === 'habit' && habitBefore.status === 'available')
requestBadge(bs, KID, 'habit7')
check('孩子自评后进入待确认（pending）', badgesOf(bs, KID).find((b) => b.id === 'habit7')?.status === 'pending')
confirmBadge(bs, KID, 'habit7')
check('家长确认后习惯徽章点亮（earned）', badgesOf(bs, KID).find((b) => b.id === 'habit7')?.status === 'earned')
check('挑战徽章达成即亮', badgesOf(bs, KID).find((b) => b.id === 'challenge100')?.status === 'earned')
resetBadge(bs, KID, 'challenge100')
check('家长重置后挑战徽章回归可再挑战', badgesOf(bs, KID).find((b) => b.id === 'challenge100')?.status === 'available')
check('徽章行键固定 kidId|code，不用随机 uid', badgeRowId(KID, 'habit7') === KID + '|habit7')

// 11-26 拍板：亲子同词挑战只做两人对比，不进家庭榜、不发学分
const pcs = defaultState()
pcs.kids = [{ id: KID, name: '小达', avatar: '🐱', pin: '' }]
pcs.items = [{ id: 'i1', unitId: 'u1', type: 'word', en: 'apple', zh: '苹果', createdAt: 0 }]
addParentFollow(pcs, KID, 'i1', 'apple', 88)
addParentFollow(pcs, KID, 'i1', 'apple', 92)
pcs.follows = [{ id: 'f1', kidId: KID, date: '2026-11-26', ts: Date.now(), entries: [{ itemId: 'i1', selfScore: 3, score: 70 }] }]
const challenges = growth.parentChallengeRows(pcs, KID)
check('亲子挑战取家长最好成绩、与自己最好成绩并排', challenges.length === 1 && challenges[0].parentBest === 92 && challenges[0].kidBest === 70)
check('亲子挑战成绩不进家庭内榜', growth.familyBoard(pcs).length === 0)
check('亲子挑战不写孩子跟读流水、不写账本', pcs.follows.length === 1 && pcs.ledger.length === 0)

if (failed) {
  console.error(`smoke-unit 失败 ${failed} 项`)
  process.exit(1)
}
console.log('smoke-unit 全部通过')
