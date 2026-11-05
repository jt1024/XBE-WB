import { cloud } from './cloud'
import { AppState } from './types'
import { getState, replaceState } from './store'

const TABLE = 'family_state'
const db = cloud.database as any

export async function currentSession() {
  const { data, error } = await cloud.auth.getSession()
  if (error) return null
  return data
}

export async function sendLoginCode(email: string) {
  const res = await cloud.auth.sendOtp({ email })
  if (res.error) throw new Error(res.error.message)
  return res.data
}

export async function verifyLoginCode(email: string, verificationId: string, isExistingUser: boolean, token: string) {
  const res = await cloud.auth.verifyOtp({ email, verificationId, isExistingUser, token })
  if (res.error) throw new Error(res.error.message)
  return res.data
}

export async function signOut() {
  await cloud.auth.signOut()
}

/** 从云端拉取本家庭数据；没有则返回 null */
export async function pullState(): Promise<AppState | null> {
  const { data, error } = await db.from(TABLE).select('data, updated_at').maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) return null
  return data.data as AppState
}

/** 覆盖写入本家庭数据 */
export async function pushState(state: AppState) {
  const { error } = await db
    .from(TABLE)
    .upsert({ data: state, updated_at: new Date().toISOString() }, { onConflict: 'owner_id' })
  if (error) throw new Error(error.message)
}

/** 登录后：云端有数据则覆盖本地，本地有数据则上传 */
export async function syncOnLogin(): Promise<'pulled' | 'pushed'> {
  const remote = await pullState()
  if (remote) {
    replaceState(remote)
    return 'pulled'
  }
  await pushState(getState())
  return 'pushed'
}

let timer: number | undefined
export function schedulePush() {
  window.clearTimeout(timer)
  timer = window.setTimeout(async () => {
    try {
      const session = await currentSession()
      if (!session) return
      await pushState(getState())
      window.dispatchEvent(new CustomEvent('sync-status', { detail: 'ok' }))
    } catch {
      window.dispatchEvent(new CustomEvent('sync-status', { detail: 'error' }))
    }
  }, 2500)
}
