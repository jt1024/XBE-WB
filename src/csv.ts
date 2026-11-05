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
    } else if ((c === ',' || c === '\t') && !inQ) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out.map((x) => x.trim())
}

export function parseCsv(text: string): { rows: CsvRow[]; errors: string[] } {
  const rows: CsvRow[] = []
  const errors: string[] = []
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  lines.forEach((line, idx) => {
    const cols = splitLine(line)
    if (cols.length < 4) {
      if (idx === 0 && /单元|unit/i.test(line)) return
      errors.push(`第 ${idx + 1} 行：列数不足（需要 单元,类型,英文,中文）`)
      return
    }
    const [unit, typeRaw, en, zh, ipa, example, exampleZh] = cols
    if (idx === 0 && /单元|unit/i.test(unit) && /类型|type/i.test(typeRaw)) return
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
  return { rows, errors }
}

export const SAMPLE_CSV = `单元,类型,英文,中文
五年级上 Module 1,单词,year,年
五年级上 Module 1,单词,month,月份
五年级上 Module 1,单词,week,星期
五年级上 Module 1,词组,before lunch,午饭前
五年级上 Module 1,例句,There are twelve months in a year.,一年有十二个月。
五年级上 Module 1,例句,What do you do at the weekend?,你周末做什么？`
