import { AppState, DailyLog, DayTask, DictationEntry, DictationRecord, FollowEntry, FollowRecord, Item, ItemProgress, Kid, LedgerEntry, Plan, TaskKey } from './types'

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
    settings: { baseCredit: 10, taskCredit: 2, streakBonus: 5, dictationBonus: 3 },
  }
}

/** 旧数据可能缺新字段，统一用默认计划补齐 */
export function planOf(s: AppState, kidId: string): Plan {
  const found = s.plans.find((p) => p.kidId === kidId)
  return found ? { ...DEFAULT_PLAN, ...found, kidId } : { kidId, ...DEFAULT_PLAN }
}

/**
 * 幂等迁移（每次启动检查）：
 * 1. CSV 批量导入曾产生裸名字「Unit N」的自定义单元 → 改名挂到教材命名下；
 * 2. CSV 自动创建的单元虽用了完整教材名，但没带 textbook/term 标记，
 *    总览会把它当「自定义单元」重复显示 → 补齐教材字段。
 */
function migrateUnits(s: AppState): boolean {
  const bareRe = /^Unit (\d+)$/
  const fullRe = /^教科版（广州）\s*(五年级|六年级)\s*(上册|下册)\s*·\s*(Unit \d+|Review)$/
  let changed = false
  for (const u of [...s.units]) {
    if (!u.textbook) {
      const f = u.name.match(fullRe)
      if (f) {
        u.textbook = '教科版（广州）'
        u.grade = f[1]
        u.term = f[2]
        changed = true
        continue
      }
    }
    const m = u.name.match(bareRe)
    if (!m || u.textbook || !u.grade) continue
    const term = u.term || '上册'
    const newName = `教科版（广州） ${u.grade}${term} · Unit ${m[1]}`
    const existing = s.units.find((x) => x.name === newName && x.id !== u.id)
    changed = true
    if (existing) {
      s.items.forEach((i) => { if (i.unitId === u.id) i.unitId = existing.id })
      s.units = s.units.filter((x) => x.id !== u.id)
    } else {
      u.name = newName
      u.textbook = '教科版（广州）'
      u.term = term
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
      if (migrateUnits(s)) save(s)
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

export function replaceState(next: AppState) {
  const base = defaultState()
  current = { ...base, ...next, settings: { ...base.settings, ...(next.settings || {}) } }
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

export function taskLabel(key: TaskKey, plan: Plan): string {
  if (key === 'learn') return `翻卡学新词 ${plan.newWords} 个`
  if (key === 'review') return `复习巩固 ${plan.reviewWords} 个`
  if (key === 'follow') return `跟读练习 ${plan.followCount} 个`
  return `听写 ${plan.dictationWords} 个`
}

/** 按当前计划生成任务；已有记录只补不删，避免调整计划后历史记录错乱 */
export function ensureLog(s: AppState, kid: Kid, date: string): DailyLog {
  const plan = planOf(s, kid.id)
  const wanted: TaskKey[] = []
  if (plan.newWords > 0) wanted.push('learn')
  if (plan.reviewWords > 0) wanted.push('review')
  if (plan.followCount > 0) wanted.push('follow')
  if (plan.dictationWords > 0) wanted.push('dictation')

  let log = getLog(s, kid.id, date)
  if (!log) {
    const tasks: DayTask[] = wanted.map((key) => ({ key, label: taskLabel(key, plan), done: false }))
    log = { kidId: kid.id, date, tasks, creditsEarned: 0, allDone: false }
    s.logs.push(log)
    return log
  }
  for (const key of wanted) {
    if (!log.tasks.some((t) => t.key === key)) {
      log.tasks.push({ key, label: taskLabel(key, plan), done: false })
      log.allDone = false
    }
  }
  return log
}

export function balanceOf(s: AppState, kidId: string): { total: number; saved: number; spendable: number } {
  const entries = s.ledger.filter((e) => e.kidId === kidId)
  const total = entries.reduce((a, e) => a + e.delta, 0)
  const saved = entries.filter((e) => e.saved).reduce((a, e) => a + e.delta, 0)
  return { total, saved, spendable: total - saved }
}

export function addCredits(s: AppState, kidId: string, delta: number, reason: string, saved = false) {
  const entry: LedgerEntry = { id: uid(), kidId, ts: Date.now(), delta, reason, saved }
  s.ledger.push(entry)
}

export function streakOf(s: AppState, kidId: string): number {
  let streak = 0
  const d = new Date()
  const log = getLog(s, kidId, fmtDate(d))
  if (!log || !log.allDone) d.setDate(d.getDate() - 1)
  for (;;) {
    const l = getLog(s, kidId, fmtDate(d))
    if (!l || !l.allDone) break
    streak++
    d.setDate(d.getDate() - 1)
  }
  return streak
}

const unitOrder = (s: AppState) => {
  const m = new Map(s.units.map((u) => [u.id, u.order]))
  return (a: Item, b: Item) => (m.get(a.unitId) ?? 999) - (m.get(b.unitId) ?? 999) || a.createdAt - b.createdAt
}

export function pickLearnItems(s: AppState, kidId: string, n: number): Item[] {
  const learned = new Set(s.progress.filter((p) => p.kidId === kidId && p.seen > 0).map((p) => p.itemId))
  return s.items.filter((i) => !learned.has(i.id)).sort(unitOrder(s)).slice(0, Math.max(0, n))
}

/** 到期复习：已到 dueAt 的优先（早到期在前），不够再用未到期的按最近到期补 */
export function pickReviewItems(s: AppState, kidId: string, n: number): Item[] {
  const byId = new Map(s.items.map((i) => [i.id, i]))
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
  const ids = new Set(s.items.map((i) => i.id))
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
  const byId = new Map(s.items.map((i) => [i.id, i]))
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
    .replace(/[.,!?;:'"’“”\-–—]/g, '')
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
  const pool = s.items.filter((i) => learnedIds.has(i.id))
  const source = pool.length >= n ? pool : s.items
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

export function completeTask(s: AppState, kid: Kid, date: string, key: TaskKey, creditsEarnedHint: (n: number) => void) {
  const log = getLog(s, kid.id, date)
  if (!log) return
  const t = log.tasks.find((x) => x.key === key)
  if (!t || t.done) return
  t.done = true
  const taskCredit = s.settings.taskCredit
  addCredits(s, kid.id, taskCredit, `完成任务：${t.label}`)
  log.creditsEarned += taskCredit
  if (log.tasks.every((x) => x.done) && !log.allDone) {
    log.allDone = true
    addCredits(s, kid.id, s.settings.baseCredit, '完成今日全部任务')
    log.creditsEarned += s.settings.baseCredit
    const streak = streakOf(s, kid.id)
    if (streak > 0 && streak % 7 === 0) {
      addCredits(s, kid.id, s.settings.streakBonus, `连续打卡 ${streak} 天奖励`)
      log.creditsEarned += s.settings.streakBonus
    }
  }
  creditsEarnedHint(log.creditsEarned)
}

/* ---------------- 报告统计 ---------------- */

export interface ReportStats {
  kidId: string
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
}

export function reportFor(s: AppState, kidId: string): ReportStats {
  const itemIds = new Set(s.items.map((i) => i.id))
  const pros = s.progress.filter((p) => p.kidId === kidId && p.seen > 0 && itemIds.has(p.itemId))
  const limit = endOfToday()
  const learned = pros.length
  const mastered = pros.filter((p) => (p.reps ?? 0) >= 3).length
  const due = pros.filter((p) => (p.dueAt ?? 0) <= limit).length

  const dicts = s.dictations.filter((d) => d.kidId === kidId)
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

  const byId = new Map(s.items.map((i) => [i.id, i]))
  const weakTop = pros
    .filter((p) => p.wrong > 0 || (p.lapses ?? 0) > 0)
    .sort((a, b) => b.wrong - a.wrong || (b.lapses ?? 0) - (a.lapses ?? 0))
    .slice(0, 10)
    .map((p) => ({ item: byId.get(p.itemId)!, wrong: p.wrong, lapses: p.lapses ?? 0 }))
    .filter((x) => x.item)

  const weekAgo = Date.now() - 7 * 864e5
  const learned7 = pros.filter((p) => p.lastAt >= weekAgo).length

  return {
    kidId,
    totalItems: s.items.length,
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
  }
}
