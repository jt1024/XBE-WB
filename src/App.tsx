import { useSyncExternalStore, useState, useEffect } from 'react'
import { getState, subscribe, save, uid, update, defaultState, setPersistHook, DEFAULT_PLAN, replaceState } from './store'
import { schedulePush, sendLoginCode, verifyLoginCode, pullState, rememberCloudEmail } from './cloudSync'
import { refreshCentralIseConfig } from './centralIse'
import { initNotesSync } from './notes'
import { AppState } from './types'
import ParentApp from './parent/ParentApp'
import KidApp from './kid/KidApp'
import { onSpeakDiagnostic } from './kid/speech'
import { TEXTBOOK_DEFS, DEFAULT_TEXTBOOK_ID } from './textbook'

type View = { role: 'select' } | { role: 'parent' } | { role: 'kid'; kidId: string }

// 家长已验证标记：sessionStorage 本会话有效；localStorage 可选记住 7 天
const PARENT_SESSION_KEY = 'xb-parent-unlocked'
const PARENT_TRUST_KEY = 'xb-parent-trusted-until'

function parentUnlocked(): boolean {
  try {
    if (sessionStorage.getItem(PARENT_SESSION_KEY) === '1') return true
    return Number(localStorage.getItem(PARENT_TRUST_KEY) || 0) > Date.now()
  } catch {
    return false
  }
}

function rememberParent(days: number) {
  try {
    sessionStorage.setItem(PARENT_SESSION_KEY, '1')
    if (days > 0) localStorage.setItem(PARENT_TRUST_KEY, String(Date.now() + days * 86400000))
    else localStorage.removeItem(PARENT_TRUST_KEY)
  } catch { /* 隐私模式等场景忽略 */ }
}

function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState)
}

const AVATARS = ['🐱', '🐶', '🐰', '🦊', '🐼', '🐯', '🐸', '🦉']

export default function App() {
  const s = useAppState()
  const [view, setView] = useState<View>({ role: 'select' })
  const [setup, setSetup] = useState(!s.parentPin)
  const [askPin, setAskPin] = useState(false)
  const [speakDiag, setSpeakDiag] = useState('')

  useEffect(() => {
    if (s.parentPin) setSetup(false)
  }, [s.parentPin])

  useEffect(() => {
    setPersistHook(schedulePush)
    return () => setPersistHook(null)
  }, [])

  // 启动时拉取管理员统一配置的评测凭证；登录后由 auth-changed 事件再拉一次
  useEffect(() => {
    const refresh = () => { refreshCentralIseConfig().catch(() => {}) }
    refresh()
    window.addEventListener('auth-changed', refresh)
    return () => window.removeEventListener('auth-changed', refresh)
  }, [])

  // 学习笔记走独立通道：不塞进 family_state 整包，登录后按行合并
  useEffect(() => initNotesSync(), [])

  useEffect(() => onSpeakDiagnostic((msg) => {
    setSpeakDiag(msg)
    window.setTimeout(() => setSpeakDiag((cur) => (cur === msg ? '' : cur)), 7000)
  }), [])

  const diagBar = speakDiag
    ? <div className="speech-diag">🔇 {speakDiag} · 词组/例句的朗读依赖浏览器语音，可换系统浏览器打开</div>
    : null

  if (setup) return <>{diagBar}<FirstRun onDone={() => setSetup(false)} /></>

  if (view.role === 'parent') {
    return <>{diagBar}<ParentApp onExit={() => setView({ role: 'select' })} /></>
  }
  if (view.role === 'kid') {
    return <>{diagBar}<KidApp kidId={view.kidId} onExit={() => setView({ role: 'select' })} /></>
  }

  const doParent = () => {
    // 本会话已验证过（或勾选了记住 7 天）则直接进入
    if (parentUnlocked()) setView({ role: 'parent' })
    else setAskPin(true)
  }

  return (
    <>
      {diagBar}
      {askPin && (
        <PinModal
          title="请输入家长 PIN"
          onClose={() => setAskPin(false)}
          onOk={(pin, rememberDays) => {
            if (pin !== s.parentPin) return false
            rememberParent(rememberDays)
            setAskPin(false)
            setView({ role: 'parent' })
            return true
          }}
        />
      )}
      <div>
        <div className="topbar">
          <h1>🏠 {s.familyName} · 英语自学屋</h1>
          <span className="muted">阶段 1 · 翻卡 + 学分</span>
        </div>
        <div className="role-grid">
        <div className="role-card" onClick={doParent}>
          <div className="big">👨‍👩‍👧</div>
          <h2>家长</h2>
          <div className="muted">{parentUnlocked() ? '已解锁 · 点击进入' : '录入内容 · 配置计划 · 审批兑换'}</div>
        </div>
        {s.kids.map((k) => (
          <div key={k.id} className="role-card" onClick={() => setView({ role: 'kid', kidId: k.id })}>
            <div className="big">{k.avatar}</div>
            <h2>{k.name}</h2>
            <div className="muted">今天的学习任务在这里 →</div>
          </div>
        ))}
      </div>
      {s.kids.length === 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          还没有孩子的账号。请点击「家长」进入后台，在「家庭」页添加孩子并设置 PIN。
        </div>
      )}
      </div>
    </>
  )
}

/** 应用内 PIN 面板：替代原生 window.prompt，数字键盘、内联报错 */
function PinModal({
  title, onOk, onClose,
}: {
  title: string
  onOk: (pin: string, rememberDays: number) => boolean
  onClose: () => void
}) {
  const [val, setVal] = useState('')
  const [remember, setRemember] = useState(false)
  const [err, setErr] = useState('')

  const submit = () => {
    if (!/^\d{4,6}$/.test(val)) { setErr('PIN 为 4-6 位数字'); return }
    if (!onOk(val, remember ? 7 : 0)) setErr('PIN 不正确，再试一次')
  }

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="pin-panel" onClick={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>🔒 {title}</h2>
        <input
          className="pin-input"
          autoFocus
          type="password"
          inputMode="numeric"
          pattern="\d*"
          maxLength={6}
          value={val}
          placeholder="••••"
          onChange={(e) => { setVal(e.target.value.replace(/\D/g, '').slice(0, 6)); setErr('') }}
          onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
        />
        {err && <p style={{ color: 'var(--red)', margin: '8px 0 0' }}>{err}</p>}
        <label className="pin-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          在这台设备记住 7 天
        </label>
        <div className="row" style={{ marginTop: 16 }}>
          <button className="primary" onClick={submit}>进入</button>
          <button className="ghost" onClick={onClose}>取消</button>
        </div>
      </div>
    </div>
  )
}

function FirstRun({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'init' | 'restore'>('init')

  if (mode === 'restore') return <RestorePanel onBack={() => setMode('init')} />
  return <InitForm onDone={onDone} onRestore={() => setMode('restore')} />
}

function InitForm({ onDone, onRestore }: { onDone: () => void; onRestore: () => void }) {
  const [name, setName] = useState('我们的家')
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [kidName, setKidName] = useState('')
  const [avatar, setAvatar] = useState(AVATARS[0])
  const [kidPin, setKidPin] = useState('')

  const submit = () => {
    if (!/^\d{4,6}$/.test(pin) || pin !== pin2) {
      window.alert('家长 PIN 需要 4-6 位数字，且两次输入一致')
      return
    }
    if (!kidName.trim()) {
      window.alert('请填写孩子昵称')
      return
    }
    if (kidPin && !/^\d{4,6}$/.test(kidPin)) {
      window.alert('孩子 PIN 为 4-6 位数字（可留空）')
      return
    }
    update((d) => {
      d.familyName = name.trim() || '我们的家'
      d.parentPin = pin
      // 与「家庭设置 → 添加孩子」保持一致：新孩子默认可学全部登记教材、当前学第一本
      const newKid = {
        id: uid(), name: kidName.trim(), avatar, pin: kidPin,
        textbookIds: TEXTBOOK_DEFS.map((t) => t.id), activeTextbookId: DEFAULT_TEXTBOOK_ID,
      }
      d.kids.push(newKid)
      d.plans.push({ kidId: newKid.id, ...DEFAULT_PLAN })
    })
    onDone()
  }

  return (
    <div className="card" style={{ marginTop: 40 }}>
      <h2>第一次使用 · 初始化</h2>
      <p className="muted">设置家庭信息和家长 PIN（本机保存，用于进入家长后台）。</p>
      <label>家庭名称</label>
      <input value={name} onChange={(e) => setName(e.target.value)} />
      <label>家长 PIN（4-6 位数字）</label>
      <input value={pin} onChange={(e) => setPin(e.target.value)} type="password" inputMode="numeric" />
      <label>确认家长 PIN</label>
      <input value={pin2} onChange={(e) => setPin2(e.target.value)} type="password" inputMode="numeric" />
      <h2 style={{ marginTop: 22 }}>添加第一个孩子</h2>
      <label>孩子昵称</label>
      <input value={kidName} onChange={(e) => setKidName(e.target.value)} placeholder="如：Tad" />
      <label>头像</label>
      <div className="avatar-pick">
        {AVATARS.map((a) => (
          <span key={a} className={a === avatar ? 'on' : ''} onClick={() => setAvatar(a)}>{a}</span>
        ))}
      </div>
      <label>孩子 PIN（选填，孩子点头像即可进入）</label>
      <input value={kidPin} onChange={(e) => setKidPin(e.target.value)} type="password" inputMode="numeric" placeholder="可留空" />
      <div className="row" style={{ marginTop: 16 }}>
        <button className="primary" onClick={submit}>完成初始化</button>
        <button
          className="ghost"
          onClick={() => {
            if (window.confirm('确定重置为全新状态？现有数据将清空。')) {
              localStorage.removeItem('english-home-v1')
              update(() => {})
              Object.assign(getState(), defaultState())
              save(getState())
            }
          }}
        >
          重置数据
        </button>
      </div>
      <p className="muted" style={{ textAlign: 'center', marginTop: 16 }}>
        已在其他设备用过、并登录过云同步？
        <span className="link" onClick={onRestore}>用邮箱从云端恢复 →</span>
      </p>
    </div>
  )
}

/** 新设备恢复：邮箱验证码登录 → 拉取云端数据 → 直接进入应用 */
function RestorePanel({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState<{ verificationId: string; isExistingUser: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const send = async () => {
    setErr(''); setMsg('')
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setErr('请输入正确的邮箱地址'); return }
    setBusy(true)
    try {
      const data = await sendLoginCode(email.trim())
      setSent(data as { verificationId: string; isExistingUser: boolean })
      setMsg('验证码已发送到邮箱，请查收（没收到的话看看垃圾邮件）')
    } catch (e: any) {
      setErr(e?.message ?? '验证码发送失败，请稍后再试')
    } finally {
      setBusy(false)
    }
  }

  const verify = async () => {
    setErr(''); setMsg('')
    if (!sent) { setErr('请先获取验证码'); return }
    if (!/^\d{4,8}$/.test(code.trim())) { setErr('请输入邮箱收到的验证码'); return }
    setBusy(true)
    try {
      await verifyLoginCode(email.trim(), sent.verificationId, sent.isExistingUser, code.trim())
      rememberCloudEmail(email.trim())
      window.dispatchEvent(new CustomEvent('auth-changed'))
      const remote = await pullState()
      if (!remote) {
        setMsg('登录成功，但这个邮箱的云端还没有备份数据。可以先在下方返回完成初始化——之后数据会自动同步到这个邮箱。')
        return
      }
      replaceState(remote) // parentPin 恢复后自动进入应用；此后改动自动同步
    } catch (e: any) {
      setErr(e?.message ?? '验证码校验失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card" style={{ marginTop: 40 }}>
      <h2>从云端恢复</h2>
      <p className="muted">输入你在电脑端云同步使用的邮箱，验证后这台设备会拉取同一份数据（含家长 PIN、孩子账号、全部学习记录）。</p>
      <label>家长邮箱</label>
      <input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@example.com"
        type="email"
        inputMode="email"
        autoComplete="email"
      />
      {sent && (
        <>
          <label>邮箱验证码</label>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="6 位数字"
          />
        </>
      )}
      {msg && <div className="advice">{msg}</div>}
      {err && <div className="err">{err}</div>}
      <div className="row" style={{ marginTop: 16 }}>
        {!sent ? (
          <button className="primary" onClick={send} disabled={busy}>{busy ? '发送中…' : '获取验证码'}</button>
        ) : (
          <button className="primary" onClick={verify} disabled={busy}>{busy ? '恢复中…' : '验证并恢复'}</button>
        )}
        <button className="ghost" onClick={onBack} disabled={busy}>返回初始化</button>
      </div>
      <p className="muted" style={{ marginTop: 12 }}>
        提示：恢复后孩子点自己的头像输 PIN 就能用；电脑端每次改动会自动同步到云端，这台设备会跟着更新。
      </p>
    </div>
  )
}
