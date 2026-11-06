/**
 * 学习笔记独立数据层（P1）。
 *
 * 设计要点（对应需求文档 §7.3）：
 * - 文本笔记存在 localStorage 的独立 key `english-home-notes-v1`，**不进 AppState**，
 *   所以既不会被 `family_state` 整包 JSON 拖大，也不会被「后写覆盖」整包冲掉；
 * - 音频 Blob 存在 IndexedDB `english-home-audio-v1`，**只在本机**，不上传、不进云表；
 * - 云端用 `learning_notes` 表**逐行 upsert**，按 note.updatedAt 做行级合并，
 *   不是 family_state 那种「整包覆盖、无合并」的通道；
 * - 删除走软删除 `deleted=true`，否则另一台设备会把已删笔记又同步回来。
 */
import { useSyncExternalStore } from 'react'
import type { LearningNote, NoteEdit } from './types'
import { cloud } from './cloud'
import { currentSession } from './cloudSync'
import { uid } from './store'

const NOTES_KEY = 'english-home-notes-v1'
const DB_NAME = 'english-home-audio-v1'
const STORE = 'clips'
const TABLE = 'learning_notes'
const PUSH_DELAY = 1800

type NoteInput = Omit<LearningNote, 'id' | 'createdAt' | 'updatedAt'>

/* ---------------- 本地文本 ---------------- */

function readLocal(): LearningNote[] {
  try {
    const raw = localStorage.getItem(NOTES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (n): n is LearningNote => !!n && typeof n.id === 'string' && typeof n.kidId === 'string',
    )
  } catch {
    return []
  }
}

function writeLocal(list: LearningNote[]) {
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(list))
  } catch { /* 隐私模式 / 配额满：内存里仍可用 */ }
}

let current: LearningNote[] = readLocal()
const listeners = new Set<() => void>()
const dirty = new Set<string>()
let syncInfo = { signedIn: false, error: '' }

function notify() {
  listeners.forEach((l) => l())
}

/** 只改内存 + 本地存储，不触发推送（云端 pull 合并时用） */
function setFromRemote(list: LearningNote[]) {
  current = list
  writeLocal(current)
  notify()
}

function commit(list: LearningNote[], changedIds: string[]) {
  current = list
  writeLocal(current)
  changedIds.forEach((id) => dirty.add(id))
  notify()
  scheduleNotesPush()
}

export function getNotes(): LearningNote[] {
  return current
}

export function subscribeNotes(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useNotes(): LearningNote[] {
  return useSyncExternalStore(subscribeNotes, getNotes)
}

export function notesCloudState() {
  return syncInfo
}

/** 同步状态的快照对象每次更新都会换引用，可直接喂给 useSyncExternalStore */
export function useNotesCloudState() {
  return useSyncExternalStore(subscribeNotes, notesCloudState)
}

/** 未被软删除、按时间倒序 */
export function visibleNotes(list: LearningNote[] = current): LearningNote[] {
  return list.filter((n) => !n.deleted).sort((a, b) => b.createdAt - a.createdAt)
}

export function addNote(input: NoteInput): LearningNote {
  const now = Date.now()
  const note: LearningNote = { ...input, id: uid(), createdAt: now, updatedAt: now }
  commit([...current, note], [note.id])
  return note
}

/** 修改正文 / 转写文字；旧文本留一条 history */
export function patchNote(id: string, patch: Partial<LearningNote>): LearningNote | undefined {
  let out: LearningNote | undefined
  const next = current.map((n) => {
    if (n.id !== id) return n
    const history: NoteEdit[] = n.history ? [...n.history] : []
    if (typeof patch.text === 'string' && patch.text !== n.text) history.push({ at: Date.now(), text: n.text })
    out = { ...n, ...patch, id: n.id, createdAt: n.createdAt, updatedAt: Date.now(), history }
    return out
  })
  commit(next, [id])
  return out
}

/** 「追加一句」而不是覆盖原文，方便孩子回头补想法 */
export function appendNote(id: string, text: string): LearningNote | undefined {
  const n = current.find((x) => x.id === id)
  if (!n || !text.trim()) return n
  return patchNote(id, { text: `${n.text}${n.text ? '\n' : ''}${text.trim()}` })
}

export function softDeleteNote(id: string) {
  commit(current.map((n) => (n.id === id ? { ...n, deleted: true, updatedAt: Date.now() } : n)), [id])
}

/** 供导入 / 冒烟脚本使用：整包替换本地笔记（不会推云端） */
export function replaceNotes(list: LearningNote[]) {
  setFromRemote(Array.isArray(list) ? list : [])
}

/* ---------------- 本机音频（IndexedDB，永不上传） ---------------- */

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('此浏览器不支持本地音频存储'))
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function putAudio(key: string, blob: Blob): Promise<void> {
  const db = await openAudioDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(blob, key)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(tx.error) }
    tx.onabort = () => { db.close(); reject(tx.error) }
  })
}

export async function getAudio(key: string): Promise<Blob | null> {
  const db = await openAudioDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).get(key)
    req.onsuccess = () => { db.close(); resolve(req.result instanceof Blob ? req.result : null) }
    req.onerror = () => { db.close(); reject(req.error) }
  })
}

export async function deleteAudio(key: string): Promise<void> {
  const db = await openAudioDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(key)
    tx.oncomplete = () => { db.close(); resolve() }
    tx.onerror = () => { db.close(); reject(tx.error) }
  })
}

/** 播放用：拿到 objectURL 后由调用方负责 URL.revokeObjectURL */
export async function audioUrl(key: string): Promise<string | null> {
  try {
    const blob = await getAudio(key)
    return blob ? URL.createObjectURL(blob) : null
  } catch {
    return null
  }
}

/* ---------------- 云端逐行同步 ---------------- */

const db = cloud.database as any

function rowOf(n: LearningNote) {
  return {
    id: n.id,
    kid_id: n.kidId,
    textbook_id: n.textbookId || null,
    unit_key: n.unitKey || null,
    kind: n.kind,
    // payload 只含文本字段；audioKey 是本机索引，不含任何音频数据
    payload: n,
    updated_at: new Date(n.updatedAt).toISOString(),
  }
}

async function pushNote(n: LearningNote): Promise<void> {
  const { error } = await db.from(TABLE).upsert(rowOf(n), { onConflict: 'id' })
  if (error) throw new Error(error.message ?? '笔记同步失败')
}

let timer: number | undefined

export function scheduleNotesPush() {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => { flushNotes().catch(() => {}) }, PUSH_DELAY)
}

export async function flushNotes(): Promise<void> {
  if (dirty.size === 0) return
  let session: unknown
  try { session = await currentSession() } catch { return } // 离线：保留队列，本机数据不丢
  if (!session) {
    // 未登录时保留队列：以后登录（或 initNotesSync 拉取）会把这批笔记补传，不能丢
    syncInfo = { signedIn: false, error: '' }
    notify()
    return
  }
  const ids = [...dirty]
  dirty.clear()
  try {
    for (const id of ids) {
      const n = current.find((x) => x.id === id)
      if (n) await pushNote(n)
    }
    syncInfo = { signedIn: true, error: '' }
  } catch (e: any) {
    // 失败的行重新排队，下次登录 / 下次改动再试；笔记本体已在本机，不会丢
    ids.forEach((id) => dirty.add(id))
    syncInfo = { signedIn: true, error: e?.message ?? '笔记同步失败' }
  }
  notify()
}

/**
 * 拉取云端笔记并按行合并：同一条笔记谁 updatedAt 新谁赢。
 * 与 family_state 的「整包覆盖」不同，这台设备刚写、另一台设备没写的笔记不会被冲掉。
 */
export async function pullNotes(): Promise<'ok' | 'no-session' | 'error'> {
  const session = await currentSession()
  if (!session) {
    syncInfo = { signedIn: false, error: '' }
    notify()
    return 'no-session'
  }
  const { data, error } = await db
    .from(TABLE)
    .select('id,payload,updated_at')
    .order('updated_at', { ascending: false })
    .limit(2000)
  if (error) {
    syncInfo = { signedIn: true, error: error.message ?? '拉取笔记失败' }
    notify()
    return 'error'
  }
  const remoteMap = new Map<string, LearningNote>()
  for (const row of (data ?? []) as { id: string; payload: LearningNote }[]) {
    if (row?.payload && typeof row.payload.id === 'string') remoteMap.set(row.id, row.payload)
  }
  const merged: LearningNote[] = []
  const needPush: LearningNote[] = []
  for (const local of current) {
    const remote = remoteMap.get(local.id)
    if (!remote) {
      merged.push(local)
      needPush.push(local)
    } else if ((remote.updatedAt ?? 0) > (local.updatedAt ?? 0)) {
      merged.push(remote)
    } else {
      merged.push(local)
      if ((local.updatedAt ?? 0) > (remote.updatedAt ?? 0)) needPush.push(local)
    }
    remoteMap.delete(local.id)
  }
  for (const remote of remoteMap.values()) merged.push(remote)
  setFromRemote(merged)
  syncInfo = { signedIn: true, error: '' }
  notify()
  for (const n of needPush) {
    try { await pushNote(n) } catch { /* 下次同步再试 */ }
  }
  return 'ok'
}

/** App 启动时调一次：已登录就拉，之后每次登录 / 登出事件再拉 */
export function initNotesSync(): () => void {
  pullNotes().catch(() => {})
  const onAuth = () => { pullNotes().catch(() => {}) }
  const onOnline = () => { flushNotes().catch(() => {}) }
  window.addEventListener('auth-changed', onAuth)
  window.addEventListener('online', onOnline)
  window.addEventListener('beforeunload', onOnline)
  return () => {
    window.removeEventListener('auth-changed', onAuth)
    window.removeEventListener('online', onOnline)
    window.removeEventListener('beforeunload', onOnline)
  }
}
