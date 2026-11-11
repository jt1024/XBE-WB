import { useEffect, useRef, useState } from 'react'

/** 朗读诊断订阅：让界面能显示「为什么没声音」而不是静默无反应 */
type DiagFn = (msg: string) => void
const diagListeners = new Set<DiagFn>()
export function onSpeakDiagnostic(fn: DiagFn): () => void {
  diagListeners.add(fn)
  return () => { diagListeners.delete(fn) }
}
function diag(msg: string) {
  diagListeners.forEach((f) => f(msg))
}

/** 浏览器内置语音合成。零成本、无需 Key，够用于单词/例句朗读 */
let cachedVoice: SpeechSynthesisVoice | null = null

export function pickEnglishVoice(): SpeechSynthesisVoice | null {
  if (cachedVoice) return cachedVoice
  const list = window.speechSynthesis?.getVoices?.() ?? []
  const en = list.filter((v) => /^en/i.test(v.lang))
  const prefer = en.find((v) => /en-US/i.test(v.lang) && /samantha|google|microsoft|natural/i.test(v.name))
    ?? en.find((v) => /en-US/i.test(v.lang))
    ?? en[0]
  if (prefer) cachedVoice = prefer
  return cachedVoice ?? null
}

export function loadVoices(): Promise<void> {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) return resolve()
    if (window.speechSynthesis.getVoices().length > 0) return resolve()
    const done = () => resolve()
    window.speechSynthesis.addEventListener('voiceschanged', done, { once: true })
    setTimeout(done, 800)
  })
}

let currentAudio: HTMLAudioElement | null = null
/**
 * 当前朗读上下文：每次 speak() 注册自己的取消句柄。
 * 新一次 speak() 会先取消上一个仍在进行的朗读，确保旧 Promise 必然 settle，
 * 避免连续点读时旧朗读被单例覆盖而永久悬挂（按钮卡在「播放中…」）。
 */
interface SpeakCtx { cancel: () => void }
let activeSpeak: SpeakCtx | null = null

/** 系统 TTS 的基础 API 是否存在（存在 ≠ 真的能发声，见下方探测说明） */
function hasTts(): boolean {
  const s = (window as any).speechSynthesis
  return !!s && typeof s.speak === 'function' && typeof (window as any).SpeechSynthesisUtterance === 'function'
}

/* ---------------- 设备「能否整段读」的能力探测 ----------------
 * 关键前提：speechSynthesis 存在、getVoices() 非空，都不等于能读出声。
 * 手机内置 WebView 最常见的是 speak() 调用成功、onstart 永不触发（静默失败），
 * 早期版本正是被这种「空壳 API」坑过，才把所有词组改成逐词 MP3。
 *
 * 因此不做独立的「预检测」（预检测要么发一声怪音、要么每次多等一轮超时），
 * 而是把第一次真实点读当作探测：同步调 speak() 保留用户手势，等 onstart；
 * 1 秒内没开始就 cancel 并回落逐词 MP3。探测结果缓存 7 天，后续点读零等待，
 * 换浏览器 / 装语音包后到期会自动重探，不会把设备永久锁死在逐词模式。
 */
type TtsCapability = 'unknown' | 'ok' | 'silent'
export type SpeakMode = 'auto' | 'tts' | 'chain'
const CAP_KEY = 'xb-tts-capability'
const MODE_KEY = 'xb-speak-mode'
const CAP_TTL = 7 * 24 * 60 * 60 * 1000
const TTS_PROBE_MS = 1000
let capCache: TtsCapability = 'unknown'

function readCap(): TtsCapability {
  if (capCache !== 'unknown') return capCache
  try {
    const raw = localStorage.getItem(CAP_KEY)
    if (raw) {
      const o = JSON.parse(raw)
      if ((o?.state === 'ok' || o?.state === 'silent') && typeof o.at === 'number' && Date.now() - o.at < CAP_TTL) {
        capCache = o.state
        return capCache
      }
    }
  } catch { /* 隐私模式 / 禁用存储：退化为每次会话重探一次 */ }
  return 'unknown'
}

function setCap(state: TtsCapability): void {
  capCache = state
  try { localStorage.setItem(CAP_KEY, JSON.stringify({ state, at: Date.now() })) } catch { /* ignore */ }
}

/** 自动（默认）/ 强制整句 / 强制逐词。误判时给用户的自救开关 */
export function getSpeakMode(): SpeakMode {
  try {
    const v = localStorage.getItem(MODE_KEY)
    if (v === 'tts' || v === 'chain') return v
  } catch { /* ignore */ }
  return 'auto'
}

export function setSpeakMode(mode: SpeakMode): void {
  try {
    if (mode === 'auto') {
      localStorage.removeItem(MODE_KEY)
      localStorage.removeItem(CAP_KEY) // 回到自动时重新探测一次，别沿用旧结论
    } else localStorage.setItem(MODE_KEY, mode)
  } catch { /* ignore */ }
  capCache = 'unknown'
}

/** 诊断条上的自救开关：自动 → 强制整句 → 强制逐词 → 自动 */
export function flipSpeakMode(): SpeakMode {
  const cur = getSpeakMode()
  const next: SpeakMode = cur === 'auto' ? 'tts' : cur === 'tts' ? 'chain' : 'auto'
  setSpeakMode(next)
  return next
}

/** 多词文本是否应该直接走「逐词 MP3」（跳过整段 TTS） */
function preferChain(words: string[]): boolean {
  if (!words.length) return false
  const mode = getSpeakMode()
  if (mode === 'chain') return true
  if (mode === 'tts') return false
  if (!hasTts()) return true
  return readCap() === 'silent'
}

/**
 * 把任意英文文本拆成「有道词典可播」的单词序列。
 * 有道 dictvoice 只支持纯单词，带空格的词组 / 整句一律返回 500（已实测 type=1/2、
 * %20/+/le=eng 各种组合），所以逐词 MP3 是「设备读不出整句」时的兜底链路。
 */
export function splitSpeakableWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'’\-\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''))
    .filter((w) => /^[a-z0-9]/.test(w))
}

const dictUrl = (w: string) =>
  'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(w) + '&type=2'

/**
 * 朗读分级策略：
 *   · 纯单词 → 有道词典 MP3（发音最标准、跨设备一致）
 *   · 词组 / 例句 → 优先系统 TTS 整段连读（有语调、不拆词），
 *     只有设备「真的发不出声」才回落到逐词 MP3 连播
 *   · 逐词 MP3 全失败（断网 / 接口挂）→ 再试一次系统 TTS
 *
 * 注意：移动端要求发声调用留在用户手势的同步调用栈里，
 * 早期版本的 setTimeout(() => synth.speak()) 会让 Chrome/Safari 静默拒绝。
 */
export function speak(text: string, rate = 0.85): Promise<void> {
  return new Promise((resolve) => {
    const clean = text.trim()
    if (!clean) return resolve()
    const words = splitSpeakableWords(clean)
    const isSingleWord = words.length === 1 && !/\s/.test(clean)
    let settled = false
    let ttsTried = false
    let chainTried = false
    let chainGuard: number | null = null
    let ttsGuard: number | null = null
    let ttsEndGuard: number | null = null

    // 取消上一个仍在进行的朗读，确保旧 Promise 必然 settle（不再悬挂）
    if (activeSpeak) { try { activeSpeak.cancel() } catch { /* ignore */ } }

    const finish = (msg?: string): void => {
      if (settled) return
      settled = true
      if (chainGuard !== null) window.clearTimeout(chainGuard)
      if (ttsGuard !== null) window.clearTimeout(ttsGuard)
      if (ttsEndGuard !== null) window.clearTimeout(ttsEndGuard)
      if (activeSpeak === ctx) activeSpeak = null
      currentAudio = null
      if (msg) diag(msg)
      resolve()
    }

    const cancelCurrent = (): void => {
      // 先暂停/取消底层音频，再 settle，避免「已取消却仍在响」把旧 Promise 又拉起来
      if (currentAudio) { try { currentAudio.pause() } catch { /* ignore */ } }
      if (hasTts()) { try { window.speechSynthesis.cancel() } catch { /* ignore */ } }
      finish()
    }

    const ctx: SpeakCtx = { cancel: cancelCurrent }

    /** 逐词连播在线 MP3：同一个 Audio 元素，首个 play() 仍留在用户手势栈里 */
    const playChain = (): void => {
      if (chainTried || settled) return
      chainTried = true
      if (!words.length) return finish('没有可朗读的英文内容')
      const audio = new Audio()
      currentAudio = audio
      let i = 0
      let failed = 0
      chainGuard = window.setTimeout(() => finish(), Math.max(8000, words.length * 2500 + 4000))

      const step = (): void => {
        if (settled) return
        if (i >= words.length) {
          if (chainGuard !== null) window.clearTimeout(chainGuard)
          // 一段都没播成（断网 / 接口挂了）→ 再试一次系统 TTS
          if (failed === words.length && !ttsTried) return tryTts()
          return finish(failed === words.length ? '请检查网络，或换系统浏览器打开' : undefined)
        }
        const w = words[i]
        let started = false
        let done = false
        const failSeg = (): void => {
          if (done || settled) return
          done = true
          window.clearTimeout(timer)
          failed++
          i++
          step()
        }
        const endSeg = (): void => {
          if (done || settled) return
          done = true
          window.clearTimeout(timer)
          i++
          step()
        }
        const timer = window.setTimeout(() => {
          if (!started && !settled) failSeg()
        }, 1800)
        audio.onplaying = () => { started = true; window.clearTimeout(timer) }
        audio.onended = endSeg
        audio.onerror = failSeg
        audio.src = dictUrl(w)
        const p = audio.play() // 同步调用，保留手势
        if (p && typeof p.catch === 'function') p.catch(() => { if (!done) failSeg() })
      }
      step()
    }

    /**
     * 整段系统 TTS。首次调用同时是「这台设备能否真发声」的探测：
     * onstart 触发 → 记 ok；1 秒没触发 / 报错 → 记 silent 并立刻回落逐词 MP3。
     */
    const tryTts = (): void => {
      if (ttsTried || settled) return
      ttsTried = true
      if (!hasTts()) {
        if (!chainTried && words.length) return playChain()
        return finish('此浏览器不支持语音朗读')
      }
      const synth = window.speechSynthesis
      const u = new SpeechSynthesisUtterance(clean)
      u.lang = 'en-US'
      const v = pickEnglishVoice()
      if (v) u.voice = v
      u.rate = rate
      let started = false
      const detach = (): void => { u.onstart = null; u.onend = null; u.onerror = null }
      const giveUp = (msg: string): void => {
        if (settled) return
        if (ttsGuard !== null) { window.clearTimeout(ttsGuard); ttsGuard = null }
        if (ttsEndGuard !== null) { window.clearTimeout(ttsEndGuard); ttsEndGuard = null }
        detach()
        try { synth.cancel() } catch { /* ignore */ }
        if (getSpeakMode() === 'auto') setCap('silent')
        // 回落成功时不弹诊断条：孩子已经听到声音了
        if (!chainTried && words.length) return playChain()
        return finish(msg)
      }
      u.onstart = () => {
        started = true
        if (getSpeakMode() === 'auto' && readCap() !== 'ok') setCap('ok')
        if (ttsGuard !== null) { window.clearTimeout(ttsGuard); ttsGuard = null }
      }
      u.onend = () => { if (!settled) finish() }
      u.onerror = (e) => {
        if (started) return finish()
        giveUp(`朗读失败：${(e as any)?.error ?? 'unknown'}`)
      }
      try {
        synth.speak(u) // 必须同步调用，不能包 setTimeout
      } catch (e: any) {
        giveUp('朗读调用失败：' + (e?.message ?? 'unknown'))
        return
      }
      ttsGuard = window.setTimeout(() => {
        if (!started && !settled) giveUp('浏览器没有发出声音（该浏览器可能不支持英文朗读）')
      }, TTS_PROBE_MS)
      ttsEndGuard = window.setTimeout(() => {
        if (!settled) finish()
      }, Math.max(3000, clean.length * 220 + 2000))
    }

    // 单词永远走词典 MP3；多词文本按设备能力决定「整段连读」还是「逐词连播」
    activeSpeak = ctx
    if (isSingleWord || preferChain(words)) playChain()
    else tryTts()
  })
}

export function stopSpeaking() {
  if (activeSpeak) { try { activeSpeak.cancel() } catch { /* ignore */ } }
  if (currentAudio) { try { currentAudio.pause() } catch { /* ignore */ } }
  if (hasTts()) window.speechSynthesis.cancel()
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/* ---------------- PCM 录音（评测要求 16k / 16bit / 单声道） ---------------- */

function mergeChunks(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const out = new Float32Array(total)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

/** 降采样到 16k 并转成 16bit PCM */
function toPcm16k(input: Float32Array, fromRate: number): Int16Array {
  const target = 16000
  // 设备本来就不高于 16k 时直接用，避免出现「升采样」把波形算坏
  if (fromRate <= target) return floatToInt16(input)
  const ratio = fromRate / target
  const len = Math.floor(input.length / ratio)
  const out = new Int16Array(len)
  for (let i = 0; i < len; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = start; j < end; j++) sum += input[j]
    out[i] = clamp16(sum / Math.max(1, end - start))
  }
  return out
}

function floatToInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length)
  for (let i = 0; i < input.length; i++) out[i] = clamp16(input[i])
  return out
}

function clamp16(v: number): number {
  const x = Math.max(-1, Math.min(1, v))
  return Math.round(x * 0x7fff)
}

/** 生成可播放的 WAV（浏览器不能直接播放裸 PCM） */
function pcmToWavUrl(pcm: Int16Array, rate = 16000): string {
  const header = new ArrayBuffer(44)
  const v = new DataView(header)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) v.setUint8(offset + i, text.charCodeAt(i))
  }
  write(0, 'RIFF')
  v.setUint32(4, 36 + pcm.byteLength, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  write(36, 'data')
  v.setUint32(40, pcm.byteLength, true)
  return URL.createObjectURL(new Blob([header, pcm.buffer as ArrayBuffer], { type: 'audio/wav' }))
}

/**
 * 录音 hook：一边录一边转成 16k PCM，既能回放，也能直接交给评测引擎。
 * 用 ScriptProcessorNode 而不是 MediaRecorder —— 后者只出 webm/opus，评测接口不认。
 */
export function useRecorder() {
  const [recording, setRecording] = useState(false)
  const [url, setUrl] = useState<string | null>(null)
  const [pcm, setPcm] = useState<Int16Array | null>(null)
  const [err, setErr] = useState('')
  const [seconds, setSeconds] = useState(0)
  const ctxRef = useRef<AudioContext | null>(null)
  const procRef = useRef<ScriptProcessorNode | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Float32Array[]>([])
  const timerRef = useRef<number | null>(null)
  const stoppingRef = useRef(false)

  const clearTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
  }

  const teardown = () => {
    clearTimer()
    if (procRef.current) {
      procRef.current.onaudioprocess = null
      try { procRef.current.disconnect() } catch { /* ignore */ }
      procRef.current = null
    }
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    const ctx = ctxRef.current
    ctxRef.current = null
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {})
    setRecording(false)
  }

  useEffect(() => () => {
    stoppingRef.current = true
    teardown()
  }, [])

  const start = async () => {
    setErr('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      })
      const Ctx = window.AudioContext ?? (window as any).webkitAudioContext
      if (!Ctx) throw new Error('no audiocontext')
      const ctx: AudioContext = new Ctx()
      await ctx.resume().catch(() => {})
      const source = ctx.createMediaStreamSource(stream)
      const proc = ctx.createScriptProcessor(4096, 1, 1)
      const mute = ctx.createGain()
      mute.gain.value = 0
      chunksRef.current = []
      proc.onaudioprocess = (e) => {
        chunksRef.current.push(new Float32Array(e.inputBuffer.getChannelData(0)))
      }
      source.connect(proc)
      proc.connect(mute)
      mute.connect(ctx.destination)
      ctxRef.current = ctx
      procRef.current = proc
      streamRef.current = stream
      stoppingRef.current = false
      setRecording(true)
      setSeconds(0)
      timerRef.current = window.setInterval(() => setSeconds((s) => s + 1), 1000)
    } catch {
      teardown()
      setErr('无法使用麦克风，请允许浏览器麦克风权限')
    }
  }

  const stop = () => {
    if (!recording || stoppingRef.current) return
    stoppingRef.current = true
    const rate = ctxRef.current?.sampleRate ?? 48000
    const merged = mergeChunks(chunksRef.current)
    chunksRef.current = []
    teardown()
    if (merged.length < rate * 0.3) {
      setErr('录音太短了，点击后读完整个词再停止')
      return
    }
    const pcm16 = toPcm16k(merged, rate)
    setPcm(pcm16)
    setUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return pcmToWavUrl(pcm16)
    })
  }

  const reset = () => {
    teardown()
    setSeconds(0)
    setPcm(null)
    setUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
  }

  return { recording, url, pcm, err, seconds, start, stop, reset, setErr }
}

/**
 * 听原音 + 录音回放的按钮组（录音不评分，用于自我比对）。
 * listenOnly：翻卡学新词 / 复习巩固只保留「听原音」，不展示录音跟读按钮。
 */
export function PronounceRow({ text, compact, listenOnly }: { text: string; compact?: boolean; listenOnly?: boolean }) {
  const [speaking, setSpeaking] = useState(false)
  const [recording, setRecording] = useState(false)
  const [audioUrl, setAudioUrl] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const recRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])

  useEffect(() => () => {
    stopSpeaking()
    recRef.current?.state === 'recording' && recRef.current.stop()
  }, [])

  const play = async () => {
    setSpeaking(true)
    await speak(text)
    setSpeaking(false)
  }

  const toggleRec = async () => {
    setErr('')
    if (recording) {
      recRef.current?.stop()
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const rec = new MediaRecorder(stream)
      chunksRef.current = []
      rec.ondataavailable = (e) => e.data.size > 0 && chunksRef.current.push(e.data)
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' })
        setAudioUrl((old) => {
          if (old) URL.revokeObjectURL(old)
          return URL.createObjectURL(blob)
        })
        setRecording(false)
      }
      recRef.current = rec
      rec.start()
      setRecording(true)
    } catch {
      setErr('无法使用麦克风，请在浏览器地址栏允许麦克风权限')
    }
  }

  return (
    <div className="pronounce">
      <div className="row" style={{ justifyContent: 'center', gap: 8 }}>
        <button className="ghost" onClick={play} disabled={speaking}>
          {speaking ? '🔊 播放中…' : '🔊 听原音'}
        </button>
        {!listenOnly && (
          <>
            <button className={recording ? 'warn' : 'ghost'} onClick={toggleRec}>
              {recording ? '⏹ 停止' : '🎤 跟读'}
            </button>
            {audioUrl && !recording && (
              <audio src={audioUrl} controls style={{ height: compact ? 32 : 36, maxWidth: 200 }} />
            )}
          </>
        )}
      </div>
      {err && <div className="err">{err}</div>}
    </div>
  )
}
