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
  /**
   * 分龄开关（积分体系 C2）：答错是否扣能力星 ⭐。
   * 老大（五年级）开、老二（幼儿园）关——幼儿答错扣分容易挫败。
   * 缺省 = false（禁用），旧数据零迁移；家长在「家庭设置 → 家庭成员」里按孩子设。
   */
  abilityPenalty?: boolean
  /**
   * 分龄开关（积分体系 C2）：是否计入连续打卡。
   * 方案 §4：老二「一天一小步就够」，不做长周期承诺 → 家长可关；缺省 = true。
   * 关闭后 streakOf 返回 0：报告不显示连续天数，也不发周期奖励。
   */
  streakEnabled?: boolean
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
  /**
   * C2：答错 / 再看看的条目 id（含中途退出前的记录），用于结算「满分才发能力星」。
   * 学习域 sprints 按 id 行键整键哈希，新字段自动进哈希，无需登记行指纹。
   */
  wrongItemIds?: string[]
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
  /**
   * 11-26 词量双轨：true = 家长手工设定以上词量；false / 缺省 = 按学段默认表派生。
   * 保留 Plan 结构（不按教材拆计划），只加这一位标记；content 域行指纹已登记。
   */
  manual?: boolean
}

/** 学段默认表，不入库（代码常量；家长手工值仍存 Plan） */
export type StudyStage = 'preschool' | 'primary-low' | 'primary-high' | 'exam' | 'legacy'

/** 派生出的「每天目标」：词量来自学段默认或家长 Plan，播放参数始终取 Plan */
export interface DailyTarget {
  newWords: number
  reviewWords: number
  dictationWords: number
  followCount: number
  dictationRepeats: number
  playIntervalSec: number
  dialogMinutes: number
  stage: StudyStage
  source: 'stage' | 'parent'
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
  /** 旧口径：当日全部任务完成 */
  allDone: boolean
  /**
   * C2 新口径：当日「任一任务完成」即算达成（Duolingo 2023 解耦）。
   * 缺省回退 allDone → 旧数据（只有 allDone）连续打卡口径不变，不追溯重算。
   */
  achieved?: boolean
  /** 当日请假日（家长标记）：不打断连续打卡，不惩罚；缺省 false */
  dayOff?: boolean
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
  /** 心意分撤销：指向被撤销的原流水 id；撤销本身是一笔负值新流水，历史不改写 */
  reversalOf?: string
}

export interface Product {
  id: string
  name: string
  cost: number
  tier: Tier
  stock: number
  active: boolean
  /** 特权层有效期（天）；0 / 缺省 = 永久。审批通过时写入 Redemption.expiresAt */
  validDays?: number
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
  /** 商品有效期到期时间（审批通过时按 Product.validDays 计算；无期限则不写） */
  expiresAt?: number
}

/** 亲子同词挑战：家长线下读同一词后登记的分数，不进家庭榜、不发学分 */
export interface ParentFollow {
  id: string
  kidId: string
  itemId: string
  en: string
  score: number
  ts: number
}

/** 习惯 / 挑战型徽章的家长确认与重置状态：行键 `kidId|code`，学习域行级并集 */
export interface BadgeAward {
  id: string
  kidId: string
  code: string
  status: 'pending' | 'confirmed' | 'reset'
  createdAt: number
  confirmedAt?: number
  resetAt?: number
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

/**
 * C3：家庭共同目标（周线）。家长设「本周全家一起做到什么」，孩子端只读看进度。
 * 达成后由家长线下兑现约定，不从商城扣分——避免「奖励变交易」（方案 §2.7）。
 * 不按孩子分别设：目标是全家共享的一份，不分高下。
 */
export interface FamilyGoal {
  /** days=全家本周达成天数；words=全家本周新学词数；stars=全家本周能力星 */
  kind: 'days' | 'words' | 'stars'
  target: number
  /** 达成后的现实约定，如「一起去动物园」 */
  reward: string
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
  /** C3：本周全家共同目标；缺省 = 不显示 */
  familyGoal?: FamilyGoal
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
   * C2：已经按「满分」发过能力星的单元键 `kidId|textbookId|unitName`。
   * 与成就币的 sprintRewards 分开记账：币按完成发、星按满分发，互不占用幂等键。
   * 学习域按 id 行键整键哈希，无需登记行指纹。
   */
  sprintStarRewards?: string[]
  /**
   * C2：家长标记的请假日 `kidId|YYYY-MM-DD`。当天不打断连续打卡、不倒扣。
   * 学习域字符串集合，走 LEARNING_KEYS 的行级并集（identical string row）。
   */
  daysOff?: string[]
  /** 亲子同词挑战的家长成绩，学习域按 id 行键整键哈希 */
  parentFollows?: ParentFollow[]
  /**
   * 习惯 / 挑战型徽章的确认与重置记录。学习域按 id 行键整键哈希，无需登记行指纹。
   */
  badges?: BadgeAward[]
  /**
   * 删除墓碑：被删除内容行的业务主键集合（如 `items|雅思1 · Unit 1|apple|official`）。
   * 跨设备同步、取双方并集、永不复活——根除「旧设备回传删除前整包把已删词条复活」的数据丢失。
   * 重新导入同一条目会自动从墓碑摘除（un-tombstone），所以整册覆盖 / 家长重加不受阻。
   */
  tombstones?: string[]
  settings: Settings
}
