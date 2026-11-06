/**
 * 教材登记表（代码层单一事实源）。
 * 与 docs/textbooks/index.md 保持一致：新增教材时两处都要加，且单元名前缀必须一致
 * ——CSV 第一列就是靠它和已导入数据对上，改前缀等于让老词条找不到家。
 * 历史：早期只有一本教材时，MODULES / TEXTBOOKS[0] / 年级正则被写死在多处，
 * 2026-11-06 加第二本教材时统一收敛到这里。
 */
export interface TextbookDef {
  /** 稳定 ID，与 CSV 文件名一致（不含扩展名） */
  id: string
  /** 家长/孩子界面上的显示名 */
  name: string
  /** 写进 Unit.textbook 的短名 */
  shortName: string
  grade: string
  term: string
  /** 单元名前缀，完整单元名 = unitPrefix + units[i] */
  unitPrefix: string
  /** 该教材的单元结构（数量与叫法因教材而异，不能全局写死） */
  units: string[]
  /** 课本目录标题，键为 units 里的值 */
  titles: Record<string, string>
  /** 内容源文件，仅作说明与提示 */
  fileName: string
}

export const TEXTBOOK_DEFS: TextbookDef[] = [
  {
    id: 'jkj-gz-g5a-en',
    name: '《英语》五年级上册',
    shortName: '教科版（广州）',
    grade: '五年级',
    term: '上册',
    unitPrefix: '教科版（广州） 五年级上册 · ',
    units: [...Array.from({ length: 7 }, (_, i) => `Unit ${i + 1}`), 'Review'],
    titles: {
      'Unit 1': 'Learn Words in Chunks',
      'Unit 2': "It's for Everybody",
      'Unit 3': 'Best Friends Forever',
      'Unit 4': 'Here Comes a Typhoon!',
      'Unit 5': 'A Trip to Harbin',
      'Unit 6': 'Space Travel',
      'Unit 7': 'Make a Bird Feeder',
      Review: "Let's Go Camping!",
    },
    fileName: 'docs/textbooks/jkj-gz-g5a-en.csv',
  },
  {
    id: 'swe-gz-g1a-en',
    name: '《英语口语》一年级第一册',
    shortName: '英语口语（广州）',
    grade: '一年级',
    term: '上册',
    unitPrefix: '英语口语（广州） 一年级上册 · ',
    // 用户 11-06 拍板：只录 Unit 1-6，Revision (I)/(II)、English Names 不建单元
    units: Array.from({ length: 6 }, (_, i) => `Unit ${i + 1}`),
    titles: {
      'Unit 1': "HELLO, I'M ANDY",
      'Unit 2': 'I HAVE A NEW BAG',
      'Unit 3': 'COUNT FROM ONE TO TEN',
      'Unit 4': 'I LIKE GREEN',
      'Unit 5': "HERE'S MY SCOOTER",
      'Unit 6': 'I CAN JUMP',
    },
    fileName: 'docs/textbooks/swe-gz-g1a-en.csv',
  },
]

export const DEFAULT_TEXTBOOK_ID = TEXTBOOK_DEFS[0].id

export function textbookById(id: string | undefined): TextbookDef | undefined {
  return TEXTBOOK_DEFS.find((t) => t.id === id)
}

/** 由完整单元名反查教材定义（同时校验单元名确实属于该教材的目录） */
export function findTextbookByUnitName(name: string): TextbookDef | undefined {
  return TEXTBOOK_DEFS.find(
    (t) => name.startsWith(t.unitPrefix) && t.units.includes(name.slice(t.unitPrefix.length)),
  )
}

/**
 * 单元记录 → 教材 ID。兼容旧数据：优先读 textbookId，
 * 否则按单元名前缀推导；认不出来的（纯自定义单元）返回 undefined。
 */
export function unitTextbookId(u: { name: string; textbookId?: string }): string | undefined {
  if (u.textbookId && textbookById(u.textbookId)) return u.textbookId
  return findTextbookByUnitName(u.name)?.id
}

export function unitTitleOf(def: TextbookDef | undefined, unitLabel: string): string | undefined {
  return def?.titles[unitLabel]
}

/* ---- 以下为兼容旧调用的导出，新代码请直接用上面的登记表函数 ---- */
export const GRADES = Array.from(new Set(TEXTBOOK_DEFS.map((t) => t.grade)))
export const TEXTBOOKS = Array.from(new Set(TEXTBOOK_DEFS.map((t) => t.shortName)))
export const TERMS = ['上册', '下册']
export const MODULES = TEXTBOOK_DEFS[0].units

/** 从完整单元名中取出「Unit N」或「Review」 */
export function unitKey(name: string): string | undefined {
  return name.match(/(Unit \d+|Review)$/)?.[1]
}

export function unitName(grade: string, textbook: string, term: string, module: string) {
  return `${textbook} ${grade}${term} · ${module}`
}

export function unitTitle(grade: string, term: string, module: string): string | undefined {
  return TEXTBOOK_DEFS.find((t) => t.grade === grade && t.term === term)?.titles[module]
}
