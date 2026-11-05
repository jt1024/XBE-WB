export type ItemType = 'word' | 'phrase' | 'sentence'
export type Tier = 'instant' | 'privilege' | 'big'
export type TaskKey = 'learn' | 'review' | 'dictation' | 'follow'

export interface Kid {
  id: string
  name: string
  avatar: string
  pin: string
}

export interface Unit {
  id: string
  name: string
  grade: string
  subject: string
  order: number
  textbook?: string
  term?: string
}

export interface Item {
  id: string
  unitId: string
  type: ItemType
  en: string
  zh: string
  createdAt: number
  ipa?: string
  example?: string
  exampleZh?: string
  status?: 'draft' | 'confirmed'
}

export interface Plan {
  kidId: string
  newWords: number
  reviewWords: number
  dictationWords: number
  dictationRepeats: number
  playIntervalSec: number
  followCount: number
  dialogMinutes: number
}

export interface DayTask {
  key: TaskKey
  label: string
  done: boolean
}

export interface DailyLog {
  kidId: string
  date: string
  tasks: DayTask[]
  creditsEarned: number
  allDone: boolean
}

export interface ItemProgress {
  kidId: string
  itemId: string
  seen: number
  known: number
  wrong: number
  weak: boolean
  lastAt: number
  /** 间隔重复：当前间隔天数 */
  interval?: number
  /** 难度因子 1.3 ~ 2.8 */
  ease?: number
  /** 连续答对次数 */
  reps?: number
  /** 遗忘次数 */
  lapses?: number
  /** 下次到期时间戳（当天 0 点） */
  dueAt?: number
}

export interface DictationEntry {
  itemId: string
  expected: string
  answer: string
  correct: boolean
}

export interface DictationRecord {
  id: string
  kidId: string
  date: string
  ts: number
  entries: DictationEntry[]
}

/** 跟读记录：当前为自评（1 再练练 / 2 还行 / 3 很好），接入评测引擎后补 score 字段 */
export interface FollowEntry {
  itemId: string
  selfScore: 1 | 2 | 3
  /** 语音评测总分（0-100），接入后写入 */
  score?: number
}

export interface FollowRecord {
  id: string
  kidId: string
  date: string
  ts: number
  entries: FollowEntry[]
}

export interface LedgerEntry {
  id: string
  kidId: string
  ts: number
  delta: number
  reason: string
  saved?: boolean
}

export interface Product {
  id: string
  name: string
  cost: number
  tier: Tier
  stock: number
  active: boolean
}

export interface Redemption {
  id: string
  kidId: string
  productId: string
  productName: string
  cost: number
  ts: number
  status: 'pending' | 'approved' | 'rejected'
  decidedAt?: number
}

export interface Settings {
  baseCredit: number
  taskCredit: number
  streakBonus: number
  dictationBonus: number
}

export interface AppState {
  version: number
  familyName: string
  parentPin: string
  kids: Kid[]
  units: Unit[]
  items: Item[]
  plans: Plan[]
  logs: DailyLog[]
  progress: ItemProgress[]
  ledger: LedgerEntry[]
  products: Product[]
  redemptions: Redemption[]
  dictations: DictationRecord[]
  follows: FollowRecord[]
  settings: Settings
}
