import { ItemType } from './types'

const TYPE_MAP: Record<string, ItemType> = {
  word: 'word',
  phrase: 'phrase',
  sentence: 'sentence',
  单词: 'word',
  词组: 'phrase',
  短语: 'phrase',
  例句: 'sentence',
  句子: 'sentence',
}

export interface CsvRow {
  unit: string
  type: ItemType
  en: string
  zh: string
  ipa?: string
  example?: string
  exampleZh?: string
}

function splitLine(line: string): string[] {
  // 从 Excel / 表格预览复制过来的是制表符分隔（一行至少 3 个 \t 才算）。
  // 这类行只按 \t 切，字段里的英文逗号就不会把句子切碎；否则按逗号切。
  const tabs = line.split('\t').length - 1
  const sep = tabs >= 3 ? '\t' : ','
  const out: string[] = []
  let cur = ''
  let inQ = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"'
        i++
      } else inQ = !inQ
    } else if (c === sep && !inQ) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out.map((x) => x.trim())
}

export function parseCsv(text: string): { rows: CsvRow[]; errors: string[]; fatal: string[] } {
  const rows: CsvRow[] = []
  const errors: string[] = []
  const fatal: string[] = []
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  lines.forEach((line, idx) => {
    const cols = splitLine(line)
    if (idx === 0 && /单元|unit/i.test(cols[0] ?? '') && /类型|type/i.test(cols[1] ?? '')) return
    // 半角双引号在复制时被吞掉后，字段内的英文逗号会把一行切成 8+ 列。
    // 旧版只取前 7 列静默截断，于是产生「半个单词」和缺例句的脏数据 —— 必须整次拒绝。
    if (cols.length > 7) {
      fatal.push(`第 ${idx + 1} 行切成 ${cols.length} 列（最多 7 列）：这一行含英文逗号，原本要靠半角双引号 " 括住，引号很可能在复制时丢了。请点「选择 CSV 文件」直接读原始文件。`)
      return
    }
    if (cols.length < 4) {
      errors.push(`第 ${idx + 1} 行：列数不足（需要 单元,类型,英文,中文）`)
      return
    }
    const [unit, typeRaw, en, zh, ipa, example, exampleZh] = cols
    const type = TYPE_MAP[typeRaw.toLowerCase()] ?? TYPE_MAP[typeRaw]
    // 单元列允许留空（调用方归入当前单元），英文/中文必填
    if (!en || !zh) {
      errors.push(`第 ${idx + 1} 行：英文/中文不能为空`)
      return
    }
    rows.push({
      unit: unit || '', type: type ?? 'word', en, zh,
      ipa: ipa || undefined, example: example || undefined, exampleZh: exampleZh || undefined,
    })
  })
  return { rows, errors, fatal }
}

export const SAMPLE_CSV = `单元,类型,英文,中文,音标,例句,例句翻译
,单词,year,年,/jɪə(r)/,Happy New Year!,新年快乐！
,单词,month,月份,/mʌnθ/,There are twelve months in a year.,一年有十二个月。
,单词,week,星期,/wiːk/,See you next week.,下周见。
,词组,before lunch,午饭前,,I read before lunch.,我午饭前读书。
,例句,There are twelve months in a year.,一年有十二个月。,,There are four seasons in a year.,一年有四个季节。
,例句,What do you do at the weekend?,你周末做什么？,,What do you do after school?,你放学后做什么？`
