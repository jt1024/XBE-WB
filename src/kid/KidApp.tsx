import { useEffect, useMemo, useRef, useState } from 'react'
import { useSyncExternalStore } from 'react'
import { AppState, DayTask, DictationEntry, FlashMode, FollowEntry, Item, ItemProgress, ItemType, Kid, Product, Redemption, TaskKey, Tier, UnitSprint } from '../types'
import {
  getState, subscribe, update, uid, today, ensureLog, balanceOf, availableOf, streakOf, getLog, dueCount,
  pickLearnItems, pickReviewItems, pickDictationItems, pickFollowItems, recordAnswer, recordDictation,
  recordFollow, completeTask, planOf, dailyTargetOf, reviewTargetOf, taskLabel, normalizeAnswer, addCredits, snapshotProgress, restoreProgress,
  itemsForUnits, recordSprintExposure, upsertSprint, removeSprint,
  sprintUnitCreditOf, sprintRewardKey, sprintRewardedUnits, awardSprintCredits,
  rewardReviewStar, rewardFollowStar, setDayOff, isDayOff,
  creditBreakdown, abilityLevelOf, ABILITY_LEVELS,
} from '../store'
import { weekLedger, heartShare } from '../creditsView'
import type { AnswerKind } from '../store'
import { PronounceRow, speak, sleep, stopSpeaking, loadVoices, useRecorder } from './speech'
import { evaluateSpeech, IseConfig, IseResult } from '../ise'
import { resolveIseConfig, recordIseUsage } from '../centralIse'
import SyncButton from '../SyncButton'
import { TEXTBOOK_DEFS, textbookById } from '../textbook'
import { NotesTab, NoteComposer } from './Notes'
import GrowthTab from './Growth'
import TableWrap from '../TableWrap'

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState)
}

const TIER_LABEL = { instant: '即时', privilege: '特权', big: '大件' } as const
/** C3：三层货架的定位说明，孩子端也能看懂「为什么要等审批」 */
const TIER_HINT: Record<Tier, string> = {
  instant: '小确幸 · 马上就能用',
  privilege: '换个规则 · 家长批准后生效',
  big: '真实世界的小约定 · 和家长一起兑现',
}
const TASK_ICON: Record<TaskKey, string> = { learn: '📖', review: '🔁', dictation: '✍️', follow: '🎤' }

/**
 * 点「开始」但当前范围没有可练词条时的页面内提示。
 * 以前这里用 window.alert 拦截，会打断孩子操作；改成任务卡下方的内联说明，
 * 不弹窗、不遮罩、按钮始终可点，也不写任何进度 / 学分。
 */
const EMPTY_TASK_HINT: Record<TaskKey, string> = {
  learn: '当前教材 / 单元里还没有新词可翻。让家长在「内容管理 → 教材总览」导入词条，或换个教材 / 单元再试。',
  review: '暂时没有到期要复习的词。先翻卡学几个，或换个教材 / 单元再试。',
  dictation: '还没有可以听写的词。先翻卡学几个，或让家长导入词条 / 换个教材再试。',
  follow: '还没有可以跟读的词。先翻卡学几个，或让家长导入词条 / 换个教材再试。',
}

export default function KidApp({ kidId, onExit }: { kidId: string; onExit: () => void }) {
  const s = useAppState()
  const kid = s.kids.find((k) => k.id === kidId)

  useEffect(() => {
    loadVoices()
  }, [])

  if (!kid) {
    return (
      <div className="card empty">
        账号不存在。<button onClick={onExit}>返回</button>
      </div>
    )
  }
  return (
    <div>
      <div className="topbar">
        <h1>{kid.avatar} {kid.name} 的英语小屋</h1>
        <SyncButton />
        <button className="ghost" onClick={onExit}>切换身份</button>
      </div>
      <KidHome s={s} kid={kid} />
    </div>
  )
}

function KidHome({ s, kid }: { s: AppState; kid: Kid }) {
  const [tab, setTab] = useState<'today' | 'credits' | 'notes' | 'growth' | 'sprint'>('today')
  const [session, setSession] = useState<{ key: TaskKey; items: Item[] } | null>(null)
  const [emptyHint, setEmptyHint] = useState<TaskKey | null>(null)
  /** 24：「怎么学」默认隐藏，点标题行的 ? 才内联展开，不再常驻占一整张卡片 */
  const [helpOpen, setHelpOpen] = useState(false)
  const [composer, setComposer] = useState<{ item?: Item } | null>(null)
  /** 批次1：完成任务后的轻提示「+N 学分 · 今日共 X 分」，几秒后自动消失，不弹窗 */
  const [earnToast, setEarnToast] = useState('')
  const showEarn = (delta: number, dayTotal: number) => {
    if (delta <= 0) return
    setEarnToast(`⭐ +${delta} 学分 · 今日共 ${dayTotal} 分`)
    window.setTimeout(() => setEarnToast((cur) => (cur.startsWith(`⭐ +${delta} `) ? '' : cur)), 4000)
  }
  const date = today()
  const log = getLog(s, kid.id, date)
  const plan = dailyTargetOf(s, kid.id)
  const balance = balanceOf(s, kid.id)
  const streak = streakOf(s, kid.id)
  const due = dueCount(s, kid.id)
  // 家长授权范围 + 孩子当前选中的教材，决定 pick*Items 从哪本教材取词
  const allowed = kid.textbookIds?.length ? kid.textbookIds : TEXTBOOK_DEFS.map((t) => t.id)
  const activeId = kid.activeTextbookId && allowed.includes(kid.activeTextbookId)
    ? kid.activeTextbookId
    : allowed[0]
  const activeDef = textbookById(activeId)

  const tasks: DayTask[] = useMemo(() => {
    const wanted: TaskKey[] = []
    if (plan.newWords > 0) wanted.push('learn')
    if (plan.reviewWords > 0) wanted.push('review')
    if (plan.followCount > 0) wanted.push('follow')
    if (plan.dictationWords > 0) wanted.push('dictation')
    const base = log ? log.tasks.map((t) => ({ ...t })) : []
    for (const key of wanted) {
      if (!base.some((t) => t.key === key)) {
        const labelPlan = key === 'review' ? { ...plan, reviewWords: reviewTargetOf(s, kid.id, plan.reviewWords) } : plan
        base.push({ key, label: taskLabel(key, labelPlan), done: false })
      }
    }
    return base
  }, [log, plan.newWords, plan.reviewWords, plan.dictationWords])

  const startTask = (key: TaskKey) => {
    const items = key === 'learn'
      ? pickLearnItems(s, kid.id, plan.newWords)
      : key === 'review'
        ? pickReviewItems(s, kid.id, reviewTargetOf(s, kid.id, plan.reviewWords))
        : key === 'follow'
          ? pickFollowItems(s, kid.id, plan.followCount)
          : pickDictationItems(s, kid.id, plan.dictationWords)
    // 没有可练的词也不拦着「开始」：只在任务卡下方给一句内联说明，不弹窗、不进会话、不写进度。
    if (items.length === 0) {
      setEmptyHint(key)
      return
    }
    setEmptyHint(null)
    setSession({ key, items })
  }

  const markDone = (key: TaskKey) => {
    update((d) => {
      const k = d.kids.find((x) => x.id === kid.id)!
      ensureLog(d, k, date)
      completeTask(d, k, date, key, showEarn)
    })
  }

  const allDone = log?.allDone ?? false

  return (
    <div>
      <div className="card">
        <div className="row" style={{ margin: 0, gap: 10, flexWrap: 'wrap' }}>
          <b>📚 当前教材</b>
          {allowed.length > 1 ? (
            <select
              value={activeId}
              aria-label="选择学习教材"
              style={{ width: 'auto' }}
              onChange={(e) => {
                const v = e.target.value
                update((d) => {
                  const k = d.kids.find((x) => x.id === kid.id)
                  if (k) { k.activeTextbookId = v; k.activeUnit = undefined }
                })
                setSession(null)
                setEmptyHint(null)
              }}
            >
              {TEXTBOOK_DEFS.filter((t) => allowed.includes(t.id)).map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          ) : (
            <span>{textbookById(activeId)?.name ?? activeId}</span>
          )}
          {activeDef && (
            <>
              <b>📖 学习单元</b>
              <select
                value={kid.activeUnit && activeDef.units.includes(kid.activeUnit) ? kid.activeUnit : ''}
                aria-label="选择学习单元"
                style={{ width: 'auto' }}
                onChange={(e) => {
                  const v = e.target.value
                  update((d) => {
                    const k = d.kids.find((x) => x.id === kid.id)
                  if (k) k.activeUnit = v || undefined
                })
                setSession(null)
                setEmptyHint(null)
                }}
              >
                <option value="">整本教材</option>
                {activeDef.units.map((u) => (
                  <option key={u} value={u}>{u}</option>
                ))}
              </select>
            </>
          )}
          <span className="muted">今天的任务从这里取词</span>
        </div>
      </div>
      {earnToast && <div className="earn-toast" role="status">{earnToast}</div>}
      <div className="tabs">
        <button className={tab === 'today' ? 'on' : ''} onClick={() => setTab('today')}>📅 今天打卡</button>
        <button className={tab === 'sprint' ? 'on' : ''} onClick={() => setTab('sprint')}>🚀 单元挑战</button>
        <button className={tab === 'credits' ? 'on' : ''} onClick={() => setTab('credits')}>⭐ 学分</button>
        <button className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}>📝 笔记</button>
        <button className={tab === 'growth' ? 'on' : ''} onClick={() => setTab('growth')}>🎯 成长</button>
      </div>

      {tab === 'today' && (
        <>
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2>今天要做的事</h2>
              <div>
                {isDayOff(s, kid.id, date) && <span className="chip" title="家长标记请假：今天不打断连续打卡">🌴 今天请假</span>}
                {streak > 0 && <span className="flame" style={{ marginLeft: 8 }}>🔥 连续 {streak} 天</span>}
                <span className="chip" style={{ marginLeft: 8 }}>⭐ {balance.spendable} 分</span>
                <button
                  type="button"
                  className="help-toggle"
                  aria-label="怎么学"
                  aria-expanded={helpOpen}
                  title="怎么学"
                  onClick={() => setHelpOpen((v) => !v)}
                >?</button>
              </div>
            </div>
            {helpOpen && (
              <div className="howto-panel" role="region" aria-label="怎么学">
                <p><b>翻卡</b>：方向由家长在「家庭设置」里按孩子选好。还不认汉字时用「英 → 中」——看英文、翻面看中文；认识汉字后可选「随机」，英→中 / 中→英按卡混合，避免背方向。翻面检查，点「听原音」熟悉发音（中 → 英的正面不播原音，避免直接听到答案）；想练开口去单独的「跟读练习」。</p>
                <p><b>复习</b>：系统按遗忘规律挑出该复习的词，越熟的词出现得越少。</p>
                <p><b>听写</b>：听发音在纸上写，写完拍照给家长看，再把写的词输进去自动批改，写错的词会自动回到复习清单。</p>
                <div className="howto-foot">
                  <button type="button" className="ghost" onClick={() => setHelpOpen(false)}>知道了 ✓</button>
                </div>
              </div>
            )}
            {allDone && (
              <div className="card" style={{ background: 'var(--teal-lt)', borderColor: '#bfe8d9', margin: '10px 0' }}>
                🎉 今日完成！明天见～
              </div>
            )}
            {tasks.length === 0 && <p className="muted">今天还没有安排任务，等家长设置学习计划。</p>}
            <div style={{ marginTop: 10 }}>
              {tasks.map((t) => (
                <div key={t.key} className={'task-item' + (t.done ? ' done' : '')}>
                  <div className="dot">{t.done ? '✓' : TASK_ICON[t.key]}</div>
                  <div className="grow">
                    <b>{t.label}</b>
                    {t.done && <div className="muted">已完成</div>}
                    {!t.done && t.key === 'review' && <div className="muted">今天到期 {due} 个</div>}
                    {!t.done && t.key === 'follow' && <div className="muted">听原音 → 跟读 → 听自己</div>}
                    {!t.done && t.key === 'dictation' && <div className="muted">听音写单词，写完拍照批改</div>}
                    {emptyHint === t.key && (
                      <div className="task-hint" role="status">
                        <span>{EMPTY_TASK_HINT[t.key]}</span>
                        <button className="ghost" onClick={() => setEmptyHint(null)}>收起</button>
                      </div>
                    )}
                  </div>
                  <button className={t.done ? '' : 'primary'} disabled={t.done} onClick={() => startTask(t.key)}>
                    {t.done ? '已完成' : '开始'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {tab === 'credits' && <CreditsTab s={s} kid={kid} />}
      {tab === 'notes' && <NotesTab s={s} kid={kid} onNew={() => setComposer({})} />}
      {tab === 'growth' && <GrowthTab s={s} kid={kid} />}
      {tab === 'sprint' && <SprintPanel s={s} kid={kid} activeId={activeId} allowed={allowed} />}

      {composer && (
        <NoteComposer
          s={s}
          kid={kid}
          presetItem={composer.item}
          onClose={() => setComposer(null)}
          onSaved={() => setTab('notes')}
        />
      )}

      {session && (session.key === 'learn' || session.key === 'review') && (
        <FlashSession
          kidId={kid.id}
          items={session.items}
          mode={kid.flashMode ?? 'en2zh'}
          onFinish={(items, known, settled) => {
            update((d) => {
              const k = d.kids.find((x) => x.id === kid.id)!
              // C2：能力星只从「复习」发；学新词不算掌握证据。按最终作答统一结算，改答案不重复计。
              if (session.key === 'review') {
                for (const a of settled) rewardReviewStar(d, k, a.itemId, a.kind, a.dueAt)
              }
            })
            markDone(session.key)
            setSession(null)
            window.alert(`完成！本次认识 ${known}/${items.length} 个 🎉`)
          }}
          onClose={() => setSession(null)}
        />
      )}

      {session?.key === 'follow' && (
        <FollowSession
          items={session.items}
          kidId={kid.id}
          kidName={kid.name}
          familyName={s.familyName}
          onFinish={(entries) => {
            update((d) => {
              const k = d.kids.find((x) => x.id === kid.id)!
              ensureLog(d, k, date)
              recordFollow(d, k.id, date, entries)
              // C2：跟读达标（评测 ≥80 / 无评测时自评「很好」）发能力星 ⭐
              for (const e of entries) rewardFollowStar(d, k.id, e.itemId, e)
              completeTask(d, k, date, 'follow', showEarn)
            })
            setSession(null)
            window.alert('跟读完成 ✓ 已记录，明天再练～')
          }}
          onClose={() => setSession(null)}
        />
      )}

      {session?.key === 'dictation' && (
        <DictationSession
          items={session.items}
          repeats={plan.dictationRepeats}
          intervalSec={plan.playIntervalSec}
          bonus={s.settings.dictationBonus}
          onSubmit={(entries, allCorrect) => {
            update((d) => {
              const k = d.kids.find((x) => x.id === kid.id)!
              const l = ensureLog(d, k, date)
              recordDictation(d, k.id, date, entries)
              // 听写全对质量分在 completeTask 之外发，合并进同一条轻提示，不漏报也不弹两次
              const bonus = allCorrect ? d.settings.dictationBonus : 0
              if (bonus > 0) {
                addCredits(d, k.id, bonus, '听写全对质量分')
                l.creditsEarned += bonus
              }
              completeTask(d, k, date, 'dictation', (delta, dayTotal) => showEarn(delta + bonus, dayTotal))
            })
          }}
          onClose={() => setSession(null)}
        />
      )}
    </div>
  )
}

/* ===== 单元挑战（原「单元冲刺」）：多选同教材 Unit，一次过完；独立于每日任务，按 Unit 发学分 ===== */

const SPRINT_TYPE_LABEL: Record<ItemType, string> = { word: '单词', phrase: '词组', sentence: '例句' }

function SprintPanel({ s, kid, activeId, allowed }: { s: AppState; kid: Kid; activeId: string; allowed: string[] }) {
  const mySprints = (s.sprints ?? []).filter((x) => x.kidId === kid.id && !x.finishedAt)
  const [wizard, setWizard] = useState<{
    textbookId: string; unitNames: string[]; mode: 'all' | 'review'; typeFilter: ItemType[]
  } | null>(null)
  const [sprint, setSprint] = useState<UnitSprint | null>(null)
  const [rewardMsg, setRewardMsg] = useState('')

  if (sprint) {
    return (
      <SprintSession
        s={s}
        kid={kid}
        sprint={sprint}
        setSprint={setSprint}
        onClose={(earned) => {
          setSprint(null)
          // 中途退出不传 earned，只有点「完成」结算后才提示
          if (earned === undefined) return
          setRewardMsg(
            earned > 0
              ? `🎉 单元挑战完成，获得 ${earned} 学分！`
              : '单元挑战完成，这些单元之前已领过学分，本次不重复发放。',
          )
        }}
      />
    )
  }
  if (wizard) {
    return (
      <SprintWizard
        s={s}
        kid={kid}
        activeId={activeId}
        allowed={allowed}
        init={wizard}
        onStart={(sp) => { setSprint(sp); setWizard(null) }}
        onCancel={() => setWizard(null)}
      />
    )
  }
  return (
    <div>
      {rewardMsg && (
        <div className="card" style={{ background: 'var(--teal-lt)', borderColor: '#bfe8d9' }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <b>{rewardMsg}</b>
            <button className="ghost" onClick={() => setRewardMsg('')}>知道了</button>
          </div>
        </div>
      )}
      <div className="card">
        <h2>🚀 单元挑战</h2>
        <p className="muted">
          想一天学完或复习完一整个（或多个）单元？多选单元，一口气过完。
          <b>每完成一个单元 +{sprintUnitCreditOf(s)} 学分</b>（同一单元只领一次）；
          挑战只更新记忆进度，<b>不计入今日任务、不影响连续打卡</b>。
        </p>
      </div>
      {mySprints.map((sp) => {
        const def = textbookById(sp.textbookId)
        const total = itemsForUnits(s, kid.id, sp.textbookId, sp.unitNames, sp.typeFilter, sp.mode).length
        const done = sp.doneItemIds.length
        const pct = total ? Math.round((done / total) * 100) : 0
        return (
          <div className="card" key={sp.id}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <b>{def?.name ?? sp.textbookId}</b> · {sp.unitNames.join('、')}
                <div className="muted">{done}/{total} 条已过关 · {sp.mode === 'review' ? '单元自测' : '整单元过一遍'}</div>
              </div>
              <button
                className="ghost warn"
                onClick={() => { if (window.confirm('放弃这次单元挑战的进度？')) update((d) => removeSprint(d, sp.id)) }}
              >
                放弃
              </button>
            </div>
            <div className="pbar"><div style={{ width: `${pct}%` }} /></div>
            <button className="primary" onClick={() => setSprint(sp)}>继续（{done}/{total}）</button>
          </div>
        )
      })}
      <div className="card">
        <button className="primary" onClick={() => setWizard({ textbookId: activeId, unitNames: [], mode: 'all', typeFilter: ['word', 'phrase', 'sentence'] })}>
          ＋ 新建单元挑战
        </button>
      </div>
    </div>
  )
}

function SprintWizard({
  s, kid, activeId, allowed, init, onStart, onCancel,
}: {
  s: AppState; kid: Kid; activeId: string; allowed: string[]
  init: { textbookId: string; unitNames: string[]; mode: 'all' | 'review'; typeFilter: ItemType[] }
  onStart: (sp: UnitSprint) => void
  onCancel: () => void
}) {
  const [textbookId, setTextbookId] = useState(init.textbookId)
  const def = textbookById(textbookId)
  const [unitNames, setUnitNames] = useState<string[]>(init.unitNames)
  const [mode, setMode] = useState<'all' | 'review'>(init.mode)
  const [typeFilter, setTypeFilter] = useState<ItemType[]>(init.typeFilter)

  const toggleUnit = (u: string) => setUnitNames((prev) => (prev.includes(u) ? prev.filter((x) => x !== u) : [...prev, u]))
  const toggleType = (t: ItemType) => setTypeFilter((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]))
  const count = def ? itemsForUnits(s, kid.id, textbookId, unitNames, typeFilter, mode).length : 0
  const canStart = unitNames.length > 0 && typeFilter.length > 0
  const rewarded = new Set(sprintRewardedUnits(s))
  const rewardPreview = unitNames.filter((u) => !rewarded.has(sprintRewardKey(kid.id, textbookId, u))).length * sprintUnitCreditOf(s)
  const books = TEXTBOOK_DEFS.filter((t) => allowed.includes(t.id))

  return (
    <div className="overlay">
      <div className="modal">
        <h2>新建单元挑战</h2>
        <div className="field">
          <label>教材（单元挑战不跨教材）</label>
          <select value={textbookId} onChange={(e) => { setTextbookId(e.target.value); setUnitNames([]) }}>
            {books.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label>选择单元（可多选，限同一本教材）</label>
          <div className="unit-checks">
            {(def?.units ?? []).map((u) => (
              <label key={u} className={'uc' + (unitNames.includes(u) ? ' on' : '')}>
                <input type="checkbox" checked={unitNames.includes(u)} onChange={() => toggleUnit(u)} />
                <span>{u}</span>
              </label>
            ))}
          </div>
          <div className="muted" style={{ marginTop: 4 }}>已选 {unitNames.length} 个单元（切换教材会清空选择）</div>
        </div>
        <div className="field">
          <label>玩法</label>
          <div className="seg">
            <button className={mode === 'all' ? 'on' : ''} onClick={() => setMode('all')}>整单元过一遍（含没学过的）</button>
            <button className={mode === 'review' ? 'on' : ''} onClick={() => setMode('review')}>只看学过的（单元自测 / 过关）</button>
          </div>
        </div>
        <div className="field">
          <label>内容类型</label>
          <div className="seg">
            {(['word', 'phrase', 'sentence'] as ItemType[]).map((t) => (
              <button key={t} className={typeFilter.includes(t) ? 'on' : ''} onClick={() => toggleType(t)}>{SPRINT_TYPE_LABEL[t]}</button>
            ))}
          </div>
        </div>
        <div className="muted">本次共 {count} 条 {count === 0 && '（请至少选 1 个单元和 1 种类型）'}</div>
        <div className="muted" style={{ marginTop: 4 }}>
          全部过关可得 ⭐ {rewardPreview} 学分（每个 Unit {sprintUnitCreditOf(s)} 分，已领过的单元不重复发）
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10, gap: 8 }}>
          <button className="ghost" onClick={onCancel}>取消</button>
          <button
            className="primary"
            disabled={!canStart}
            onClick={() => {
              const sp: UnitSprint = {
                id: uid(), kidId: kid.id, textbookId, unitNames, mode, typeFilter, doneItemIds: [], createdAt: Date.now(),
              }
              update((d) => upsertSprint(d, sp))
              onStart(sp)
            }}
          >
            开始挑战（{count} 条）
          </button>
        </div>
      </div>
    </div>
  )
}

function SprintSession({
  s, kid, sprint, setSprint, onClose,
}: {
  s: AppState; kid: Kid; sprint: UnitSprint
  setSprint: (sp: UnitSprint) => void
  /** 不传 earned = 中途退出；传数字 = 点「完成」结算后的实发学分 */
  onClose: (earned?: number) => void
}) {
  const all = useMemo(
    () => itemsForUnits(s, kid.id, sprint.textbookId, sprint.unitNames, sprint.typeFilter, sprint.mode),
    [s, kid.id, sprint.textbookId, sprint.unitNames.join('|'), sprint.typeFilter.join('|'), sprint.mode],
  )
  const total = all.length
  const remaining = all.filter((i) => !sprint.doneItemIds.includes(i.id))
  const [flipped, setFlipped] = useState(false)
  const doneCount = total - remaining.length
  const finished = remaining.length === 0
  // 始终指向「下一个未作答」的词，避免 doneItemIds 增长导致 remaining 缩短时错位跳卡
  const cur = remaining[0]

  useEffect(() => () => stopSpeaking(), [])

  const answer = (kind: AnswerKind) => {
    if (!cur || sprint.doneItemIds.includes(cur.id)) return
    const next: UnitSprint = {
      ...sprint,
      doneItemIds: [...new Set([...sprint.doneItemIds, cur.id])],
      // C2：记下「再看看 / 答错」的条目，结算时据此判定是否有资格拿满分能力星
      ...(kind === 'known' ? {} : { wrongItemIds: [...new Set([...(sprint.wrongItemIds ?? []), cur.id])] }),
    }
    update((d) => {
      recordSprintExposure(d, kid.id, cur.id, kind)
      upsertSprint(d, next)
    })
    setSprint(next)
    setFlipped(false)
    stopSpeaking()
  }

  if (finished) {
    const rewarded = new Set(sprintRewardedUnits(s))
    const freshUnits = sprint.unitNames.filter(
      (u) => !rewarded.has(sprintRewardKey(kid.id, sprint.textbookId, u)),
    ).length
    const preview = freshUnits * sprintUnitCreditOf(s)
    return (
      <div className="overlay">
        <div className="modal flash-wrap">
          <h2>单元过关！🎉</h2>
          <div className="score-big">{doneCount}/{total}</div>
          <p className="muted">
            {sprint.unitNames.join('、')} 已经全部过一遍，记忆进度已更新。
            {preview > 0
              ? `完成 ${sprint.unitNames.length} 个单元挑战，可获得 ⭐ ${preview} 学分（每个单元 ${sprintUnitCreditOf(s)} 分）。`
              : '这些单元之前已领过学分，本次不重复发放。'}
            <br />
            注意：这不影响今天的任务与连续打卡，明天按遗忘规律该复习的词照常会出现。
          </p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <button
              className="primary"
              onClick={() => {
                let earned = 0
                update((d) => {
                  earned = awardSprintCredits(d, sprint)
                  removeSprint(d, sprint.id)
                })
                onClose(earned)
              }}
            >
              完成
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="overlay">
      <div className="modal">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="chip">{doneCount}/{total}</span>
          <button className="ghost" onClick={() => onClose()}>中途退出（进度已保存）</button>
        </div>
        <div className="pbar"><div style={{ width: `${total ? (doneCount / total) * 100 : 0}%` }} /></div>
        <div className="flash-card" onClick={() => setFlipped(!flipped)}>
          <div className="en">{cur?.en}</div>
          {flipped ? (
            <>
              {cur?.ipa && <div className="muted">{cur.ipa}</div>}
              <div className="zh">{cur?.zh}</div>
              {cur?.example && (
                <div className="muted" style={{ marginTop: 8 }}>
                  {cur.example}
                  {cur.exampleZh ? `（${cur.exampleZh}）` : ''}
                </div>
              )}
              <div className="tip">想起来了吗？</div>
            </>
          ) : (
            <div className="tip">点卡片翻面看中文 · 先听听发音</div>
          )}
        </div>
        <PronounceRow text={cur?.en ?? ''} compact />
        {flipped && (
          <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>
            <button className="good" onClick={() => answer('known')}>😀 认识</button>
            <button className="warn" onClick={() => answer('unsure')}>🤔 再看看</button>
          </div>
        )}
        <div className="card-nav">
          <span className="muted">第 {doneCount + 1} / {total} 个（含已过关）</span>
        </div>
      </div>
    </div>
  )
}

/**
 * 翻卡方向由家长在「家庭设置」按孩子设定（Kid.flashMode，进 AppState、随云同步），
 * 孩子端只读受控：'en2zh' 只出英文正面（适合还不认汉字的幼儿，翻面才看中文），
 * 'random' 把英→中 / 中→英按卡混合（适合认识汉字、要练英文产出的孩子）。
 * 旧的「会话内三档切换 + 本机 localStorage 偏好」已废弃：换设备不生效，
 * 也挡不住幼儿误切到看不懂的中文题面。旧本机键不再读取，家长重新设一次即可。
 */
type FlashDir = 'en2zh' | 'zh2en'

/**
 * 随机档的方向表：会话开始时按词条 id 固定下来，重渲染 / 翻回上一张都不会跳方向。
 * 两张一组、组内一英一中且起始方向随机 —— 既保证两向都出现，也避免连出一片同向卡。
 */
function randomDirections(items: Item[]): Map<string, FlashDir> {
  const map = new Map<string, FlashDir>()
  let first: FlashDir = 'en2zh'
  items.forEach((it, i) => {
    if (i % 2 === 0) first = Math.random() < 0.5 ? 'en2zh' : 'zh2en'
    map.set(it.id, i % 2 === 0 ? first : (first === 'en2zh' ? 'zh2en' : 'en2zh'))
  })
  return map
}

/** 翻卡学新词 / 复习巩固：只听原音 + 翻面作答，不放跟读录音与「记一句」入口 */
function FlashSession({
  kidId, items, mode, onFinish, onClose,
}: {
  kidId: string
  items: Item[]
  /** 家长设置、只读传入；孩子端没有切换入口 */
  mode: FlashMode
  /** answers：本次会话每张卡的最终作答，供 C2 在结算时统一发能力星（改答案不重复计） */
  onFinish: (items: Item[], knownCount: number, answers: Array<{ itemId: string; kind: AnswerKind; dueAt?: number }>) => void
  onClose: () => void
}) {
  const [idx, setIdx] = useState(0)
  const [flipped, setFlipped] = useState(false)
  /** 随机档：按词条 id 固定本会话每张卡的方向；英→中档为 null */
  const dirMap = useMemo(() => (mode === 'random' ? randomDirections(items) : null), [items, mode])
  /** 本次会话的作答记录：用于回退改答案时撤销上一次记录，避免重复计分 */
  const [answers, setAnswers] = useState<Map<string, { kind: AnswerKind; before: ItemProgress | null }>>(new Map())
  const finished = idx >= items.length
  const cur = items[Math.min(idx, items.length - 1)]
  const knownCount = [...answers.values()].filter((a) => a.kind === 'known').length
  const curAnswered = cur ? answers.get(cur.id) : undefined
  /** 防泄题一律按「当前这张卡」的方向判定，而不是按家长设置的档位 */
  const cardDir: FlashDir = mode === 'random' ? (dirMap?.get(cur?.id ?? '') ?? 'en2zh') : 'en2zh'

  useEffect(() => () => stopSpeaking(), [])

  /** 找到 from 之后第一张还没答过的卡 */
  const advance = (from: number, map: Map<string, unknown>) => {
    let i = from
    while (i < items.length && map.has(items[i].id)) i++
    return i
  }

  const answer = (kind: AnswerKind) => {
    const id = cur.id
    const prev = answers.get(id)
    let before: ItemProgress | null = null
    update((d) => {
      // 改答案：先撤销上一次的记录
      if (prev) restoreProgress(d, kidId, id, prev.before)
      before = snapshotProgress(d, kidId, id)
      recordAnswer(d, kidId, id, kind)
    })
    const next = new Map(answers)
    next.set(id, { kind, before })
    setAnswers(next)
    setFlipped(false)
    stopSpeaking()
    setIdx(advance(idx + 1, next))
  }

  const goPrev = () => {
    stopSpeaking()
    setFlipped(false)
    setIdx((i) => Math.max(0, i - 1))
  }

  const goNext = () => {
    stopSpeaking()
    setFlipped(false)
    const next = advance(idx + 1, answers)
    if (next >= items.length && answers.size === 0) return
    setIdx(next)
  }

  if (finished) {
    const skipped = items.length - answers.size
    const settled = [...answers.entries()].map(([itemId, a]) => ({ itemId, kind: a.kind, dueAt: a.before?.dueAt }))
    return (
      <div className="overlay">
        <div className="modal flash-wrap">
          <h2>本组完成！</h2>
          <div className="score-big">{knownCount}/{items.length}</div>
          <p className="muted">
            认识 {knownCount} 个，再看看 {answers.size - knownCount} 个
            {skipped > 0 ? `，跳过 ${skipped} 个（没计入复习，下次还会出现）` : '（已安排下次复习）'}
          </p>
          <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>
            <button className="ghost" onClick={() => setIdx(Math.max(0, items.length - 1))}>← 上一张回看</button>
            <button className="primary" onClick={() => onFinish(items, knownCount, settled)}>领取学分 ✓</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="overlay">
      <div className="modal">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="chip">{idx + 1} / {items.length}</span>
          <button className="ghost" onClick={onClose}>中途退出</button>
        </div>
        <div className="pbar"><div style={{ width: `${(idx / items.length) * 100}%` }} /></div>
        {/* 方向由家长设置，孩子端只读展示，不提供任何切换按钮 */}
        <div className="flash-mode">
          <span className="muted">翻卡方向</span>
          <span className="chip" data-flash-mode={mode}>
            {mode === 'random' ? '🎲 随机混合' : '英 → 中'} · 家长设置
          </span>
        </div>
        <div className="flash-card" onClick={() => setFlipped(!flipped)}>
          {!flipped ? (
            <>
              {cardDir === 'zh2en'
                ? <div className="zh front-zh">{cur.zh}</div>
                : <div className="en">{cur.en}</div>}
              <div className="tip">
                {cardDir === 'zh2en'
                  ? '点卡片翻面看英文 · 先自己想一想'
                  : '点卡片翻面看中文 · 先听听发音'}
              </div>
              {mode === 'random' && (
                <div className="dir-chip">本张：{cardDir === 'zh2en' ? '中 → 英' : '英 → 中'}</div>
              )}
            </>
          ) : (
            <>
              <div className="en">{cur.en}</div>
              {cur.ipa && <div className="muted">{cur.ipa}</div>}
              <div className="zh">{cur.zh}</div>
              {cur.example && (
                <div className="muted" style={{ marginTop: 8 }}>
                  例句：{cur.example}
                  {cur.exampleZh ? `（${cur.exampleZh}）` : ''}
                </div>
              )}
            </>
          )}
        </div>
        {/* 中→英的卡正面播放英文等于直接给答案；随机档按当前卡判定，翻面后一律恢复 */}
        {(cardDir === 'en2zh' || flipped) && <PronounceRow text={cur.en} compact listenOnly />}

        {curAnswered && (
          <div className="marked">
            这张已经记过了：{curAnswered.kind === 'known' ? '😀 认识' : '🤔 再看看'} · 可以重新选
          </div>
        )}

        {flipped && (
          <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>
            <button className="good" onClick={() => answer('known')}>😀 认识</button>
            <button className="warn" onClick={() => answer('unsure')}>🤔 再看看</button>
          </div>
        )}

        <div className="card-nav">
          <button className="ghost" onClick={goPrev} disabled={idx === 0}>← 上一个</button>
          <span className="muted">第 {idx + 1} / {items.length} 个</span>
          <button className="ghost" onClick={goNext}>下一个 →</button>
        </div>
      </div>
    </div>
  )
}

function FollowSession({
  items, kidId, kidName, familyName, onFinish, onClose,
}: {
  items: Item[]
  kidId: string
  kidName: string
  familyName: string
  onFinish: (entries: FollowEntry[]) => void
  onClose: () => void
}) {
  const [idx, setIdx] = useState(0)
  const [scores, setScores] = useState<Map<string, 1 | 2 | 3>>(new Map())
  const [results, setResults] = useState<Map<string, IseResult>>(new Map())
  const [evalState, setEvalState] = useState<'off' | 'idle' | 'loading' | 'running' | 'done' | 'error'>('idle')
  const [evalErr, setEvalErr] = useState('')
  const rec = useRecorder()
  // undefined = 正在向云端确认配置；null = 确认未启用；对象 = 可用
  // 凭证由管理员在云端统一配置，各设备自动拉取，不需要本机手填
  const [iseCfg, setIseCfg] = useState<IseConfig | null | undefined>(undefined)

  useEffect(() => {
    let alive = true
    resolveIseConfig()
      .then((cfg) => { if (alive) setIseCfg(cfg) })
      .catch(() => { if (alive) setIseCfg(null) })
    return () => { alive = false }
  }, [])

  const finished = idx >= items.length
  const cur = items[Math.min(idx, items.length - 1)]

  useEffect(() => () => stopSpeaking(), [])

  const goTo = (i: number) => {
    stopSpeaking()
    rec.reset()
    setEvalState('idle')
    setEvalErr('')
    setIdx(i)
  }

  // 录完自动评测：有凭证才跑，没有就继续用自评
  useEffect(() => {
    if (!rec.url || !rec.pcm) {
      setEvalState('idle')
      return
    }
    if (iseCfg === undefined) {
      setEvalState('loading')
      return
    }
    if (!iseCfg) {
      setEvalState('off')
      return
    }
    const item = items[idx]
    if (!item) return
    let alive = true
    setEvalState('running')
    setEvalErr('')
    evaluateSpeech(iseCfg, { pcm: rec.pcm, text: item.en })
      .then((r) => {
        if (!alive) return
        setResults((m) => new Map(m).set(item.id, r))
        setScores((m) => new Map(m).set(item.id, r.total >= 85 ? 3 : r.total >= 70 ? 2 : 1))
        setEvalState('done')
        // 按家庭/孩子记一次有效评测；写入失败不影响孩子继续学习
        recordIseUsage({ kidId, kidName, familyName, text: item.en, score: r.total }).catch(() => {})
      })
      .catch((e: any) => {
        if (!alive) return
        setEvalState('error')
        setEvalErr(e?.message || '评测失败，可以先自己评一评')
      })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec.url, idx, iseCfg])

  const rate = (v: 1 | 2 | 3) => {
    const next = new Map(scores)
    next.set(cur.id, v)
    setScores(next)
    goTo(idx + 1)
  }

  const skip = () => {
    // 一个都没评就跳过到底，等于没练，不允许
    if (idx + 1 >= items.length && scores.size === 0) return
    goTo(idx + 1)
  }

  if (finished) {
    const good = [...scores.values()].filter((v) => v === 3).length
    const scored = [...results.values()]
    const avg = scored.length ? scored.reduce((n, r) => n + r.total, 0) / scored.length : 0
    const entries: FollowEntry[] = [...scores.entries()].map(([itemId, selfScore]) => ({
      itemId, selfScore, score: results.get(itemId)?.total,
    }))
    return (
      <div className="overlay">
        <div className="modal flash-wrap">
          <h2>跟读完成！</h2>
          <div className="score-big">{scored.length ? avg.toFixed(0) : `${good}/${items.length}`}</div>
          <p className="muted">
            {scored.length
              ? `系统评分平均 ${avg.toFixed(0)} 分 · 读得很好 ${good} 个`
              : `读得很好 ${good} 个，其余的下次再练`}
          </p>
          <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>
            <button className="ghost" onClick={() => goTo(Math.max(0, items.length - 1))}>← 上一张回看</button>
            <button className="primary" onClick={() => onFinish(entries)}>领取学分 ✓</button>
          </div>
        </div>
      </div>
    )
  }

  const chosen = scores.get(cur.id)
  const result = results.get(cur.id)

  return (
    <div className="overlay">
      <div className="modal">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="chip">{idx + 1} / {items.length}</span>
          <button className="ghost" onClick={onClose}>中途退出</button>
        </div>
        <div className="pbar"><div style={{ width: `${(idx / items.length) * 100}%` }} /></div>

        <div className="follow-card">
          <div className="en">{cur.en}</div>
          {cur.ipa && <div className="muted">{cur.ipa}</div>}
          <div className="zh">{cur.zh}</div>
          {cur.example && cur.type !== 'sentence' && <div className="muted">{cur.example}</div>}
        </div>

        <div className="row" style={{ justifyContent: 'center', gap: 8 }}>
          <button className="ghost" onClick={() => speak(cur.en, 0.82)}>🔊 听原音</button>
          <button
            className={rec.recording ? 'warn' : 'primary'}
            onClick={() => (rec.recording ? rec.stop() : rec.start())}
          >
            {rec.recording ? `⏹ 停止 ${rec.seconds}s` : rec.url ? '🎤 重录' : '🎤 开始跟读'}
          </button>
        </div>
        {rec.err && <div className="err">{rec.err}</div>}

        {rec.url && !rec.recording && (
          <>
            <audio src={rec.url} controls autoPlay style={{ width: '100%', marginTop: 10 }} />

            {evalState === 'loading' && (
              <div className="scoring">☁️ 正在读取统一评测配置…</div>
            )}

            {evalState === 'running' && (
              <div className="scoring">🎧 正在评分，稍等一下…</div>
            )}

            {evalState === 'done' && result && (
              <>
                <div className="score-live">
                  <div className={scoreClass(result.total)}>
                    <b>{result.total.toFixed(0)}</b><span>总分</span>
                  </div>
                  <div className={scoreClass(result.accuracy)}>
                    <b>{result.accuracy.toFixed(0)}</b><span>准确度</span>
                  </div>
                  <div className={result.fluency == null ? '' : scoreClass(result.fluency)}>
                    <b>{result.fluency == null ? '—' : result.fluency.toFixed(0)}</b><span>流利度</span>
                  </div>
                  <div className={result.integrity == null ? '' : scoreClass(result.integrity)}>
                    <b>{result.integrity == null ? '—' : result.integrity.toFixed(0)}</b><span>完整度</span>
                  </div>
                </div>
                {result.words.length > 1 && (
                  <div className="word-chips">
                    {result.words.map((w, i) => (
                      <span key={`${w.word}-${i}`} className={`wc ${scoreClass(w.score)}`} title={dpHint(w.dp)}>
                        {w.word}
                        {w.dp === 16 ? ' ⚠️' : ''}
                      </span>
                    ))}
                  </div>
                )}
                <div className="muted" style={{ textAlign: 'center', marginTop: 6 }}>
                  {result.tip ??
                    (result.total >= 85
                      ? '读得很棒！'
                      : result.total >= 70
                        ? '基本对了，红色的词再读一遍'
                        : '有几个词没读准，先听原音再试一次')}
                </div>
              </>
            )}

            {(evalState === 'off' || evalState === 'error') && (
              <div className="score-ghost">
                <div><b>—</b><span>准确度</span></div>
                <div><b>—</b><span>流利度</span></div>
                <div><b>—</b><span>完整度</span></div>
              </div>
            )}

            {evalState === 'error' && <div className="err">{evalErr}</div>}
            {evalState === 'off' && (
              <div className="muted" style={{ textAlign: 'center', marginTop: 6 }}>
                管理员还没开启统一评测（或本机还没登录云同步）· 先听听自己读的，自我评一评
              </div>
            )}

            <div className="row" style={{ justifyContent: 'center', marginTop: 8 }}>
              <button className={chosen === 3 ? 'good' : ''} onClick={() => rate(3)}>😀 读得很好</button>
              <button className={chosen === 2 ? 'primary' : ''} onClick={() => rate(2)}>🙂 还行</button>
              <button className={chosen === 1 ? 'warn' : 'ghost'} onClick={() => rate(1)}>😅 再练练</button>
            </div>
          </>
        )}

        {chosen && !rec.recording && (
          <div className="marked">
            {result ? `已按系统评分 ${result.total.toFixed(0)} 分记录，可以改评` : '这张已经评过了，可以重新录音再评'}
          </div>
        )}

        <div className="card-nav">
          <button className="ghost" onClick={() => goTo(Math.max(0, idx - 1))} disabled={idx === 0}>← 上一个</button>
          <span className="muted">第 {idx + 1} / {items.length} 个</span>
          <button className="ghost" onClick={skip}>下一个 →</button>
        </div>
      </div>
    </div>
  )
}

function scoreClass(score: number): string {
  if (score >= 80) return 'ok'
  if (score >= 60) return 'mid'
  return 'low'
}

function dpHint(dp: number): string {
  if (dp === 16) return '漏读了'
  if (dp === 32) return '多读了'
  if (dp === 64) return '重复了'
  if (dp === 128) return '读错了'
  return ''
}

type DictStage = 'play' | 'check' | 'result'
function DictationSession({
  items, repeats, intervalSec, bonus, onSubmit, onClose,
}: {
  items: Item[]
  repeats: number
  intervalSec: number
  bonus: number
  onSubmit: (entries: DictationEntry[], allCorrect: boolean) => void
  onClose: () => void
}) {
  const [stage, setStage] = useState<DictStage>('play')
  const [cur, setCur] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [countdown, setCountdown] = useState(0)
  const [answers, setAnswers] = useState<string[]>(() => items.map(() => ''))
  const [photo, setPhoto] = useState<string | null>(null)
  const [entries, setEntries] = useState<DictationEntry[]>([])
  const stopRef = useRef(false)
  const skipRef = useRef(false)

  useEffect(() => () => {
    stopRef.current = true
    stopSpeaking()
    if (photo) URL.revokeObjectURL(photo)
  }, [])

  /** 可被打断的等待，返回 true 表示被跳过/取消 */
  const wait = async (sec: number) => {
    let left = sec
    setCountdown(Math.ceil(left))
    while (left > 0) {
      if (stopRef.current || skipRef.current) {
        setCountdown(0)
        return true
      }
      await sleep(200)
      left -= 0.2
      setCountdown(Math.max(0, Math.ceil(left)))
    }
    return false
  }

  const playAll = async () => {
    stopRef.current = false
    skipRef.current = false
    setPlaying(true)
    const times = Math.max(1, repeats)
    for (let i = 0; i < items.length; i++) {
      if (stopRef.current) break
      setCur(i)
      for (let r = 0; r < times; r++) {
        if (stopRef.current) break
        if (r > 0) {
          const skipped = await wait(intervalSec)
          if (stopRef.current) break
          if (skipped) skipRef.current = false
        }
        await speak(items[i].en, 0.82)
      }
      if (i < items.length - 1) {
        const skipped = await wait(intervalSec)
        if (skipped) skipRef.current = false
      }
    }
    setPlaying(false)
    setCountdown(0)
  }

  const replayOne = async (i: number) => {
    stopRef.current = true
    setPlaying(false)
    await speak(items[i].en, 0.82)
  }

  const stopPlay = () => {
    stopRef.current = true
    skipRef.current = true
    stopSpeaking()
    setPlaying(false)
    setCountdown(0)
  }

  const submit = () => {
    const built: DictationEntry[] = items.map((it, i) => ({
      itemId: it.id,
      expected: it.en,
      answer: answers[i] ?? '',
      correct: normalizeAnswer(answers[i] ?? '') === normalizeAnswer(it.en) && normalizeAnswer(it.en) !== '',
    }))
    setEntries(built)
    const allCorrect = built.every((x) => x.correct)
    onSubmit(built, allCorrect)
    setStage('result')
  }

  if (stage === 'play') {
    return (
      <div className="overlay">
        <div className="modal">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>✍️ 听写 · 第 {cur + 1} 个 / 共 {items.length} 个</h2>
            <button className="ghost" onClick={onClose}>退出</button>
          </div>
          <p className="muted">准备好纸和笔，点下面开始。每个词读 {Math.max(1, repeats)} 遍，遍与遍之间隔 {intervalSec} 秒。</p>
          <div className="dict-hero">
            <div className="dict-num">{cur + 1}</div>
            <div className="muted">
              {playing ? (countdown > 0 ? `${countdown} 秒后读下一遍` : '正在读…') : '还没开始播放'}
            </div>
          </div>
          <div className="row" style={{ justifyContent: 'center' }}>
            {!playing ? (
              <button className="primary" onClick={playAll}>
                {cur === 0 ? '▶ 开始播放' : '▶ 从第 1 个重新播放'}
              </button>
            ) : (
              <button className="warn" onClick={stopPlay}>⏸ 暂停</button>
            )}
            <button className="ghost" onClick={() => replayOne(cur)}>🔊 再读第 {cur + 1} 个</button>
          </div>
          <div className="row" style={{ justifyContent: 'center', marginTop: 14 }}>
            {items.map((_, i) => (
              <span key={i} className={'dot-num' + (i === cur ? ' on' : '')}>{i + 1}</span>
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'center', marginTop: 16 }}>
            <button onClick={() => { stopPlay(); setStage('check') }}>写完了，去批改 →</button>
          </div>
          <p className="muted" style={{ marginTop: 10 }}>
            写不出来的就先空着，别偷看答案 —— 空着的会进复习清单，正合适。
          </p>
        </div>
      </div>
    )
  }

  if (stage === 'check') {
    return (
      <div className="overlay">
        <div className="modal">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>📷 拍照 + 录入批改</h2>
            <button className="ghost" onClick={onClose}>退出</button>
          </div>
          <label>拍照存档（可选，只用于回看，不上传）</label>
          <input
            type="file" accept="image/*" capture="environment"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) setPhoto(URL.createObjectURL(f))
            }}
          />
          {photo && <img src={photo} alt="听写纸" className="paper" />}
          <p className="muted" style={{ marginTop: 10 }}>
            按顺序把纸上写的词输进来（大小写、标点不影响判分）。留空按写错算。
          </p>
          {items.map((it, i) => (
            <div key={it.id} className="dict-row">
              <span className="dot-num">{i + 1}</span>
              <input
                value={answers[i]}
                placeholder="你写的是…"
                autoCapitalize="off" autoCorrect="off" spellCheck={false}
                onChange={(e) => setAnswers((a) => a.map((v, j) => (j === i ? e.target.value : v)))}
              />
              <button className="ghost" onClick={() => replayOne(i)}>🔊</button>
            </div>
          ))}
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="ghost" onClick={() => setStage('play')}>← 回去再听</button>
            <button className="primary" onClick={submit}>提交批改</button>
          </div>
        </div>
      </div>
    )
  }

  const right = entries.filter((e) => e.correct).length
  const rate = entries.length ? Math.round((right / entries.length) * 100) : 0
  return (
    <div className="overlay">
      <div className="modal">
        <h2>批改结果</h2>
        <div className="score-big">{rate}%</div>
        <p className="muted" style={{ textAlign: 'center' }}>
          写对 {right} / {entries.length} 个{rate === 100 && bonus > 0 ? ` · 全对，额外 +${bonus} 分 🎉` : ''}
        </p>
        <TableWrap>
          <thead><tr><th>#</th><th>正确写法</th><th>你写的</th><th></th></tr></thead>
          <tbody>
            {entries.map((e, i) => (
              <tr key={e.itemId}>
                <td>{i + 1}</td>
                <td><b>{e.expected}</b></td>
                <td className={e.correct ? '' : 'wrong-text'}>{e.answer || '（空）'}</td>
                <td>{e.correct ? '✅' : '❌'}</td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
        <p className="muted" style={{ marginTop: 8 }}>写错的词已经放进复习清单，过两天会再考你一次。</p>
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
          <button className="primary" onClick={onClose}>收下学分 ✓</button>
        </div>
      </div>
    </div>
  )
}

function CreditsTab({ s, kid }: { s: AppState; kid: Kid }) {
  const b = balanceOf(s, kid.id)
  const [amount, setAmount] = useState(10)
  const myRedemptions = s.redemptions.filter((r) => r.kidId === kid.id).slice(-8).reverse()
  // C3 HUD：三本账分账 + 等级环 + 本周收支（只读派生，不新增持久化字段）
  const books = creditBreakdown(s, kid.id)
  const stars = Math.max(0, books.ability)
  const lv = abilityLevelOf(stars)
  const nextName = ABILITY_LEVELS.find((x) => x.level === lv.level + 1)?.name
  const wk = weekLedger(s, kid.id)
  const ringPct = Math.round(lv.progress * 100)

  const doSave = (sign: 1 | -1) => {
    const v = Math.max(1, Math.round(amount) || 0)
    update((d) => {
      const cur = balanceOf(d, kid.id)
      if (sign === 1 && cur.spendable < v) {
        window.alert('可用积分不够')
        return
      }
      if (sign === -1 && cur.saved < v) {
        window.alert('储蓄罐里没有这么多分')
        return
      }
      addCredits(d, kid.id, sign * v, sign === 1 ? '存入储蓄罐' : '从储蓄罐取出', true)
    })
  }

  const redeem = (p: Product) => {
    if (b.spendable < p.cost) {
      window.alert(`还差 ${p.cost - b.spendable} 分哦，继续加油！`)
      return
    }
    // C3 补做：即时层申请即到账，其余两层仍走家长审批
    const instant = p.tier === 'instant'
    if (p.stock <= 0) { window.alert('这件暂时没库存了。'); return }
    if (!window.confirm(instant
      ? `用 ${p.cost} 学分兑换「${p.name}」？即时奖品会马上到账。`
      : `用 ${p.cost} 学分兑换「${p.name}」？家长批准后扣分。`)) return
    let done = false
    update((d) => {
      if (availableOf(d, kid.id) < p.cost) return
      const prod = d.products.find((x) => x.id === p.id)
      if (!prod || prod.stock <= 0) return
      const now = Date.now()
      const r: Redemption = {
        id: uid(), kidId: kid.id, productId: p.id, productName: p.name, cost: p.cost, ts: now,
        status: instant ? 'approved' : 'pending', decidedAt: instant ? now : undefined,
      }
      if (instant) {
        addCredits(d, kid.id, -p.cost, `兑换：${p.name}`)
        prod.stock = Math.max(0, prod.stock - 1)
        if (prod.validDays && prod.validDays > 0) r.expiresAt = now + prod.validDays * 86400000
      }
      d.redemptions.push(r)
      done = true
    })
    window.alert(instant ? (done ? '兑换成功，已到账！' : '余额或库存刚变了，请重试。') : '申请已提交，等家长批准！')
  }

  return (
    <div>
      <div className="card">
        <div className="hud">
          <div
            className="hud-ring"
            style={{ background: `conic-gradient(var(--purple) ${ringPct}%, var(--purple-lt) 0)` }}
            title={`能力星 ${stars} · ${lv.name}`}
          >
            <div className="hud-ring-in"><b>{lv.level}</b><span>级</span></div>
          </div>
          <div className="hud-main">
            <b className="hud-title">{lv.name} · ⭐ {stars} 能力星</b>
            <div className="muted" style={{ fontSize: 12 }}>
              {nextName ? `距「${nextName}」还差 ${Math.max(0, (lv.next ?? 0) - stars)} 星 · 只升不降` : '已达最高等级 · 只升不降'}
            </div>
            <div className="hud-books">
              <span className="hud-book ability">⭐ {books.ability}</span>
              <span className="hud-book coin">🪙 {books.coin}</span>
              <span className="hud-book heart">💛 {books.heart}</span>
            </div>
          </div>
        </div>
        <div className="week-ledger">
          <span>本周获得 <b>+{wk.earnedTotal}</b></span>
          <span>本周消费 <b>{wk.spentTotal}</b></span>
          <span className="muted">⭐ 能力星不可花</span>
        </div>
        <div className="pig">
          <div className="cell">
            <div className="num">{b.spendable}</div>
            <div className="muted">可用积分</div>
          </div>
          <div className="cell teal">
            <div className="num">{b.saved}</div>
            <div className="muted">🏦 储蓄罐</div>
          </div>
          <div className="cell">
            <div className="num">{b.total}</div>
            <div className="muted">累计获得</div>
          </div>
        </div>
        <div className="row">
          <input
            type="number" min={1} value={amount} style={{ width: 110 }}
            onChange={(e) => setAmount(Number(e.target.value))}
          />
          <button onClick={() => doSave(1)}>存入储蓄</button>
          <button className="ghost" onClick={() => doSave(-1)}>取出</button>
        </div>
        <p className="muted" style={{ marginTop: 6 }}>💡 把学分存进储蓄罐，攒大件更难忍住不花 —— 这就是"延迟满足"超能力。</p>
      </div>

      <div className="card">
        <h2>🎁 兑换商店</h2>
        <p className="muted" style={{ fontSize: 12, margin: '2px 0 10px' }}>
          只有 🪙 成就币和 💛 心意分能换东西；⭐ 能力星是「我学会了」的证明，不能花。
        </p>
        {(['instant', 'privilege', 'big'] as Tier[]).map((tier) => {
          const list = s.products.filter((p) => p.active && p.stock > 0 && p.tier === tier)
          if (list.length === 0) return null
          return (
            <div key={tier} className="shop-section">
              <div className="shop-tier-head">
                <b>{TIER_LABEL[tier]}层</b><span className="muted">{TIER_HINT[tier]}</span>
              </div>
              <div className="grid2">
                {list.map((p) => (
                  <div key={p.id} className="card" style={{ margin: 0 }}>
                    <b>{p.name}</b>
                    <div className="muted">{p.cost} 学分 · 库存 {p.stock}{p.validDays ? ` · ${p.validDays} 天有效` : ''}</div>
                    <div style={{ marginTop: 8 }}>
                      <button
                        className={b.spendable >= p.cost ? 'primary' : ''}
                        disabled={b.spendable < p.cost}
                        style={{ width: '100%' }}
                        onClick={() => redeem(p)}
                      >
                        {b.spendable < p.cost ? `还差 ${p.cost - b.spendable} 分` : (p.tier === 'instant' ? '立即兑换' : '申请兑换')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
        {s.products.filter((p) => p.active && p.stock > 0).length === 0 && (
          <div className="empty">商店暂时空着，等家长上架好东西～</div>
        )}
      </div>

      <div className="card">
        <h2>📨 我的兑换申请</h2>
        <TableWrap>
          <thead><tr><th>商品</th><th>学分</th><th>状态</th></tr></thead>
          <tbody>
            {myRedemptions.map((r) => (
              <tr key={r.id}>
                <td>{r.productName}</td>
                <td>{r.cost}</td>
                <td>
                  {r.status === 'pending' && <span className="chip amber">等待家长批准</span>}
                  {r.status === 'approved' && (r.expiresAt && r.expiresAt < Date.now()
                    ? <span className="chip amber">已过期</span>
                    : <span className="chip teal">已兑换 🎉</span>)}
                  {r.status === 'rejected' && <span className="chip red">被拒绝</span>}
                  {r.expiresAt && <div className="muted" style={{ fontSize: 11 }}>{new Date(r.expiresAt).toLocaleDateString('zh-CN')} 到期</div>}
                </td>
              </tr>
            ))}
            {myRedemptions.length === 0 && <tr><td colSpan={3} className="muted">还没有申请过。</td></tr>}
          </tbody>
        </TableWrap>
      </div>
    </div>
  )
}
