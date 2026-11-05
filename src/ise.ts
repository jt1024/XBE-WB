/**
 * 跟读评测引擎：浏览器直连科大讯飞「语音评测（流式版）」
 *
 * 为什么能纯前端跑：讯飞用 WebSocket + HMAC-SHA256 鉴权，
 * 浏览器用 crypto.subtle 就能算签名，不需要后端代理。
 *
 * 凭证来源：由管理员在云端统一配置后下发到本机（见 centralIse.ts），
 * 这里只保留一份本机缓存，密钥不写死在代码里。
 * 注意：浏览器直连意味着凭证最终仍会出现在客户端，彻底隔离需服务端代理。
 */

export interface IseConfig {
  appId: string
  apiKey: string
  apiSecret: string
}

export interface IseWord {
  word: string
  score: number
  /** 0 正常 / 16 漏读 / 32 增读 / 64 回读 / 128 替换 */
  dp: number
}

export interface IseResult {
  total: number
  accuracy: number
  /** 单词题型（read_word）不返回这两项，为 null 时界面显示「—」 */
  fluency: number | null
  integrity: number | null
  words: IseWord[]
  /** 引擎诊断提示（音量小/太吵/没听清等），为 null 表示正常 */
  tip: string | null
  /** 服务端原始 XML，排错用 */
  raw: string
}

const CFG_KEY = 'english-ise-config'
const HOST = 'ise-api.xfyun.cn'
const PATH = '/v2/open-ise'
const SAMPLE_RATE = 16000

export function loadIseConfig(): IseConfig | null {
  try {
    const raw = localStorage.getItem(CFG_KEY)
    if (!raw) return null
    const cfg = JSON.parse(raw) as IseConfig
    if (!cfg.appId?.trim() || !cfg.apiKey?.trim() || !cfg.apiSecret?.trim()) return null
    return cfg
  } catch {
    return null
  }
}

export function saveIseConfig(cfg: IseConfig) {
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg))
}

export function clearIseConfig() {
  localStorage.removeItem(CFG_KEY)
}

export function isIseReady(): boolean {
  return loadIseConfig() !== null
}

/* ---------------- 工具 ---------------- */

function bytesToBase64(bytes: Uint8Array): string {
  let s = ''
  const STEP = 0x8000
  for (let i = 0; i < bytes.length; i += STEP) {
    s += String.fromCharCode(...Array.from(bytes.subarray(i, i + STEP)))
  }
  return btoa(s)
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function hmacSha256Base64(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message))
  return bytesToBase64(new Uint8Array(sig))
}

export async function buildAuthUrl(cfg: IseConfig, dateOverride?: string): Promise<string> {
  const date = dateOverride ?? new Date().toUTCString()
  const origin = `host: ${HOST}\ndate: ${date}\nGET ${PATH} HTTP/1.1`
  const signature = await hmacSha256Base64(cfg.apiSecret, origin)
  const authOrigin =
    `api_key="${cfg.apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`
  const authorization = btoa(authOrigin)
  return (
    `wss://${HOST}${PATH}?authorization=${encodeURIComponent(authorization)}` +
    `&date=${encodeURIComponent(date)}&host=${encodeURIComponent(HOST)}`
  )
}

/* ---------------- 结果解析 ---------------- */

/** 讯飞返回 XML，同一字段可能写成属性也可能写成子节点，两种都兼容 */
function readNum(node: Element | undefined | null, name: string): number {
  if (!node) return 0
  const attr = node.getAttribute(name)
  const child = node.getElementsByTagName(name)[0]?.textContent
  const v = parseFloat(String(attr ?? child ?? ''))
  return Number.isFinite(v) ? v : 0
}

/** 引擎诊断：except_info 十进制 → 给孩子看的提示 */
const EXCEPT_TIP: Record<string, string> = {
  '28673': '声音太小了，靠近麦克风、大声一点再读',
  '28676': '读的内容好像对不上，先听原音再读',
  '28680': '周围有点吵，找个安静的地方再读',
  '28689': '没检测到声音，检查一下麦克风',
  '28690': '声音太大了（爆音），离麦克风稍远一点',
}

/** 分数不在题型根节点上，而在 rec_paper 下的同名字节点上；取文档顺序里第一个带 total_score 的非词节点 */
function scoreNode(doc: Document): Element | null {
  const skip = new Set(['word', 'syll', 'phone'])
  const all = doc.getElementsByTagName('*')
  for (let i = 0; i < all.length; i++) {
    const el = all[i]
    if (!skip.has(el.tagName) && el.hasAttribute('total_score')) return el
  }
  return (
    doc.getElementsByTagName('read_sentence')[0] ??
    doc.getElementsByTagName('read_word')[0] ??
    doc.getElementsByTagName('read_chapter')[0] ??
    null
  )
}

function firstWithAttr(doc: Document, attr: string): Element | null {
  const all = doc.getElementsByTagName('*')
  for (let i = 0; i < all.length; i++) {
    if (all[i].hasAttribute(attr)) return all[i]
  }
  return null
}

export function parseIseXml(xml: string): IseResult {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const top = scoreNode(doc)

  const words = Array.from(doc.getElementsByTagName('word')).map((w) => ({
    word: (w.getAttribute('content') ?? w.getElementsByTagName('content')[0]?.textContent ?? '').trim(),
    score: readNum(w, 'total_score'),
    dp: readNum(w, 'dp_message'),
  }))

  const rejected = firstWithAttr(doc, 'is_rejected')?.getAttribute('is_rejected') === 'true'
  const exceptRaw = firstWithAttr(doc, 'except_info')?.getAttribute('except_info') ?? ''
  let tip: string | null = null
  if (rejected) tip = '没听清你读的内容，放慢速度、大声一点再试一次'
  else if (exceptRaw && exceptRaw !== '0') tip = EXCEPT_TIP[exceptRaw] ?? null

  return {
    total: readNum(top, 'total_score'),
    accuracy: readNum(top, 'accuracy_score') || readNum(top, 'phone_score'),
    // 单词题型（read_word）没有流利度/完整度字段，返回 null 让界面显示「—」
    fluency: top?.hasAttribute('fluency_score') ? readNum(top, 'fluency_score') : null,
    integrity: top?.hasAttribute('integrity_score') ? readNum(top, 'integrity_score') : null,
    words: words.filter((w) => w.word),
    tip,
    raw: xml,
  }
}

/* ---------------- 评测主流程 ---------------- */

interface EvalOptions {
  /** 16k 16bit 单声道 PCM */
  pcm: Int16Array
  text: string
  onProgress?: (sentSec: number, totalSec: number) => void
  /** 真实语音是否为静音（测试用） */
  quiet?: boolean
}

const AUTH_HINT: Record<string, string> = {
  '10105': 'AppID 或密钥不匹配，请核对控制台的 APPID / APIKey / APISecret',
  '10106': '参数错误：请确认控制台已添加「语音评测（流式版）」服务',
  '10163': '单帧音频过大',
  '10313': 'AppID 与密钥不匹配（常见于用错应用）',
  '10700': '评测引擎内部错误，请重试',
  '11200': '该应用未开通语音评测服务，请到控制台添加',
  '11201': '今日评测额度已用完（免费额度 500 次/日）',
  '48195': '试题格式与题型不匹配（英文单词需 [word]、句子需 [content] 标记）',
}

function friendlyError(code: number, message: string): string {
  const hint = AUTH_HINT[String(code)]
  if (hint) return Number(code) === 48195 ? hint : `${hint}（${code} ${message}）`
  if (/未授权|签名|auth|unauthor/i.test(message)) return `鉴权失败，请检查密钥（${code} ${message}）`
  return `评测失败：${code} ${message}`
}

/** 声音太小的检测：纯静音会被引擎判「音频为空」直接报 48195 */
function rmsOf(pcm: Int16Array): number {
  const step = Math.max(1, Math.floor(pcm.length / 4000))
  let sum = 0
  let n = 0
  for (let i = 0; i < pcm.length; i += step) {
    const v = pcm[i] / 32768
    sum += v * v
    n++
  }
  return Math.sqrt(sum / Math.max(1, n)) * 32768
}

const CHUNK_SAMPLES = 640 // 640 采样 = 1280 字节 = 40ms@16k

export type IseKind = 'word' | 'sentence'

/**
 * 判题型：带空格或标点的一律按句子评测。
 * read_word 不接受问号/逗号/括号等符号，混进来会直接触发 48195（试题格式错误）。
 */
export function iseKindOf(text: string): IseKind {
  const t = text.trim()
  if (/\s/.test(t)) return 'sentence'
  if (/[?!,;:()[\]]/.test(t)) return 'sentence'
  return 'word'
}

/**
 * 英文试题格式：必须带节点标记，否则 48195。
 * 单词 → [word]\napple；句子 → [content]\nI like apples.
 * 整段文本前还要加 UTF-8 BOM。
 */
export function iseExamText(text: string, kind: IseKind): string {
  const clean = text.trim().replace(/\s+/g, ' ')
  return '\uFEFF' + (kind === 'sentence' ? '[content]\n' + clean : '[word]\n' + clean)
}

/** 参数上传帧（ssb） */
export function buildSsbFrame(cfg: IseConfig, text: string, kind: IseKind) {
  return {
    common: { app_id: cfg.appId },
    business: {
      sub: 'ise',
      ent: 'en_vip',
      category: kind === 'sentence' ? 'read_sentence' : 'read_word',
      cmd: 'ssb',
      text: iseExamText(text, kind),
      tte: 'utf-8',
      ttp_skip: true,
      aue: 'raw',
      auf: `audio/L16;rate=${SAMPLE_RATE}`,
      rstcd: 'utf8',
      rst: 'entirety',
      // 百分制 + 多维度分（准确度/流利度/完整度）必须同时开这两项
      ise_unite: '1',
      extra_ability: 'multi_dimension',
      plev: '0',
    },
    data: { status: 0 },
  }
}

/**
 * 音频帧序列：每帧固定 1280 字节（尾帧补零），最后单独发一帧空数据的结束帧。
 * 帧长不齐、结束帧里塞音频，都是 iSEInputAppend 报 8195 的常见原因。
 */
export function buildAudioFrames(pcm: Int16Array) {
  const frames: any[] = []
  const count = Math.max(1, Math.ceil(pcm.length / CHUNK_SAMPLES))
  for (let i = 0; i < count; i++) {
    const start = i * CHUNK_SAMPLES
    let buf: Int16Array
    if (start + CHUNK_SAMPLES <= pcm.length) {
      buf = pcm.subarray(start, start + CHUNK_SAMPLES)
    } else {
      buf = new Int16Array(CHUNK_SAMPLES)
      buf.set(pcm.subarray(start))
    }
    frames.push({
      business: { cmd: 'auw', aus: i === 0 ? 1 : 2 },
      data: {
        status: 1,
        data: bytesToBase64(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)),
      },
    })
  }
  frames.push({
    business: { cmd: 'auw', aus: 4, aue: 'raw' },
    data: { status: 2, data: '', data_type: 1, encoding: 'raw' },
  })
  return frames
}

/**
 * 评测一段录音。text 为参考文本（单词或句子）。
 */
export async function evaluateSpeech(cfg: IseConfig, opts: EvalOptions): Promise<IseResult> {
  const { pcm, text } = opts
  if (pcm.length < SAMPLE_RATE * 0.3) throw new Error('录音太短了，点击后读完整个词再停止')
  if (!opts.quiet && rmsOf(pcm) < 60) throw new Error('没录到声音，请靠近麦克风再读一次')

  const url = await buildAuthUrl(cfg)
  const kind = iseKindOf(text)
  const ssb = buildSsbFrame(cfg, text, kind)
  const frames = buildAudioFrames(pcm)
  // 排错用：把音频参数打出来，出问题时能一眼看出是时长/音量/采样率哪一项不对
  console.info(
    `[ise] ${text}｜${(pcm.length / SAMPLE_RATE).toFixed(2)}s｜rms=${rmsOf(pcm).toFixed(0)}｜` +
    `${kind}｜${frames.length} 帧｜text=${JSON.stringify(ssb.business.text)}`,
  )

  return new Promise<IseResult>((resolve, reject) => {
    let settled = false
    let cursor = 0
    let timer: number | null = null
    let endTimer: number | null = null
    const hardTimer = window.setTimeout(() => finish(new Error('评测超时，请检查网络后重试')), 40000)

    const ws = new WebSocket(url)

    const finish = (err: Error | null, result?: IseResult) => {
      if (settled) return
      settled = true
      window.clearTimeout(hardTimer)
      if (timer) window.clearTimeout(timer)
      if (endTimer) window.clearTimeout(endTimer)
      try { ws.close(1000) } catch { /* ignore */ }
      err ? reject(err) : resolve(result!)
    }

    const sendNext = () => {
      if (settled || ws.readyState !== WebSocket.OPEN) return
      const frame = frames[cursor]
      cursor++
      ws.send(JSON.stringify(frame))
      if (frame.business.aus === 4) {
        endTimer = window.setTimeout(() => finish(new Error('没听清录音，请靠近麦克风再读一次')), 15000)
        return
      }
      opts.onProgress?.((cursor * CHUNK_SAMPLES) / SAMPLE_RATE, pcm.length / SAMPLE_RATE)
      timer = window.setTimeout(sendNext, 40)
    }

    ws.onopen = () => {
      ws.send(JSON.stringify(ssb))
      // 留一点时间给服务端装载试题，紧接着再推音频
      timer = window.setTimeout(sendNext, 100)
    }

    ws.onmessage = async (ev) => {
      let msg: any
      try {
        msg = JSON.parse(String(ev.data))
      } catch {
        return
      }
      if (msg.code !== 0) {
        finish(new Error(friendlyError(msg.code, msg.message ?? '')))
        return
      }
      const payload = msg.data?.data
      if (!payload) return
      try {
        const xml = new TextDecoder('utf-8').decode(base64ToBytes(payload))
        const result = parseIseXml(xml)
        if (msg.data?.status === 2) {
          if (result.total <= 0 && !result.words.length) {
            console.warn('[ise-xml] 未解析到分数，原始 XML：\n', xml)
            finish(new Error(result.tip ?? '没听清录音，请靠近麦克风再读一次'))
            return
          }
          if (result.total <= 0) console.warn('[ise-xml] 分数为 0，原始 XML：\n', xml)
          finish(null, result)
        }
      } catch {
        finish(new Error('评测结果解析失败，请重试'))
      }
    }

    ws.onerror = () => {
      finish(new Error('连接讯飞失败：请检查网络，或密钥是否填对（浏览器控制台会给出 401/403 提示）'))
    }

    ws.onclose = (ev) => {
      if (settled) return
      if (ev.code === 1006 || ev.code === 1005) {
        finish(new Error('连接被拒绝，通常是密钥不对或系统时间不准（误差需在 5 分钟内）'))
      } else {
        finish(new Error('连接已断开，请重试'))
      }
    }
  })
}

/**
 * 配置自检：只验证「密钥 + 服务开通」，不发音频。
 * 握手成功 = 签名正确；发一帧参数后服务端会校验该应用是否开通了语音评测。
 * 之前的静音方案会被引擎判「音频为空」报 48195，看着像配置错误，容易误导。
 */
export async function testIseConfig(cfg: IseConfig): Promise<string> {
  const url = await buildAuthUrl(cfg)
  return new Promise<string>((resolve, reject) => {
    let settled = false
    let sent = false
    let timer: number | null = null
    const ws = new WebSocket(url)

    const done = (err: Error | null, ok?: string) => {
      if (settled) return
      settled = true
      if (timer) window.clearTimeout(timer)
      try { ws.close(1000) } catch { /* ignore */ }
      err ? reject(err) : resolve(ok ?? '连接正常：密钥有效，服务已开通')
    }

    timer = window.setTimeout(() => done(null, '连接正常：密钥有效，服务已开通'), 3000)

    ws.onopen = () => {
      ws.send(JSON.stringify(buildSsbFrame(cfg, 'hello', 'word')))
      sent = true
    }

    ws.onmessage = (ev) => {
      let msg: any
      try {
        msg = JSON.parse(String(ev.data))
      } catch {
        return
      }
      if (msg.code === 0) {
        done(null, '连接正常：密钥有效，服务已开通')
        return
      }
      const blocking = [10105, 10106, 10313, 11200, 11201, 11202]
      if (blocking.includes(msg.code)) {
        done(new Error(friendlyError(msg.code, msg.message ?? '')))
        return
      }
      // 48195 等音频类报错：说明已经进到评测阶段，密钥和服务都是通的
      done(null, '连接正常：密钥有效，服务已开通')
    }

    ws.onerror = () => done(new Error('连接失败：请检查网络；网络正常的话多半是密钥填错'))

    ws.onclose = () => {
      if (settled) return
      done(
        sent ? null : new Error('连接被拒绝：密钥不对，或电脑时间误差超过 5 分钟'),
        sent ? '连接正常：密钥有效，服务已开通' : undefined,
      )
    }
  })
}
