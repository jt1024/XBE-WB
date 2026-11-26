import { AppState } from './types'

/**
 * 智能同步的纯合并逻辑（供 cloudSync.ts 与冒烟脚本共用，不做任何 I/O）。
 *
 * 三方比对：base = 上次同步成功时本机各顶层键的哈希 + 内容域逐行指纹
 *（null = 无快照，退化为「与云端不同即待裁决」）。
 *
 * 11-11 15:44 事故修订：学习域一律行级并集合并，任何方向组合都不整包替换。
 * 11-11 16:xx 彻底方案：内容域的 5 个数组键也改为「逐行三方合并」、
 * settings 改为「逐字段三方合并」，只有 3 个标量键保持整包裁决。
 *
 * ⚠️ 内容域绝不能用随机 id 做行键：units / items / products 的 id 是导入时
 * uid() 生成的，两台设备各导一次同一本教材会产生两套不同 id，用 id 合并会把
 * 6964 条词条复制成两套。这里一律用业务键（单元名 / 单元名+英文+来源 / 商品名），
 * 并且把 unitId 这类随机引用统一重映射到最终 units 的 id，避免孤儿词条。
 */
export const LEARNING_KEYS: (keyof AppState)[] = ['logs', 'progress', 'ledger', 'dictations', 'follows', 'sprints', 'sprintRewards', 'sprintStarRewards', 'daysOff', 'badges', 'parentFollows', 'redemptions']
export const CONTENT_KEYS: (keyof AppState)[] = ['version', 'familyName', 'parentPin', 'kids', 'units', 'items', 'plans', 'products', 'settings']
export const ALL_SYNC_KEYS: (keyof AppState)[] = [...CONTENT_KEYS, ...LEARNING_KEYS]

/** 逐行三方合并的内容域数组键 */
export const CONTENT_ROW_ARRAY_KEYS = ['kids', 'units', 'items', 'plans', 'products'] as const
/** 逐字段三方合并的对象键 */
export const CONTENT_FIELD_KEYS = ['settings'] as const

/** 冲突键的中文标签（家长端提示用） */
export const KEY_LABEL: Partial<Record<keyof AppState, string>> = {
  logs: '每日打卡记录', progress: '学习进度', ledger: '学分账本', dictations: '听写记录',
  follows: '跟读记录', sprints: '单元挑战', sprintRewards: '挑战发分标记',
  sprintStarRewards: '挑战能力星标记', daysOff: '请假标记', badges: '徽章确认记录', parentFollows: '亲子挑战成绩', redemptions: '兑换申请',
  familyName: '家庭名称', parentPin: '家长 PIN', kids: '孩子档案', units: '单元', items: '词条',
  plans: '学习计划', products: '商品', settings: '积分规则', version: '数据版本',
}

export function hashOf(value: unknown): string {
  const s = JSON.stringify(value) ?? 'undefined'
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return String(h)
}

export function hashState(state: AppState): Record<string, string> {
  const out: Record<string, string> = {}
  for (const k of ALL_SYNC_KEYS) out[k] = hashOf(state[k])
  return out
}

/* ============ 内容域：业务主键与跨设备可比的行指纹 ============ */

/**
 * 行指纹用的「规范化行」：剔除导入时随机的 id / createdAt，把 unitId 换成单元名。
 * 否则两台设备各导一次同一 CSV，同一词条会因 id / unitId 不同被误判成「双方都改」，
 * 既产生冲突提示，又可能让本机学习进度引用到不存在的 item id。
 */
function normalizedRow(key: string, row: unknown, state: AppState): unknown {
  const r = (row ?? {}) as Record<string, any>
  if (key === 'items') {
    const u = (state.units ?? []).find((x) => x.id === r.unitId)
    return {
      unit: u ? u.name : `#${r.unitId}`,
      type: r.type, en: String(r.en ?? '').trim().toLowerCase(), zh: r.zh,
      ipa: r.ipa, example: r.example, exampleZh: r.exampleZh,
      status: r.status, source: r.source ?? 'official', parentNote: r.parentNote,
    }
  }
  if (key === 'units') {
    return { name: r.name, grade: r.grade, subject: r.subject, textbook: r.textbook, textbookId: r.textbookId, term: r.term }
  }
  if (key === 'kids') {
    // flashMode / abilityPenalty / streakEnabled 必须登记：家长改了翻卡方向或分龄开关，
    // 云端/快照才会判定 kids 行有变化并同步到孩子设备。
    // 放在末尾且旧数据为 undefined → JSON.stringify 忽略该键，旧快照指纹不变，无需迁移。
    return { name: r.name, avatar: r.avatar, pin: r.pin, textbookIds: r.textbookIds, activeTextbookId: r.activeTextbookId, activeUnit: r.activeUnit, flashMode: r.flashMode, abilityPenalty: r.abilityPenalty, streakEnabled: r.streakEnabled }
  }
  if (key === 'products') {
    return { name: r.name, cost: r.cost, tier: r.tier, stock: r.stock, active: r.active, validDays: r.validDays }
  }
  if (key === 'plans') {
    return { newWords: r.newWords, reviewWords: r.reviewWords, dictationWords: r.dictationWords, dictationRepeats: r.dictationRepeats, playIntervalSec: r.playIntervalSec, followCount: r.followCount, dialogMinutes: r.dialogMinutes, manual: r.manual }
  }
  return r
}

/** 内容行的稳定业务主键（导出供脚本校验） */
export function contentRowKey(key: string, row: unknown, state: AppState): string {
  const r = (row ?? {}) as Record<string, any>
  if (key === 'units') return `units|${String(r.name ?? '').trim()}`
  if (key === 'items') {
    const u = (state.units ?? []).find((x) => x.id === r.unitId)
    const un = u ? u.name : `#${r.unitId}`
    return `items|${un}|${String(r.en ?? '').trim().toLowerCase()}|${r.source ?? 'official'}`
  }
  if (key === 'kids') return `kids|${String(r.name ?? '').trim()}`
  if (key === 'plans') return `plans|${r.kidId}`
  if (key === 'products') return `products|${String(r.name ?? '').trim()}|${r.tier ?? ''}`
  return `${key}|${r.id ?? JSON.stringify(r)}`
}

interface RowGroup { rows: any[]; fp: string }

/** 按业务键分组；同键多行（历史重复数据）整体作为一个单元，不静默丢行 */
function groupRows(key: string, arr: unknown, state: AppState): Map<string, RowGroup> {
  const buckets = new Map<string, any[]>()
  for (const row of Array.isArray(arr) ? arr : []) {
    const k = hashOf(contentRowKey(key, row, state))
    const list = buckets.get(k) ?? []
    list.push(row)
    buckets.set(k, list)
  }
  const out = new Map<string, RowGroup>()
  for (const [k, rows] of buckets) {
    out.set(k, { rows, fp: hashOf(rows.map((r) => normalizedRow(key, r, state))) })
  }
  return out
}

/** 写入快照的内容域行指纹：key -> hashOf(业务键) -> 行组指纹 */
export function hashContentRows(state: AppState): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {}
  for (const k of CONTENT_ROW_ARRAY_KEYS) {
    const m: Record<string, string> = {}
    for (const [rk, g] of groupRows(k, (state as any)[k], state)) m[rk] = g.fp
    out[k] = m
  }
  // settings 是对象：按字段存指纹，做字段级三方合并
  const s = (state.settings ?? {}) as unknown as Record<string, unknown>
  const fields: Record<string, string> = {}
  for (const f of Object.keys(s).sort()) fields[f] = hashOf(s[f])
  out.settings = fields
  return out
}

/**
 * 云端内容与本机冲突时，以云端内容为准，但保留本机 id / unitId / createdAt。
 * 这样既能让家长在另一台设备上的修改生效，又不会让本机 progress.itemId、
 * redemptions.productId、logs.kidId 等学习域引用变成孤儿。
 */
function withLocalIds(key: string, remoteRows: any[], localRows: any[]): any[] {
  return remoteRows.map((r, i) => {
    const l = localRows[i]
    if (!l) return r
    const keep: Record<string, any> = { ...r }
    if (key === 'items') {
      keep.id = l.id
      keep.unitId = l.unitId
      keep.createdAt = l.createdAt
    } else if (key === 'units' || key === 'kids' || key === 'products') {
      keep.id = l.id
    } else if (key === 'plans') {
      keep.kidId = l.kidId
    }
    return keep
  })
}

interface RowDiff {
  rows: any[]
  conflicts: number
  added: number
  removed: number
}

/** 单个内容域数组键的三方逐行合并 */
function mergeContentRows(
  key: string,
  local: unknown,
  remote: unknown,
  baseRows: Record<string, string> | undefined,
  localState: AppState,
  remoteState: AppState,
): RowDiff {
  const lmap = groupRows(key, local, localState)
  const rmap = groupRows(key, remote, remoteState)
  const out: any[] = []
  let conflicts = 0
  let added = 0
  let removed = 0

  // 先按本机顺序遍历，保证界面里词条 / 单元顺序稳定
  const keys: string[] = [...lmap.keys()]
  for (const k of rmap.keys()) if (!lmap.has(k)) keys.push(k)

  for (const k of keys) {
    const l = lmap.get(k)
    const r = rmap.get(k)
    const b = baseRows ? baseRows[k] : undefined
    let chosen: any[] | null = null

    if (l && r) {
      if (l.fp === r.fp) {
        chosen = l.rows
      } else if (b === undefined) {
        // 两边各自新增同一业务键（例如两台设备分别导入同一册）
        chosen = withLocalIds(key, r.rows, l.rows)
        conflicts++
      } else if (l.fp === b) {
        chosen = r.rows // 只云端改
      } else if (r.fp === b) {
        chosen = l.rows // 只本机改
      } else {
        chosen = withLocalIds(key, r.rows, l.rows) // 双方都改：内容以云端为准，id 保本机
        conflicts++
      }
    } else if (l && !r) {
      if (b === undefined || l.fp !== b) {
        chosen = l.rows // 本机新增，或本机改了而云端删了 → 保留编辑
        if (b !== undefined && l.fp !== b) conflicts++
      } else {
        removed += l.rows.length // 云端单方删除 → 删除生效，不复活
      }
    } else if (!l && r) {
      if (b === undefined || r.fp !== b) {
        chosen = r.rows // 云端新增，或云端改了而本机删了 → 保留编辑
        added += r.rows.length
        if (b !== undefined && r.fp !== b) conflicts++
      } else {
        removed += r.rows.length // 本机单方删除 → 删除生效，不复活
      }
    }
    // 两边都没有 = 双方都删了 → 不输出
    if (chosen) out.push(...chosen)
  }
  return { rows: out, conflicts, added, removed }
}

/** settings 等纯对象：逐字段三方合并 */
function mergeObjectFields(
  local: unknown,
  remote: unknown,
  baseFields: Record<string, string> | undefined,
): { value: unknown; conflicts: number } {
  const l = (local ?? {}) as Record<string, unknown>
  const r = (remote ?? {}) as Record<string, unknown>
  const fields = Array.from(new Set([...Object.keys(l), ...Object.keys(r)]))
  const out: Record<string, unknown> = { ...l }
  let conflicts = 0
  for (const f of fields) {
    const lh = hashOf(l[f])
    const rh = hashOf(r[f])
    if (lh === rh) { out[f] = l[f]; continue }
    const b = baseFields ? baseFields[f] : undefined
    if (b === undefined) {
      out[f] = r[f] // 无快照退化：以云端为准
      if (l[f] !== undefined && r[f] !== undefined) conflicts++
    } else if (lh === b) {
      out[f] = r[f]
    } else if (rh === b) {
      out[f] = l[f]
    } else {
      out[f] = r[f]
      conflicts++
    }
  }
  return { value: out, conflicts }
}

/** 合并 items 后，把 unitId 重映射到最终 units 的 id */
function remapItemUnitIds(rows: any[], finalUnits: any[], localState: AppState, remoteState: AppState): any[] {
  const byName = new Map<string, string>()
  for (const u of finalUnits) byName.set(String(u.name), String(u.id))
  const nameOf = (unitId: string): string | null => {
    const lu = (localState.units ?? []).find((x) => x.id === unitId)
    if (lu) return String(lu.name)
    const ru = (remoteState.units ?? []).find((x) => x.id === unitId)
    return ru ? String(ru.name) : null
  }
  return rows.map((r) => {
    const n = nameOf(String(r.unitId))
    const id = n ? byName.get(n) : undefined
    return id && id !== r.unitId ? { ...r, unitId: id } : r
  })
}

/** 学习域每行的稳定主键。id 类记录用 id；logs / progress 用业务复合键 */
function learningRowKey(key: string, row: unknown): string {
  if (typeof row === 'string') return `${key}|s|${row}`
  const r = (row ?? {}) as Record<string, any>
  if (key === 'logs') return `logs|${r.kidId}|${r.date}`
  if (key === 'progress') return `progress|${r.kidId}|${r.itemId}`
  return `${key}|${r.id ?? JSON.stringify(r)}`
}

/**
 * 兑换申请是唯一会被「远端改状态」的学习域记录：家长在另一台设备批准 / 拒绝后，
 * 云端行带 decidedAt，而本机可能仍是 pending。同 id 冲突时取已裁决的一方。
 */
function preferRemoteRow(key: string, localRow: unknown, remoteRow: unknown): boolean {
  if (key !== 'redemptions') return false
  const l = (localRow ?? {}) as Record<string, any>
  const r = (remoteRow ?? {}) as Record<string, any>
  return l.status === 'pending' && r.status !== 'pending'
}

/** 学习域键：以本机为底 + 补入云端独有的行（冲突保本机，绝不整包替换） */
export function mergeLearningValue(key: string, lv: unknown, rv: unknown): { value: unknown; added: number; superseded: number } {
  const la = Array.isArray(lv) ? lv : null
  const ra = Array.isArray(rv) ? rv : null
  if (!la && !ra) return { value: lv, added: 0, superseded: 0 }
  if (!la) return { value: rv, added: ra ? ra.length : 0, superseded: 0 }
  if (!ra) return { value: lv, added: 0, superseded: 0 }

  const index = new Map<string, number>()
  la.forEach((row, i) => index.set(learningRowKey(key, row), i))
  const out = la.slice()
  let added = 0
  let superseded = 0
  for (const row of ra) {
    const k = learningRowKey(key, row)
    const at = index.get(k)
    if (at === undefined) {
      index.set(k, out.length)
      out.push(row)
      added++
    } else if (preferRemoteRow(key, out[at], row)) {
      out[at] = row
      superseded++
    }
  }
  return { value: out, added, superseded }
}

/**
 * 快照基线。旧版本只存 hashes（顶层键哈希），新版额外存 rows（内容域逐行指纹）。
 * 旧快照 / 无行快照时自动退化，不会因升级而崩或误合并。
 */
export interface MergeBase {
  hashes: Record<string, string>
  rows?: Record<string, Record<string, string>>
}

function normalizeBase(base: MergeBase | Record<string, string> | null): MergeBase | null {
  if (!base) return null
  if (typeof (base as MergeBase).hashes === 'object' && (base as MergeBase).hashes) return base as MergeBase
  return { hashes: base as Record<string, string> }
}

export interface MergeResult {
  merged: AppState
  /** 双方都改、按「内容以云端为准」裁决掉的键（家长端提示用） */
  mergedKeys: string[]
  /** 本次从云端补回 / 更新的学习记录行数 */
  learningAdded: number
  /** 内容域从云端补入的行数 */
  contentAdded: number
  /** 内容域按单方删除裁决掉的行数 */
  contentRemoved: number
  /** 内容域双方冲突、按云端裁决的行数 */
  contentConflicts: number
}

export function mergeStates(
  local: AppState,
  remote: AppState,
  base: MergeBase | Record<string, string> | null,
): MergeResult {
  const b = normalizeBase(base)
  // 删除墓碑：取双方并集，过滤掉任何已被删除的内容行，永不复活（根除旧设备整包回传复活）
  const tomb = new Set<string>([...(local.tombstones ?? []), ...(remote.tombstones ?? [])])
  const remoteHashes = hashState(remote)
  const localHashes = hashState(local)
  const merged: AppState = { ...local }
  // 仅在确有墓碑 / 任一侧已启用该字段时写回，避免给旧数据凭空加字段破坏整包等值比较
  if (tomb.size > 0 || local.tombstones || remote.tombstones) merged.tombstones = [...tomb]
  const mergedKeys: string[] = []
  let learningAdded = 0
  let contentAdded = 0
  let contentRemoved = 0
  let contentConflicts = 0

  // units 必须先合并：items 的 unitId 要重映射到最终 units 的 id
  let finalUnits: any[] = Array.isArray(merged.units) ? merged.units : []

  for (const k of ALL_SYNC_KEYS) {
    const lv = (local as any)[k]
    const rv = (remote as any)[k]
    const lh = localHashes[k]
    const rh = remoteHashes[k]
    if (lh === rh) {
      if (k === 'units') finalUnits = Array.isArray(lv) ? lv : []
      continue // 两边一致（含从未有过该键）
    }

    // 学习域：任何方向组合都做行级并集，绝不整包替换
    if (LEARNING_KEYS.includes(k)) {
      const r = mergeLearningValue(k as string, lv, rv)
      learningAdded += r.added + r.superseded
      if (JSON.stringify(r.value) !== JSON.stringify(lv)) merged[k] = r.value as never
      continue
    }

    // 内容域数组：逐行三方合并
    if ((CONTENT_ROW_ARRAY_KEYS as readonly string[]).includes(k as string)) {
      const rowBase = b?.rows?.[k as string]
      const d = mergeContentRows(k as string, lv, rv, rowBase, local, remote)
      // 墓碑过滤：任何被删除的业务键，无论哪一侧仍持有该行，都不进合并结果
      if (tomb.size) {
        const kept = d.rows.filter((r) => !tomb.has(contentRowKey(k as string, r, merged)))
        if (kept.length !== d.rows.length) {
          contentRemoved += d.rows.length - kept.length
          d.rows = kept
        }
      }
      if (k === 'units') finalUnits = d.rows
      merged[k] = d.rows as never
      contentAdded += d.added
      contentRemoved += d.removed
      contentConflicts += d.conflicts
      if (d.conflicts > 0 && KEY_LABEL[k] && !mergedKeys.includes(KEY_LABEL[k]!)) mergedKeys.push(KEY_LABEL[k]!)
      continue
    }

    // settings：逐字段三方合并
    if ((CONTENT_FIELD_KEYS as readonly string[]).includes(k as string)) {
      const d = mergeObjectFields(lv, rv, b?.rows?.[k as string])
      merged[k] = d.value as never
      contentConflicts += d.conflicts
      if (d.conflicts > 0 && KEY_LABEL[k] && !mergedKeys.includes(KEY_LABEL[k]!)) mergedKeys.push(KEY_LABEL[k]!)
      continue
    }

    // 版本 / 家庭名称 / 家长 PIN 等标量：顶层三方裁决（双改以云端为准）
    const bh = b ? b.hashes[k] : undefined
    const localChanged = b ? lh !== bh : lh !== rh
    const remoteChanged = b ? rh !== bh : lh !== rh
    if (localChanged && !remoteChanged) continue // 保留本机
    if (rv !== undefined) merged[k] = rv as never
    if (localChanged && remoteChanged && KEY_LABEL[k] && !mergedKeys.includes(KEY_LABEL[k]!)) {
      mergedKeys.push(KEY_LABEL[k]!)
    }
  }
  // 无论 items 本身是否有差异，都要按最终 units 重映射一次 unitId：
  // units 冲突时可能改用云端的 id，若 items 恰好两边一致就会在循环里被跳过，
  // 不重映射会留下指向已不存在单元的孤儿词条。
  if (Array.isArray(merged.items) && finalUnits.length) {
    merged.items = remapItemUnitIds(merged.items, finalUnits, local, remote)
  }
  return { merged, mergedKeys, learningAdded, contentAdded, contentRemoved, contentConflicts }
}
