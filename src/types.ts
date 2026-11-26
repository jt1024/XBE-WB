export type ItemType = 'word' | 'phrase' | 'sentence'
export type Tier = 'instant' | 'privilege' | 'big'
export type TaskKey = 'learn' | 'review' | 'dictation' | 'follow'

/**
 * 家长按孩子设置的翻卡方向（进 AppState，随云同步，孩子端只读受控）：
 * 'en2zh' = 只出「看英文 → 翻面看中文」，正面不会出现中文题面，适合还不认汉字的幼儿；
 * 'random' = 英→中 / 中→英按卡随机混合，适合认识汉字、可以练英文产出的孩子。
 * 旧数据无此字段一律按 'en2zh' 处理，不需要数据迁移。
 */
export type FlashMode = 'en2zh' | 'random'

export interface Kid {
  id: string
  name: string
  avatar: string
  pin: string
  /** 家长设置的翻卡方向；缺省 = 'en2zh'（旧数据兼容） */
  flashMode?: FlashMode
  /** 家长授权可学的教材 ID 列表；空 / 未设 = 全部登记教材（两个孩子都能选任意教材） */
  textbookIds?: string[]
  /** 孩子端当前选中的教材；未设时用默认教材，避免升级后旧数据突然混用两本 */
  activeTextbookId?: string
  /** 孩子端当前限定学习的单元（登记表里的单元名，如 'Unit 1'）；空 / 未设 = 整本教材 */
  activeUnit?: string
}

export interface Unit {
  id: string
  name: string
  grade: string
  subject: string
  order: number
  textbook?: string
  term?: string
  /** 教材 ID，见 src/textbook.ts 登记表；旧数据靠单元名前缀动态推导 */
  textbookId?: string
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
  /** 内容来源：official=教材 CSV / 后台统一录入，parent=家长个性化补充。整册覆盖只清 official */
  source?: 'official' | 'parent'
  /** 家长补充的备注：为什么补这个词、来自哪篇课文等；官方条目留空 */
  parentNote?: string
}

/**
 * 单元挑战（原「单元冲刺」）：孩子一次性「学完 / 复习完」一个或多个同教材单元的独立通道。
 * 与每日任务（DailyLog）隔离：不计入今日完成、不影响连续打卡；
 * 但完成后按 Unit 发学分（19:46 拍板，见 store.ts 的 awardSprintCredits）。
 * 多选 Unit 仅用于单元挑战（决策 1）；日常任务仍用单值 activeUnit（不数组化，避免云同步歧义）。
 */
export interface UnitSprint {
  id: string
  kidId: string
  textbookId: string
  /** 同教材下的多个单元名，来自登记表（如 ['Unit 1','Unit 2']） */
  unitNames: string[]
  /** all=整单元过一遍（含没学过的）；review=只看学过的（单元自测/过关） */
  mode: 'all' | 'review'
  typeFilter: ItemType[]
  /** 已过关的条目 id，用于中途退出后续接 */
  doneItemIds: string[]
  createdAt: number
  finishedAt?: number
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

/**
 * 流水额度种类（积分体系 C1）：
 * - ability ⭐ 能力星：只从掌握证据发放，不可消费；旧流水无此字段，一律按 coin 兼容
 * - coin 🪙 成就币：任务行为发放，可消费
 * - heart 💛 心意分：家长手动奖励，可消费但受周上限约束
 */
export type CreditKind = 'ability' | 'coin' | 'heart'

export interface LedgerEntry {
  id: string
  kidId: string
  ts: number
  delta: number
  reason: string
  saved?: boolean
  /** 缺省视为 coin（旧数据 / 云端旧包兼容）；能力星不可花 */
  kind?: CreditKind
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
  note?: string
}

/* ---------------- 学习笔记（P1，独立于 AppState 整包） ---------------- */

export type NoteKind = 'text' | 'voice'
/** ASR 结果状态：转写失败也保留音频与文字，不丢孩子的话 */
export type AsrStatus = 'none' | 'pending' | 'ok' | 'failed' | 'manual'

export interface NoteEdit {
  at: number
  text: string
}

/**
 * 一条学习笔记。挂在「孩子 × 教材 × 单元 × 词条(可选) × 时间」上。
 * 文本可同步到云端 learning_notes；audioKey 指向本机 IndexedDB 里的音频 Blob，
 * 音频永远不进 family_state、也不上传云端。
 */
export interface LearningNote {
  id: string
  kidId: string
  kidName?: string
  textbookId: string
  textbookName?: string
  /** 登记表里的单元名（Unit 1 / Review）；自定义单元可为空串 */
  unitKey: string
  itemId?: string
  /** 词条英文快照：整册覆盖把词条删掉后，笔记仍读得懂当时在学什么 */
  itemEn?: string
  kind: NoteKind
  /** 文字笔记正文 / 语音笔记的转写文本（可手工补写） */
  text: string
  asrStatus: AsrStatus
  /** 本机 IndexedDB 的 key；云端 payload 里只留这个字符串，不会带音频数据 */
  audioKey?: string
  audioMime?: string
  durationMs?: number
  createdAt: number
  updatedAt: number
  /** 修改 / 追加留痕：家长时间线能看到「后来又补了一句」 */
  history?: NoteEdit[]
  /** 软删除，避免多设备同步时删除操作把已同步的笔记复活 */
  deleted?: boolean
}

export interface Settings {
  baseCredit: number
  taskCredit: number
  streakBonus: number
  dictationBonus: number
  /** 连续打卡奖励的天数周期，默认 7；0 / 缺省视为 7（旧数据兼容） */
  streakDays?: number
  /** 每完成一个单元挑战发的学分，默认 10；0 / 缺省视为 10（旧数据兼容） */
  sprintUnitCredit?: number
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
  sprints: UnitSprint[]
  /** 单元挑战已发学分的单元键 `kidId|textbookId|unitName`；可选字段，旧数据 / 云端缺字段按空数组处理 */
  sprintRewards?: string[]
  /**
   * 删除墓碑：被删除内容行的业务主键集合（如 `items|雅思1 · Unit 1|apple|official`）。
   * 跨设备同步、取双方并集、永不复活——根除「旧设备回传删除前整包把已删词条复活」的数据丢失。
   * 重新导入同一条目会自动从墓碑摘除（un-tombstone），所以整册覆盖 / 家长重加不受阻。
   */
  tombstones?: string[]
  settings: Settings
}
