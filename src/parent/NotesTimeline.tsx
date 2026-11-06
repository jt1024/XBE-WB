/**
 * 家长后台「学习笔记」时间线（P1，只读）。
 * 只看不评：不给笔记打分、不纠错、不改孩子写的内容。
 * 音频只在录制它的那台设备（IndexedDB），云端只同步文本与转写，别的设备会提示无音频。
 */
import { useEffect, useMemo, useState } from 'react'
import type { AppState, AsrStatus, LearningNote } from '../types'
import { useNotes, useNotesCloudState, visibleNotes, audioUrl } from '../notes'
import { TEXTBOOK_DEFS, textbookById } from '../textbook'

const ASR_LABEL: Record<AsrStatus, string> = {
  none: '文字', pending: '转写中', ok: '已转写', failed: '待转写', manual: '手工补写',
}

const fmt = (ts: number) => {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function csvCell(v: string | number | undefined) {
  const s = String(v ?? '')
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function NoteAudio({ note }: { note: LearningNote }) {
  const [url, setUrl] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  if (!note.audioKey) return null
  const toggle = async () => {
    if (url) { setUrl(''); return }
    const u = await audioUrl(note.audioKey!)
    if (u) { setUrl(u); setErr('') }
    else setErr('录音只存在录制它的那台设备，本机没有音频；转写文字完整保留。')
  }
  return (
    <div style={{ marginTop: 8 }}>
      <button className="ghost" onClick={toggle}>{url ? '收起录音' : '▶ 听录音（仅本机）'}</button>
      {url && <audio controls src={url} style={{ width: '100%', marginTop: 6 }} />}
      {err && <div className="muted">{err}</div>}
    </div>
  )
}

export default function NotesTimeline({ s }: { s: AppState }) {
  const all = useNotes()
  const cloud = useNotesCloudState()
  const [kidId, setKidId] = useState('all')
  const [textbookId, setTextbookId] = useState('all')
  const [unit, setUnit] = useState('all')
  const [kind, setKind] = useState('all')
  const [q, setQ] = useState('')

  const notes = visibleNotes(all)
  const units = useMemo(() => {
    const set = new Set(notes.map((n) => n.unitKey).filter(Boolean))
    return [...set].sort()
  }, [notes])

  const filtered = notes.filter((n) => {
    if (kidId !== 'all' && n.kidId !== kidId) return false
    if (textbookId !== 'all' && n.textbookId !== textbookId) return false
    if (unit !== 'all' && n.unitKey !== unit) return false
    if (kind !== 'all' && n.kind !== kind) return false
    if (q.trim()) {
      const hay = `${n.text} ${n.itemEn ?? ''} ${n.unitKey} ${n.kidName ?? ''}`.toLowerCase()
      if (!hay.includes(q.trim().toLowerCase())) return false
    }
    return true
  })

  const voiceCount = filtered.filter((n) => n.kind === 'voice').length
  const pendingCount = filtered.filter((n) => n.kind === 'voice' && n.asrStatus === 'failed').length
  const days = new Set(filtered.map((n) => fmt(n.createdAt).slice(0, 10))).size

  const exportCsv = () => {
    const head = ['时间', '孩子', '教材', '单元', '关联词条', '类型', '转写状态', '正文', '修改次数']
    const rows = filtered.map((n) => [
      fmt(n.createdAt), n.kidName ?? '', textbookById(n.textbookId)?.name ?? n.textbookId,
      n.unitKey, n.itemEn ?? '', n.kind === 'voice' ? '语音' : '文字', ASR_LABEL[n.asrStatus],
      n.text, n.history?.length ?? 0,
    ])
    const csv = [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `学习笔记-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 style={{ margin: 0 }}>📝 学习笔记时间线</h2>
            <div className="muted" style={{ marginTop: 4 }}>
              只读查看 · 不打分不纠错。共 {filtered.length} 条（语音 {voiceCount} 条{pendingCount ? ` · ${pendingCount} 条待转写` : ''}），覆盖 {days} 天。
            </div>
          </div>
          <button className="ghost" onClick={exportCsv} disabled={filtered.length === 0}>导出 CSV</button>
        </div>
        <div className="muted" style={{ marginTop: 6 }}>
          {cloud.signedIn
            ? (cloud.error ? `笔记同步异常：${cloud.error}（本机数据仍在）` : '笔记已按行同步到云端；音频只留在本机，不上传')
            : '未登录云账号：笔记只存这台设备；登录后会自动与其它设备按行合并'}
        </div>
        <div className="grid4" style={{ marginTop: 12 }}>
          <div>
            <label>孩子</label>
            <select value={kidId} onChange={(e) => setKidId(e.target.value)}>
              <option value="all">全部孩子</option>
              {s.kids.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
            </select>
          </div>
          <div>
            <label>教材</label>
            <select value={textbookId} onChange={(e) => setTextbookId(e.target.value)}>
              <option value="all">全部教材</option>
              {TEXTBOOK_DEFS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div>
            <label>单元</label>
            <select value={unit} onChange={(e) => setUnit(e.target.value)}>
              <option value="all">全部单元</option>
              {units.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
          <div>
            <label>类型</label>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="all">文字 + 语音</option>
              <option value="text">仅文字</option>
              <option value="voice">仅语音</option>
            </select>
          </div>
        </div>
        <div style={{ marginTop: 8 }}>
          <label>关键词（正文 / 词条 / 单元）</label>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="留空看全部，例：travel" />
        </div>
      </div>

      {filtered.length === 0 && (
        <div className="card empty">
          还没有符合条件的笔记。孩子端「📝 我的笔记」或翻卡时的「记一句」会写到这里。
        </div>
      )}

      <div className="note-timeline">
        {filtered.map((n) => (
          <div key={n.id} className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="row" style={{ gap: 6, margin: 0 }}>
                <b>{n.kidName || s.kids.find((k) => k.id === n.kidId)?.name || '孩子'}</b>
                <span className="chip">{n.kind === 'voice' ? '🎤 语音' : '✍️ 文字'}</span>
                {n.kind === 'voice' && (
                  <span className={'chip ' + (n.asrStatus === 'ok' ? 'teal' : 'amber')}>{ASR_LABEL[n.asrStatus]}</span>
                )}
                {n.itemEn && <span className="chip coral">📖 {n.itemEn}</span>}
              </div>
              <span className="muted">{fmt(n.createdAt)}</span>
            </div>
            <div className="muted" style={{ marginTop: 4 }}>
              {textbookById(n.textbookId)?.name ?? n.textbookId}{n.unitKey ? ` · ${n.unitKey}` : ''}
              {n.updatedAt > n.createdAt + 1000 ? ' · 后来改过' : ''}
            </div>
            <div className="note-text">{n.text || <span className="muted">（还没有文字，等孩子或家长手工补写）</span>}</div>
            <NoteAudio note={n} />
            {n.history && n.history.length > 0 && (
              <details style={{ marginTop: 8 }}>
                <summary className="muted">修改留痕（{n.history.length}）</summary>
                {n.history.slice().reverse().map((h, i) => (
                  <div key={i} className="muted note-history">{fmt(h.at)}：{h.text || '（空）'}</div>
                ))}
              </details>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
