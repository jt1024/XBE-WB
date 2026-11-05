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
 * 朗读：单词优先播放云端词典 MP3（手机浏览器兼容性最好、发音最标准），
 * 失败或词组/句子才降级到浏览器内置 TTS。
 *
 * 注意：移动端要求发声调用留在用户手势的同步调用栈里，
 * 早期版本的 setTimeout(() => synth.speak()) 会让 Chrome/Safari 静默拒绝。
 */
export function speak(text: string, rate = 0.85): Promise<void> {
  return new Promise((resolve) => {
    const clean = text.trim()
    if (!clean) return resolve()
    let settled = false
    let fallbackCalled = false
    const finish = (msg?: string) => {
      if (settled) return
      settled = true
      if (msg) diag(msg)
      resolve()
    }

    /** 同步调用系统 TTS，保持用户手势；错误不再吞掉 */
    const fallbackTts = () => {
      if (fallbackCalled || settled) return
      fallbackCalled = true
      if (!('speechSynthesis' in window)) {
        finish('此浏览器不支持语音朗读')
        return
      }
      const synth = window.speechSynthesis
      const u = new SpeechSynthesisUtterance(clean)
      u.lang = 'en-US'
      const v = pickEnglishVoice()
      if (v) u.voice = v
      u.rate = rate
      let started = false
      u.onstart = () => { started = true }
      u.onend = () => finish()
      u.onerror = (e) => finish(`朗读失败：${(e as any)?.error ?? 'unknown'}`)
      try {
        synth.speak(u) // 必须同步调用，不能包 setTimeout
      } catch (e: any) {
        finish('朗读调用失败：' + (e?.message ?? 'unknown'))
        return
      }
      window.setTimeout(() => {
        if (!started && !settled) finish('浏览器没有发出声音（该浏览器可能不支持英文朗读）')
      }, 1500)
      window.setTimeout(() => finish(), Math.max(3000, clean.length * 220 + 2000))
    }

    // 纯单词走在线 MP3；词组 / 例句目前在线词典不提供，直接走系统 TTS
    const isWord = /^[A-Za-z][A-Za-z'’\-]*$/.test(clean)
    if (!isWord) {
      fallbackTts()
      return
    }

    const audio = new Audio(
      'https://dict.youdao.com/dictvoice?audio=' + encodeURIComponent(clean.toLowerCase()) + '&type=2',
    )
    currentAudio = audio
    let started = false
    audio.onplaying = () => { started = true }
    audio.onended = () => { currentAudio = null; finish() }
    audio.onerror = () => { currentAudio = null; fallbackTts() }
    const p = audio.play() // 同步调用，保留手势
    if (p && typeof p.catch === 'function') p.catch(() => fallbackTts())
    // 网络慢或端拒收时不要让用户干等
    window.setTimeout(() => {
      if (!started && !settled && !fallbackCalled) {
        try { audio.pause() } catch { /* ignore */ }
        currentAudio = null
        fallbackTts()
      }
    }, 1800)
  })
}

export function stopSpeaking() {
  if (currentAudio) {
    try { currentAudio.pause() } catch { /* ignore */ }
    currentAudio = null
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel()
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

/** 听原音 + 录音回放的按钮组（录音不评分，用于自我比对） */
export function PronounceRow({ text, compact }: { text: string; compact?: boolean }) {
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
        <button className={recording ? 'warn' : 'ghost'} onClick={toggleRec}>
          {recording ? '⏹ 停止' : '🎤 跟读'}
        </button>
        {audioUrl && !recording && (
          <audio src={audioUrl} controls style={{ height: compact ? 32 : 36, maxWidth: 200 }} />
        )}
      </div>
      {err && <div className="err">{err}</div>}
    </div>
  )
}
