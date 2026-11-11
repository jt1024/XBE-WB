/**
 * 教材登记表（代码层单一事实源）。
 * 与 docs/textbooks/index.md 保持一致：新增教材时两处都要加，且单元名前缀必须一致
 * ——CSV 第一列就是靠它和已导入数据对上，改前缀等于让老词条找不到家。
 * 历史：早期只有一本教材时，MODULES / TEXTBOOKS[0] / 年级正则被写死在多处，
 * 2026-11-06 加第二本教材时统一收敛到这里；2026-11-09 加第三本（家庭自制主题词表）。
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
  /** 家长后台「教材总览」分组头标题里的年级/册别后缀；缺省用 `${grade}${term}`，传空字符串隐藏（如雅思册），传自定义文案则覆盖（如小芮大班只显示「幼儿园大班」） */
  gradeLabel?: string
  /** 单元名前缀，完整单元名 = unitPrefix + units[i] */
  unitPrefix: string
  /** 该教材的单元结构（数量与叫法因教材而异，不能全局写死） */
  units: string[]
  /** 课本目录标题，键为 units 里的值 */
  titles: Record<string, string>
  /** 内容源文件，仅作说明与提示 */
  fileName: string
}

/** 雅思分册单元结构：每主题按英文小写字母序拆 6 个 Unit（拆分在 scripts/gen-ielts.mjs 生成时完成），每册 12 个 Unit */
const ieltsUnits = Array.from({ length: 12 }, (_, i) => `Unit ${i + 1}`)
/** 雅思分册单元标题：a/b = 两个主题的标题，Unit 1-6 属主题 a、Unit 7-12 属主题 b */
const ieltsTitles = (a: string, b: string): Record<string, string> => {
  const cn = ['一', '二', '三', '四', '五', '六']
  const titles: Record<string, string> = {}
  cn.forEach((p, i) => { titles[`Unit ${i + 1}`] = `${a}（${p}）` })
  cn.forEach((p, i) => { titles[`Unit ${i + 7}`] = `${b}（${p}）` })
  return titles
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
  {
    // 家庭自制主题词表：不是出版教材，没有出版社 / 目录页，12 个 Unit 是主题而非课本单元。
    // 单元名前缀是已导入数据的主键，一旦用户导入后不可再改。
    id: 'home-gz-k3a-en',
    name: '小芮大班·主题英语词表',
    shortName: '小芮大班',
    grade: '幼儿园大班',
    term: '上册',
    // 总览分组头只显示「幼儿园大班」，不重复册别（用户 11-10 指定）
    gradeLabel: '幼儿园大班',
    unitPrefix: '小芮大班 · ',
    units: Array.from({ length: 12 }, (_, i) => `Unit ${i + 1}`),
    titles: {
      'Unit 1': '动物大世界 Animals',
      'Unit 2': '美食与水果 Food & Fruits',
      'Unit 3': '缤纷色彩 Colors',
      'Unit 4': '家人与人物 Family & People',
      'Unit 5': '身体部位 Body Parts',
      'Unit 6': '交通与玩具 Vehicles & Toys',
      'Unit 7': '日常动作 Actions',
      'Unit 8': '数字与形状 Numbers & Shapes',
      'Unit 9': '衣物穿搭 Clothes',
      'Unit 10': '自然与天气 Nature & Weather',
      'Unit 11': '情绪与感觉 Feelings',
      'Unit 12': '幼儿园与家居 School & Home',
    },
    fileName: 'docs/textbooks/home-gz-k3a-en.csv',
  },
  // ── 雅思 6.5 核心词汇：按主题分册，多册（雅思1–6），每册 12 个 Unit（2 主题 × 各拆 6 个）──
  // 受众为家长 / 高中生（非本 App 两个幼龄孩子）；家长在「家庭成员」按需授权。
  // 单元名前缀是已导入数据的主键，导入后不可改；id 段 ielts=系列 / 6p5=6.5 标准 / 主题缩写。
  {
    id: 'ielts-edu-work-en',
    name: '雅思1 · 教育与工作',
    shortName: '雅思1',
    grade: '雅思（6.5）',
    term: '上册',
    // 总览分组头隐藏「雅思（6.5）上册」后缀，册名已自明（用户 11-10 指定）
    gradeLabel: '',
    unitPrefix: '雅思1 · ',
    units: ieltsUnits,
    titles: ieltsTitles('教育 Education', '工作与职业 Work & Career'),
    fileName: 'docs/textbooks/ielts-edu-work-en.csv',
  },
  {
    id: 'ielts-env-health-en',
    name: '雅思2 · 环境与健康',
    shortName: '雅思2',
    grade: '雅思（6.5）',
    term: '上册',
    // 总览分组头隐藏「雅思（6.5）上册」后缀，册名已自明（用户 11-10 指定）
    gradeLabel: '',
    unitPrefix: '雅思2 · ',
    units: ieltsUnits,
    titles: ieltsTitles('环境 Environment', '健康 Health'),
    fileName: 'docs/textbooks/ielts-env-health-en.csv',
  },
  {
    id: 'ielts-tech-science-en',
    name: '雅思3 · 科技与科学',
    shortName: '雅思3',
    grade: '雅思（6.5）',
    term: '上册',
    // 总览分组头隐藏「雅思（6.5）上册」后缀，册名已自明（用户 11-10 指定）
    gradeLabel: '',
    unitPrefix: '雅思3 · ',
    units: ieltsUnits,
    titles: ieltsTitles('科技 Technology', '科学 Science'),
    fileName: 'docs/textbooks/ielts-tech-science-en.csv',
  },
  {
    id: 'ielts-society-gov-en',
    name: '雅思4 · 社会与政府经济',
    shortName: '雅思4',
    grade: '雅思（6.5）',
    term: '上册',
    // 总览分组头隐藏「雅思（6.5）上册」后缀，册名已自明（用户 11-10 指定）
    gradeLabel: '',
    unitPrefix: '雅思4 · ',
    units: ieltsUnits,
    titles: ieltsTitles('社会与社区 Society', '政府与经济 Government & Economy'),
    fileName: 'docs/textbooks/ielts-society-gov-en.csv',
  },
  {
    id: 'ielts-travel-people-en',
    name: '雅思5 · 旅行交通与人际',
    shortName: '雅思5',
    grade: '雅思（6.5）',
    term: '上册',
    // 总览分组头隐藏「雅思（6.5）上册」后缀，册名已自明（用户 11-10 指定）
    gradeLabel: '',
    unitPrefix: '雅思5 · ',
    units: ieltsUnits,
    titles: ieltsTitles('旅行与交通 Travel & Transport', '人与关系 People & Relationships'),
    fileName: 'docs/textbooks/ielts-travel-people-en.csv',
  },
  {
    id: 'ielts-arts-food-en',
    name: '雅思6 · 艺术媒体与饮食',
    shortName: '雅思6',
    grade: '雅思（6.5）',
    term: '上册',
    // 总览分组头隐藏「雅思（6.5）上册」后缀，册名已自明（用户 11-10 指定）
    gradeLabel: '',
    unitPrefix: '雅思6 · ',
    units: ieltsUnits,
    titles: ieltsTitles('艺术与媒体 Arts & Media', '饮食与生活方式 Food & Lifestyle'),
    fileName: 'docs/textbooks/ielts-arts-food-en.csv',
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
