import { cloud } from './cloud'
import { ItemType } from './types'

export interface Draft {
  en: string
  type: ItemType
  zh: string
  ipa: string
  example: string
  exampleZh: string
}

export interface AiConfig {
  mode: 'cloud' | 'key'
  baseUrl: string
  apiKey: string
  model: string
}

const CFG_KEY = 'english-ai-config'
const DEFAULT_CFG: AiConfig = { mode: 'cloud', baseUrl: 'https://api.deepseek.com/v1', apiKey: '', model: 'deepseek-chat' }

export function loadAiConfig(): AiConfig {
  try {
    const raw = localStorage.getItem(CFG_KEY)
    if (raw) return { ...DEFAULT_CFG, ...JSON.parse(raw) }
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_CFG }
}

export function saveAiConfig(cfg: AiConfig) {
  localStorage.setItem(CFG_KEY, JSON.stringify(cfg))
}

let modelId: string | null = null
const PREFERRED = ['deepseek-v4-flash', 'glm-4.7', 'hunyuan-chat', 'glm-4.6', 'deepseek-v3-2-volc']

async function pickCloudModel(): Promise<string> {
  if (modelId) return modelId
  const models = await cloud.llm.models.list()
  const usable = models.filter((m) => m.disabled !== true)
  if (usable.length === 0) throw new Error('云端暂无可用的模型，请稍后再试')
  const preferred = usable.find((m) => PREFERRED.includes(m.id))
  modelId = (preferred ?? usable[0]).id
  return modelId
}

const SYSTEM = `你是一位中国小学英语教研老师，负责为家长整理的词汇条目做标准化补全。
你的输出必须是严格 JSON，不能包含解释文字或 markdown 代码块。
每条记录字段：
- en: 原样保留用户给出的英文（只去掉首尾空格和序号）
- type: word | phrase | sentence。输入未标注类型时由你判断：单个英文词为 word，多个词的搭配但不成句（如 look after、a science club）为 phrase，完整句子（大写开头、问句或以句号结尾）为 sentence；仅当输入明确给出 type 时才沿用
- zh: 简体中文释义。单词给最常用的 1-2 个义项，用「；」分隔；词组/例句给自然的口语化翻译
- ipa: 美式音标，用斜杠包裹，如 /ˈwɔːtə(r)/；词组与句子可留空字符串
- example: 一个适合中国小学高年级（10-12 岁）的英文例句，不超过 12 个单词，用词简单，尽量复用该词
- exampleZh: 例句的中文翻译

风格要求：面向 10-12 岁孩子，语气友好、贴近课本与日常生活（学校、家庭、周末、餐点、天气）。
不要编造与英文无关的中文，不确定时给最常见的义项。`

function buildPrompt(inputs: { en: string; type?: ItemType }[], ctx: { grade: string; unit: string }) {
  const payload = inputs.map((i) => (i.type ? { en: i.en, type: i.type } : { en: i.en }))
  return `年级：${ctx.grade}
单元：${ctx.unit}
请补全以下 ${inputs.length} 条内容，返回 {"items":[...]}，顺序与数量必须与输入完全一致（未给 type 的条目由你判断类型）：
${JSON.stringify(payload)}`
}

async function callWithKey(cfg: AiConfig, prompt: string): Promise<string> {
  const base = cfg.baseUrl.replace(/\/+$/, '')
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: prompt },
      ],
      temperature: 0.3,
      response_format: { type: 'json_object' },
      stream: false,
    }),
  })
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 160)
    throw new Error(`接口返回 ${res.status}：${detail || '请检查 Key、模型名和余额'}`)
  }
  const json = await res.json()
  return json.choices?.[0]?.message?.content ?? ''
}

async function callWithCloud(prompt: string): Promise<string> {
  const model = await pickCloudModel()
  let text = ''
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 60000)
  try {
    for await (const chunk of cloud.llm.chat.completions.create({
      model,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: prompt },
      ],
      stream: true,
      temperature: 0.3,
      signal: controller.signal,
    })) {
      const delta = chunk.choices[0]?.delta?.content
      if (delta) text += delta
    }
  } finally {
    clearTimeout(timer)
  }
  return text
}

function normalize(text: string, inputs: { en: string; type?: ItemType }[]): Draft[] {
  let cleaned = text.replace(/```json|```/gi, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start >= 0 && end > start) cleaned = cleaned.slice(start, end + 1)
  let parsed: any
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    throw new Error('模型返回内容无法解析，请重试或减少一次补全的条数')
  }
  const list = Array.isArray(parsed) ? parsed : parsed.items
  if (!Array.isArray(list)) throw new Error('模型返回格式异常，请重试')

  return list.map((r: any, i: number) => ({
    en: String(r.en ?? inputs[i]?.en ?? '').trim(),
    type: (['word', 'phrase', 'sentence'].includes(r.type) ? r.type : inputs[i]?.type ?? 'word') as ItemType,
    zh: String(r.zh ?? '').trim(),
    ipa: String(r.ipa ?? '').trim(),
    example: String(r.example ?? '').trim(),
    exampleZh: String(r.exampleZh ?? '').trim(),
  }))
}

export async function completeItems(
  inputs: { en: string; type?: ItemType }[],
  ctx: { grade: string; unit: string },
): Promise<Draft[]> {
  const cfg = loadAiConfig()
  const prompt = buildPrompt(inputs, ctx)
  let text = ''
  if (cfg.mode === 'key') {
    if (!cfg.apiKey.trim()) throw new Error('还没有填写 API Key，请先在上方「补全引擎」里配置')
    text = await callWithKey(cfg, prompt)
  } else {
    try {
      text = await callWithCloud(prompt)
    } catch (e: any) {
      throw new Error(e?.message || '云端模型调用失败，可改用自备 API Key')
    }
  }
  return normalize(text, inputs)
}

export async function testAiConfig(cfg: AiConfig): Promise<string> {
  const prompt = '补全这一条：{"en":"water","type":"word"}，只返回 JSON。'
  const text = cfg.mode === 'key' ? await callWithKey(cfg, prompt) : await callWithCloud(prompt)
  return text.slice(0, 120)
}
