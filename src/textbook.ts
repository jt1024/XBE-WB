export const GRADES = ['五年级', '六年级']
export const TEXTBOOKS = ['教科版（广州）']
export const TERMS = ['上册', '下册']

/**
 * 2024 年版《义务教育教科书·英语》五年级上册（教育科学出版社）。
 * 全册为 Unit 1-7 + 1 个 Review（Let's Go Camping!），
 * 书末另有 Word List（p93-96）与 Chunks and Sentence Stems（p97-101）两个附录。
 * 注意：早期版本曾按旧教材误设为 Unit 1-12，标题也取自另一套教材，已按课本目录校正。
 * 应用内单元粒度与课本 Unit 对齐，选词/录入都按 Unit。
 */
export const MODULES = [
  ...Array.from({ length: 7 }, (_, i) => `Unit ${i + 1}`),
  'Review',
]

/** 课本目录标题（五年级上册，2024 版） */
export const UNIT_TITLES: Record<string, string> = {
  '五年级|上册|Unit 1': 'Learn Words in Chunks',
  '五年级|上册|Unit 2': "It's for Everybody",
  '五年级|上册|Unit 3': 'Best Friends Forever',
  '五年级|上册|Unit 4': 'Here Comes a Typhoon!',
  '五年级|上册|Unit 5': 'A Trip to Harbin',
  '五年级|上册|Unit 6': 'Space Travel',
  '五年级|上册|Unit 7': 'Make a Bird Feeder',
  '五年级|上册|Review': "Let's Go Camping!",
}

export function unitTitle(grade: string, term: string, module: string): string | undefined {
  return UNIT_TITLES[`${grade}|${term}|${module}`]
}

/** 从完整单元名中取出「Unit N」或「Review」，用于查课本标题 */
export function unitKey(name: string): string | undefined {
  return name.match(/(Unit \d+|Review)$/)?.[1]
}

export function unitName(grade: string, textbook: string, term: string, module: string) {
  return `${textbook} ${grade}${term} · ${module}`
}
