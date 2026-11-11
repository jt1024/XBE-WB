/**
 * 孩子端学习笔记（P1）：文字 / 语音笔记、ASR 转写、本机音频回放、修改与追加。
 * 笔记记录的是「当时的想法、疑问」，不打分、不纠错、不判对错。
 */
import { useEffect, useRef, useState } from 'react'
import type { AppState, AsrStatus, Item, Kid, LearningNote } from '../types'
import {
  useNotes, useNotesCloudState, visibleNotes, addNote, patchNote, appendNote, softDeleteNote,
  putAudio, audioUrl, deleteAudio,
} from '../notes'
import { scopedItems, uid } from '../store'
import { TEXTBOOK_DEFS, textbookById, unitKey } from '../textbook'

const ASR_LABEL: Record<AsrStatus, string> = {
  none: '文字笔记', pending: '转写中…', ok: '已自动转写', failed: '待转写（可手工补文字）', manual: '手工补写',
}

const fmt = (ts: number) => {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 由当前学习范围推导笔记要挂的教材 / 单元 / 词条 */
function noteContext(s: AppState, kid: Kid, itemId?: string) {
  const def = textbookById(kid.activeTextbookId) ?? TEXTBOOK_DEFS[0]
  const item = itemId ? s.items.find((i) => i.id === itemId) : undefined
  const unit = item ? s.units.find((u) => u.id === item.unitId) : undefined
  return {
    textbookId: def.id,
    textbookName: def.name,
    unitKey: (unit ? unitKey(unit.name) : undefined) || kid.activeUnit || '',
    item,
  }
}

/* ---------------- 录音 + 浏览器 ASR ---------------- */

function useVoiceRecorder(asrLang: string) {
  const [recording, setRecording] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [transcript, setTranscript] = useState('')
  const [asrStatus, setAsrStatus] = useState<AsrStatus>('none')
  const [blob, setBlob] = useState<Blob | null>(null)
  const [err, setErr] = useState('')
  const recRef = useRef<MediaRecorder | null>(null)
  const ssrRef = useRef<any>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const streamRef = useRef<MediaStream | null>(null)

  const cleanup = () => {
    window.clearInterval(timerRef.current)
    try { ssrRef.current?.stop() } catch { /* 已停止 */ }
    ssrRef.current = null
    try { if (recRef.current?.state === 'recording') recRef.current.stop() } catch { /* 已停止 */ }
    recRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
  }
  useEffect(() => () => cleanup(), [])

  const start = async () => {
    setErr(''); setTranscript(''); setBlob(null); setSeconds(0); setAsrStatus('none')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErr('这个浏览器不支持录音，可以先写文字笔记。')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      const preferred = ['audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported(m))
      const rec = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined)
      const chunks: Blob[] = []
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
      rec.onstop = () => setBlob(new Blob(chunks, { type: rec.mimeType || preferred || 'audio/webm' }))
      rec.start()
      recRef.current = rec
      setRecording(true)
      timerRef.current = window.setInterval(() => setSeconds((v) => v + 1), 1000)

      // Web Speech API：可用就实时转写；不可用 / 被拒就保留音频并标「待转写」
      const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
      if (SR) {
        const r = new SR()
        r.lang = asrLang
        r.continuous = true
        r.interimResults = true
        r.onresult = (ev: any) => {
          let txt = ''
          for (let i = 0; i < ev.results.length; i++) txt += ev.results[i][0].transcript
          setTranscript(txt.trim())
          setAsrStatus('ok')
        }
        r.onerror = () => setAsrStatus('failed')
        try { r.start(); ssrRef.current = r; setAsrStatus('pending') } catch { setAsrStatus('failed') }
      } else {
        setAsrStatus('failed')
      }
    } catch {
      cleanup()
      setRecording(false)
      setErr('没拿到麦克风权限。可以只写文字笔记，或在浏览器地址栏允许麦克风后重试。')
    }
  }

  const stop = () => {
    window.clearInterval(timerRef.current)
    setRecording(false)
    try { ssrRef.current?.stop() } catch { /* 已停止 */ }
    ssrRef.current = null
    try { if (recRef.current?.state === 'recording') recRef.current.stop() } catch { /* 已停止 */ }
    recRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setAsrStatus((cur) => (cur === 'ok' ? cur : cur === 'none' ? 'failed' : cur))
  }

  return { recording, seconds, transcript, setTranscript, asrStatus, setAsrStatus, blob, err, start, stop, cleanup }
}

/* ---------------- 写笔记弹窗 ---------------- */

export function NoteComposer({
  s, kid, presetItem, onClose, onSaved,
}: {
  s: AppState
  kid: Kid
  presetItem?: Item
  onClose: () => void
  onSaved?: () => void
}) {
  const [text, setText] = useState('')
  const [itemId, setItemId] = useState(presetItem?.id ?? '')
  const [asrLang, setAsrLang] = useState('zh-CN')
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const rec = useVoiceRecorder(asrLang)
  const options = scopedItems(s, kid.id)

  const save = async () => {
    setErr('')
    const body = (rec.blob ? (rec.transcript || text) : text).trim()
    if (!rec.blob && !body) { setErr('写点什么，或者先录一段语音再保存。'); return }
    setSaving(true)
    try {
      const ctx = noteContext(s, kid, itemId)
      let audioKey: string | undefined
      if (rec.blob) {
        audioKey = uid()
        try { await putAudio(audioKey, rec.blob) }
        catch { audioKey = undefined; setErr('音频没能存到本机，但文字已经保存了。') }
      }
      addNote({
        kidId: kid.id,
        kidName: kid.name,
        textbookId: ctx.textbookId,
        textbookName: ctx.textbookName,
        unitKey: ctx.unitKey,
        itemId: ctx.item?.id,
        itemEn: ctx.item?.en,
        kind: rec.blob ? 'voice' : 'text',
        text: body,
        // 有转写文字就算成功；没有则标待转写，孩子/家长可后续手工补文字
        asrStatus: rec.blob ? (rec.transcript.trim() ? 'ok' : 'failed') : 'none',
        audioKey,
        audioMime: rec.blob?.type,
        durationMs: rec.blob ? rec.seconds * 1000 : undefined,
      })
      rec.cleanup()
      onSaved?.()
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>📝 记一句</h2>
          <button className="ghost" onClick={() => { rec.cleanup(); onClose() }}>取消</button>
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          想到什么就记什么：这个词怎么记住的、哪里没听懂、想造的句子……不用写对，也不用给大人打分。
        </p>

        <label>关联词条（可不选）</label>
        <select value={itemId} onChange={(e) => setItemId(e.target.value)}>
          <option value="">不关联具体词条 · 只记这一单元</option>
          {options.map((i) => <option key={i.id} value={i.id}>{i.en} — {i.zh}</option>)}
        </select>

        <label>文字笔记</label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="例：space travel 的 travel 我老写成 travle，下次先读一遍再写。"
        />

        <div className="card note-sub" style={{ marginTop: 12 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>🎤 也可以说一句</b>
            <select value={asrLang} onChange={(e) => setAsrLang(e.target.value)} style={{ width: 'auto' }} aria-label="转写语言">
              <option value="zh-CN">中文</option>
              <option value="en-US">English</option>
            </select>
          </div>
          <p className="muted" style={{ margin: '6px 0' }}>
            录音只存在这台设备，不会上传；能自动转写就显示文字，转写失败也保留录音和「待转写」状态。
          </p>
          <div className="row">
            {!rec.recording ? (
              <button className="primary" onClick={rec.start}>{rec.blob ? '重新录' : '开始录音'}</button>
            ) : (
              <button className="warn" onClick={rec.stop}>⏹ 停止（{rec.seconds}s）</button>
            )}
            {rec.blob && <span className="chip teal">已录 {rec.seconds}s</span>}
            {rec.asrStatus !== 'none' && <span className="muted">{ASR_LABEL[rec.asrStatus]}</span>}
          </div>
          {(rec.transcript || rec.err) && (
            <div className="advice" style={{ marginTop: 8 }}>
              {rec.err || `转写：${rec.transcript || '（没听清，保存后可手工补文字）'}`}
            </div>
          )}
          {!rec.transcript && rec.blob && !rec.err && (
            <p className="muted" style={{ marginTop: 8 }}>没有自动转写文字，可以在上面的文字框里补一句，内容一样会保存。</p>
          )}
        </div>

        {err && <div className="err">{err}</div>}
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}>
          <button className="primary" onClick={save} disabled={saving || rec.recording}>
            {saving ? '保存中…' : '保存笔记'}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ---------------- 单条笔记 ---------------- */

function NoteCard({ note }: { note: LearningNote }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(note.text)
  const [appending, setAppending] = useState(false)
  const [extra, setExtra] = useState('')
  const [url, setUrl] = useState('')
  const [audioErr, setAudioErr] = useState('')

  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])

  const play = async () => {
    if (!note.audioKey) return
    if (url) { setUrl(''); return }
    const u = await audioUrl(note.audioKey)
    if (u) setUrl(u)
    else setAudioErr('这段录音存在录制它的那台设备上，本机没有音频；转写文字仍在。')
  }

  const remove = async () => {
    if (!window.confirm('删除这条笔记？删除后其它设备也会同步删掉。')) return
    if (note.audioKey) { try { await deleteAudio(note.audioKey) } catch { /* 音频本来就不在本机 */ } }
    softDeleteNote(note.id)
  }

  return (
    <div className="card note-card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div className="row" style={{ gap: 6, margin: 0 }}>
          <span className="chip">{note.kind === 'voice' ? '🎤 语音' : '✍️ 文字'}</span>
          {note.asrStatus !== 'none' && note.kind === 'voice' && (
            <span className={'chip ' + (note.asrStatus === 'ok' ? 'teal' : 'amber')}>{ASR_LABEL[note.asrStatus]}</span>
          )}
          {note.itemEn && <span className="chip coral">📖 {note.itemEn}</span>}
        </div>
        <span className="muted">{fmt(note.createdAt)}</span>
      </div>
      <div className="muted" style={{ marginTop: 6 }}>
        {note.textbookName || note.textbookId}{note.unitKey ? ` · ${note.unitKey}` : ''}
        {note.updatedAt > note.createdAt + 1000 ? ' · 已编辑' : ''}
      </div>

      {editing ? (
        <>
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} style={{ marginTop: 8 }} />
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
            <button className="ghost" onClick={() => { setEditing(false); setDraft(note.text) }}>取消</button>
            <button className="primary" onClick={() => { patchNote(note.id, { text: draft, asrStatus: note.kind === 'voice' ? 'manual' : 'none' }); setEditing(false) }}>保存修改</button>
          </div>
        </>
      ) : (
        <div className="note-text">{note.text || <span className="muted">（还没有文字，可手工补写）</span>}</div>
      )}

      {note.audioKey && (
        <div style={{ marginTop: 8 }}>
          <button className="ghost" onClick={play}>{url ? '收起录音' : '▶ 听我说的'}</button>
          {url && <audio controls src={url} style={{ width: '100%', marginTop: 6 }} />}
          {audioErr && <div className="muted">{audioErr}</div>}
        </div>
      )}

      {note.history && note.history.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary className="muted">修改留痕（{note.history.length}）</summary>
          {note.history.slice().reverse().map((h, i) => (
            <div key={i} className="muted note-history">{fmt(h.at)}：{h.text || '（空）'}</div>
          ))}
        </details>
      )}

      {appending && (
        <div style={{ marginTop: 8 }}>
          <textarea value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="后来又想到…" style={{ minHeight: 60 }} />
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 6 }}>
            <button className="ghost" onClick={() => { setAppending(false); setExtra('') }}>取消</button>
            <button className="primary" onClick={() => { appendNote(note.id, extra); setAppending(false); setExtra('') }}>追加</button>
          </div>
        </div>
      )}

      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
        <button className="ghost" onClick={() => setAppending(!appending)}>➕ 追加</button>
        <button className="ghost" onClick={() => { setDraft(note.text); setEditing(!editing) }}>✏️ 修改</button>
        <button className="ghost warn" onClick={remove}>删除</button>
      </div>
    </div>
  )
}

/* ---------------- 孩子端「笔记」Tab ---------------- */

export function NotesTab({ s, kid, onNew }: { s: AppState; kid: Kid; onNew: () => void }) {
  const all = useNotes()
  const cloud = useNotesCloudState()
  const mine = visibleNotes(all).filter((n) => n.kidId === kid.id)
  return (
    <div>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 style={{ margin: 0 }}>📝 笔记</h2>
            <div className="muted" style={{ marginTop: 4 }}>
              已经记了 {mine.length} 条 · {cloud.signedIn ? (cloud.error ? `同步异常：${cloud.error}` : '已开启跨设备同步') : '只存在这台设备，登录后自动同步'}
            </div>
          </div>
          <button className="primary" onClick={onNew}>写一条笔记</button>
        </div>
      </div>
      {mine.length === 0 && (
        <div className="card empty">
          还没有笔记。想到什么点上面的「写一条笔记」就能写下来或说下来，还能在下拉里关联到某个词条。
        </div>
      )}
      {mine.map((n) => <NoteCard key={n.id} note={n} />)}
    </div>
  )
}
