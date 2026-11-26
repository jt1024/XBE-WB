/**
 * 积分体系 C3 呈现层纯计算：三本账周账本、等级与徽章、通胀预警、货架建议价、家庭共同目标。
 *
 * 设计红线：
 * - 只读 AppState，不在本模块写状态（唯一新增持久化字段是 Settings.familyGoal）。
 * - 事实型徽章从现有数据派生；习惯 / 挑战型的「确认 / 重置」状态存 AppState.badges
 *   （学习域按 kidId|code 固定行键并集，多设备不会各发一遍）。
 * - 储蓄罐转入 / 转出是同一本账的内部搬移（saved=true），不计入「本周获得 / 消费」，
 *   否则一次存钱会被误读成「赚了两笔、花了一笔」。
 */
import { AppState, CreditKind, FamilyGoal, Tier } from './types'
import { abilityLevelOf, HABIT_BADGES, CHALLENGE_BADGES } from './store'

function kindOf(e: { kind?: CreditKind }): CreditKind {
  return e.kind ?? 'coin' // 旧流水无 kind，按 C1 约定归成就币
}

/** 自然周起点（周一 00:00），与 C2 heartWeeklyUsed 同口径 */
export function weekStart(now = new Date()): Date {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d
}

function dateOf(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export interface WeekBucket { ability: number; coin: number; heart: number }
export interface WeekLedger {
  /** 本周正向收入（按额度分账；不含储蓄罐内部搬移） */
  earned: WeekBucket
  /** 本周负向支出（取绝对值；能力星的负值 = 复习答错扣分，单独成账不混进消费） */
  spent: WeekBucket
  earnedTotal: number
  spentTotal: number
}

/** 本周（自然周）三本账收支，供孩子端「本周账本」与家长端「仪表盘」共用 */
export function weekLedger(s: AppState, kidId: string, now = new Date()): WeekLedger {
  const from = weekStart(now).getTime()
  const out: WeekLedger = {
    earned: { ability: 0, coin: 0, heart: 0 },
    spent: { ability: 0, coin: 0, heart: 0 },
    earnedTotal: 0,
    spentTotal: 0,
  }
  for (const e of s.ledger) {
    if (e.kidId !== kidId || e.saved || e.ts < from) continue
    const k = kindOf(e)
    if (e.delta > 0) { out.earned[k] += e.delta; out.earnedTotal += e.delta }
    else if (e.delta < 0) {
      out.spent[k] += -e.delta
      // 能力星扣分不是「消费」，只进 spent.ability 单独展示，不混进本周支出合计
      if (k !== 'ability') out.spentTotal += -e.delta
    }
  }
  return out
}

/**
 * 心意分占「可消费来源」的比例（全历史，非本周）。
 * 这是防通胀仪表盘的核心读数：>50% 说明孩子可能不是在学，是在求家长加分。
 * 能力星不可消费，故不进分母；分母为 0 时返回 0。
 */
export function heartShare(s: AppState, kidId: string): number {
  let heart = 0
  let coin = 0
  for (const e of s.ledger) {
    if (e.kidId !== kidId || e.saved || e.delta <= 0) continue
    if (kindOf(e) === 'heart') heart += e.delta
    else if (kindOf(e) === 'coin') coin += e.delta
  }
  return heart + coin > 0 ? heart / (heart + coin) : 0
}

/**
 * 近 4 个完整自然周的可消费周均收入（coin + heart，排除储蓄与能力星）。
 * 用于「按周产出反推建议价」；一周都没数据时回落到规则配置的静态估算。
 */
export function weeklyIncome(s: AppState, kidId: string, now = new Date()): number {
  const start = weekStart(now)
  const buckets = new Map<string, number>()
  for (const e of s.ledger) {
    if (e.kidId !== kidId || e.saved || e.delta <= 0 || kindOf(e) === 'ability' || e.ts >= start.getTime()) continue
    const key = dateOf(e.ts)
    buckets.set(key, (buckets.get(key) ?? 0) + e.delta)
  }
  // 把日流水折进自然周：以周一日期为桶键
  const byWeek = new Map<number, number>()
  for (const [day, v] of buckets) {
    const d = new Date(`${day}T00:00:00`)
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
    byWeek.set(d.getTime(), (byWeek.get(d.getTime()) ?? 0) + v)
  }
  const vals = [...byWeek.values()]
  if (vals.length) return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)
  // 静态估算：三类任务 + 全勤 + 一个周期奖的大致量级（与方案 §3.2 的「≈16 币/天」同口径）
  const t = s.settings.taskCredit
  return Math.max(1, t * 3 + s.settings.baseCredit + s.settings.streakBonus)
}

export interface PriceSuggestion {
  /** 按该层锚定周数反推、并钳到方案区间的建议价（5 的倍数） */
  mid: number
  min: number
  max: number
  weeks: number
  weekly: number
  hint: string
}

/** 三层定价区间（拍板 §3.1）与「一次现实小奖 ≈ 3–7 天收入」的锚定（§3.2） */
const TIER_RANGE: Record<Tier, { min: number; max: number; weeks: number }> = {
  instant: { min: 5, max: 20, weeks: 0.5 },
  privilege: { min: 40, max: 100, weeks: 1.5 },
  big: { min: 150, max: 500, weeks: 5 },
}

export function priceSuggestion(s: AppState, kidId: string, tier: Tier, now = new Date()): PriceSuggestion {
  const r = TIER_RANGE[tier]
  const weekly = weeklyIncome(s, kidId, now)
  const raw = weekly * r.weeks
  const clamped = Math.min(r.max, Math.max(r.min, raw))
  const mid = Math.max(r.min, Math.min(r.max, Math.round(clamped / 5) * 5))
  return {
    mid, min: r.min, max: r.max, weeks: r.weeks, weekly,
    hint: `按周均 ${weekly} 分 × ${r.weeks} 周反推，建议 ${r.min}–${r.max} 分内取 ${mid} 分`,
  }
}

export interface Badge {
  id: string
  icon: string
  title: string
  desc: string
  /** 达成时间戳；派生不出精确时间的事实型徽章用近似值，仅用于排序 */
  at: number
  kind: 'fact' | 'habit' | 'challenge'
  /** fact 恒为 earned；habit 需孩子申请 + 家长确认；challenge 达成即 earned、家长可重置 */
  status: 'earned' | 'pending' | 'available'
  awardId?: string
}

function nthAt(rows: number[], n: number, fallback: number): number {
  return rows.length >= n ? [...rows].sort((a, b) => a - b)[n - 1] : fallback
}

/**
 * 徽章墙：仅「里程碑事实型」徽章，自动派生、不发分、不设收集进度条（方案 §2.6）。
 * 习惯 / 挑战两类需要孩子自评 + 家长确认，C3 不做——避免新数据模型。
 */
export function badgesOf(s: AppState, kidId: string, now = new Date()): Badge[] {
  const pros = s.progress.filter((p) => p.kidId === kidId && p.seen > 0)
  const seenTimes = pros.map((p) => p.lastAt)
  const knownTimes = pros.filter((p) => (p.known ?? 0) > 0 || (p.reps ?? 0) >= 1).map((p) => p.lastAt)
  const achieved = s.logs
    .filter((l) => l.kidId === kidId && (l.achieved ?? l.allDone))
    .map((l) => new Date(`${l.date}T00:00:00`).getTime())
  const sprints = s.sprints.filter((x) => x.kidId === kidId && x.finishedAt)
  const fullStars = (s.sprintStarRewards ?? []).filter((k) => k.startsWith(`${kidId}|`))
  const dictPerfect = s.dictations.filter(
    (d) => d.kidId === kidId && d.entries.length > 0 && d.entries.every((e) => e.correct),
  ).map((d) => d.ts)
  const follows = s.follows.filter((r) => r.kidId === kidId).reduce((n, r) => n + (r.entries?.length ?? 0), 0)
  const followTimes = s.follows.filter((r) => r.kidId === kidId).map((r) => r.ts)
  const ability = s.ledger
    .filter((e) => e.kidId === kidId && kindOf(e) === 'ability')
    .reduce((a, e) => a + e.delta, 0)
  const heart = s.ledger.find((e) => e.kidId === kidId && kindOf(e) === 'heart' && e.delta > 0)
  const lv = abilityLevelOf(ability)

  const out: Badge[] = []
  const addFact = (b: Omit<Badge, 'kind' | 'status'>) => out.push({ ...b, kind: 'fact', status: 'earned' })
  if (pros.length >= 1) addFact({ id: 'first', icon: '🌱', title: '第一步', desc: '认识了第一个词', at: nthAt(seenTimes, 1, 0) })
  if (pros.length >= 50) addFact({ id: 'words50', icon: '📚', title: '词汇新星', desc: '见过 50 个词', at: nthAt(seenTimes, 50, 0) })
  if (pros.length >= 200) addFact({ id: 'words200', icon: '🎓', title: '词汇达人', desc: '见过 200 个词', at: nthAt(seenTimes, 200, 0) })
  if (knownTimes.length >= 1) addFact({ id: 'review', icon: '🔁', title: '复习启程', desc: '第一次复习答对', at: nthAt(knownTimes, 1, 0) })
  if (achieved.length >= 7) addFact({ id: 'days7', icon: '🔥', title: '七日不辍', desc: '累计 7 天有学习', at: nthAt(achieved, 7, 0) })
  if (sprints.length >= 1) addFact({ id: 'sprint', icon: '🚀', title: '首关告捷', desc: '完成第一次单元挑战', at: Math.max(...sprints.map((x) => x.finishedAt!)) })
  if (fullStars.length >= 1) addFact({ id: 'perfect', icon: '⭐', title: '满分单元', desc: '单元挑战零失误', at: now.getTime() })
  if (dictPerfect.length >= 10) addFact({ id: 'dict10', icon: '✍️', title: '听写十全', desc: '10 次听写全对', at: nthAt(dictPerfect, 10, 0) })
  if (follows >= 10) addFact({ id: 'follow10', icon: '🎤', title: '开口十次', desc: '累计跟读 10 条', at: nthAt(followTimes, 10, 0) })
  if (lv.level >= 3) addFact({ id: 'lv3', icon: '🥉', title: '熟手', desc: `能力星 ${Math.max(0, ability)} · ${lv.name}`, at: now.getTime() })
  if (lv.level >= 5) addFact({ id: 'lv5', icon: '🥈', title: '精通', desc: `能力星 ${Math.max(0, ability)} · ${lv.name}`, at: now.getTime() })
  if (lv.level >= 8) addFact({ id: 'lv8', icon: '🥇', title: '宗师', desc: `能力星 ${Math.max(0, ability)} · ${lv.name}`, at: now.getTime() })
  if (heart) addFact({ id: 'heart', icon: '💛', title: '被看见', desc: '收到家长的心意分', at: heart.ts })

  // 习惯型：达成只是「可申请」，孩子自评后 pending，家长确认才算 earned
  const awards = s.badges ?? []
  const awardOf = (code: string) => awards.find((x) => x.kidId === kidId && x.code === code)
  const dayMs = 86400000
  const today0 = new Date(now); today0.setHours(0, 0, 0, 0)
  let run = 0
  for (let i = 0; i < 60; i++) {
    if (!achieved.includes(today0.getTime() - i * dayMs)) break
    run++
  }
  const speakDays = new Set(s.follows.filter((r) => r.kidId === kidId && r.ts >= today0.getTime() - 6 * dayMs)
    .map((r) => new Date(r.ts).toDateString())).size
  const habitQualified: Record<string, boolean> = { habit7: run >= 7, habitSpeak5: speakDays >= 5 }
  for (const meta of HABIT_BADGES) {
    if (!habitQualified[meta.code]) continue
    const a = awardOf(meta.code)
    const status = a?.status === 'confirmed' ? 'earned' : a?.status === 'pending' ? 'pending' : 'available'
    out.push({ ...meta, id: meta.code, at: now.getTime(), kind: 'habit', status, awardId: a?.id })
  }

  // 挑战型：达成即 earned；家长重置后，要等新一轮达成时间晚于 resetAt 才重新亮
  const challengeQualified: Record<string, { ok: boolean; at: number }> = {
    challenge100: { ok: pros.length >= 100, at: pros.length ? Math.max(...seenTimes) : 0 },
    challengeSprint10: { ok: sprints.length >= 10, at: sprints.length ? Math.max(...sprints.map((x) => x.finishedAt!)) : 0 },
  }
  for (const meta of CHALLENGE_BADGES) {
    const q = challengeQualified[meta.code]
    if (!q.ok) continue
    const a = awardOf(meta.code)
    const resetAfter = a?.status === 'reset' && (a.resetAt ?? 0) >= q.at
    out.push({ ...meta, id: meta.code, at: q.at, kind: 'challenge', status: resetAfter ? 'available' : 'earned', awardId: a?.id })
  }

  return out.sort((a, b) => b.at - a.at)
}

export interface UnitStarRow { unit: string; stars: number; count: number }

/** 能力星按单元明细：把流水的 itemId 反查到单元名，单元挑战 reason 里已带单元名 */
export function abilityByUnit(s: AppState, kidId: string): UnitStarRow[] {
  const unitByItem = new Map<string, string>()
  const unitNameById = new Map(s.units.map((u) => [u.id, u.name]))
  for (const i of s.items) {
    const n = unitNameById.get(i.unitId)
    if (n) unitByItem.set(i.id, n)
  }
  // 单元挑战 reason 里只有登记表短名（"Unit 1"），复习 reason 反查到的是带教材前缀的完整名
  //（"jkj-gz-g5a-en · Unit 1"）。统一映射到完整名，否则同一单元会在明细里裂成两行。
  const fullNameByShort = new Map<string, string>()
  for (const u of s.units) {
    const short = u.name.includes(' · ') ? u.name.split(' · ').pop()!.trim() : u.name
    if (!fullNameByShort.has(short)) fullNameByShort.set(short, u.name)
  }
  const byUnit = new Map<string, UnitStarRow>()
  for (const e of s.ledger) {
    if (e.kidId !== kidId || kindOf(e) !== 'ability') continue
    let unit = '其他'
    if (e.reason.startsWith('单元挑战：')) {
      const short = e.reason.split(' · ').pop()!.trim()
      unit = fullNameByShort.get(short) ?? short
    } else {
      const id = e.reason.split('：')[1]
      if (id) unit = unitByItem.get(id) ?? '其他'
    }
    const row = byUnit.get(unit) ?? { unit, stars: 0, count: 0 }
    row.stars += e.delta
    row.count += 1
    byUnit.set(unit, row)
  }
  return [...byUnit.values()].sort((a, b) => b.stars - a.stars)
}

export interface GoalProgress { current: number; target: number; pct: number; done: boolean }

/** 家庭共同目标进度（全家共享，不分孩子）：本周达成天数 / 新学词数 / 能力星 */
export function familyGoalProgress(s: AppState, goal: FamilyGoal, now = new Date()): GoalProgress {
  const from = weekStart(now).getTime()
  const target = Math.max(1, Math.floor(goal.target) || 1)
  let current = 0
  if (goal.kind === 'days') {
    const days = new Set<string>()
    for (const l of s.logs) {
      if (new Date(`${l.date}T00:00:00`).getTime() < from) continue
      if (l.achieved ?? l.allDone) days.add(l.date)
    }
    current = days.size
  } else if (goal.kind === 'words') {
    const ids = new Set<string>()
    for (const p of s.progress) {
      if (p.seen > 0 && p.lastAt >= from) ids.add(`${p.kidId}|${p.itemId}`)
    }
    current = ids.size
  } else {
    current = s.ledger
      .filter((e) => e.ts >= from && kindOf(e) === 'ability' && e.delta > 0)
      .reduce((a, e) => a + e.delta, 0)
  }
  return { current, target, pct: Math.min(100, Math.round((current / target) * 100)), done: current >= target }
}

export const GOAL_KIND_LABEL: Record<FamilyGoal['kind'], string> = {
  days: '全家本周学习天数',
  words: '全家本周新学词数',
  stars: '全家本周能力星',
}
