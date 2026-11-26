// 纯函数单测：覆盖阶段2 四个 P1 bug 的修复点（归一化连字符 / 兑换可用额预留待审批 / 答错提前复习）。
// 用 esbuild 把 src/store.ts 打包成 node 可加载的 ESM 后运行，不依赖浏览器。
import { build } from 'esbuild'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'

const dir = join(fileURLToPath(import.meta.url), '..')
const root = join(dir, '..')
const bundle = join(dir, '.tmp-store-bundle.mjs')

try {
  await build({
    entryPoints: [join(root, 'src', 'store.ts')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: bundle,
    logLevel: 'error',
  })
} catch (e) {
  console.error('esbuild 打包 store.ts 失败:', e?.message ?? e)
  process.exit(1)
}

const store = await import(pathToFileURL(bundle).href)
const {
  normalizeAnswer, balanceOf, availableOf, recordSprintExposure, ensureLog,
  completeTask, streakDaysOf, sprintUnitCreditOf, awardSprintCredits,
  kindOf, creditBreakdown, addCredits, abilityLevelOf, ABILITY_LEVELS, HEART_VALUES, HEART_WEEKLY_CAP,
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

// 默认计划三类任务（learn/review/follow）：完成全部才触发「全部完成」+baseCredit
completeTask(ctState, ctKid, CT_DATE, 'review', (delta, dayTotal) => calls.push({ delta, dayTotal }))
check('completeTask 未完成全部：delta 仅 taskCredit=2', calls[calls.length - 1].delta === 2 && calls[calls.length - 1].dayTotal === 4)
completeTask(ctState, ctKid, CT_DATE, 'follow', (delta, dayTotal) => calls.push({ delta, dayTotal }))
const last = calls[calls.length - 1]
check('completeTask 全部完成：delta=taskCredit+baseCredit=12', last.delta === 12)
check('completeTask 全部完成：dayTotal=4+12=16', last.dayTotal === 16)
check('completeTask 累计求和 = 最终 dayTotal（口径自洽）', calls.reduce((a, c) => a + c.delta, 0) === last.dayTotal)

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

if (failed) {
  console.error(`smoke-unit 失败 ${failed} 项`)
  process.exit(1)
}
console.log('smoke-unit 全部通过')
