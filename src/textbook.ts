export const GRADES = ['五年级', '六年级']
export const TEXTBOOKS = ['教科版（广州）']
export const TERMS = ['上册', '下册']

/**
 * 教科版（广州）小学英语按 Module 1-6 组织，每个 Module 含 2 个 Unit，
 * 全册共 Unit 1-12（另有 Module 7 为复习模块，不含新词）。
 * 应用内单元粒度与课本 Unit 对齐，选词/录入都按 Unit。
 */
export const MODULES = Array.from({ length: 12 }, (_, i) => `Unit ${i + 1}`)

/** 课本单元标题（逐步补全；未收录的年级/学期只显示 Unit N） */
export const UNIT_TITLES: Record<string, string> = {
  '五年级|上册|Unit 1': "What's your hobby?",
  '五年级|上册|Unit 2': 'His hobby is drawing',
  '五年级|上册|Unit 3': 'I can swim very fast',
  '五年级|上册|Unit 4': 'Can you do my homework?',
  '五年级|上册|Unit 5': 'Where is Ben?',
  '五年级|上册|Unit 6': 'At the weekend',
  '五年级|上册|Unit 7': 'Do you want coffee or tea?',
  '五年级|上册|Unit 8': "Let's have both",
  '五年级|上册|Unit 9': 'It smells delicious',
  '五年级|上册|Unit 10': 'Different tastes',
  '五年级|上册|Unit 11': "What's the weather like today?",
  '五年级|上册|Unit 12': 'Four seasons in one day',
}

export function unitTitle(grade: string, term: string, module: string): string | undefined {
  return UNIT_TITLES[`${grade}|${term}|${module}`]
}

export function unitName(grade: string, textbook: string, term: string, module: string) {
  return `${textbook} ${grade}${term} · ${module}`
}
