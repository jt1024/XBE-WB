import { cloud } from './cloud'
import { AppState } from './types'
import { getState, replaceState } from './store'
import { hashState, hashContentRows, mergeStates } from './syncMerge'

const TABLE = 'family_state'
const db = cloud.database as any

export async function currentSession() {
  const { data, error } = await cloud.auth.getSession()
  if (error) return null
  return data
}

export async function sendLoginCode(id: { email: string } | { phone: string }) {
  const res = await cloud.auth.sendOtp(id)
  if (res.error) throw new Error(res.error.message)
  return res.data as { verificationId: string; isExistingUser: boolean }
}

export async function verifyLoginCode(
  id: { email: string } | { phone: string },
  verificationId: string,
  isExistingUser: boolean,
  token: string,
) {
  const res = await cloud.auth.verifyOtp({ ...id, verificationId, isExistingUser, token })
  if (res.error) throw new Error(res.error.message)
  return res.data
}

export async function signInWithPassword(id: { email: string; password: string } | { phone: string; password: string }) {
  const res = await cloud.auth.signInWithPassword(id)
  if (res.error) throw new Error(res.error.message)
  return res.data
}

/** 用旧密码改新密码（已登录状态下调用，需 sudo 校验旧密码） */
export async function changePassword(oldPassword: string, newPassword: string) {
  const res = await (cloud.auth as any).resetPasswordForOld({ oldPassword, newPassword })
  if (res.error) throw new Error(res.error.message)
  return res.data
}

/**
 * 首次设置 / 忘记密码：用邮箱验证码换一次性重设凭证。
 * 与 changePassword 的区别：changePassword 需要「已有旧密码」做 sudo 校验，
 * 从未设过密码的邮箱验证码账号只能走这条通道。
 */
export type PasswordSetupChallenge = {
  updateUser: (u: { nonce: string; password: string }) => Promise<{ data: any; error?: { message: string } }>
}

export async function startPasswordSetup(email: string): Promise<PasswordSetupChallenge> {
  const res = await (cloud.auth as any).resetPasswordForEmail(email)
  if (res.error) throw new Error(res.error.message)
  return res.data as PasswordSetupChallenge
}

/** 验码 + 设置新密码；SDK 内部会自动用新密码登录并返回会话 */
export async function finishPasswordSetup(challenge: PasswordSetupChallenge, code: string, newPassword: string) {
  const res = await challenge.updateUser({ nonce: code, password: newPassword })
  if (res.error) throw new Error(res.error.message)
  return res.data
}

/** 本机是否已为这个云账号设置过密码：用于会话失效时默认切到「邮箱密码」tab */
const HAS_PWD_KEY = 'english-cloud-has-password'
export function markPasswordSet() {
  try { localStorage.setItem(HAS_PWD_KEY, '1') } catch { /* 隐私模式忽略 */ }
}
export function hasPasswordSet(): boolean {
  try { return localStorage.getItem(HAS_PWD_KEY) === '1' } catch { return false }
}

export async function signOut() {
  await cloud.auth.signOut()
}

interface RemoteRow {
  data: AppState
  updatedAt: string | null
  /** 云端 CAS 版本号；旧 schema（未加 version 列）为 null，自动回落 updated_at */
  version: number | null
}

/* ===== 云端 version / CAS（11-11 彻底方案） =====
 * family_state 原本是单行整包 upsert，两台设备同时写必定「后写覆盖先写」。
 * 现在所有写入统一改成条件更新：带上读到的 version，由数据库在 UPDATE 那一刻校验；
 * 版本已变则影响 0 行（返回 null），调用方重新拉取 + 行级合并后重试。
 * version 列由服务端触发器单调递增，线上旧客户端不带 version 的 upsert 也会让版本
 * 变化，所以新旧客户端混用同样能检测到并发。列不存在时自动回落到 updated_at 条件，
 * 未执行迁移的环境也能工作。
 */
let versionColumnAvailable: boolean | null = null

function isMissingVersionColumn(e: any): boolean {
  const code = String(e?.code ?? '')
  const msg = String(e?.message ?? '')
  return code === '42703' || code === 'PGRST204' ||
    (/version/i.test(msg) && /column|schema cache|not found|does not exist/i.test(msg))
}

/** 保证新时间戳严格晚于读到的版本，避免同毫秒 / 时钟回拨让 CAS 条件失效 */
function nextTimestamp(prev: string | null): string {
  const base = prev ? Date.parse(prev) : NaN
  const t = Number.isFinite(base) ? Math.max(Date.now(), base + 1) : Date.now()
  return new Date(t).toISOString()
}

/** 拉取本家庭整行（数据 + 云端更新时间 + CAS 版本）；没有则返回 null */
async function pullRow(): Promise<RemoteRow | null> {
  const cols = versionColumnAvailable === false ? 'data, updated_at' : 'data, updated_at, version'
  let res = await db.from(TABLE).select(cols).maybeSingle()
  if (res.error && versionColumnAvailable !== false && isMissingVersionColumn(res.error)) {
    versionColumnAvailable = false
    res = await db.from(TABLE).select('data, updated_at').maybeSingle()
  }
  if (res.error) throw new Error(res.error.message)
  if (!res.data) return null
  if (versionColumnAvailable === null) versionColumnAvailable = true
  return {
    data: res.data.data as AppState,
    updatedAt: (res.data.updated_at as string) ?? null,
    version: typeof res.data.version === 'number' ? res.data.version : null,
  }
}

/** 兼容旧调用：只取数据 */
export async function pullState(): Promise<AppState | null> {
  const row = await pullRow()
  return row?.data ?? null
}

export interface PushResult { at: string; version: number | null }
export interface ExpectedVersion { at: string | null; version: number | null }

/** 条件更新（CAS）。返回 null = 期间云端被别的设备写过，调用方应重新拉取合并再试 */
async function casUpdate(state: AppState, expected: ExpectedVersion): Promise<PushResult | null> {
  const nextAt = nextTimestamp(expected.at)
  const useVersion = expected.version != null && versionColumnAvailable !== false
  const payload: Record<string, unknown> = { data: state, updated_at: nextAt }
  if (useVersion) payload.version = expected.version! + 1
  let q = db.from(TABLE).update(payload)
  q = useVersion ? q.eq('version', expected.version!) : q.eq('updated_at', expected.at)
  const retCols = useVersion ? 'updated_at, version' : 'updated_at'
  const { data, error } = await q.select(retCols).maybeSingle()
  if (error) {
    if (useVersion && isMissingVersionColumn(error)) {
      versionColumnAvailable = false
      return casUpdate(state, { at: expected.at, version: null })
    }
    throw new Error(error.message)
  }
  if (!data) return null
  return {
    at: (data.updated_at as string) ?? nextAt,
    version: typeof data.version === 'number' ? data.version : null,
  }
}

/** 云端还没有本家庭的行：插入；唯一键冲突说明另一台设备抢先写了，按 CAS 冲突处理 */
async function casInsert(state: AppState): Promise<PushResult | null> {
  const at = nextTimestamp(null)
  const useVersion = versionColumnAvailable !== false
  const payload: Record<string, unknown> = { data: state, updated_at: at }
  if (useVersion) payload.version = 1
  const retCols = useVersion ? 'updated_at, version' : 'updated_at'
  const { data, error } = await db.from(TABLE).insert(payload).select(retCols).maybeSingle()
  if (error) {
    if (useVersion && isMissingVersionColumn(error)) {
      versionColumnAvailable = false
      return casInsert(state)
    }
    if (String(error.code) === '23505' || /duplicate key|unique constraint/i.test(String(error.message))) return null
    throw new Error(error.message)
  }
  if (!data) return null
  return {
    at: (data.updated_at as string) ?? at,
    version: typeof data.version === 'number' ? data.version : null,
  }
}

/* ================= 智能同步：三方比对 + 行级合并 + CAS =================
 * 本机每次同步成功后记一份快照：云端 updated_at / version + 各顶层键哈希
 * + 内容域逐行指纹（hashContentRows）。点「同步数据」时拉云端整包：
 *  - 学习域 8 键：行级并集，任何方向组合都不整包替换（11-11 事故修复）；
 *  - 内容域 5 个数组键：逐行三方合并（单方改 / 单方删 / 双方改 / 删改冲突）；
 *  - settings：逐字段三方合并；3 个标量键仍整包裁决；
 *  - 写入一律走 CAS 条件更新，版本被别的设备改过就重新拉取合并再试。
 * 旧快照（只有 hashes、没有 rows / version）自动退化，不会因升级出错。
 * ================================================================ */

const SNAPSHOT_KEY = 'english-home-last-sync'

interface SyncSnapshot {
  /** 上次同步成功时云端的 updated_at */
  at: string
  /** 上次同步成功时云端的 CAS 版本（旧快照为 null） */
  version: number | null
  /** 上次同步后本机各顶层键的哈希 */
  hashes: Record<string, string>
  /** 上次同步后内容域逐行指纹；旧快照没有，退化为键级裁决 */
  rows?: Record<string, Record<string, string>>
}

function loadSnapshot(): SyncSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY)
    if (!raw) return null
    const p = JSON.parse(raw)
    if (p && typeof p.at === 'string' && p.hashes) {
      return {
        at: p.at,
        version: typeof p.version === 'number' ? p.version : null,
        hashes: p.hashes,
        rows: p.rows && typeof p.rows === 'object' ? p.rows : undefined,
      }
    }
  } catch { /* 忽略坏快照 */ }
  return null
}

function saveSnapshot(s: SyncSnapshot) {
  try { localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(s)) } catch { /* 隐私模式忽略 */ }
}

/** 同步成功后记录快照：云端版本 + 本机（=已同步内容）顶层哈希与逐行指纹 */
function recordSnapshot(state: AppState, cloudUpdatedAt: string, version: number | null = null) {
  saveSnapshot({ at: cloudUpdatedAt, version, hashes: hashState(state), rows: hashContentRows(state) })
}

/** 拉取云端后（整包覆盖本机）记录快照 —— 「从云端恢复」与新设备首登用 */
export async function recordSnapshotAfterRestore(): Promise<void> {
  const row = await pullRow()
  if (row) recordSnapshot(row.data, row.updatedAt ?? new Date().toISOString(), row.version)
}

export type SmartSyncResult = {
  kind: 'synced' | 'pulled' | 'latest' | 'need-login' | 'error' | 'conflict'
  /** 家长端可见的补充说明（如合并了哪些键） */
  note?: string
  /** 本次是否发生了双方冲突合并 */
  merged?: boolean
}

/** CAS 冲突后重新拉取 + 合并的最大次数；超过则让用户再点一次，不无限重试 */
const MAX_CAS_RETRIES = 3

/**
 * 一键智能同步：上传 / 下载 / 行级合并 / CAS 重试全自动，调用方只负责展示结果。
 * 每次循环都重新拉云端最新版本，CAS 写入失败就带着新版本重新合并。
 */
export async function smartSync(): Promise<SmartSyncResult> {
  try {
    const session = await currentSession()
    if (!session) return { kind: 'need-login' }
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
      const local = getState()
      const row = await pullRow()
      if (!row) {
        const res = await casInsert(local)
        if (!res) continue // 另一台设备抢先插入
        recordSnapshot(local, res.at, res.version)
        return { kind: 'synced', note: '本机数据已首次上传云端' }
      }
      const remote = row.data
      const snapshot = loadSnapshot()
      const base = snapshot ? { hashes: snapshot.hashes, rows: snapshot.rows } : null
      const { merged, mergedKeys, learningAdded, contentAdded, contentConflicts } = mergeStates(local, remote, base)
      const at = row.updatedAt ?? new Date().toISOString()
      const notes: string[] = []
      if (learningAdded > 0) notes.push(`补回云端 ${learningAdded} 条学习记录`)
      if (contentAdded > 0) notes.push(`补回云端 ${contentAdded} 条内容`)
      if (contentConflicts > 0) notes.push(`${contentConflicts} 处内容冲突以云端为准`)
      const detail = notes.length ? notes.join('；') : undefined
      const noteOf = (head?: string) => [head, detail].filter(Boolean).join('；') || undefined
      const mergedJson = JSON.stringify(merged)
      const remoteJson = JSON.stringify(remote)
      const localJson = JSON.stringify(local)

      if (mergedJson === localJson && mergedJson === remoteJson) {
        recordSnapshot(local, at, row.version)
        return { kind: 'latest' }
      }
      if (mergedJson === remoteJson) {
        // 以云端为准（本机更旧或无可保留改动）→ 拉取覆盖本机
        replaceState(merged)
        recordSnapshot(merged, at, row.version)
        const head = mergedKeys.length ? `云端更新了：${mergedKeys.join('、')}` : undefined
        return { kind: 'pulled', merged: mergedKeys.length > 0, note: noteOf(head) }
      }
      // 本机有云端没有的改动 → CAS 条件更新；版本变了就回到循环顶部重新合并
      const res = await casUpdate(merged, { at: row.updatedAt, version: row.version })
      if (!res) continue
      recordSnapshot(merged, res.at, res.version)
      if (mergedJson !== localJson) replaceState(merged)
      const head = mergedKeys.length ? `合并了双方改动：${mergedKeys.join('、')}（内容冲突以云端为准）` : undefined
      return { kind: 'synced', merged: mergedKeys.length > 0, note: noteOf(head) }
    }
    return { kind: 'conflict', note: '其它设备也在同步，请稍后再点一次' }
  } catch (e: any) {
    return { kind: 'error', note: e?.message ?? '同步失败' }
  }
}

/**
 * 记住已登录邮箱（本机 localStorage）。
 * 用途：简化「立即同步」——只要本机确认是同一用户登录过，就不再要求重发验证码。
 * 注意：真正的读写仍走 SDK 会话令牌；本机邮箱只是「已登录」的可靠凭证，
 * 令牌万一失效时上传会报错，届时再回落到验证码登录。
 */
const EMAIL_KEY = 'english-cloud-email'
export function rememberCloudEmail(email: string) {
  try { localStorage.setItem(EMAIL_KEY, email) } catch { /* 隐私模式忽略 */ }
}
export function recalledCloudEmail(): string | null {
  try { return localStorage.getItem(EMAIL_KEY) } catch { return null }
}
export function forgetCloudEmail() {
  try { localStorage.removeItem(EMAIL_KEY) } catch { /* 忽略 */ }
}

let timer: number | undefined
/**
 * 自动上传（2.5s 防抖）也走 CAS：先读云端版本，再条件更新。
 * 版本被别的设备改过就广播 'conflict' 并放弃这次自动上传（不自动合并，
 * 避免后台悄悄改动孩子正在看的界面），让用户点「同步数据」做行级合并。
 */
export function schedulePush() {
  window.clearTimeout(timer)
  timer = window.setTimeout(async () => {
    try {
      const session = await currentSession()
      if (!session) return
      const row = await pullRow()
      const state = getState()
      const res = row
        ? await casUpdate(state, { at: row.updatedAt, version: row.version })
        : await casInsert(state)
      if (!res) {
        window.dispatchEvent(new CustomEvent('sync-status', { detail: 'conflict' }))
        return
      }
      recordSnapshot(state, res.at, res.version)
      window.dispatchEvent(new CustomEvent('sync-status', { detail: 'ok' }))
    } catch {
      window.dispatchEvent(new CustomEvent('sync-status', { detail: 'error' }))
    }
  }, 2500)
}

/**
 * 登录后同步：11-11 事故修复前这里是「云端有数据就 replaceState(row.data)」，
 * 不做任何比对，孩子设备本机未上传 / 云端较旧的学习记录与学分会被直接抹掉。
 * 现在统一走 smartSync 的三方比对 + 学习域行级并集，不再无条件覆盖本机。
 */
export async function syncOnLogin(): Promise<'pulled' | 'pushed'> {
  const r = await smartSync()
  if (r.kind === 'need-login') throw new Error('登录状态已失效，请重新登录')
  if (r.kind === 'error' || r.kind === 'conflict') throw new Error(r.note ?? '同步失败')
  return r.kind === 'pulled' ? 'pulled' : 'pushed'
}
