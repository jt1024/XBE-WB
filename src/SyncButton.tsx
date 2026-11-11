import { useEffect, useState } from 'react'
import { smartSync, currentSession, SmartSyncResult } from './cloudSync'

/**
 * 头像旁的「同步数据」单按钮：点一下自动完成上传 / 下载 / 合并，
 * 孩子只看到「已同步 ✓ / 已是最新 / 网络不给力」，不感知具体做了什么。
 * 未登录云账号时不渲染（孩子设备登录家庭账号后出现）。
 */
export default function SyncButton() {
  const [logged, setLogged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    const check = () => currentSession().then((s) => setLogged(!!s)).catch(() => setLogged(false))
    check()
    window.addEventListener('auth-changed', check)
    return () => window.removeEventListener('auth-changed', check)
  }, [])

  const flash = (m: string) => {
    setMsg(m)
    window.setTimeout(() => setMsg((cur) => (cur === m ? '' : cur)), 5000)
  }

  // 自动上传被 CAS 挡下时以前没有任何提示，现在明确告诉用户点一次按钮做合并
  useEffect(() => {
    const onStatus = (e: Event) => {
      const d = (e as CustomEvent<string>).detail
      if (d === 'conflict' || d === 'skipped') flash('其它设备刚更新，请点一次同步数据')
      else if (d === 'error') flash('自动同步未成功，稍后再试')
    }
    window.addEventListener('sync-status', onStatus)
    return () => window.removeEventListener('sync-status', onStatus)
  }, [])

  if (!logged) return null

  const text = (r: SmartSyncResult) => {
    if (r.kind === 'need-login') return '请家长在家庭设置里登录'
    if (r.kind === 'error') return '网络不给力，稍后再试'
    if (r.kind === 'conflict') return '其它设备也在同步，请再点一次'
    if (r.kind === 'latest') return '已是最新'
    if (r.kind === 'pulled') return r.merged ? '已同步（合并了云端新内容）' : '已同步 ✓'
    return r.merged ? '已同步（合并了双方改动）' : '已同步 ✓'
  }

  const run = async () => {
    if (busy) return
    setBusy(true)
    setMsg('同步中…')
    const r = await smartSync()
    setBusy(false)
    flash(text(r))
  }

  return (
    <span className="sync-wrap">
      <button className="ghost sync-btn" onClick={run} disabled={busy} title="把本机与云端的数据合并成最新">
        {busy ? '同步中…' : '🔄 同步数据'}
      </button>
      {msg && <span className="sync-msg">{msg}</span>}
    </span>
  )
}
