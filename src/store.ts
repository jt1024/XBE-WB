import { AppState, CreditKind, DailyLog, DailyTarget, DayTask, DictationEntry, DictationRecord, FollowEntry, FollowRecord, Item, ItemProgress, ItemType, Kid, LedgerEntry, Plan, StudyStage, TaskKey, UnitSprint } from './types'
import { TEXTBOOK_DEFS, DEFAULT_TEXTBOOK_ID, textbookById, findTextbookByUnitName, unitTextbookId } from './textbook'
import { LEARNING_KEYS, mergeLearningValue, contentRowKey } from './syncMerge'

const KEY = 'english-home-v1'
export const DEFAULT_PLAN: Omit<Plan, 'kidId'> = {
  newWords: 5, reviewWords: 5, dictationWords: 0, dictationRepeats: 2, playIntervalSec: 15, followCount: 3, dialogMinutes: 5,
}

/** 答对/不确定/答错，三种结果的调度策略不同 */
export type AnswerKind = 'known' | 'unsure' | 'wrong'

export function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

export function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function today(): string {
  return fmtDate(new Date())
}

export function dayStart(ts = Date.now()): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function endOfToday(): number {
  const d = new Date()
  d.setHours(23, 59, 59, 999)
  return d.getTime()
}

export function defaultState(): AppState {
  return {
    version: 3,
    familyName: '我们的家',
    parentPin: '',
    kids: [],
    units: [],
    items: [],
    plans: [],
    logs: [],
    progress: [],
    ledger: [],
    products: [],
    redemptions: [],
    dictations: [],
    follows: [],
    sprints: [],
    sprintRewards: [],
    sprintStarRewards: [],
    daysOff: [],
    badges: [],
    parentFollows: [],
    tombstones: [],
    settings: { baseCredit: 10, taskCredit: 2, streakBonus: 5, dictationBonus: 3 },
  }
}

/** 旧数据可能缺新字段，统一用默认计划补齐 */
export function planOf(s: AppState, kidId: string): Plan {
  const found = s.plans.find((p) => p.kidId === kidId)
  return found ? { ...DEFAULT_PLAN, ...found, kidId } : { kidId, ...DEFAULT_PLAN }
}

/**
 * 11-26 词量双轨（§10.19）：学段默认表（代码常量、不入库）+ 家长 Plan 手工覆盖。
 * Plan 不按教材拆分；`manual=true` 才用 Plan 里的四项词量，否则按孩子当前教材推学段取默认值。
 * 播放参数（重复遍数 / 间隔 / 对话分钟）不属于学段差异，始终取 Plan。
 */
export const STAGE_TARGETS: Record<StudyStage, Pick<DailyTarget, 'newWords' | 'reviewWords' | 'dictationWords' | 'followCount'>> = {
  preschool: { newWords: 3, reviewWords: 3, dictationWords: 0, followCount: 2 },
  'primary-low': { newWords: 4, reviewWords: 4, dictationWords: 0, followCount: 3 },
  'primary-high': { newWords: 5, reviewWords: 5, dictationWords: 2, followCount: 3 },
  exam: { newWords: 8, reviewWords: 8, dictationWords: 4, followCount: 4 },
  legacy: { newWords: DEFAULT_PLAN.newWords, reviewWords: DEFAULT_PLAN.reviewWords, dictationWords: DEFAULT_PLAN.dictationWords, followCount: DEFAULT_PLAN.followCount },
}

const STAGE_BY_TEXTBOOK: Record<string, StudyStage> = {
  'home-gz-k3a-en': 'preschool',
  'swe-gz-g1a-en': 'primary-low',
  'jkj-gz-g5a-en': 'primary-high',
}

export function stageOfTextbook(id?: string): StudyStage {
  if (!id) return 'legacy'
  if (id.startsWith('ielts-')) return 'exam'
  return STAGE_BY_TEXTBOOK[id] ?? 'legacy'
}

/** 优先用孩子当前教材；没有则退回任一已授权教材；都没有 = legacy（旧口径 5/5/0/3） */
export function stageOfKid(s: AppState, kidId: string): StudyStage {
  const kid = (s.kids ?? []).find((k) => k.id === kidId)
  if (!kid) return 'legacy'
  const direct = stageOfTextbook(kid.activeTextbookId)
  if (direct !== 'legacy') return direct
  for (const id of kid.textbookIds ?? []) {
    const st = stageOfTextbook(id)
    if (st !== 'legacy') return st
  }
  return 'legacy'
}

export function dailyTargetOf(s: AppState, kidId: string): DailyTarget {
  const plan = planOf(s, kidId)
  const stage = stageOfKid(s, kidId)
  const words = plan.manual === true
    ? { newWords: plan.newWords, reviewWords: plan.reviewWords, dictationWords: plan.dictationWords, followCount: plan.followCount }
    : STAGE_TARGETS[stage]
  return {
    ...words,
    dictationRepeats: plan.dictationRepeats,
    playIntervalSec: plan.playIntervalSec,
    dialogMinutes: plan.dialogMinutes,
    stage,
    source: plan.manual === true ? 'parent' : 'stage',
  }
}

/**
 * 复习量缓冲：`dueAt` 只排序不定量，不能把「今天到期数」直接当任务量（会爆量）。
 * - 到期数 ≤ 目标：按目标补足（未到期只用于补齐，作答时保护其 dueAt 不被提前）；
 * - 到期数 > 目标：分几天消化，每天目标 + max(2, 40%)，且不超过目标的 3 倍。
 */
export function reviewTargetOf(s: AppState, kidId: string, base = dailyTargetOf(s, kidId).reviewWords): number {
  if (base <= 0) return 0
  // 旧夹具 / 旧云包可能缺 kids / progress，此时无积压信息，直接按目标
  if (!Array.isArray(s.kids) || !Array.isArray(s.progress)) return base
  const due = dueCount(s, kidId)
  if (due <= base) return base
  const buffer = Math.max(2, Math.ceil(base * 0.4))
  return Math.min(due, base + buffer, Math.max(base * 3, base + buffer))
}

/**
 * 幂等迁移（每次启动检查）：
 * 1. 完整教材名（任意一本已登记教材）但缺 textbook / textbookId / term 标记 → 按登记表补齐，
 *    否则总览会把它当「自定义单元」重复显示；
 * 2. CSV 早期导入产生过裸名字「Unit N」的自定义单元 → 改名挂到默认教材下。
 * 识别规则来自登记表，不再写死「教科版（广州）(五年级|六年级)」。
 */
function migrateUnits(s: AppState): boolean {
  const bareRe = /^Unit (\d+)$/
  const def = textbookById(DEFAULT_TEXTBOOK_ID)!
  let changed = false
  for (const u of [...s.units]) {
    const hit = findTextbookByUnitName(u.name)
    if (hit) {
      if (u.textbookId !== hit.id || u.textbook !== hit.shortName || u.grade !== hit.grade || u.term !== hit.term) {
        u.textbookId = hit.id
        u.textbook = hit.shortName
        u.grade = hit.grade
        u.term = hit.term
        changed = true
      }
      continue
    }
    const m = u.name.match(bareRe)
    if (!m || u.textbook || !u.grade) continue
    const newName = def.unitPrefix + `Unit ${m[1]}`
    const existing = s.units.find((x) => x.name === newName && x.id !== u.id)
    changed = true
    if (existing) {
      s.items.forEach((i) => { if (i.unitId === u.id) i.unitId = existing.id })
      s.units = s.units.filter((x) => x.id !== u.id)
    } else {
      u.name = newName
      u.textbookId = def.id
      u.textbook = def.shortName
      u.term = def.term
    }
  }
  return changed
}

/** 老孩子没有教材字段：默认学第一本教材，授权范围给全部教材（两个孩子都能选） */
function migrateKids(s: AppState): boolean {
  let changed = false
  for (const k of s.kids) {
    if (!k.activeTextbookId) {
      k.activeTextbookId = DEFAULT_TEXTBOOK_ID
      changed = true
    }
    if (!k.textbookIds || k.textbookIds.length === 0) {
      k.textbookIds = TEXTBOOK_DEFS.map((t) => t.id)
      changed = true
    }
  }
  return changed
}

export function load(): AppState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      const base = defaultState()
      const s: AppState = {
        ...base,
        ...parsed,
        settings: { ...base.settings, ...(parsed.settings || {}) },
      }
      let dirty = migrateUnits(s)
      if (migrateKids(s)) dirty = true
      if (migrateSprints(s)) dirty = true
      if (dirty) save(s)
      return s
    }
  } catch {
    /* corrupted -> reset */
  }
  return defaultState()
}

export function save(s: AppState) {
  localStorage.setItem(KEY, JSON.stringify(s))
}

let current: AppState = load()
const listeners = new Set<() => void>()
let persistHook: (() => void) | null = null

export function setPersistHook(fn: (() => void) | null) {
  persistHook = fn
}

export function getState(): AppState {
  return current
}

export function update(fn: (s: AppState) => void) {
  const draft: AppState = JSON.parse(JSON.stringify(current))
  fn(draft)
  current = draft
  save(current)
  persistHook?.()
  listeners.forEach((l) => l())
}

/* ======== 整包覆盖前的学习域自动备份（11-11 数据丢失事故兜底） ========
 * 云端是单行整包 upsert、localStorage 也没有撤销历史，一旦被旧包覆盖就找不回来。
 * 这里在每次 replaceState 前留一份「本机学习域」快照（不含 6964 条词条的内容域，
 * 体积只有几十 KB～几百 KB，不会撑爆 5MB），家长后台可一键补回。
 * ==================================================================== */
const LEARNING_BACKUP_KEY = 'english-home-learning-backup'

export interface LearningBackup {
  at: number
  reason: string
  counts: Record<string, number>
  data: Partial<AppState>
}

function learningSnapshot(s: AppState): Partial<AppState> {
  const out: Record<string, unknown> = {}
  for (const k of LEARNING_KEYS) out[k as string] = (s as any)[k]
  return out as Partial<AppState>
}

function hasLearningData(snap: Partial<AppState>): boolean {
  return LEARNING_KEYS.some((k) => Array.isArray((snap as any)[k]) && (snap as any)[k].length > 0)
}

export function readLearningBackup(): LearningBackup | null {
  try {
    const raw = localStorage.getItem(LEARNING_BACKUP_KEY)
    if (!raw) return null
    const p = JSON.parse(raw)
    if (p && typeof p.at === 'number' && p.data && hasLearningData(p.data)) return p as LearningBackup
  } catch { /* 坏备份忽略 */ }
  return null
}

export function clearLearningBackup(): void {
  try { localStorage.removeItem(LEARNING_BACKUP_KEY) } catch { /* ignore */ }
}

/**
 * 只有「next 会丢掉本机独有的学习记录」时才写备份。
 * 正常 smartSync 的合并结果是本机超集（只补行不删行），不能留误报提示吓到家长；
 * 云端旧包清空 / 从云端恢复用旧包，才会出现本机独有行。
 */
function backupBeforeOverwrite(next: AppState): void {
  const snap = learningSnapshot(getState())
  if (!hasLearningData(snap)) return
  const nextSnap = learningSnapshot(next)
  let wouldLoseRows = false
  for (const k of LEARNING_KEYS) {
    // 以 next 为底补入本机独有行：added > 0 说明本机有数据会被这次覆盖抹掉
    if (mergeLearningValue(k as string, (nextSnap as any)[k], (snap as any)[k]).added > 0) {
      wouldLoseRows = true
      break
    }
  }
  if (!wouldLoseRows) return
  const json = JSON.stringify(snap)
  const old = readLearningBackup()
  if (old && JSON.stringify(old.data) === json) return
  const counts: Record<string, number> = {}
  for (const k of LEARNING_KEYS) {
    const v = (snap as any)[k]
    if (Array.isArray(v) && v.length) counts[k as string] = v.length
  }
  try {
    localStorage.setItem(LEARNING_BACKUP_KEY, JSON.stringify({
      at: Date.now(), reason: '整包覆盖前自动备份', counts, data: snap,
    }))
  } catch { /* localStorage 满：放弃备份，不影响同步主流程 */ }
}

/**
 * 把最近一次覆盖前的学习域快照补回当前状态（按行去重，冲突保留当前，避免重复计分）。
 * 走 update() → 自动触发 schedulePush，恢复的数据会一并上传云端。
 */
export function restoreLearningBackup(): { keys: number; rows: number } {
  const b = readLearningBackup()
  if (!b) return { keys: 0, rows: 0 }
  let keys = 0
  let rows = 0
  update((s) => {
    for (const k of LEARNING_KEYS) {
      const cur = (s as any)[k]
      const r = mergeLearningValue(k as string, cur, (b.data as any)[k])
      if (JSON.stringify(r.value) !== JSON.stringify(cur)) {
        (s as any)[k] = r.value
        rows += r.added
        keys++
      }
    }
  })
  return { keys, rows }
}

/* ======== 删除墓碑（第 ④ 层，根除已删内容被旧设备整包复活） ========
 * 一台从没同步过的旧设备、或线上旧客户端，把「删除前整包」回传时，该行在基线里
 * 已不存在，旧合并逻辑会把它判成「新增」而复活。墓碑是独立于内容数组的「删除记忆」：
 * 业务主键集合，跨设备取并集、永不复活。重新导入同一条目会自动从墓碑摘除，
 * 所以整册覆盖 / 家长重加不受影响。
 * ================================================================ */

export function addTombstones(s: AppState, keys: string[]): void {
  const cur = new Set(s.tombstones ?? [])
  for (const k of keys) cur.add(k)
  s.tombstones = [...cur]
}

export function removeTombstones(s: AppState, keys: string[]): void {
  if (!s.tombstones?.length) return
  const rm = new Set(keys)
  s.tombstones = s.tombstones.filter((k) => !rm.has(k))
}

/** 由内容行 id 反查其墓碑业务键（items 需单元在 s.units 中可解析名字） */
export function itemTombstoneKeys(s: AppState, ids: string[]): string[] {
  const set = new Set(ids)
  return s.items.filter((i) => set.has(i.id)).map((i) => contentRowKey('items', i, s))
}

/** 删除词条：同时清学习进度并登记墓碑 */
export function deleteItems(s: AppState, ids: string[]): void {
  const keys = itemTombstoneKeys(s, ids)
  s.items = s.items.filter((i) => !ids.includes(i.id))
  s.progress = s.progress.filter((p) => !ids.includes(p.itemId))
  addTombstones(s, keys)
}

/** 删除商品并登记墓碑 */
export function deleteProduct(s: AppState, id: string): void {
  const p = s.products.find((x) => x.id === id)
  if (p) addTombstones(s, [contentRowKey('products', p, s)])
  s.products = s.products.filter((x) => x.id !== id)
}

/** 删除孩子：同时清其计划并登记孩子 + 计划的墓碑 */
export function deleteKid(s: AppState, id: string): void {
  const k = s.kids.find((x) => x.id === id)
  if (k) addTombstones(s, [contentRowKey('kids', k, s), `plans|${id}`])
  s.kids = s.kids.filter((x) => x.id !== id)
  s.plans = s.plans.filter((p) => p.kidId !== id)
}

/** 重新导入 / 重加某词条时，从墓碑摘除其键，避免被墓碑过滤挡住 */
export function unTombstoneItems(s: AppState, specs: Array<{ unitId: string; en: string; source?: 'official' | 'parent' }>): void {
  const keys = specs.map((sp) =>
    contentRowKey('items', { unitId: sp.unitId, en: sp.en, source: sp.source ?? 'official' } as any, s),
  )
  removeTombstones(s, keys)
}

export function replaceState(next: AppState) {
  backupBeforeOverwrite(next)
  const base = defaultState()
  current = {
    ...base,
    ...next,
    sprints: Array.isArray(next.sprints) ? next.sprints : [],
    sprintRewards: Array.isArray(next.sprintRewards) ? next.sprintRewards : [],
    sprintStarRewards: Array.isArray(next.sprintStarRewards) ? next.sprintStarRewards : [],
    daysOff: Array.isArray(next.daysOff) ? next.daysOff : [],
    badges: Array.isArray(next.badges) ? next.badges : [],
    parentFollows: Array.isArray(next.parentFollows) ? next.parentFollows : [],
    settings: { ...base.settings, ...(next.settings || {}) },
  }
  save(current)
  listeners.forEach((l) => l())
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function getLog(s: AppState, kidId: string, date: string): DailyLog | undefined {
  return s.logs.find((l) => l.kidId === kidId && l.date === date)
}

export function taskLabel(key: TaskKey, plan: Pick<Plan, 'newWords' | 'reviewWords' | 'followCount' | 'dictationWords'>): string {
  if (key === 'learn') return `翻卡学新词 ${plan.newWords} 个`
  if (key === 'review') return `复习巩固 ${plan.reviewWords} 个`
  if (key === 'follow') return `跟读练习 ${plan.followCount} 个`
  return `听写 ${plan.dictationWords} 个`
}

/**
 * 按当前计划生成 / 修正当天任务。
 * 关键约束：一旦孩子已**开始或完成**当天的某个任务，就不再变动该 DailyLog 的任务结构，
 * 否则家长中途改计划会把「已完成」的当天打回未完成，追溯打断连续打卡（见 P1 B5）。
 *   · 不存在 → 按当前 plan 新建；
 *   · 已存在但未开始（无任何 task done）→ 完全按当前 plan 重建（补缺失 + 删已不安排的类型）；
 *   · 已存在且已开始/已完成 → 保持原结构不变。
 */
export function ensureLog(s: AppState, kid: Kid, date: string): DailyLog {
  const plan = dailyTargetOf(s, kid.id)
  // 复习卡片数按缓冲后的目标显示，避免「标签写 5 个、实际发 8 个」
  const labelPlan = { ...plan, reviewWords: reviewTargetOf(s, kid.id, plan.reviewWords) }
  const wanted: TaskKey[] = []
  if (plan.newWords > 0) wanted.push('learn')
  if (plan.reviewWords > 0) wanted.push('review')
  if (plan.followCount > 0) wanted.push('follow')
  if (plan.dictationWords > 0) wanted.push('dictation')

  let log = getLog(s, kid.id, date)
  if (!log) {
    const tasks: DayTask[] = wanted.map((key) => ({ key, label: taskLabel(key, labelPlan), done: false }))
    log = { kidId: kid.id, date, tasks, creditsEarned: 0, allDone: false }
    s.logs.push(log)
    return log
  }
  // 当天已开始（有任务被标记为完成）：不再追溯改动，保护已完成的今日打卡与连续打卡
  if (log.tasks.some((t) => t.done)) return log
  // 当天尚未开始：按最新计划重建，避免「已删任务仍要求做」或结构落后
  const prev = new Map(log.tasks.map((t) => [t.key, t]))
  log.tasks = wanted.map((key) => prev.get(key) ?? { key, label: taskLabel(key, labelPlan), done: false })
  log.allDone = false
  return log
}

/** 单条流水的额度种类：旧数据无 kind 一律按成就币，保证历史余额一分不变 */
export function kindOf(e: LedgerEntry): CreditKind {
  return e.kind === 'ability' || e.kind === 'heart' ? e.kind : 'coin'
}

/**
 * 三本账拆分（C1 结构层）：能力星 / 成就币 / 心意分各自累计。
 * 旧流水无 kind → 全部归入 coin，因此余额与上线前完全一致。
 */
export function creditBreakdown(s: AppState, kidId: string): { ability: number; coin: number; heart: number } {
  const out = { ability: 0, coin: 0, heart: 0 }
  for (const e of s.ledger) {
    if (e.kidId !== kidId) continue
    out[kindOf(e)] += e.delta
  }
  return out
}

/**
 * 统一可用额口径（批次0 → C1）：可花额度 - 储蓄 - 待审批兑换。
 * C1 起能力星 ⭐ 不可消费，从可花额中剔除；旧流水都归 coin，故现有口径不变。
 * excludeRedemptionId 用于审批时排除本笔自身，避免「本笔还没批就先占用自己」。
 * 不在这里钳位——调用方 decide() 需要拿未钳位值与 cost 比较。
 */
export function availableOf(s: AppState, kidId: string, excludeRedemptionId?: string): number {
  const entries = s.ledger.filter((e) => e.kidId === kidId && kindOf(e) !== 'ability')
  const total = entries.reduce((a, e) => a + e.delta, 0)
  const saved = entries.filter((e) => e.saved).reduce((a, e) => a + e.delta, 0)
  const pending = s.redemptions
    .filter((r) => r.kidId === kidId && r.status === 'pending' && r.id !== excludeRedemptionId)
    .reduce((a, r) => a + r.cost, 0)
  return total - saved - pending
}

/**
 * 余额快照。total 仍是三本账总和（含不可花的能力星，供 HUD 显示总成长），
 * spendable 只含可消费额度，与兑换口径一致。旧数据下 total/spendable 与 C1 前完全相同。
 */
export function balanceOf(s: AppState, kidId: string): { total: number; saved: number; spendable: number } {
  const entries = s.ledger.filter((e) => e.kidId === kidId)
  const total = entries.reduce((a, e) => a + e.delta, 0)
  const saved = entries.filter((e) => e.saved && kindOf(e) !== 'ability').reduce((a, e) => a + e.delta, 0)
  return { total, saved, spendable: Math.max(0, availableOf(s, kidId)) }
}

/** kind 默认 coin：现有所有发分点不改一行即为成就币；C2 起能力星显式传 'ability' */
export function addCredits(s: AppState, kidId: string, delta: number, reason: string, saved = false, kind: CreditKind = 'coin') {
  const entry: LedgerEntry = { id: uid(), kidId, ts: Date.now(), delta, reason, saved, kind }
  s.ledger.push(entry)
}

/**
 * 能力星等级表（拍板数值）：0/20/50/100/200/350/550/800，8 级、只升不降。
 * 用累计能力星（含负分扣减后的净值）判定；常量不放 Settings，避免多设备字段冲突。
 */
export const ABILITY_LEVELS = [
  { level: 1, name: '学徒', min: 0 },
  { level: 2, name: '识字', min: 20 },
  { level: 3, name: '熟手', min: 50 },
  { level: 4, name: '熟语', min: 100 },
  { level: 5, name: '精通', min: 200 },
  { level: 6, name: '达人', min: 350 },
  { level: 7, name: '大师', min: 550 },
  { level: 8, name: '宗师', min: 800 },
] as const

/** 由累计能力星求等级与距下一级进度，供 C3 HUD 用；星为负时按 0 处理 */
export function abilityLevelOf(stars: number): { level: number; name: string; min: number; next: number | null; progress: number } {
  const v = Math.max(0, stars)
  let i = 0
  for (let j = ABILITY_LEVELS.length - 1; j >= 0; j--) {
    if (v >= ABILITY_LEVELS[j].min) { i = j; break }
  }
  const cur = ABILITY_LEVELS[i]
  const next = i + 1 < ABILITY_LEVELS.length ? ABILITY_LEVELS[i + 1] : null
  const progress = next ? Math.min(1, Math.max(0, (v - cur.min) / (next.min - cur.min))) : 1
  return { level: cur.level, name: cur.name, min: cur.min, next: next?.min ?? null, progress }
}

/** 心意分面值枚举与周上限（拍板）：自由输入必然通胀，C2/C3 UI 用枚举而非输入框 */
export const HEART_VALUES = [1, 3, 5, 10, -5] as const
export const HEART_WEEKLY_CAP = 30

/* ======== 积分体系 C2：能力星发放规则（拍板 §2.2 / 红线） ======== */

/** 单笔能力星面值：最高单笔 +5（单元挑战满分），答错每日累计封顶 −5 */
export const ABILITY_REWARD = {
  reviewCorrect: 1,
  reviewWrong: -1,
  followPass: 2,
  sprintFull: 5,
  dailyPenaltyCap: 5,
} as const

/** 当日已扣能力星（正数；只数 kind=ability 的负流水） */
export function abilityPenaltyToday(s: AppState, kidId: string, date = today()): number {
  return s.ledger
    .filter((e) => e.kidId === kidId && kindOf(e) === 'ability' && e.delta < 0 && fmtDate(new Date(e.ts)) === date)
    .reduce((a, e) => a - e.delta, 0)
}

/**
 * 复习答对 / 答错发能力星。
 * - 答对 +1：只在该条**到期后**答对才给（防提前刷）；`dueAt` 缺省视为已到期（旧数据兼容）。
 * - 答错 −1：仅家长开启 `abilityPenalty` 的孩子扣（老二默认不扣），当日累计封顶 −5。
 * 返回本次实际发放的星数（便于轻提示 / 测试），不在这里写 DailyLog。
 */
export function rewardReviewStar(s: AppState, kid: Kid, itemId: string, kind: AnswerKind, dueAt?: number): number {
  if (kind === 'known') {
    if (dueAt != null && dueAt > endOfToday()) return 0
    addCredits(s, kid.id, ABILITY_REWARD.reviewCorrect, `复习掌握：${itemId}`, false, 'ability')
    return ABILITY_REWARD.reviewCorrect
  }
  if (kind === 'wrong' && kid.abilityPenalty === true) {
    const used = abilityPenaltyToday(s, kid.id)
    const room = ABILITY_REWARD.dailyPenaltyCap - used
    if (room <= 0) return 0
    const delta = -Math.min(1, room)
    addCredits(s, kid.id, delta, `复习答错：${itemId}`, false, 'ability')
    return delta
  }
  return 0
}

/** 跟读达标发 +2 能力星；达标口径：评测分 ≥80，无评测分时自评 3「很好」视为达标 */
export function rewardFollowStar(s: AppState, kidId: string, itemId: string, e: FollowEntry): number {
  const pass = typeof e.score === 'number' ? e.score >= 80 : e.selfScore === 3
  if (!pass) return 0
  addCredits(s, kidId, ABILITY_REWARD.followPass, `跟读达标：${itemId}`, false, 'ability')
  return ABILITY_REWARD.followPass
}

/** 心意分本周已发合计（自然周周一 00:00 起算），用于单周 +30 上限校验 */
export function heartWeeklyUsed(s: AppState, kidId: string, now = new Date()): number {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  return s.ledger
    .filter((e) => e.kidId === kidId && kindOf(e) === 'heart' && e.delta > 0 && e.ts >= start.getTime())
    .reduce((a, e) => a + e.delta, 0)
}

/** 家长手动发心意分前校验：面值必须在枚举内，且本周累计不得超 +30 */
export function heartGrantError(s: AppState, kidId: string, delta: number, now = new Date()): string | null {
  if (!(HEART_VALUES as readonly number[]).includes(delta)) return '心意分只能选 +1 / +3 / +5 / +10 / −5。'
  if (delta > 0 && heartWeeklyUsed(s, kidId, now) + delta > HEART_WEEKLY_CAP) {
    return `本周心意分已达上限 +${HEART_WEEKLY_CAP}，下周再发。`
  }
  return null
}

/** 习惯 / 挑战型徽章定义：事实型徽章仍在 creditsView 只读派生，这两类需要自评确认 / 可重置 */
export interface BadgeMeta { code: string; icon: string; title: string; desc: string }

export const HABIT_BADGES: BadgeMeta[] = [
  { code: 'habit7', icon: '🗓️', title: '日日见', desc: '连续 7 天完成每日目标（孩子申请，家长确认）' },
  { code: 'habitSpeak5', icon: '🗣️', title: '开口周', desc: '一周里 5 天开口跟读（孩子申请，家长确认）' },
]

export const CHALLENGE_BADGES: BadgeMeta[] = [
  { code: 'challenge100', icon: '🏔️', title: '百词关', desc: '累计见过 100 个词，家长可重置再来一轮' },
  { code: 'challengeSprint10', icon: '🧗', title: '十关通', desc: '完成 10 个单元挑战，家长可重置再来一轮' },
]

export function badgeRowId(kidId: string, code: string): string {
  return `${kidId}|${code}`
}

/** 孩子自评申请习惯徽章；重复申请不覆盖已有状态 */
export function requestBadge(s: AppState, kidId: string, code: string): void {
  if (!HABIT_BADGES.some((b) => b.code === code)) return
  s.badges = s.badges ?? []
  const id = badgeRowId(kidId, code)
  const row = s.badges.find((x) => x.id === id)
  if (row) return
  s.badges.push({ id, kidId, code, status: 'pending', createdAt: Date.now() })
}

/** 家长确认习惯徽章 */
export function confirmBadge(s: AppState, kidId: string, code: string): void {
  s.badges = s.badges ?? []
  const id = badgeRowId(kidId, code)
  const row = s.badges.find((x) => x.id === id)
  if (row) { row.status = 'confirmed'; row.confirmedAt = Date.now(); return }
  s.badges.push({ id, kidId, code, status: 'confirmed', createdAt: Date.now(), confirmedAt: Date.now() })
}

/** 家长登记亲子同词挑战成绩：0–100，仅供两人对比，不写 s.follows / 不发学分 */
export function addParentFollow(s: AppState, kidId: string, itemId: string, en: string, score: number): void {
  if (!itemId || !Number.isFinite(score)) return
  s.parentFollows = s.parentFollows ?? []
  s.parentFollows.push({ id: uid(), kidId, itemId, en, score: Math.max(0, Math.min(100, Math.round(score))), ts: Date.now() })
}

/** 家长重置挑战徽章；之后要等新一轮达成才重新亮起 */
export function resetBadge(s: AppState, kidId: string, code: string): void {
  s.badges = s.badges ?? []
  const id = badgeRowId(kidId, code)
  const row = s.badges.find((x) => x.id === id)
  if (row) { row.status = 'reset'; row.resetAt = Date.now(); return }
  s.badges.push({ id, kidId, code, status: 'reset', createdAt: Date.now(), resetAt: Date.now() })
}

/** 心意分撤销窗口：24 小时（超出只能家长再发一笔负值冲正） */
export const HEART_REVERSE_WINDOW_MS = 24 * 60 * 60 * 1000

export function heartReversalError(s: AppState, kidId: string, ledgerId: string, now = new Date()): string | null {
  const e = (s.ledger ?? []).find((x) => x.id === ledgerId)
  if (!e || e.kidId !== kidId) return '找不到这笔心意分。'
  if (kindOf(e) !== 'heart' || e.delta <= 0) return '只能撤销家长发放的正向心意分。'
  if (e.reversalOf) return '撤销记录不能再次撤销。'
  if ((s.ledger ?? []).some((x) => x.reversalOf === e.id)) return '这笔心意分已经撤销过了。'
  if (now.getTime() - e.ts > HEART_REVERSE_WINDOW_MS) return '超过 24 小时，不能再撤销。'
  return null
}

/**
 * 撤销一笔 24h 内的心意分：写一笔带 `reversalOf` 的负向新流水，历史原笔保留、可见、可审计。
 * 不改写 ledger 既有行，也不退回转账储蓄罐——撤销只针对家长奖励本身。
 */
export function revokeHeart(s: AppState, kidId: string, ledgerId: string, now = new Date()): string | null {
  const err = heartReversalError(s, kidId, ledgerId, now)
  if (err) return err
  const e = s.ledger.find((x) => x.id === ledgerId)!
  addCredits(s, kidId, -e.delta, `撤销家长奖励：${e.reason.replace(/^家长奖励：/, '')}`, false, 'heart')
  const rev = s.ledger[s.ledger.length - 1]
  rev.ts = now.getTime()
  rev.reversalOf = e.id
  return null
}

/** 请假日键：`kidId|YYYY-MM-DD` */
export function dayOffKey(kidId: string, date: string): string {
  return `${kidId}|${date}`
}

export function isDayOff(s: AppState, kidId: string, date: string): boolean {
  return (s.daysOff ?? []).includes(dayOffKey(kidId, date))
}

export function setDayOff(s: AppState, kidId: string, date: string, off: boolean): void {
  const cur = new Set(s.daysOff ?? [])
  const key = dayOffKey(kidId, date)
  if (off) cur.add(key)
  else cur.delete(key)
  s.daysOff = [...cur]
}

/**
 * 连续打卡（C2 口径）：**当天任一任务完成即达成**（`log.achieved`），不再要求全部完成。
 * 旧 log 无 achieved → 回退 allDone，历史连续天数不追溯重算。
 * 请假日跳过（既不加也不打断）；家长关闭 streakEnabled 的孩子不计连续打卡。
 */
export function streakOf(s: AppState, kidId: string): number {
  const kid = (s.kids ?? []).find((k) => k.id === kidId)
  if (kid && kid.streakEnabled === false) return 0
  let streak = 0
  const d = new Date()
  const achieved = (date: string) => {
    const l = getLog(s, kidId, date)
    return !!l && (l.achieved ?? l.allDone) && !isDayOff(s, kidId, date)
  }
  if (!achieved(fmtDate(d))) d.setDate(d.getDate() - 1)
  for (;;) {
    const key = fmtDate(d)
    // 请假日透明跳过：既不增长也不打断（累计请假不惩罚）
    if (isDayOff(s, kidId, key)) {
      d.setDate(d.getDate() - 1)
      continue
    }
    if (!achieved(key)) break
    streak++
    d.setDate(d.getDate() - 1)
  }
  return streak
}

const unitOrder = (s: AppState) => {
  const m = new Map(s.units.map((u) => [u.id, u.order]))
  return (a: Item, b: Item) => (m.get(a.unitId) ?? 999) - (m.get(b.unitId) ?? 999) || a.createdAt - b.createdAt
}

/**
 * 孩子当前学习范围内可见的词条。
 * 家长可授权多本教材（textbookIds），孩子端切换 activeTextbookId 决定当前只学哪一本；
 * 未登记教材的自定义单元归入默认教材，避免升级后旧词条凭空消失。
 * 所有 pick* / dueCount 都必须走这里，否则两个孩子会混用同一个词池。
 */
export function scopedItems(s: AppState, kidId: string): Item[] {
  const kid = s.kids.find((k) => k.id === kidId)
  const allowed = kid?.textbookIds?.length ? kid.textbookIds : TEXTBOOK_DEFS.map((t) => t.id)
  const active = kid?.activeTextbookId
  const scope = new Set(active && allowed.includes(active) ? [active] : allowed)
  // 需求 4.1：孩子还能在指定教材里只学某一个 Unit。单元名必须来自登记表，
  // 换教材后残留的旧单元名会被忽略（退回整本），不会让孩子面对一个空词池。
  const activeDef = textbookById(active)
  const wantUnit = kid?.activeUnit && activeDef?.units.includes(kid.activeUnit)
    ? activeDef.unitPrefix + kid.activeUnit
    : undefined
  const unitIds = new Set(
    s.units
      .filter((u) => {
        const tid = unitTextbookId(u)
        if (!(tid ? scope.has(tid) : scope.has(DEFAULT_TEXTBOOK_ID))) return false
        return wantUnit ? u.name === wantUnit : true
      })
      .map((u) => u.id),
  )
  return s.items.filter((i) => unitIds.has(i.unitId))
}

export function pickLearnItems(s: AppState, kidId: string, n: number): Item[] {
  const learned = new Set(s.progress.filter((p) => p.kidId === kidId && p.seen > 0).map((p) => p.itemId))
  return scopedItems(s, kidId).filter((i) => !learned.has(i.id)).sort(unitOrder(s)).slice(0, Math.max(0, n))
}

/** 到期复习：已到 dueAt 的优先（早到期在前），不够再用未到期的按最近到期补 */
export function pickReviewItems(s: AppState, kidId: string, n: number): Item[] {
  const byId = new Map(scopedItems(s, kidId).map((i) => [i.id, i]))
  const limit = endOfToday()
  const pros = s.progress.filter((p) => p.kidId === kidId && p.seen > 0 && byId.has(p.itemId))
  const due = pros
    .filter((p) => (p.dueAt ?? 0) <= limit)
    .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0) || b.wrong - a.wrong || a.lastAt - b.lastAt)
  const future = pros
    .filter((p) => (p.dueAt ?? 0) > limit)
    .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0))
  return [...due, ...future].slice(0, Math.max(0, n)).map((p) => byId.get(p.itemId)!).filter(Boolean)
}

/** 今天到期的复习词数（含从未调度过的旧数据） */
export function dueCount(s: AppState, kidId: string): number {
  const limit = endOfToday()
  const ids = new Set(scopedItems(s, kidId).map((i) => i.id))
  return s.progress.filter((p) => p.kidId === kidId && p.seen > 0 && ids.has(p.itemId) && (p.dueAt ?? 0) <= limit).length
}

function ensureProgress(s: AppState, kidId: string, itemId: string): ItemProgress {
  let p = s.progress.find((x) => x.kidId === kidId && x.itemId === itemId)
  if (!p) {
    p = { kidId, itemId, seen: 0, known: 0, wrong: 0, weak: false, lastAt: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 }
    s.progress.push(p)
  }
  if (typeof p.ease !== 'number') p.ease = 2.5
  if (typeof p.reps !== 'number') p.reps = 0
  if (typeof p.interval !== 'number') p.interval = 0
  return p
}

/**
 * 简化版 SM-2：
 * - 答对：间隔 1 天 → 3 天 → interval×ease 递增，ease 每次 +0.05（上限 2.8）
 * - 不确定（翻卡"再看看"）：重新从 1 天开始，ease 轻微下调，不算遗忘
 * - 答错（听写写错）：重置间隔，ease -0.2（下限 1.3），记一次遗忘
 */
function applySchedule(p: ItemProgress, kind: AnswerKind) {
  const ease = p.ease ?? 2.5
  if (kind === 'known') {
    p.reps = (p.reps ?? 0) + 1
    if (p.reps === 1) p.interval = 1
    else if (p.reps === 2) p.interval = 3
    else p.interval = Math.min(180, Math.max(1, Math.round((p.interval ?? 1) * ease)))
    p.ease = Math.min(2.8, ease + 0.05)
    if (p.wrong === 0) p.weak = false
  } else if (kind === 'unsure') {
    p.reps = 0
    p.interval = 1
    p.ease = Math.max(1.3, ease - 0.1)
    p.weak = true
  } else {
    p.reps = 0
    p.interval = 1
    p.ease = Math.max(1.3, ease - 0.2)
    p.lapses = (p.lapses ?? 0) + 1
    p.weak = true
  }
  const due = new Date()
  due.setHours(0, 0, 0, 0)
  due.setDate(due.getDate() + Math.max(1, p.interval ?? 1))
  p.dueAt = due.getTime()
  p.lastAt = Date.now()
}

export function recordAnswer(s: AppState, kidId: string, itemId: string, kind: AnswerKind) {
  const p = ensureProgress(s, kidId, itemId)
  p.seen++
  if (kind === 'known') p.known++
  else if (kind === 'wrong') p.wrong++
  applySchedule(p, kind)
}

/** 作答前快照，用于「上一个」回退改答案时撤销上一次记录 */
export function snapshotProgress(s: AppState, kidId: string, itemId: string): ItemProgress | null {
  const p = s.progress.find((x) => x.kidId === kidId && x.itemId === itemId)
  return p ? (JSON.parse(JSON.stringify(p)) as ItemProgress) : null
}

export function restoreProgress(s: AppState, kidId: string, itemId: string, snap: ItemProgress | null) {
  const i = s.progress.findIndex((x) => x.kidId === kidId && x.itemId === itemId)
  if (snap) {
    if (i >= 0) s.progress[i] = snap
    else s.progress.push(snap)
  } else if (i >= 0) {
    s.progress.splice(i, 1)
  }
}

export function pickDictationItems(s: AppState, kidId: string, n: number): Item[] {
  const byId = new Map(scopedItems(s, kidId).map((i) => [i.id, i]))
  const limit = endOfToday()
  const pros = s.progress.filter((p) => p.kidId === kidId && p.seen > 0 && byId.has(p.itemId))
  // 听写优先写"该复习的词"，其次最久没碰的词
  const due = pros.filter((p) => (p.dueAt ?? 0) <= limit).sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0))
  const rest = pros.filter((p) => (p.dueAt ?? 0) > limit).sort((a, b) => a.lastAt - b.lastAt)
  return [...due, ...rest].slice(0, Math.max(0, n)).map((p) => byId.get(p.itemId)!).filter(Boolean)
}

export function normalizeAnswer(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\-–—]/g, ' ') // 连字符/破折号当作空格，让 ice-cream 与 ice cream 等价
    .replace(/[.,!?;:'"’“”]/g, '') // 其余标点忽略
    .replace(/\s+/g, ' ')
    .trim()
}

export function recordDictation(s: AppState, kidId: string, date: string, entries: DictationEntry[]): DictationRecord {
  const rec: DictationRecord = { id: uid(), kidId, date, ts: Date.now(), entries }
  s.dictations.push(rec)
  for (const e of entries) {
    const p = ensureProgress(s, kidId, e.itemId)
    p.seen++
    if (e.correct) {
      p.known++
      applySchedule(p, 'known')
    } else {
      p.wrong++
      applySchedule(p, 'wrong')
    }
  }
  return rec
}

/** 跟读素材：优先句子/词组（练语流），其次单词；都从学过的词里挑，不够才放宽 */
export function pickFollowItems(s: AppState, kidId: string, n: number): Item[] {
  const learnedIds = new Set(s.progress.filter((p) => p.kidId === kidId && p.seen > 0).map((p) => p.itemId))
  const all = scopedItems(s, kidId)
  const pool = all.filter((i) => learnedIds.has(i.id))
  const source = pool.length >= n ? pool : all
  const limit = endOfToday()
  const ranked = source
    .map((item) => {
      const p = s.progress.find((x) => x.kidId === kidId && x.itemId === item.id)
      return { item, due: (p?.dueAt ?? 0) <= limit ? 0 : 1, score: p?.known ?? 0 }
    })
    .sort((a, b) => a.due - b.due || a.score - b.score)
    .map((x) => x.item)
  const long = ranked.filter((i) => i.type !== 'word')
  const short = ranked.filter((i) => i.type === 'word')
  return [...long, ...short].slice(0, Math.max(0, n))
}

export function recordFollow(s: AppState, kidId: string, date: string, entries: FollowEntry[]): FollowRecord {
  const rec: FollowRecord = { id: uid(), kidId, date, ts: Date.now(), entries }
  s.follows.push(rec)
  for (const e of entries) {
    // 自评：3 好 → 通过；2 还行 / 1 再练练 → 明天再来
    recordAnswer(s, kidId, e.itemId, e.selfScore === 3 ? 'known' : 'unsure')
    if (e.selfScore === 1) {
      const p = s.progress.find((x) => x.kidId === kidId && x.itemId === e.itemId)
      if (p) {
        p.weak = true
        p.lapses = (p.lapses ?? 0) + 1
      }
    }
  }
  return rec
}

/** 连续打卡奖励周期：默认 7 天，旧数据 / 0 / 负数一律回落 7 */
export function streakDaysOf(s: AppState): number {
  const n = s.settings.streakDays
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 7
}

/** 今日全勤额外奖励（方案 §2.3）；常量不放 Settings，避免扩大 syncMerge 字段冲突面 */
export const FULL_ATTENDANCE_BONUS = 3

/**
 * 完成一项今日任务并发分。
 * 批次0 修口径：回调回传「本次增量 delta」与「当天累计 dayTotal」两个数——
 * 旧版只回传 log.creditsEarned（当天累计），调用方拿它弹「+N 学分」会把累计当本次增量显示错。
 * C2 口径（方案 §2.3）：**任一任务完成即当日达成**（achieved），连续打卡看达成不看全勤；
 * 全部完成仍发 baseCredit，另外给「今日全勤」+3。周期奖励在首次达成时判定，避免首日全勤前漏发。
 * 注意：听写全对那笔由 KidApp 在 completeTask 之外单独发，不在这里的 delta 内（见 KidApp 提交点）。
 */
export function completeTask(
  s: AppState, kid: Kid, date: string, key: TaskKey,
  creditsEarnedHint: (delta: number, dayTotal: number) => void,
) {
  const log = getLog(s, kid.id, date)
  if (!log) return
  const t = log.tasks.find((x) => x.key === key)
  if (!t || t.done) return
  t.done = true
  const before = log.creditsEarned
  const taskCredit = s.settings.taskCredit
  addCredits(s, kid.id, taskCredit, `完成任务：${t.label}`)
  log.creditsEarned += taskCredit

  // C2：任一任务完成 → 当日达成。只在「首次达成」这一刻判定连续打卡周期奖励，
  // 之后补做其他任务不再重复判定（幂等）。
  if (!log.achieved) {
    log.achieved = true
    const streak = streakOf(s, kid.id)
    const cycle = streakDaysOf(s)
    if (streak > 0 && streak % cycle === 0) {
      addCredits(s, kid.id, s.settings.streakBonus, `连续打卡 ${streak} 天奖励`)
      log.creditsEarned += s.settings.streakBonus
    }
  }
  if (log.tasks.every((x) => x.done) && !log.allDone) {
    log.allDone = true
    addCredits(s, kid.id, s.settings.baseCredit, '完成今日全部任务')
    log.creditsEarned += s.settings.baseCredit
    addCredits(s, kid.id, FULL_ATTENDANCE_BONUS, '今日全勤')
    log.creditsEarned += FULL_ATTENDANCE_BONUS
  }
  creditsEarnedHint(log.creditsEarned - before, log.creditsEarned)
}

/* ---------------- 报告统计 ---------------- */

/**
 * 报告口径：按教材取词条。不传 textbookId 时返回全部，保持历史汇总口径不变。
 * 未登记教材的自定义单元与 scopedItems 一致，归入默认教材，旧词条不会凭空消失。
 */
export function itemsForTextbook(s: AppState, textbookId?: string): Item[] {
  if (!textbookId) return s.items
  const unitIds = new Set(
    s.units
      .filter((u) => (unitTextbookId(u) ?? DEFAULT_TEXTBOOK_ID) === textbookId)
      .map((u) => u.id),
  )
  return s.items.filter((i) => unitIds.has(i.unitId))
}

/* ---------------- 单元挑战（原「单元冲刺」，独立于每日任务 / DailyLog） ---------------- */

/** 旧数据 / 云端整包可能缺 sprints 字段，读前确保是数组 */
export function migrateSprints(s: AppState): boolean {
  if (!Array.isArray(s.sprints)) { s.sprints = []; return true }
  return false
}

/**
 * 单元挑战选词：按教材 + 多个单元 + 类型过滤，并按单元在登记表里的顺序排序。
 * mode='review' 只取孩子已经见过（seen>0）的词，用于「单元自测 / 过关」；
 * mode='all' 取全部（含未学的），用于「整单元过一遍」。
 */
export function itemsForUnits(
  s: AppState, kidId: string, textbookId: string, unitNames: string[], typeFilter: ItemType[], mode: 'all' | 'review',
): Item[] {
  const def = textbookById(textbookId)
  const prefix = def?.unitPrefix ?? ''
  // 挑战存的 unitNames 是登记表里的短名（如 'Unit 1'），单元名带教材前缀，需还原再匹配
  const fullNames = new Set(unitNames.map((u) => prefix + u))
  const types = new Set(typeFilter)
  const unitIndex = new Map((def?.units ?? []).map((u, i) => [prefix + u, i]))
  const seen = new Set(
    s.progress.filter((p) => p.kidId === kidId && p.seen > 0).map((p) => p.itemId),
  )
  const unitNameById = new Map(s.units.map((u) => [u.id, u.name]))
  return s.units
    .filter((u) => fullNames.has(u.name) && (unitTextbookId(u) ?? DEFAULT_TEXTBOOK_ID) === textbookId)
    .flatMap((u) => s.items.filter((i) => i.unitId === u.id))
    .filter((i) => types.has(i.type))
    .filter((i) => mode === 'all' || seen.has(i.id))
    .sort((a, b) => {
      const ia = unitIndex.get(unitNameById.get(a.unitId) ?? '') ?? 999
      const ib = unitIndex.get(unitNameById.get(b.unitId) ?? '') ?? 999
      return ia - ib
    })
}

/**
 * 单元挑战写 SM-2 进度：更新 seen / known / wrong / lastAt，并做间隔调度。
 * 但与「今天任务」不同：未到期的词不往前移动 dueAt，避免「一天过完整个单元
 * → 明天大量已学词同时到期 → 超出每日复习上限」的复习雪崩。新词与已到期词照常调度。
 * 不在此处发放学分（由通关时的 awardSprintCredits 统一结算）/ 不写 DailyLog / 不动连续打卡。
 */
export function recordSprintExposure(s: AppState, kidId: string, itemId: string, kind: AnswerKind) {
  const p = ensureProgress(s, kidId, itemId)
  p.seen++
  if (kind === 'known') p.known++
  else if (kind === 'wrong') p.wrong++
  const wasDue = p.dueAt != null && p.dueAt <= endOfToday()
  const prevDue = p.dueAt
  applySchedule(p, kind)
  // 非到期词在「认识/再看看」时保持原 dueAt，避免复习雪崩；
  // 但「答错」是明确不会的弱项，必须提前到近期复习，不恢复 dueAt。
  if (!wasDue && prevDue != null && kind !== 'wrong') p.dueAt = prevDue
}

export function upsertSprint(s: AppState, sp: UnitSprint) {
  if (!Array.isArray(s.sprints)) s.sprints = []
  const i = s.sprints.findIndex((x) => x.id === sp.id)
  if (i >= 0) s.sprints[i] = sp
  else s.sprints.push(sp)
}

export function removeSprint(s: AppState, id: string) {
  if (!Array.isArray(s.sprints)) s.sprints = []
  s.sprints = s.sprints.filter((x) => x.id !== id)
}

/* ---------------- 单元挑战学分（2026-11-09 19:46 拍板） ---------------- */

/** 单元挑战默认学分（旧数据 / 未配置时的兜底常量，保持导出兼容既有调用与脚本） */
export const SPRINT_UNIT_CREDIT = 10

/** 每完成一个单元挑战发的学分：家长可在「学分规则」里改，缺省 / 0 / 负数回落默认 10 */
export function sprintUnitCreditOf(s: AppState): number {
  const n = s.settings.sprintUnitCredit
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : SPRINT_UNIT_CREDIT
}

export function sprintRewardKey(kidId: string, textbookId: string, unitName: string): string {
  return `${kidId}|${textbookId}|${unitName}`
}

/** 已领过学分的单元键；旧数据 / 云端整包缺字段时按空数组处理 */
export function sprintRewardedUnits(s: AppState): string[] {
  return Array.isArray(s.sprintRewards) ? s.sprintRewards : []
}

/**
 * 结算一次已全部过关的单元挑战：逐个 Unit 发分，返回本次实发**成就币**。
 * 幂等（按 sprintRewards 去重），可在「完成」按钮里安全调用；只写 ledger 与发分标记，
 * 不写 DailyLog / 不调 completeTask，因此不影响今日完成与连续打卡。
 *
 * C2（方案 §2.2）：全程无「再看看 / 答错」时，每个新 Unit 另发 +5 能力星（最高单笔），
 * 有错则 0 星；星有独立的 sprintStarRewards 幂等键，不与币发分标记互相占用。
 */
export function awardSprintCredits(s: AppState, sp: UnitSprint): number {
  if (!Array.isArray(s.sprintRewards)) s.sprintRewards = []
  if (!Array.isArray(s.sprintStarRewards)) s.sprintStarRewards = []
  const book = textbookById(sp.textbookId)?.shortName ?? sp.textbookId
  const perUnit = sprintUnitCreditOf(s)
  const fullMarks = !sp.wrongItemIds || sp.wrongItemIds.length === 0
  let earned = 0
  for (const u of sp.unitNames) {
    const key = sprintRewardKey(sp.kidId, sp.textbookId, u)
    if (!s.sprintRewards.includes(key)) {
      s.sprintRewards.push(key)
      addCredits(s, sp.kidId, perUnit, `单元挑战：${book} · ${u}`)
      earned += perUnit
    }
    if (fullMarks && !s.sprintStarRewards.includes(key)) {
      s.sprintStarRewards.push(key)
      addCredits(s, sp.kidId, ABILITY_REWARD.sprintFull, `单元满分：${book} · ${u}`, false, 'ability')
    }
  }
  return earned
}

export interface ReportStats {
  kidId: string
  /** 本报告统计的教材 ID；空 = 全部教材（历史口径） */
  textbookId?: string
  totalItems: number
  learned: number
  mastered: number
  learning: number
  due: number
  dictationTotal: number
  dictationCorrect: number
  accuracy: number | null
  days7: { date: string; done: boolean; accuracy: number | null; dictations: number }[]
  weakTop: { item: Item; wrong: number; lapses: number }[]
  streak: number
  learned7: number
  /** 批次1：今日 / 近7天任务获得学分（读 log.creditsEarned；不含单元挑战与手动奖励这类不写 log 的分） */
  creditsToday: number
  credits7: number
}

export function reportFor(s: AppState, kidId: string, textbookId?: string): ReportStats {
  const items = itemsForTextbook(s, textbookId)
  const itemIds = new Set(items.map((i) => i.id))
  const pros = s.progress.filter((p) => p.kidId === kidId && p.seen > 0 && itemIds.has(p.itemId))
  const limit = endOfToday()
  const learned = pros.length
  const mastered = pros.filter((p) => (p.reps ?? 0) >= 3).length
  const due = pros.filter((p) => (p.dueAt ?? 0) <= limit).length

  // 按教材查看时，听写正确率也只统计该教材的条目；「全部教材」保持历史口径
  const dicts = s.dictations
    .filter((d) => d.kidId === kidId)
    .map((d) => ({ ...d, entries: textbookId ? d.entries.filter((e) => itemIds.has(e.itemId)) : d.entries }))
    .filter((d) => d.entries.length > 0)
  const entries = dicts.flatMap((d) => d.entries)
  const dictationTotal = entries.length
  const dictationCorrect = entries.filter((e) => e.correct).length

  const days7: ReportStats['days7'] = []
  for (let i = 6; i >= 0; i--) {
    const d = new Date()
    d.setDate(d.getDate() - i)
    const date = fmtDate(d)
    const log = getLog(s, kidId, date)
    const dayDicts = dicts.filter((x) => x.date === date)
    const dayEntries = dayDicts.flatMap((x) => x.entries)
    days7.push({
      date,
      done: !!log?.allDone,
      accuracy: dayEntries.length ? Math.round((dayEntries.filter((e) => e.correct).length / dayEntries.length) * 100) : null,
      dictations: dayDicts.length,
    })
  }

  const byId = new Map(items.map((i) => [i.id, i]))
  const weakTop = pros
    .filter((p) => p.wrong > 0 || (p.lapses ?? 0) > 0)
    .sort((a, b) => b.wrong - a.wrong || (b.lapses ?? 0) - (a.lapses ?? 0))
    .slice(0, 10)
    .map((p) => ({ item: byId.get(p.itemId)!, wrong: p.wrong, lapses: p.lapses ?? 0 }))
    .filter((x) => x.item)

  const weekAgo = Date.now() - 7 * 864e5
  const learned7 = pros.filter((p) => p.lastAt >= weekAgo).length
  // 批次1：按日期取 log.creditsEarned，days7 已是今天往前 7 天的完整日期序列，直接复用
  const credits7 = days7.reduce((a, d) => a + (getLog(s, kidId, d.date)?.creditsEarned ?? 0), 0)
  const creditsToday = getLog(s, kidId, fmtDate(new Date()))?.creditsEarned ?? 0

  return {
    kidId,
    textbookId,
    totalItems: items.length,
    learned,
    mastered,
    learning: learned - mastered,
    due,
    dictationTotal,
    dictationCorrect,
    accuracy: dictationTotal ? Math.round((dictationCorrect / dictationTotal) * 100) : null,
    days7,
    weakTop,
    streak: streakOf(s, kidId),
    learned7,
    creditsToday,
    credits7,
  }
}
