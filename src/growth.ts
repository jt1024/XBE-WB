/**
 * P2 成长功能的纯计算层：家庭内榜 / 个人最佳曲线 / 单元闯关 / 每周一页。
 *
 * 数据源全部是本机 AppState（follows / progress / dictations / items）与本机笔记，
 * 不新增云表、不上传任何分数或录音。跟读成绩本来就存在 FollowRecord.entries 里：
 * 有讯飞系统分用系统分，没配置时按自评 1/2/3 折算成 30/60/90 并标注 system=false。
 */
import { AppState, FollowEntry, Kid, LearningNote } from './types'
import { TEXTBOOK_DEFS, DEFAULT_TEXTBOOK_ID, textbookById } from './textbook'
import { reportFor, itemsForTextbook, streakOf } from './store'

export interface ScorePoint {
  kidId: string
  itemId: string
  en: string
  score: number
  /** true=讯飞系统评分，false=自评折算 */
  system: boolean
  ts: number
  date: string
}

export function entryScore(e: FollowEntry): { score: number; system: boolean } {
  if (typeof e.score === 'number' && Number.isFinite(e.score)) {
    return { score: Math.round(Math.max(0, Math.min(100, e.score))), system: true }
  }
  return { score: e.selfScore * 30, system: false }
}

/** 展平全部跟读成绩，按时间升序 */
export function followPoints(s: AppState, kidId?: string): ScorePoint[] {
  const enById = new Map(s.items.map((i) => [i.id, i.en]))
  const out: ScorePoint[] = []
  for (const rec of s.follows ?? []) {
    if (kidId && rec.kidId !== kidId) continue
    for (const e of rec.entries ?? []) {
      const { score, system } = entryScore(e)
      out.push({
        kidId: rec.kidId,
        itemId: e.itemId,
        en: enById.get(e.itemId) ?? '（已删除的词条）',
        score,
        system,
        ts: rec.ts,
        date: rec.date,
      })
    }
  }
  return out.sort((a, b) => a.ts - b.ts)
}

export interface BoardRow {
  kidId: string
  name: string
  best: number
  tries: number
  system: boolean
}
export interface BoardItem {
  itemId: string
  en: string
  rows: BoardRow[]
  winnerId?: string
}

/** 家庭内榜：同一个词至少两个孩子都跟读过才上榜，只在家庭内部比较 */
export function familyBoard(s: AppState, limit = 8): BoardItem[] {
  const byItem = new Map<string, Map<string, ScorePoint[]>>()
  const enByItem = new Map<string, string>()
  for (const p of followPoints(s)) {
    if (!byItem.has(p.itemId)) byItem.set(p.itemId, new Map())
    const m = byItem.get(p.itemId)!
    if (!m.has(p.kidId)) m.set(p.kidId, [])
    m.get(p.kidId)!.push(p)
    if (!enByItem.has(p.itemId)) enByItem.set(p.itemId, p.en)
  }
  const names = new Map(s.kids.map((k) => [k.id, k.name]))
  const out: BoardItem[] = []
  for (const [itemId, kids] of byItem) {
    if (kids.size < 2) continue
    const rows: BoardRow[] = [...kids.entries()]
      .map(([id, pts]) => ({
        kidId: id,
        name: names.get(id) ?? id,
        best: Math.max(...pts.map((p) => p.score)),
        tries: pts.length,
        system: pts.some((p) => p.system),
      }))
      .sort((a, b) => b.best - a.best)
    out.push({ itemId, en: enByItem.get(itemId) ?? itemId, rows, winnerId: rows[0]?.kidId })
  }
  return out
    .sort((a, b) => (b.rows[0]?.best ?? 0) - (a.rows[0]?.best ?? 0))
    .slice(0, limit)
}

/**
 * 亲子同词挑战：只把家长登记的分数与该孩子同词成绩并排展示。
 * 刻意不写进 familyBoard（家庭内榜），不排名、不发学分、不计任务。
 */
export interface ChallengeRow {
  itemId: string
  en: string
  kidBest?: number
  parentBest: number
  parentTs: number
}

export function parentChallengeRows(s: AppState, kidId: string, limit = 10): ChallengeRow[] {
  const byItem = new Map<string, ChallengeRow>()
  for (const p of s.parentFollows ?? []) {
    if (p.kidId !== kidId) continue
    const row = byItem.get(p.itemId)
    if (!row) byItem.set(p.itemId, { itemId: p.itemId, en: p.en, parentBest: p.score, parentTs: p.ts })
    else if (p.score > row.parentBest) { row.parentBest = p.score; row.parentTs = p.ts }
  }
  const kidBest = new Map<string, number>()
  for (const p of followPoints(s, kidId)) kidBest.set(p.itemId, Math.max(kidBest.get(p.itemId) ?? 0, p.score))
  for (const row of byItem.values()) {
    const k = kidBest.get(row.itemId)
    if (k != null) row.kidBest = k
  }
  return [...byItem.values()].sort((a, b) => b.parentTs - a.parentTs).slice(0, limit)
}

export interface CurvePoint {
  date: string
  best: number
  avg: number
  /** 截至当天的历史最高分 —— 个人最佳曲线 */
  peak: number
  count: number
}

export function bestCurve(s: AppState, kidId: string, days = 14): CurvePoint[] {
  const byDate = new Map<string, number[]>()
  for (const p of followPoints(s, kidId)) {
    if (!byDate.has(p.date)) byDate.set(p.date, [])
    byDate.get(p.date)!.push(p.score)
  }
  let peak = 0
  return [...byDate.keys()].sort().slice(-days).map((date) => {
    const arr = byDate.get(date)!
    const best = Math.max(...arr)
    peak = Math.max(peak, best)
    return {
      date: date.slice(5),
      best,
      avg: Math.round(arr.reduce((a, b) => a + b, 0) / arr.length),
      peak,
      count: arr.length,
    }
  })
}

export interface Stage {
  label: string
  title?: string
  total: number
  mastered: number
  pct: number
  boss: boolean
  cleared: boolean
  current: boolean
}

/** 闯关地图：关卡数与该教材登记表一致（五上 8 / 一上 6），Review / Revision 当 Boss */
export function unitStages(s: AppState, kidId: string, textbookId?: string): Stage[] {
  const def = textbookById(textbookId) ?? TEXTBOOK_DEFS[0]
  const unitByName = new Map(s.units.map((u) => [u.name, u]))
  const prog = new Map(s.progress.filter((p) => p.kidId === kidId).map((p) => [p.itemId, p]))
  const stages: Stage[] = def.units.map((label) => {
    const u = unitByName.get(def.unitPrefix + label)
    const items = u ? s.items.filter((i) => i.unitId === u.id) : []
    const mastered = items.filter((i) => (prog.get(i.id)?.reps ?? 0) >= 3).length
    const pct = items.length ? Math.round((mastered / items.length) * 100) : 0
    return {
      label,
      title: def.titles[label],
      total: items.length,
      mastered,
      pct,
      boss: /^(Review|Revision)/i.test(label),
      cleared: items.length > 0 && pct >= 80,
      current: false,
    }
  })
  const idx = stages.findIndex((x) => !x.cleared)
  if (idx >= 0) stages[idx].current = true
  return stages
}

export interface WeeklySummary {
  kidId: string
  name: string
  avatar: string
  newWords: number
  bestScore: number | null
  followCount: number
  accuracy: number | null
  weakTop: { en: string; wrong: number }[]
  streak: number
  noteCount: number
}

/** 每周一页：规则生成（不调 AI），近 7 天口径，可按教材收窄 */
export function weeklySummary(
  s: AppState,
  kid: Kid,
  notes: LearningNote[],
  textbookId?: string,
): WeeklySummary {
  const r = reportFor(s, kid.id, textbookId)
  const weekAgo = Date.now() - 7 * 864e5
  const ids = new Set(itemsForTextbook(s, textbookId).map((i) => i.id))
  const pts = followPoints(s, kid.id).filter((p) => p.ts >= weekAgo && ids.has(p.itemId))
  return {
    kidId: kid.id,
    name: kid.name,
    avatar: kid.avatar,
    newWords: s.progress.filter(
      (p) => p.kidId === kid.id && p.seen > 0 && p.lastAt >= weekAgo && ids.has(p.itemId),
    ).length,
    bestScore: pts.length ? Math.max(...pts.map((p) => p.score)) : null,
    followCount: pts.length,
    accuracy: r.accuracy,
    weakTop: r.weakTop.slice(0, 3).map((w) => ({ en: w.item.en, wrong: w.wrong })),
    streak: streakOf(s, kid.id),
    noteCount: notes.filter(
      (n) => n.kidId === kid.id && !n.deleted && n.createdAt >= weekAgo
        && (!textbookId || n.textbookId === textbookId),
    ).length,
  }
}

export function activeTextbookId(kid: Kid): string {
  const allowed = kid.textbookIds?.length ? kid.textbookIds : TEXTBOOK_DEFS.map((t) => t.id)
  return kid.activeTextbookId && allowed.includes(kid.activeTextbookId)
    ? kid.activeTextbookId
    : allowed[0] ?? DEFAULT_TEXTBOOK_ID
}
