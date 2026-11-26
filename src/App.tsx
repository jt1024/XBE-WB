import { useSyncExternalStore, useState, useEffect } from 'react'
import { getState, subscribe, save, uid, update, defaultState, setPersistHook, DEFAULT_PLAN, replaceState } from './store'
import { schedulePush, sendLoginCode, verifyLoginCode, pullState, smartSync, rememberCloudEmail } from './cloudSync'
import { refreshCentralIseConfig } from './centralIse'
import { initNotesSync } from './notes'
import { AppState, Kid } from './types'
import ParentApp from './parent/ParentApp'
import KidApp from './kid/KidApp'
import { onSpeakDiagnostic, flipSpeakMode, getSpeakMode } from './kid/speech'
import { TEXTBOOK_DEFS, DEFAULT_TEXTBOOK_ID } from './textbook'

type View = { role: 'select' } | { role: 'parent' } | { role: 'kid'; kidId: string }

// 全设备只保留「最新解锁的那一个角色」——家长和所有孩子共用同一个标记。
// 进入任一角色都会覆盖它 → 从家长切到孩子（或反过来）必须重输对应 PIN；
// 不切换角色时刷新 / 重开浏览器都免输。存 PIN 指纹而非 PIN 本身：PIN 改了旧标记立刻失效。
const ROLE_UNLOCK_KEY = 'xb-role-unlocked-latest'
// 兼容 11-11 之前的旧标记：孩子单键 / 家长会话 / 家长 7 天信任 / 每孩子一个会话键
const LEGACY_KID_UNLOCK_KEY = 'xb-kid-unlocked-latest'
const LEGACY_PARENT_SESSION_KEY = 'xb-parent-unlocked'
const LEGACY_PARENT_TRUST_KEY = 'xb-parent-trusted-until'
const LEGACY_KID_SESSION_PREFIX = 'xb-kid-unlocked-'

type UnlockedRole =
  | { role: 'parent'; sig: string }
  | { role: 'kid'; id: string; sig: string }
  | { role: 'kid-legacy'; id: string }

function pinSig(pin: string): string {
  let h = 5381
  for (let i = 0; i < pin.length; i++) h = ((h << 5) + h + pin.charCodeAt(i)) >>> 0
  return String(h)
}

function readUnlocked(): UnlockedRole | null {
  try {
    const raw = localStorage.getItem(ROLE_UNLOCK_KEY)
    if (raw) {
      const p = JSON.parse(raw)
      if (p?.role === 'parent' || p?.role === 'kid') return p
    }
    // 旧「孩子单键」带 PIN 指纹，平滑过渡
    const legacyKid = localStorage.getItem(LEGACY_KID_UNLOCK_KEY)
    if (legacyKid) {
      const p = JSON.parse(legacyKid)
      if (p?.id) return { role: 'kid', id: p.id, sig: p.sig }
    }
    // 更旧的「每个孩子一个 sessionStorage 键」
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (key && key.startsWith(LEGACY_KID_SESSION_PREFIX)) {
        return { role: 'kid-legacy', id: key.slice(LEGACY_KID_SESSION_PREFIX.length) }
      }
    }
    // 旧家长标记不带 PIN 指纹，且不该在切到孩子后继续免密：不继承，输一次 PIN 即写入新键
    return null
  } catch {
    return null
  }
}

function rememberRole(u: UnlockedRole) {
  try {
    localStorage.setItem(ROLE_UNLOCK_KEY, JSON.stringify(u))
    // 写入新标记后清掉全部旧标记，确保「只保留最新解锁的一个角色」
    localStorage.removeItem(LEGACY_KID_UNLOCK_KEY)
    localStorage.removeItem(LEGACY_PARENT_TRUST_KEY)
    sessionStorage.removeItem(LEGACY_PARENT_SESSION_KEY)
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i)
      if (key && key.startsWith(LEGACY_KID_SESSION_PREFIX)) sessionStorage.removeItem(key)
    }
  } catch { /* 隐私模式等场景忽略 */ }
}

function parentUnlocked(parentPin: string): boolean {
  const u = readUnlocked()
  return u?.role === 'parent' && u.sig === pinSig(parentPin || '')
}

function rememberParent(parentPin: string) {
  rememberRole({ role: 'parent', sig: pinSig(parentPin || '') })
}

function kidUnlocked(k: Kid): boolean {
  const u = readUnlocked()
  if (!u) return false
  if (u.role === 'kid-legacy') return u.id === k.id
  return u.role === 'kid' && u.id === k.id && u.sig === pinSig(k.pin || '')
}

function rememberKid(k: Kid) {
  rememberRole({ role: 'kid', id: k.id, sig: pinSig(k.pin || '') })
}

function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState)
}

const AVATARS = ['🐱', '🐶', '🐰', '🦊', '🐼', '🐯', '🐸', '🦉', '🐨', '🐵', '🦁', '🐧', '🦄', '🐢', '🐬', '🐝']

export default function App() {
  const s = useAppState()
  const [view, setView] = useState<View>({ role: 'select' })
  const [setup, setSetup] = useState(!s.parentPin)
  const [askPin, setAskPin] = useState(false)
  const [kidPinAsk, setKidPinAsk] = useState<Kid | null>(null)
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

  useEffect(() => onSpeakDiagnostic(setSpeakDiag), [])
  useEffect(() => {
    if (!speakDiag) return
    const t = window.setTimeout(() => setSpeakDiag(''), 7000)
    return () => window.clearTimeout(t)
  }, [speakDiag])

  // 自动探测万一误判，用户可在诊断条循环切换：自动 → 整句 → 逐词 → 自动
  const speakMode = getSpeakMode()
  const diagBar = speakDiag
    ? (
      <div className="speech-diag">
        <span>🔇 {speakDiag} · 请检查网络，或换系统浏览器（Chrome / Safari）打开</span>
        <button
          className="ghost speech-diag-btn"
          onClick={() => {
            const next = flipSpeakMode()
            const tip = next === 'auto' ? '已恢复自动判断' : next === 'tts' ? '已改为整句朗读' : '已改为逐词朗读'
            setSpeakDiag(tip + '，请再点一次「听原音」')
          }}
        >
          {speakMode === 'auto' ? '改用整句朗读' : speakMode === 'tts' ? '改用逐词朗读' : '恢复自动判断'}
        </button>
      </div>
    )
    : null

  if (setup) return <>{diagBar}<div className="shell shell-setup"><FirstRun onDone={() => setSetup(false)} /></div></>

  if (view.role === 'parent') {
    // 家长端在宽屏放宽容器（表格 / 教材总览能铺开），孩子端保持窄列居中（专注学习不被拉宽）
    return <>{diagBar}<div className="shell shell-parent"><ParentApp onExit={() => setView({ role: 'select' })} /></div></>
  }
  if (view.role === 'kid') {
    return <>{diagBar}<div className="shell shell-kid"><KidApp kidId={view.kidId} onExit={() => setView({ role: 'select' })} /></div></>
  }

  const doParent = () => {
    // 最新解锁角色仍是家长才免输；期间切到过孩子就必须重输家长 PIN
    if (parentUnlocked(s.parentPin)) {
      rememberParent(s.parentPin)
      setView({ role: 'parent' })
    } else setAskPin(true)
  }

  const doKid = (k: Kid) => {
    // 设了 PIN 的孩子：只有「全设备最新解锁的角色」是自己时才免密；换角色必须重输 PIN
    if (!k.pin || kidUnlocked(k)) {
      rememberKid(k)
      setView({ role: 'kid', kidId: k.id })
    } else setKidPinAsk(k)
  }

  return (
    <>
      {diagBar}
      {askPin && (
        <PinModal
          title="请输入家长 PIN"
          onClose={() => setAskPin(false)}
          onOk={(pin) => {
            if (pin !== s.parentPin) return false
            rememberParent(s.parentPin)
            setAskPin(false)
            setView({ role: 'parent' })
            return true
          }}
        />
      )}
      {kidPinAsk && (
        <PinModal
          title={`请输入 ${kidPinAsk.name} 的 PIN`}
          onClose={() => setKidPinAsk(null)}
          onOk={(pin) => {
            if (pin !== kidPinAsk.pin) return false
            rememberKid(kidPinAsk)
            const kidId = kidPinAsk.id
            setKidPinAsk(null)
            setView({ role: 'kid', kidId })
            return true
          }}
        />
      )}
      <div className="shell shell-select">
        <div className="topbar">
          <h1>🏠 {s.familyName} · 英语自学屋</h1>
          <span className="muted">阶段 1 · 翻卡 + 学分</span>
        </div>
        <div className="role-grid">
        <div className="role-card" onClick={doParent}>
          <div className="big">👨‍👩‍👧</div>
          <h2>家长</h2>
          <div className="muted">{parentUnlocked(s.parentPin) ? '已解锁 · 点击进入' : '录入内容 · 配置计划 · 审批兑换'}</div>
        </div>
        {s.kids.map((k) => (
          <div key={k.id} className="role-card" onClick={() => doKid(k)}>
            <div className="big">{k.avatar}</div>
            <h2>{k.name}</h2>
            <div className="muted">{k.pin ? (kidUnlocked(k) ? '已解锁 · 点击进入' : '点击进入 · 需要你的 PIN') : '今天的学习任务在这里 →'}</div>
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

/** 应用内 PIN 面板：替代原生 window.prompt，数字键盘、内联报错；验证通过后只对当前角色免输 */
function PinModal({
  title, onOk, onClose,
}: {
  title: string
  onOk: (pin: string) => boolean
  onClose: () => void
}) {
  const [val, setVal] = useState('')
  const [err, setErr] = useState('')

  const submit = () => {
    if (!/^\d{4,6}$/.test(val)) { setErr('PIN 为 4-6 位数字'); return }
    if (!onOk(val)) setErr('PIN 不正确，再试一次')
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
        <p className="muted" style={{ margin: '10px 0 0', fontSize: 12 }}>
          只记住当前这个角色；切换到其他角色后需重新输入 PIN
        </p>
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
  // 11-26 拍板：不改全局默认（仍 en2zh），初始化时按孩子问一次识字情况
  const [kidLiteracy, setKidLiteracy] = useState<'no' | 'yes'>('no')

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
        flashMode: (kidLiteracy === 'yes' ? 'random' : 'en2zh') as Kid['flashMode'],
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
      <label>这个孩子认汉字吗？</label>
      <select aria-label="孩子认汉字吗" value={kidLiteracy} onChange={(e) => setKidLiteracy(e.target.value as 'no' | 'yes')}>
        <option value="no">还不认字 —— 只出英文，翻面看中文</option>
        <option value="yes">认字 —— 中英 / 英中随机混合</option>
      </select>
      <p className="muted">随时可在「家庭设置 → 家庭成员 → 翻卡方向」改，设置随家庭数据同步。</p>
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
      const data = await sendLoginCode({ email: email.trim() })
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
      await verifyLoginCode({ email: email.trim() }, sent.verificationId, sent.isExistingUser, code.trim())
      rememberCloudEmail(email.trim())
      window.dispatchEvent(new CustomEvent('auth-changed'))
      const remote = await pullState()
      if (!remote) {
        setMsg('登录成功，但这个邮箱的云端还没有备份数据。可以先在下方返回完成初始化——之后数据会自动同步到这个邮箱。')
        return
      }
      // 11-11 事故修复：登录后不再无条件 replaceState(remote)（会抹掉本机学习记录与学分），
      // 改走 smartSync 的三方比对 + 学习域行级并集。
      const r = await smartSync()
      if (r.kind === 'need-login') throw new Error('登录状态已失效，请重新登录')
      if (r.kind === 'error') throw new Error(r.note ?? '同步失败')
      // 确保订阅者重渲染：某些分支（如本机为准、已是最新）smartSync 不会调用 replaceState，
      // 但这里需要立刻读到刚恢复的 parentPin 才能进入应用。
      replaceState(getState())
      setMsg(r.note || '登录成功，已合并云端与本机数据')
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
