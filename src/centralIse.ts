/**
 * 语音评测凭证「集中配置」层
 *
 * 目标：管理员在云端配置一次，所有登录用户（各设备、各家庭）自动生效，
 * 不需要自己在手机上填 APPID / APIKey / APISecret；同时按用户/孩子记录评测次数。
 *
 * 数据表（见 .workbuddy 云端）：
 *   app_settings(key='ise_config')  —— 全局凭证，登录用户可读，仅管理员可写
 *   ise_usage                       —— 每次有效评测一行，本人可写，管理员可看全部
 *
 * 安全边界（务必如实告知使用者）：
 *   讯飞 ISE 是浏览器 WebSocket 直连，签名必须用 APISecret，所以凭证最终仍会下发到浏览器。
 *   这里解决的是「每台设备手动配置」和「密钥写死在代码里」两个问题，不是真正的密钥隔离。
 *   要做到密钥不出服务端，需要改造成服务端代理（见后续方案）。
 */

import { cloud } from './cloud'
import { currentSession } from './cloudSync'
import { IseConfig, loadIseConfig, saveIseConfig, clearIseConfig } from './ise'

const db = cloud.database as any
const SETTINGS_TABLE = 'app_settings'
const USAGE_TABLE = 'ise_usage'
const CFG_KEY = 'ise_config'

/** 本机标记：'central' = 云端下发；'local' = 管理员本机临时覆盖（云端不下发） */
const SOURCE_KEY = 'english-ise-source'
/** 云端配置的本机缓存，离线/断网时仍可用 */
const CACHE_KEY = 'english-ise-central-cache'

/**
 * 管理员账号。与云数据库 RLS 策略中的 auth.uid() 对应：
 *   app_settings_insert_admin / app_settings_update_admin / ise_usage_read
 * 换管理员时需同时修改这三处 policy 和下面的常量。
 */
export const ADMIN_EMAILS = ['cctvjiatao@163.com']
export const ADMIN_UID = '2117604062923853824'

export interface CentralMeta {
  cfg: IseConfig
  updatedAt: string
  updatedBy: string
}

export interface UsageRow {
  id?: number
  owner_id?: string
  owner_email?: string | null
  family_name?: string | null
  kid_id?: string | null
  kid_name?: string | null
  item_text?: string | null
  score?: number | string | null
  created_at?: string
}

export type ConfigSource = 'central' | 'local' | 'off' | 'none'

/** 当前会话是否为管理员（邮箱或 uid 任一匹配即可） */
export function isAdminSession(session: any): boolean {
  const email = String(session?.user?.email ?? '').trim().toLowerCase()
  const uid = String(session?.user?.id ?? '').trim()
  return ADMIN_EMAILS.includes(email) || (!!uid && uid === ADMIN_UID)
}

export async function adminStatus(): Promise<{ signedIn: boolean; email: string; isAdmin: boolean }> {
  const session = await currentSession()
  return {
    signedIn: !!session,
    email: String(session?.user?.email ?? ''),
    isAdmin: isAdminSession(session),
  }
}

function cleanCfg(v: any): IseConfig | null {
  if (!v || typeof v !== 'object') return null
  const cfg: IseConfig = {
    appId: String(v.appId ?? '').trim(),
    apiKey: String(v.apiKey ?? '').trim(),
    apiSecret: String(v.apiSecret ?? '').trim(),
  }
  if (!cfg.appId || !cfg.apiKey || !cfg.apiSecret) return null
  return cfg
}

/** 读取云端全局凭证；未配置或已关闭返回 null */
export async function fetchCentralIseConfig(): Promise<CentralMeta | null> {
  const { data, error } = await db
    .from(SETTINGS_TABLE)
    .select('value, updated_at, updated_by')
    .eq('key', CFG_KEY)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const cfg = cleanCfg(data?.value)
  if (!cfg) return null
  return {
    cfg,
    updatedAt: String(data?.updated_at ?? ''),
    updatedBy: String(data?.updated_by ?? ''),
  }
}

export function readCentralCache(): CentralMeta | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const m = JSON.parse(raw) as CentralMeta
    return cleanCfg(m.cfg) ? m : null
  } catch {
    return null
  }
}

export function configSource(): ConfigSource {
  const s = localStorage.getItem(SOURCE_KEY)
  if (s === 'local' || s === 'central') return s
  // 兼容旧版本：本机手填过凭证、但还没有来源标记 → 视为本机配置（尚未上云）
  if (loadIseConfig()) return 'local'
  return 'none'
}

/**
 * 把云端配置同步到本机缓存。
 * - 未登录：不动本机缓存（离线仍可用），返回 'none'
 * - 管理员设了本机临时覆盖：跳过云端下发
 * - 云端有配置：写入 localStorage，孩子端的 loadIseConfig() 就能同步读到
 * - 云端关闭：清掉旧缓存，避免残留旧密钥
 */
export async function refreshCentralIseConfig(): Promise<ConfigSource> {
  const session = await currentSession()
  if (!session) return configSource()
  if (localStorage.getItem(SOURCE_KEY) === 'local') return 'local'
  try {
    const meta = await fetchCentralIseConfig()
    if (meta) {
      saveIseConfig(meta.cfg)
      localStorage.setItem(SOURCE_KEY, 'central')
      localStorage.setItem(CACHE_KEY, JSON.stringify(meta))
      return 'central'
    }
    // 云端还没配置：保留本机已有的手填凭证，避免升级后旧设备评测突然失效。
    // 管理员可用 uploadLocalToCloud() 一键把它同步到云端，其他设备才会自动生效。
    const localCfg = loadIseConfig()
    if (localStorage.getItem(SOURCE_KEY) === 'central' || !localCfg) {
      clearIseConfig()
      localStorage.removeItem(SOURCE_KEY)
      localStorage.removeItem(CACHE_KEY)
      return 'off'
    }
    return 'local'
  } catch {
    // 断网 / 未授权 / 未登录时保留本机缓存，不影响孩子端使用
    return configSource()
  }
}

/** 孩子端进跟读前调用：先尝试云端刷新，再返回本机生效的凭证 */
export async function resolveIseConfig(): Promise<IseConfig | null> {
  await refreshCentralIseConfig()
  return loadIseConfig()
}

/** 管理员：把凭证保存到云端（所有设备下次刷新后生效） */
export async function saveCentralIseConfig(cfg: IseConfig): Promise<void> {
  const clean = {
    appId: cfg.appId.trim(),
    apiKey: cfg.apiKey.trim(),
    apiSecret: cfg.apiSecret.trim(),
  }
  if (!clean.appId || !clean.apiKey || !clean.apiSecret) throw new Error('三个值都要填')
  const { error } = await db
    .from(SETTINGS_TABLE)
    .upsert({ key: CFG_KEY, value: clean, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  localStorage.removeItem(SOURCE_KEY)
  saveIseConfig(clean)
  await refreshCentralIseConfig()
}

/** 管理员：关闭云端评测（用空值覆盖，比 DELETE 更省权限） */
export async function disableCentralIseConfig(): Promise<void> {
  const { error } = await db
    .from(SETTINGS_TABLE)
    .upsert({ key: CFG_KEY, value: {}, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  clearIseConfig()
  localStorage.removeItem(SOURCE_KEY)
  localStorage.removeItem(CACHE_KEY)
}

/** 管理员一键迁移：把本机现存的凭证上传到云端（从旧版本平滑过渡） */
export async function uploadLocalToCloud(): Promise<void> {
  const cfg = loadIseConfig()
  if (!cfg) throw new Error('本机没有可用的评测凭证')
  await saveCentralIseConfig(cfg)
}

/** 管理员本机临时覆盖（调试用，不会同步给其他设备） */
export function saveLocalOverride(cfg: IseConfig) {
  saveIseConfig(cfg)
  localStorage.setItem(SOURCE_KEY, 'local')
}

/** 取消本机覆盖，回到云端统一配置 */
export async function clearLocalOverride(): Promise<void> {
  localStorage.removeItem(SOURCE_KEY)
  await refreshCentralIseConfig()
}

export interface UsagePayload {
  kidId: string
  kidName: string
  familyName: string
  text: string
  score: number
}

/**
 * 记一次有效评测。写入 ise_usage，owner_id 由数据库 DEFAULT auth.uid() 填充，
 * 前端不能传（INSERT 策略会校验 owner_id = auth.uid()）。
 * 未登录或写入失败都不影响孩子继续学习，调用方吞掉异常即可。
 */
export async function recordIseUsage(p: UsagePayload): Promise<void> {
  const session = await currentSession()
  if (!session) return
  const { error } = await db.from(USAGE_TABLE).insert({
    owner_email: String(session.user?.email ?? '') || null,
    family_name: p.familyName || null,
    kid_id: p.kidId || null,
    kid_name: p.kidName || null,
    item_text: p.text.slice(0, 200),
    score: Math.round(p.score),
  })
  if (error) throw new Error(error.message)
}

/** 管理员拉取全部用量；普通用户只会看到自己的（RLS 决定） */
export async function fetchIseUsage(limit = 500): Promise<UsageRow[]> {
  const { data, error } = await db
    .from(USAGE_TABLE)
    .select('owner_id, owner_email, family_name, kid_id, kid_name, item_text, score, created_at')
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(error.message)
  return (data ?? []) as UsageRow[]
}

/** 邮箱脱敏，避免后台直接展示完整账号 */
export function maskEmail(email?: string | null): string {
  if (!email) return '未登录'
  const [user, domain] = email.split('@')
  if (!domain) return '***'
  return `${user.slice(0, 2)}***@${domain}`
}
