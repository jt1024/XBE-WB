import { useSyncExternalStore, useState, useEffect, useRef } from 'react'
import type { ChangeEvent } from 'react'
import { AppState, FamilyGoal, ItemType, Kid, Tier, FlashMode } from '../types'
import { getState, subscribe, update, uid, balanceOf, availableOf, planOf, dailyTargetOf, stageOfKid, STAGE_TARGETS, DEFAULT_PLAN, setPersistHook, reportFor, replaceState, readLearningBackup, restoreLearningBackup, clearLearningBackup, deleteItems, deleteProduct, deleteKid, unTombstoneItems, addCredits, streakDaysOf, sprintUnitCreditOf, HEART_VALUES, HEART_WEEKLY_CAP, HEART_REVERSE_WINDOW_MS, heartGrantError, heartWeeklyUsed, revokeHeart, heartReversalError, kindOf, confirmBadge, resetBadge, addParentFollow, dayOffKey, isDayOff, setDayOff, creditBreakdown } from '../store'
import { weekLedger, heartShare, priceSuggestion, GOAL_KIND_LABEL, badgesOf } from '../creditsView'
import type { LearningBackup } from '../store'
import { KEY_LABEL } from '../syncMerge'
import { parseCsv, SAMPLE_CSV } from '../csv'
import { getSpeakMode, setSpeakMode as persistSpeakMode } from '../kid/speech'
import type { SpeakMode } from '../kid/speech'
import { completeItems, Draft, loadAiConfig, saveAiConfig, testAiConfig, AiConfig } from '../ai'
import { IseConfig, loadIseConfig, testIseConfig } from '../ise'
import {
  adminStatus, fetchCentralIseConfig, refreshCentralIseConfig, readCentralCache,
  saveCentralIseConfig, disableCentralIseConfig, saveLocalOverride, clearLocalOverride,
  uploadLocalToCloud, fetchIseUsage, maskEmail,
} from '../centralIse'
import type { CentralMeta, ConfigSource, UsageRow } from '../centralIse'
import { TEXTBOOK_DEFS, DEFAULT_TEXTBOOK_ID, textbookById, findTextbookByUnitName, unitTextbookId, unitTitleOf, unitKey } from '../textbook'
import NotesTimeline from './NotesTimeline'
import WeeklyPage from './WeeklyPage'
import {
  currentSession, sendLoginCode, verifyLoginCode, signInWithPassword, changePassword, smartSync, syncOnLogin, signOut,
  schedulePush, pullState, recordSnapshotAfterRestore,
  rememberCloudEmail, recalledCloudEmail, forgetCloudEmail,
  startPasswordSetup, finishPasswordSetup, markPasswordSet, hasPasswordSet,
} from '../cloudSync'
import type { PasswordSetupChallenge } from '../cloudSync'
import SyncButton from '../SyncButton'
import TableWrap from '../TableWrap'

export function useAppState(): AppState {
  return useSyncExternalStore(subscribe, getState)
}

const TYPE_LABEL: Record<ItemType, string> = { word: '单词', phrase: '词组', sentence: '例句' }
const TIER_LABEL: Record<Tier, string> = { instant: '即时小确幸', privilege: '特权体验', big: '大件目标' }

export default function ParentApp({ onExit }: { onExit: () => void }) {
  const s = useAppState()
  const [tab, setTab] = useState<'report' | 'content' | 'notes' | 'plan' | 'shop' | 'approve' | 'family'>('report')
  return (
    <div>
      <div className="topbar">
        <h1>👨‍👩‍👧 家长后台</h1>
        <SyncButton />
        <button className="ghost" onClick={onExit}>退出</button>
      </div>
      <div className="tabs">
        {(['report', 'content', 'notes', 'plan', 'shop', 'approve', 'family'] as const).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {{ report: '学习报告', content: '内容管理', notes: '学习笔记', plan: '学习计划', shop: '学分商店', approve: '兑换审批', family: '家庭设置' }[t]}
            {t === 'approve' && s.redemptions.filter((r) => r.status === 'pending').length > 0
              ? ` (${s.redemptions.filter((r) => r.status === 'pending').length})`
              : ''}
          </button>
        ))}
      </div>
      {tab === 'report' && <ReportTab s={s} />}
      {tab === 'content' && <ContentTab s={s} />}
      {tab === 'notes' && <NotesTimeline s={s} />}
      {tab === 'plan' && <PlanTab s={s} />}
      {tab === 'shop' && <ShopTab s={s} />}
      {tab === 'approve' && <ApproveTab s={s} />}
      {tab === 'family' && <FamilyTab s={s} />}
    </div>
  )
}

type ContentView = { mode: 'overview' } | { mode: 'unit'; unitId: string }

function ContentTab({ s }: { s: AppState }) {
  const [view, setView] = useState<ContentView>({ mode: 'overview' })
  // 展开状态放在父级：从单元详情返回时，用户刚展开的那本教材仍然展开
  const [expanded, setExpanded] = useState<string[]>([])
  const toggleGroup = (key: string) => setExpanded((prev) =>
    prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
  )
  if (view.mode === 'unit') {
    return <UnitDetail key={view.unitId} s={s} unitId={view.unitId} onBack={() => setView({ mode: 'overview' })} />
  }
  return (
    <UnitOverview
      s={s}
      expanded={expanded}
      onToggle={toggleGroup}
      onOpen={(id) => setView({ mode: 'unit', unitId: id })}
    />
  )
}

interface UnitCardData {
  id: string | null
  name: string
  grade: string
  term: string
  custom: boolean
  items: AppState['items']
  textbookId?: string
  /** 卡片上显示的短单元名（Unit 1 / Review …） */
  unitLabel?: string
}

function unitCardMeta(c: UnitCardData) {
  return {
    words: c.items.filter((i) => i.type === 'word').length,
    phrases: c.items.filter((i) => i.type === 'phrase').length,
    sentences: c.items.filter((i) => i.type === 'sentence').length,
    missIpa: c.items.filter((i) => i.type === 'word' && !i.ipa).length,
    missExample: c.items.filter((i) => !i.example).length,
  }
}

/** 教材总览：按教材登记表逐本分组，默认折叠，点击分组头展开该教材全部单元（空单元也列出） */
function UnitOverview({ s, onOpen, expanded, onToggle }: {
  s: AppState
  onOpen: (unitId: string) => void
  expanded: string[]
  onToggle: (key: string) => void
}) {
  const groups = TEXTBOOK_DEFS.map((def) => ({
    def,
    cards: def.units.map((unitLabel): UnitCardData => {
      const name = def.unitPrefix + unitLabel
      const u = s.units.find((x) => x.name === name)
      return {
        id: u?.id ?? null, name,
        grade: def.grade, term: def.term,
        custom: false, textbookId: def.id, unitLabel,
        items: u ? s.items.filter((i) => i.unitId === u.id) : [],
      }
    }),
  }))
  const customCards: UnitCardData[] = s.units
    .filter((u) => !unitTextbookId(u) && s.items.some((i) => i.unitId === u.id))
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    .map((u) => ({ id: u.id, name: u.name, grade: u.grade, term: u.term || '上册', custom: true, unitLabel: u.name, items: s.items.filter((i) => i.unitId === u.id) }))

  const open = (c: UnitCardData) => {
    if (c.id) {
      onOpen(c.id)
      return
    }
    const id = uid()
    update((d) => {
      if (!d.units.some((u) => u.name === c.name)) {
        const def = textbookById(c.textbookId)
        d.units.push({
          id, name: c.name, grade: c.grade, subject: 'english', order: d.units.length + 1,
          ...(def ? { textbook: def.shortName, textbookId: def.id, term: def.term } : {}),
        })
      }
    })
    onOpen(id)
  }

  const renderCard = (c: UnitCardData) => {
    const { words, phrases, sentences, missIpa, missExample } = unitCardMeta(c)
    const title = c.unitLabel ? unitTitleOf(textbookById(c.textbookId), c.unitLabel) : undefined
    const gaps = missIpa + missExample
    return (
      <button key={c.name} className="unit-card" onClick={() => open(c)}>
        <div className="row" style={{ justifyContent: 'space-between', margin: 0 }}>
          <b>{c.unitLabel || c.name}</b>
          <span className="muted">{c.items.length} 条</span>
        </div>
        {title && <div className="muted" style={{ fontSize: 13 }}>{title}</div>}
        {c.custom && <div className="muted" style={{ fontSize: 13 }}>自定义单元</div>}
        {c.items.length > 0 ? (
          <>
            <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              单词 {words} · 词组 {phrases} · 例句 {sentences}
            </div>
            <div style={{ fontSize: 12, marginTop: 2, color: gaps > 0 ? '#b45309' : 'var(--teal)' }}>
              {gaps > 0 ? `待补全：音标 ${missIpa} · 例句 ${missExample}` : '内容完整 ✓'}
            </div>
          </>
        ) : (
          <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>空单元 · 点击进入录入</div>
        )}
      </button>
    )
  }

  const renderGroup = (key: string, label: string, cards: UnitCardData[]) => {
    const isOpen = expanded.includes(key)
    const total = cards.reduce((n, c) => n + c.items.length, 0)
    const filled = cards.filter((c) => c.items.length > 0).length
    const gaps = cards.reduce((n, c) => {
      const m = unitCardMeta(c)
      return n + m.missIpa + m.missExample
    }, 0)
    return (
      <div key={key} className="tb-group">
        <button
          className="tb-group-head"
          aria-expanded={isOpen}
          aria-controls={`tb-units-${key}`}
          aria-label={`${label}，${cards.length} 个单元，${isOpen ? '已展开' : '已收起'}`}
          onClick={() => onToggle(key)}
        >
          <span className={`tb-caret${isOpen ? ' on' : ''}`}>▸</span>
          <span className="tb-group-title">
            <b>{label}</b>
            <span className="muted">
              {cards.length} 个单元 · {total} 条词条 · {filled}/{cards.length} 个单元有内容
              {total === 0 ? ' · 尚未录入' : gaps > 0 ? ` · 待补全 ${gaps}` : ' · 内容完整 ✓'}
            </span>
          </span>
          <span className="muted tb-group-hint">{isOpen ? '点击收起' : '点击展开'}</span>
        </button>
        {isOpen && <div className="unit-grid" id={`tb-units-${key}`}>{cards.map(renderCard)}</div>}
      </div>
    )
  }

  return (
    <div>
      <AiConfigPanel />
      <div className="card">
        <h2>教材总览</h2>
        <p className="muted">
          一本教材一组，默认收起；点击教材名称展开该教材的全部单元，再点一次收起。分组头能看到单元数、词条数与完整度；空单元也会列出，方便按课本顺序整册录入。
        </p>
        {groups.map((g) => {
          const suffix = g.def.gradeLabel !== undefined ? g.def.gradeLabel : `${g.def.grade}${g.def.term}`
          return renderGroup(g.def.id, suffix ? `${g.def.name} · ${suffix}` : g.def.name, g.cards)
        })}
        {customCards.length > 0 && renderGroup('custom', '自定义单元', customCards)}
      </div>
    </div>
  )
}

/** 单元详情：快速添加（AI 自动分类补全）+ CSV 导入（高级）+ 词条表，共享当前单元上下文 */
function UnitDetail({ s, unitId, onBack }: { s: AppState; unitId: string; onBack: () => void }) {
  const unit = s.units.find((u) => u.id === unitId)
  const [raw, setRaw] = useState('')
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [msg, setMsg] = useState('')
  const [csvOpen, setCsvOpen] = useState(false)
  const [csvText, setCsvText] = useState('')
  const [csvMsg, setCsvMsg] = useState('')
  const [csvReplace, setCsvReplace] = useState(false)
  const [addSource, setAddSource] = useState<'official' | 'parent'>('official')
  const [sourceFilter, setSourceFilter] = useState<'all' | 'official' | 'parent'>('all')
  const [manual, setManual] = useState({ en: '', zh: '', type: 'word' as ItemType, note: '' })
  const csvFileRef = useRef<HTMLInputElement>(null)

  if (!unit) {
    return (
      <div className="card">
        <p className="muted">单元不存在或已被删除。</p>
        <button className="ghost" onClick={onBack}>← 返回教材总览</button>
      </div>
    )
  }

  const unitItems = s.items.filter((i) => i.unitId === unitId)
  const shownItems = sourceFilter === 'all'
    ? unitItems
    : unitItems.filter((i) => (i.source ?? 'official') === sourceFilter)
  const key = unitKey(unit.name)
  const title = key ? unitTitleOf(textbookById(unitTextbookId(unit)), key) : undefined
  const unitDisplayName = title && key ? `${key} ${title}` : unit.name

  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:\d+[.、)]|[-*•])\s*/, '').trim())
    .filter(Boolean)

  const generate = async () => {
    setErr('')
    setMsg('')
    if (lines.length === 0) {
      setErr('先输入要录入的英文，一行一条')
      return
    }
    setBusy(true)
    try {
      const unique = Array.from(new Set(lines)).slice(0, 30)
      const result = await completeItems(unique.map((en) => ({ en })), { grade: unit.grade, unit: unit.name })
      setDrafts(result)
      if (lines.length > 30) setMsg('一次最多补全 30 条，本次处理了前 30 条')
    } catch (e: any) {
      setErr(e?.message || '补全失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const patchDraft = (i: number, patch: Partial<Draft>) =>
    setDrafts((list) => list.map((d, idx) => (idx === i ? { ...d, ...patch } : d)))

  const commit = () => {
    const usable = drafts.filter((d) => d.en.trim() && d.zh.trim())
    if (usable.length === 0) {
      setErr('没有可入库的内容（英文和中文释义至少要有一个）')
      return
    }
    update((d) => {
      for (const row of usable) {
        d.items.push({
          id: uid(),
          unitId,
          type: row.type,
          en: row.en.trim(),
          zh: row.zh.trim(),
          ipa: row.ipa.trim() || undefined,
          example: row.example.trim() || undefined,
          exampleZh: row.exampleZh.trim() || undefined,
          status: 'confirmed',
          // 家长补充与官方同名条目并列，绝不覆盖官方；整册覆盖也只清 official
          source: addSource,
          createdAt: Date.now(),
        })
      }
      // 重新入库：若该词曾被删除（在墓碑里），从墓碑摘除，避免被合并过滤挡住
      unTombstoneItems(d, usable.map((row) => ({ unitId, en: row.en.trim(), source: addSource })))
    })
    setMsg(`已入库 ${usable.length} 条到「${unit.name}」（${addSource === 'parent' ? '家长补充，整册覆盖会保留' : '官方内容'}）`)
    setDrafts([])
    setRaw('')
  }

  /** 单条手工添加：不调 LLM，离线也能补一个超纲词；来源沿用「入库为」的选择 */
  const addManual = () => {
    const en = manual.en.trim()
    const zh = manual.zh.trim()
    if (!en || !zh) { setMsg('英文和中文释义都要填才能添加。'); return }
    if (unitItems.some((i) => i.en.trim().toLowerCase() === en.toLowerCase() && (i.source ?? 'official') === addSource)) {
      setMsg(`「${en}」在这个单元已经有一条同来源词条了，没有重复添加。`)
      return
    }
    update((d) => {
      d.items.push({
        id: uid(), unitId, type: manual.type, en, zh,
        createdAt: Date.now(), status: 'confirmed', source: addSource,
        ...(addSource === 'parent' && manual.note.trim() ? { parentNote: manual.note.trim() } : {}),
      })
      unTombstoneItems(d, [{ unitId, en, source: addSource }])
    })
    setMsg(`已添加「${en}」（${addSource === 'parent' ? '家长补充' : '官方内容'}）`)
    setManual({ en: '', zh: '', type: 'word', note: '' })
  }

  /** 直接读原始 .csv 文件，绕过剪贴板/表格预览（半角双引号就是在复制时丢的） */
  const onCsvFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    const text = (await f.text()).replace(/^\uFEFF/, '')
    const { rows, errors, fatal } = parseCsv(text)
    setCsvText(text)
    setCsvMsg(fatal.length
      ? `「${f.name}」有 ${fatal.length} 行格式错乱，请检查文件来源。${fatal[0]}`
      : `已读取「${f.name}」：${rows.length} 条有效数据${errors.length ? `，${errors.length} 行有问题` : ''}。确认后点「导入」。`)
  }

  const doImport = () => {
    const { rows, errors, fatal } = parseCsv(csvText)
    if (fatal.length > 0) {
      setCsvMsg(`已阻止导入：${fatal.length} 行字段错位，继续导入会造出「半个单词」和缺例句的词条。${fatal.slice(0, 2).join(' ')}${fatal.length > 2 ? ` ……另有 ${fatal.length - 2} 行` : ''}`)
      return
    }
    if (rows.length === 0) {
      setCsvMsg('没有解析到有效数据。' + errors.join('；'))
      return
    }
    // 覆盖范围由本次 CSV 的单元名推导：只清这些教材，绝不碰其它教材的词条
    const scopeIds = new Set<string>()
    for (const r of rows) {
      const def = findTextbookByUnitName(r.unit || unit.name)
      if (def) scopeIds.add(def.id)
    }
    if (scopeIds.size === 0) {
      const fallback = unitTextbookId(unit)
      if (fallback) scopeIds.add(fallback)
    }
    if (csvReplace) {
      if (scopeIds.size === 0) {
        setCsvMsg('整册覆盖已跳过：CSV 里的单元名不属于任何已登记教材，无法判断清理范围。请检查单元列，或用「选择 CSV 文件」重读原始文件。')
        return
      }
      const names = Array.from(scopeIds).map((id) => textbookById(id)?.name ?? id).join('、')
      if (!window.confirm(`整册覆盖：只清【${names}】这些教材的官方词条及对应学习进度，再导入当前 CSV。其他教材、自定义单元和家长补充内容会保留。建议先在「家庭设置」导出备份。确定继续吗？`)) return
    }
    const unitMap = new Map(s.units.map((u) => [u.name, u.id]))
    let added = 0
    let updated = 0
    let deduped = 0
    let removed = 0
    update((d) => {
      const created: any[] = []
      if (csvReplace) {
        // 按教材范围清理：保留其它教材、自定义单元，以及 source=parent 的家长补充词条
        const unitIds = new Set(d.units.filter((u) => scopeIds.has(unitTextbookId(u) ?? '')).map((u) => u.id))
        const itemIds = new Set(d.items.filter((i) => unitIds.has(i.unitId) && i.source !== 'parent').map((i) => i.id))
        removed = itemIds.size
        d.items = d.items.filter((i) => !itemIds.has(i.id))
        d.progress = d.progress.filter((p) => !itemIds.has(p.itemId))
      }
      for (const r of rows) {
        // 单元列留空 → 归入当前单元；写了单元名 → 归入/自动创建那个单元
        const targetName = r.unit || unit.name
        let id = unitMap.get(targetName)
        if (!id) {
          id = uid()
          // 按登记表识别教材：命中就补全 textbookId/grade/term，否则保持自定义单元
          const def = findTextbookByUnitName(targetName)
          d.units.push({
            id, name: targetName,
            grade: def?.grade ?? unit.grade,
            subject: 'english', order: d.units.length + 1,
            ...(def ? { textbook: def.shortName, textbookId: def.id, term: def.term } : {}),
          })
          unitMap.set(targetName, id)
        }
        // 同单元内同名词条：更新第一条（支持补音标/例句），其余视为重复清理
        const key = r.en.trim().toLowerCase()
        const same = d.items.filter((i) => i.unitId === id && i.en.trim().toLowerCase() === key && i.source !== 'parent')
        if (same.length > 0) {
          const keep = same[0]
          keep.zh = r.zh || keep.zh
          if (r.ipa) keep.ipa = r.ipa
          if (r.example) keep.example = r.example
          if (r.exampleZh) keep.exampleZh = r.exampleZh
          keep.status = 'confirmed'
          updated++
          for (const dup of same.slice(1)) {
            d.items = d.items.filter((i) => i.id !== dup.id)
            d.progress = d.progress.filter((p) => p.itemId !== dup.id)
            deduped++
          }
        } else {
          const newItem = {
            id: uid(), unitId: id, type: r.type, en: r.en, zh: r.zh,
            ipa: r.ipa, example: r.example, exampleZh: r.exampleZh,
            createdAt: Date.now(), status: 'confirmed' as const, source: 'official' as const,
          }
          d.items.push(newItem)
          created.push(newItem)
          added++
        }
      }
      // 整册覆盖 / 重新导入：被清理的官方词条随本次导入重新进入，从墓碑摘除，否则会被合并过滤挡回
      unTombstoneItems(d, created.map((it) => ({ unitId: it.unitId, en: it.en, source: it.source })))
    })
    setCsvMsg(`导入完成：${csvReplace ? `覆盖清理 ${removed} 条 · ` : ''}新增 ${added} · 更新 ${updated}${deduped ? ` · 清理重复 ${deduped}` : ''}。${errors.length ? '问题行：' + errors.join('；') : ''}`)
    setCsvText('')
    setCsvReplace(false)
  }

  /** 清空本单元全部词条（连同学习进度），用于删除测试数据或整组换词 */
  const clearUnit = () => {
    const n = unitItems.length
    if (n === 0) { setCsvMsg('这个单元没有词条。'); return }
    if (!window.confirm(`确定清空「${unit.name}」的 ${n} 条词条？包含家长补充内容，学习进度也会一并删除，不可撤销。建议先在「家庭设置」导出备份。（只想重导教材请用「整册覆盖」，它会自动保留家长补充。）`)) return
    update((d) => deleteItems(d, unitItems.map((i) => i.id)))
    setCsvMsg(`已清空「${unit.name}」的 ${n} 条词条。`)
  }

  return (
    <div>
      <div className="row" style={{ margin: 0 }}>
        <button className="ghost" onClick={onBack}>← 返回教材总览</button>
      </div>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row" style={{ margin: 0 }}>
            <h2 style={{ margin: 0 }}>{unitDisplayName}</h2>
            {!unitTextbookId(unit) && <span className="chip muted">自定义</span>}
          </div>
          <span className="muted">共 {unitItems.length} 条</span>
        </div>

        <p className="muted" style={{ marginTop: 14 }}>
          <b>快速添加</b>：粘贴英文内容（一行一条，单词 / 词组 / 句子混着来都行），点「补全并核对」自动分类并生成中文释义、音标和例句，核对后入库到本单元。
        </p>
        <div className="row" style={{ marginTop: 10, gap: 8 }}>
          <label style={{ margin: 0 }}>入库为</label>
          <select value={addSource} onChange={(e) => setAddSource(e.target.value as 'official' | 'parent')} style={{ width: 'auto' }} aria-label="内容来源">
            <option value="official">官方内容（教材 / 统一录入）</option>
            <option value="parent">家长补充（超纲词、自家例句）</option>
          </select>
          <span className="muted">家长补充与官方同名条目并列，整册覆盖不会清掉它</span>
        </div>
        <div className="card note-sub" style={{ marginTop: 10, padding: 12 }}>
          <b style={{ fontSize: 14 }}>单条手动添加（不用智能补全，离线可用）</b>
          <div className="grid4" style={{ marginTop: 8 }}>
            <input value={manual.en} onChange={(e) => setManual({ ...manual, en: e.target.value })} placeholder="英文" aria-label="手动添加英文" />
            <input value={manual.zh} onChange={(e) => setManual({ ...manual, zh: e.target.value })} placeholder="中文释义" aria-label="手动添加中文" />
            <select value={manual.type} onChange={(e) => setManual({ ...manual, type: e.target.value as ItemType })} aria-label="手动添加类型">
              <option value="word">单词</option>
              <option value="phrase">词组</option>
              <option value="sentence">例句</option>
            </select>
            <button className="primary" onClick={addManual}>直接添加</button>
          </div>
          {addSource === 'parent' && (
            <input
              value={manual.note}
              onChange={(e) => setManual({ ...manual, note: e.target.value })}
              placeholder="为什么补这个词？（选填，例如：课文里出现的超纲词）"
              aria-label="家长补充备注"
              style={{ marginTop: 8, fontSize: 13 }}
            />
          )}
        </div>
        <textarea
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          placeholder={'water\nlook after\nHow was your weekend?'}
          style={{ marginTop: 10 }}
        />
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" disabled={busy} onClick={generate}>
            {busy ? '补全中…' : '✨ 补全并核对'}
          </button>
          <span className="muted">共 {lines.length} 行</span>
          {busy && <span className="muted">正在调用模型，约 5-15 秒</span>}
        </div>
        {err && <p style={{ color: 'var(--red)', marginTop: 8 }}>{err}</p>}
        {msg && <p className="muted" style={{ marginTop: 8 }}>{msg}</p>}
      </div>

      {drafts.length > 0 && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>补全结果 · 请核对（{drafts.length}）</h2>
            <div className="row">
              <button className="ghost" onClick={() => setDrafts([])}>全部丢弃</button>
              <button className="primary" onClick={commit}>全部确认入库</button>
            </div>
          </div>
          <p className="muted">可直接修改任何字段；类型由模型按内容自动判断，可以逐条改。</p>
          {drafts.map((d, i) => (
            <div key={i} className="card" style={{ marginTop: 10, background: 'var(--purple-lt)', borderColor: '#d9d6f5' }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <b style={{ fontSize: 16 }}>{d.en}</b>
                <div className="row">
                  <select value={d.type} style={{ width: 'auto' }} onChange={(e) => patchDraft(i, { type: e.target.value as ItemType })}>
                    <option value="word">单词</option>
                    <option value="phrase">词组</option>
                    <option value="sentence">例句</option>
                  </select>
                  <button className="ghost warn" onClick={() => setDrafts((l) => l.filter((_, x) => x !== i))}>删除</button>
                </div>
              </div>
              <div className="grid2">
                <div>
                  <label>中文释义</label>
                  <input value={d.zh} onChange={(e) => patchDraft(i, { zh: e.target.value })} />
                </div>
                <div>
                  <label>音标</label>
                  <input value={d.ipa} onChange={(e) => patchDraft(i, { ipa: e.target.value })} />
                </div>
              </div>
              <div className="grid2">
                <div>
                  <label>延伸例句</label>
                  <input value={d.example} onChange={(e) => patchDraft(i, { example: e.target.value })} />
                </div>
                <div>
                  <label>例句翻译</label>
                  <input value={d.exampleZh} onChange={(e) => patchDraft(i, { exampleZh: e.target.value })} />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>词条列表</h2>
          <button className="ghost" onClick={() => { setCsvOpen(!csvOpen); setCsvMsg('') }}>CSV 批量导入</button>
        </div>
        {csvOpen && (
          <div style={{ margin: '10px 0' }}>
            <p className="muted">每行一条：<b>单元, 类型, 英文, 中文[, 音标, 例句, 例句翻译]</b>（类型：单词 / 词组 / 例句）。<b>单元列可留空</b>（留空归入当前单元）；单元不存在会自动创建；同单元内已有同名词条时会<b>更新</b>而不是重复添加。</p>
            <textarea value={csvText} onChange={(e) => setCsvText(e.target.value)} placeholder={'推荐点「选择 CSV 文件」直接读原始文件（不会丢引号）。\n若手动粘贴，请从 .csv 原文全选复制，不要经过 Excel、表格预览或聊天窗口转发。'} />
            <label className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, marginTop: 8 }}>
              <input type="checkbox" aria-label="整册覆盖导入" checked={csvReplace} onChange={(e) => setCsvReplace(e.target.checked)} style={{ width: 'auto', margin: 0, padding: 0 }} />
              整册覆盖：只清本次 CSV 所属教材的官方词条再导入（其它教材与家长补充会保留）
            </label>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="primary" onClick={doImport}>导入</button>
              <button className="ghost" onClick={() => csvFileRef.current?.click()}>选择 CSV 文件</button>
              <button className="ghost" onClick={() => setCsvText(SAMPLE_CSV)}>填入示例</button>
              <input ref={csvFileRef} type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" style={{ display: 'none' }} onChange={onCsvFile} />
            </div>
          </div>
        )}
        {csvMsg && (
          <p className="muted" style={{ marginTop: 8, color: /导入完成|成功|已清空/.test(csvMsg) ? 'var(--teal)' : 'var(--red)' }}>{csvMsg}</p>
        )}
        <div className="row" style={{ margin: '10px 0', gap: 8 }}>
          <span className="muted">按来源筛选</span>
          <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value as typeof sourceFilter)} style={{ width: 'auto' }} aria-label="按来源筛选词条">
            <option value="all">全部（{unitItems.length}）</option>
            <option value="official">仅官方（{unitItems.filter((i) => (i.source ?? 'official') === 'official').length}）</option>
            <option value="parent">仅家长补充（{unitItems.filter((i) => i.source === 'parent').length}）</option>
          </select>
        </div>
        <TableWrap wide>
          <thead><tr><th>英文</th><th>音标</th><th>中文</th><th>例句 / 同类句型</th><th>来源</th><th></th></tr></thead>
          <tbody>
            {shownItems.slice().reverse().map((it) => (
              <tr key={it.id}>
                <td>
                  <b>{it.en}</b>
                  <div className="muted">{TYPE_LABEL[it.type]}</div>
                </td>
                <td className="muted">{it.ipa || '—'}</td>
                <td>{it.zh}</td>
                <td className="muted">{it.example || '—'}</td>
                <td>
                  <span className={`src-badge ${it.source === 'parent' ? 'parent' : 'official'}`}>
                    {it.source === 'parent' ? '家长补充' : '官方'}
                  </span>
                  {it.source === 'parent' && (
                    <input
                      className="note-inline"
                      value={it.parentNote ?? ''}
                      placeholder="补充备注（可留空）"
                      aria-label={`「${it.en}」的家长备注`}
                      onChange={(e) => {
                        const v = e.target.value
                        update((d) => {
                          const row = d.items.find((x) => x.id === it.id)
                          if (row) row.parentNote = v
                        })
                      }}
                    />
                  )}
                </td>
                <td>
                  <button
                    className="ghost warn"
                    onClick={() => { if (window.confirm(`删除「${it.en}」？`)) update((d) => deleteItems(d, [it.id])) }}
                  >
                    删除
                  </button>
                </td>
              </tr>
            ))}
            {shownItems.length === 0 && <tr><td colSpan={6} className="muted">这个筛选下没有词条。</td></tr>}
          </tbody>
        </TableWrap>
        {/* 低频危险操作放表格底部，避免误点 */}
        {unitItems.length > 0 && (
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10 }}>
            <button className="ghost warn" style={{ fontSize: 13, opacity: 0.85 }} onClick={clearUnit}>清空本单元（{unitItems.length}）</button>
          </div>
        )}
      </div>
    </div>
  )
}

function AiConfigPanel() {
  const [cfg, setCfg] = useState<AiConfig>(loadAiConfig())
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')

  const patch = (p: Partial<AiConfig>) => setCfg({ ...cfg, ...p })

  const save = () => {
    saveAiConfig(cfg)
    setErr('')
    setMsg('已保存到本机浏览器')
  }

  const test = async () => {
    setBusy(true)
    setErr('')
    setMsg('')
    try {
      const reply = await testAiConfig(cfg)
      setMsg('连接成功，模型返回：' + reply)
      saveAiConfig(cfg)
    } catch (e: any) {
      setErr(e?.message || '连接失败')
    } finally {
      setBusy(false)
    }
  }

  const label = cfg.mode === 'key'
    ? `自备 Key · ${cfg.model}`
    : '云端模型（免密钥，需发布后使用）'

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <h2 style={{ margin: 0 }}>补全引擎</h2>
          <span className="muted">{label}</span>
        </div>
        <button className="ghost" onClick={() => setOpen(!open)}>{open ? '收起' : '配置'}</button>
      </div>
      {open && (
        <div style={{ marginTop: 10 }}>
          <div className="row">
            <button className={cfg.mode === 'cloud' ? 'primary' : ''} onClick={() => patch({ mode: 'cloud' })}>
              云端模型（免密钥）
            </button>
            <button className={cfg.mode === 'key' ? 'primary' : ''} onClick={() => patch({ mode: 'key' })}>
              自备 API Key（本地直连）
            </button>
          </div>
          {cfg.mode === 'key' && (
            <>
              <div className="grid2">
                <div>
                  <label>接口地址（OpenAI 兼容）</label>
                  <input value={cfg.baseUrl} onChange={(e) => patch({ baseUrl: e.target.value })} placeholder="https://api.deepseek.com/v1" />
                </div>
                <div>
                  <label>模型名</label>
                  <input value={cfg.model} onChange={(e) => patch({ model: e.target.value })} placeholder="deepseek-chat" />
                </div>
              </div>
              <label>API Key（仅保存在本机浏览器，不会上传）</label>
              <input type="password" value={cfg.apiKey} onChange={(e) => patch({ apiKey: e.target.value })} placeholder="sk-..." />
            </>
          )}
          {cfg.mode === 'cloud' && (
            <p className="muted" style={{ marginTop: 8 }}>
              云端模型免密钥，但云服务对访问域名有校验，通常需要发布到正式域名后才能调用。本地使用请切到「自备 API Key」。
            </p>
          )}
          <div className="row" style={{ marginTop: 10 }}>
            <button className="primary" onClick={save}>保存</button>
            <button className="ghost" onClick={test} disabled={busy}>{busy ? '测试中…' : '测试连接'}</button>
          </div>
          {msg && <p className="muted" style={{ marginTop: 8 }}>{msg}</p>}
          {err && <p style={{ color: 'var(--red)', marginTop: 8 }}>{err}</p>}
        </div>
      )}
    </div>
  )
}

function ReportTab({ s }: { s: AppState }) {
  const [textbookId, setTextbookId] = useState('')
  const tid = textbookId || undefined
  if (s.kids.length === 0) return <div className="card empty">先在「家庭设置」里添加孩子。</div>
  return (
    <div>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>📊 学习报告</h2>
          <label className="row" style={{ margin: 0, gap: 8 }}>
            <span className="muted">统计教材</span>
            <select
              value={textbookId}
              aria-label="选择报告教材"
              style={{ width: 'auto' }}
              onChange={(e) => setTextbookId(e.target.value)}
            >
              <option value="">全部教材（历史口径）</option>
              {TEXTBOOK_DEFS.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        </div>
        <p className="muted">
          看三个数就够了：<b>还在坚持吗</b>（连续打卡）、<b>记住了吗</b>（听写正确率）、<b>该复习的积压了吗</b>（待复习词数）。
          按教材查看时只统计该教材的词条与听写记录，会与历史汇总口径不同；连续打卡是全局的，不随教材拆分。
        </p>
      </div>

      {!tid && (
        <div className="card">
          <h2>按教材拆开看</h2>
          <TableWrap>
            <thead><tr><th>孩子</th><th>教材</th><th>已学 / 总词条</th><th>待复习</th><th>听写正确率</th></tr></thead>
            <tbody>
              {s.kids.flatMap((k) => TEXTBOOK_DEFS.map((t) => {
                const r = reportFor(s, k.id, t.id)
                return (
                  <tr key={k.id + t.id}>
                    <td>{k.avatar} {k.name}</td>
                    <td>{t.name}</td>
                    <td>{r.learned}/{r.totalItems}</td>
                    <td>{r.due}</td>
                    <td>{r.accuracy === null ? '—' : `${r.accuracy}%`}</td>
                  </tr>
                )
              }))}
            </tbody>
          </TableWrap>
          <p className="muted">未登记教材的自定义单元归入默认教材；用上方下拉可切到单本教材看完整报告。</p>
        </div>
      )}

      <div className="report-grid">
        {s.kids.map((k) => <KidReport key={k.id} s={s} kid={k} textbookId={tid} />)}
      </div>
      <WeeklyPage s={s} textbookId={tid} />
    </div>
  )
}

function KidReport({ s, kid, textbookId }: { s: AppState; kid: Kid; textbookId?: string }) {
  const [challengeItem, setChallengeItem] = useState('')
  const [challengeScore, setChallengeScore] = useState(80)
  const r = reportFor(s, kid.id, textbookId)
  const p = planOf(s, kid.id)
  const backlog = r.due > Math.max(20, p.reviewWords * 2)
  const masteredPct = r.totalItems ? Math.round((r.mastered / r.totalItems) * 100) : 0
  const learningPct = r.totalItems ? Math.round((r.learning / r.totalItems) * 100) : 0
  const untouchedPct = Math.max(0, 100 - masteredPct - learningPct)

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>{kid.avatar} {kid.name}</h2>
        <div className="row" style={{ margin: 0, gap: 8, flexWrap: 'wrap' }}>
          <span className="chip coral">🔥 连续 {r.streak} 天</span>
          <span className="chip" title="任务获得，不含单元挑战 / 家长手动奖励">今日 +{r.creditsToday} · 近7天 +{r.credits7} 分</span>
        </div>
      </div>

      <div className="kpi">
        <div className="kpi-cell">
          <div className="num">{r.learned}<span className="sub">/{r.totalItems}</span></div>
          <div className="muted">已学词条</div>
        </div>
        <div className={'kpi-cell' + (backlog ? ' warn' : '')}>
          <div className="num">{r.due}</div>
          <div className="muted">待复习</div>
        </div>
        <div className="kpi-cell">
          <div className="num">{r.accuracy === null ? '—' : `${r.accuracy}%`}</div>
          <div className="muted">听写正确率</div>
        </div>
        <div className="kpi-cell">
          <div className="num">{r.learned7}</div>
          <div className="muted">近 7 天练过</div>
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <div className="muted" style={{ marginBottom: 6 }}>近 7 天听写正确率（✅ = 当天任务全部完成）</div>
        <div className="bars">
          {r.days7.map((d) => (
            <div key={d.date} className="bar-col">
              <div className="bar-val">{d.accuracy === null ? '' : d.accuracy}</div>
              <div className="bar-track">
                {d.accuracy !== null && (
                  <div
                    className={'bar-fill' + (d.accuracy >= 80 ? ' good' : d.accuracy >= 60 ? '' : ' low')}
                    style={{ height: `${Math.max(6, d.accuracy)}%` }}
                  />
                )}
              </div>
              <div className="bar-x">{d.date.slice(5)}</div>
              <div className="bar-ok">{d.done ? '✅' : ''}</div>
            </div>
          ))}
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <div className="muted" style={{ marginBottom: 6 }}>词库掌握情况（共 {r.totalItems} 条）</div>
        <div className="stack">
          <div style={{ width: `${masteredPct}%`, background: 'var(--teal)' }} />
          <div style={{ width: `${learningPct}%`, background: 'var(--purple)' }} />
          <div style={{ width: `${untouchedPct}%`, background: 'var(--line)' }} />
        </div>
        <div className="legend">
          <span><i style={{ background: 'var(--teal)' }} />已掌握 {r.mastered}</span>
          <span><i style={{ background: 'var(--purple)' }} />学习中 {r.learning}</span>
          <span><i style={{ background: 'var(--line)' }} />未学 {r.totalItems - r.learned}</span>
        </div>
      </div>

      {r.weakTop.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <div className="muted" style={{ marginBottom: 6 }}>最需要补的词</div>
          <TableWrap>
            <thead><tr><th>词条</th><th>中文</th><th>错次</th><th>遗忘</th></tr></thead>
            <tbody>
              {r.weakTop.map((w) => (
                <tr key={w.item.id}>
                  <td><b>{w.item.en}</b></td>
                  <td className="muted">{w.item.zh}</td>
                  <td>{w.wrong}</td>
                  <td>{w.lapses}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </div>
      )}

      {backlog && (
        <div className="advice">
          待复习 {r.due} 个，已超过每日复习量（{p.reviewWords}）的两倍。建议把「复习词数」调高，或这几天减少新词，先把旧词消化掉。
        </div>
      )}
      {r.accuracy !== null && r.accuracy < 60 && r.dictationTotal >= 5 && (
        <div className="advice">
          听写正确率 {r.accuracy}% 偏低。常见原因是听写的词还没学熟，建议把听写词数降到 3~5 个，只考当天新词。
        </div>
      )}
      {r.learned === 0 && <div className="advice">还没有学习记录。孩子登录后完成第一次翻卡，这里就会有数据。</div>}
      {(() => {
        const extra = badgesOf(s, kid.id).filter((b) => b.kind !== 'fact')
        if (extra.length === 0) return null
        return (
          <div style={{ marginTop: 12, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            <b>习惯 / 挑战徽章</b>
            <p className="muted" style={{ fontSize: 12, margin: '4px 0 8px' }}>习惯徽章由孩子申请、家长确认；挑战徽章达成即亮，家长可重置再来一轮。</p>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {extra.map((b) => (
                <span key={b.id} className="chip" title={b.desc}>
                  {b.icon} {b.title}
                  {b.kind === 'habit' && b.status === 'pending' && (
                    <button className="good" aria-label={`确认徽章 ${b.id}`} style={{ marginLeft: 6 }} onClick={() => update((d) => confirmBadge(d, kid.id, b.id))}>确认</button>
                  )}
                  {b.kind === 'challenge' && b.status === 'earned' && (
                    <button className="ghost" aria-label={`重置徽章 ${b.id}`} style={{ marginLeft: 6 }} onClick={() => {
                      if (window.confirm(`重置「${b.title}」？孩子要重新达成才会再亮。`)) update((d) => resetBadge(d, kid.id, b.id))
                    }}>重置</button>
                  )}
                </span>
              ))}
            </div>
          </div>
        )
      })()}
      {(() => {
        const options = s.items.filter((i) => s.progress.some((p) => p.kidId === kid.id && p.itemId === i.id)).slice(0, 100)
        if (options.length === 0) return null
        return (
          <div style={{ marginTop: 12, borderTop: '1px solid var(--line)', paddingTop: 10 }}>
            <b>亲子同词挑战</b>
            <p className="muted" style={{ fontSize: 12, margin: '4px 0 8px' }}>
              家长和孩子线下各读同一个词，家长在这里登记自己的分数（0–100）。只做两人对比，不进家庭榜、不发学分。
            </p>
            <div className="grid4">
              <div>
                <label>选一个学过的词</label>
                <select aria-label="亲子挑战词条" value={challengeItem} onChange={(e) => setChallengeItem(e.target.value)}>
                  <option value="">请选择</option>
                  {options.map((i) => <option key={i.id} value={i.id}>{i.en}</option>)}
                </select>
              </div>
              <div>
                <label>家长分数</label>
                <input aria-label="亲子挑战分数" type="number" min={0} max={100} value={challengeScore} onChange={(e) => setChallengeScore(Number(e.target.value))} />
              </div>
              <div style={{ alignSelf: 'end' }}>
                <button className="primary" style={{ width: '100%' }} onClick={() => {
                  const item = options.find((i) => i.id === challengeItem)
                  if (!item) { window.alert('请先选一个词。'); return }
                  if (!Number.isFinite(challengeScore) || challengeScore < 0 || challengeScore > 100) { window.alert('分数填 0–100。'); return }
                  update((d) => addParentFollow(d, kid.id, item.id, item.en, challengeScore))
                }}>登记分数</button>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}

function PlanTab({ s }: { s: AppState }) {
  return (
    <div>
      {s.kids.map((k) => (
        <KidPlan key={k.id} s={s} kid={k} />
      ))}
      {s.kids.length === 0 && <div className="card empty">先在「家庭设置」里添加孩子。</div>}
    </div>
  )
}

const STAGE_LABEL: Record<string, string> = {
  preschool: '幼儿园大班', 'primary-low': '小学低年级', 'primary-high': '小学高年级', exam: '雅思 / 备考', legacy: '未指定教材（旧口径）',
}

function KidPlan({ s, kid }: { s: AppState; kid: Kid }) {
  const p = planOf(s, kid.id)
  const target = dailyTargetOf(s, kid.id)
  const stage = stageOfKid(s, kid.id)
  const set = (field: keyof typeof p, v: number) =>
    update((d) => {
      let plan = d.plans.find((x) => x.kidId === kid.id)
      if (!plan) {
        plan = { kidId: kid.id, ...DEFAULT_PLAN }
        d.plans.push(plan)
      }
      ;(plan as unknown as Record<string, number>)[field] = Math.max(0, Math.round(v) || 0)
      // 词量一旦手工改动就锁定为家长覆盖；播放参数不算词量覆盖
      if (field === 'newWords' || field === 'reviewWords' || field === 'dictationWords' || field === 'followCount') plan.manual = true
    })
  return (
    <div className="card">
      <h2>{kid.avatar} {kid.name} · 每日学习量</h2>
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
        <span className="chip">学段：{STAGE_LABEL[stage]}</span>
        <span className={target.source === 'parent' ? 'chip coral' : 'chip'}>
          当前每天目标：新 {target.newWords} / 复习 {target.reviewWords} / 跟读 {target.followCount} / 听写 {target.dictationWords}
          （{target.source === 'parent' ? '家长设定' : '按学段自动'}）
        </span>
        {target.source === 'parent' && (
          <button className="ghost" onClick={() => update((d) => {
            let plan = d.plans.find((x) => x.kidId === kid.id)
            if (!plan) { plan = { kidId: kid.id, ...DEFAULT_PLAN }; d.plans.push(plan) }
            plan.manual = false
          })}>恢复学段默认</button>
        )}
      </div>
      <div className="grid4">
        <NumField label="新词数（翻卡）" value={p.newWords} onChange={(v) => set('newWords', v)} />
        <NumField label="复习词数" value={p.reviewWords} onChange={(v) => set('reviewWords', v)} />
        <NumField label="跟读个数" value={p.followCount} onChange={(v) => set('followCount', v)} />
        <NumField label="听写词数" value={p.dictationWords} onChange={(v) => set('dictationWords', v)} />
      </div>
      <div className="grid4" style={{ marginTop: 4 }}>
        <NumField label="听写每词读几遍" value={p.dictationRepeats} onChange={(v) => set('dictationRepeats', v)} />
        <NumField label="读两遍的间隔（秒）" value={p.playIntervalSec} onChange={(v) => set('playIntervalSec', v)} />
        <NumField label="对话分钟（未开放）" value={p.dialogMinutes} onChange={(v) => set('dialogMinutes', v)} disabled />
      </div>
      <p className="muted" style={{ marginTop: 8 }}>
        任意一项设为 0 表示当天不安排该任务。未手工改过词量时按学段默认表（{STAGE_LABEL[stage]}：新 {STAGE_TARGETS[stage].newWords} / 复习 {STAGE_TARGETS[stage].reviewWords} / 跟读 {STAGE_TARGETS[stage].followCount} / 听写 {STAGE_TARGETS[stage].dictationWords}）执行；改任意一项即锁定为家长设定，可点「恢复学段默认」撤回。到期词积压时复习量会自动加少量缓冲分几天消化，不会把当天到期数一口气全塞给孩子。听写和跟读都从已学词里挑，跟读优先词组和例句。
      </p>
    </div>
  )
}

function NumField({ label, value, onChange, disabled }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <div>
      <label>{label}</label>
      <input aria-label={label} type="number" min={0} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  )
}

function ShopTab({ s }: { s: AppState }) {
  const [name, setName] = useState('')
  const [cost, setCost] = useState(20)
  const [tier, setTier] = useState<Tier>('instant')
  const [validDays, setValidDays] = useState(7)
  // C3：货架建议价按哪个孩子的周均收入估算（默认老大）
  const [priceKid, setPriceKid] = useState('')
  const suggestFor = priceKid || s.kids[0]?.id || ''
  const suggest = suggestFor ? priceSuggestion(s, suggestFor, tier) : null
  // 批次1：家长手动奖励 / 扣分（选孩子、分值、必填理由、二次确认）
  const [rewardKid, setRewardKid] = useState('')
  const [rewardDelta, setRewardDelta] = useState(5)
  const [rewardReason, setRewardReason] = useState('')
  const [rewardMsg, setRewardMsg] = useState('')
  // C2：请假标记（当天不打断连续打卡、不惩罚）
  const [offKid, setOffKid] = useState('')
  const [offDate, setOffDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [offMsg, setOffMsg] = useState('')
  const giveReward = () => {
    if (!rewardKid) { setRewardMsg('请选择孩子。'); return }
    const reason = rewardReason.trim()
    if (!reason) { setRewardMsg('请填写理由，孩子会在流水里看到。'); return }
    // C2：心意指分固定面值 +1/+3/+5/+10/−5，单周正向累计上限 +30（方案 §2.4）
    const err = heartGrantError(s, rewardKid, rewardDelta)
    if (err) { setRewardMsg(err); return }
    const kid = s.kids.find((k) => k.id === rewardKid)
    if (!kid || !window.confirm(`给 ${kid.name} ${rewardDelta > 0 ? '+' : ''}${rewardDelta} 心意分？理由：${reason}`)) return
    // C1：家长手动奖励归心意分 💛（仍可消费，余额口径不变；与孩子自己挣的成就币分账）
    update((d) => addCredits(d, rewardKid, rewardDelta, `家长奖励：${reason}`, false, 'heart'))
    setRewardMsg(`已${rewardDelta > 0 ? '奖励' : '扣除'} ${kid.name} ${Math.abs(rewardDelta)} 心意分。`)
    setRewardReason('')
  }
  return (
    <div>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>📊 三本账仪表盘</h2>
          <span className="chip">防通胀：看占比，不只看余额</span>
        </div>
        <p className="muted">
          ⭐ 能力星是「学会了」的证据、不可消费；🪙 成就币来自每日任务；💛 心意分由家长手动给。
          心意分占可消费来源超过 50% 时会预警——孩子可能不是在学，是在求分。
        </p>
        <div className="dash-grid">
          {s.kids.map((k) => {
            const bk = creditBreakdown(s, k.id)
            const wk = weekLedger(s, k.id)
            const share = Math.round(heartShare(s, k.id) * 100)
            return (
              <div className="dash-card" key={k.id}>
                <h3>{k.avatar} {k.name}</h3>
                <div className="dash-line"><span>⭐ 能力星（不可花）</span><b>{bk.ability}</b></div>
                <div className="dash-line"><span>🪙 成就币</span><b>{bk.coin}</b></div>
                <div className="dash-line"><span>💛 心意分</span><b>{bk.heart}</b></div>
                <div className="dash-line"><span>本周获得 / 消费</span><b>+{wk.earnedTotal} / {wk.spentTotal}</b></div>
                <div className="dash-line"><span>心意分占比</span><b>{share}%</b></div>
                {share > 50 && (
                  <div className="dash-warn">
                    ⚠️ 心意分占比超过 50%。先停几天手动加分，看看学习本身能不能撑住动力。
                  </div>
                )}
              </div>
            )
          })}
          {s.kids.length === 0 && <div className="empty">还没有孩子。</div>}
        </div>
      </div>
      <div className="card">
        <h2>学分规则</h2>
        <div className="grid4">
          <NumField label="完成单项任务" value={s.settings.taskCredit} onChange={(v) => update((d) => { d.settings.taskCredit = v })} />
          <NumField label="完成全部任务" value={s.settings.baseCredit} onChange={(v) => update((d) => { d.settings.baseCredit = v })} />
          <NumField label={`连续 ${streakDaysOf(s)} 天奖励`} value={s.settings.streakBonus} onChange={(v) => update((d) => { d.settings.streakBonus = v })} />
          <NumField label="听写全对奖励" value={s.settings.dictationBonus} onChange={(v) => update((d) => { d.settings.dictationBonus = v })} />
          <NumField label="打卡奖励周期（天）" value={streakDaysOf(s)} onChange={(v) => update((d) => { d.settings.streakDays = v > 0 ? v : 7 })} />
          <NumField label="每个单元挑战学分" value={sprintUnitCreditOf(s)} onChange={(v) => update((d) => { d.settings.sprintUnitCredit = v > 0 ? v : 10 })} />
        </div>
        <p className="muted" style={{ marginTop: 8 }}>
          周期 / 单元学分留空或填 0 会按默认 7 天 / 10 分处理。修改只影响以后发放的学分，不追溯重算历史流水。
        </p>
        <div style={{ marginTop: 12, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <b>请假 / 冻结连续打卡</b>
          <p className="muted" style={{ fontSize: 12, margin: '4px 0 8px' }}>
            生病、考试、出游标记请假：当天不打断连续打卡，也不倒扣（Duolingo streak freeze 的家庭版）。
          </p>
          <div className="grid4">
            <div>
              <label>孩子</label>
              <select aria-label="请假孩子" value={offKid} onChange={(e) => setOffKid(e.target.value)}>
                <option value="">请选择</option>
                {s.kids.map((k) => <option key={k.id} value={k.id}>{k.avatar} {k.name}</option>)}
              </select>
            </div>
            <div><label>日期</label><input aria-label="请假日期" type="date" value={offDate} onChange={(e) => setOffDate(e.target.value)} /></div>
            <div style={{ alignSelf: 'end' }}>
              <button
                style={{ width: '100%' }}
                disabled={!offKid || !offDate}
                onClick={() => {
                  if (!offKid || !offDate) return
                  const on = !isDayOff(s, offKid, offDate)
                  update((d) => setDayOff(d, offKid, offDate, on))
                  setOffMsg(on ? `已标记 ${offDate} 请假，连续打卡不会断。` : `已取消 ${offDate} 请假。`)
                }}
              >
                {offKid && isDayOff(s, offKid, offDate) ? '取消请假' : '标记请假'}
              </button>
            </div>
          </div>
          {offMsg && <p className="muted" style={{ marginTop: 8 }}>{offMsg}</p>}
          {(s.daysOff ?? []).length > 0 && (
            <div className="row" style={{ marginTop: 8, gap: 6, flexWrap: 'wrap' }}>
              {(s.daysOff ?? []).map((key) => {
                const [kidId, date] = key.split('|')
                const kid = s.kids.find((k) => k.id === kidId)
                return (
                  <button key={key} className="ghost" title="点击取消请假" onClick={() => {
                    update((d) => setDayOff(d, kidId, date, false))
                    setOffMsg(`已取消 ${kid?.name ?? ''} ${date} 请假。`)
                  }}>
                    {kid?.name ?? kidId} · {date} ×
                  </button>
                )
              })}
            </div>
          )}
        </div>
        <div style={{ marginTop: 12, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <b>本周全家共同目标</b>
          <p className="muted" style={{ fontSize: 12, margin: '4px 0 8px' }}>
            全家共享一份目标，不做孩子排名；达成后由家长兑现约定，不从商城扣分。孩子端「成长」页只读看进度。
          </p>
          <div className="grid4">
            <div>
              <label>目标类型</label>
              <select aria-label="共同目标类型" value={s.settings.familyGoal?.kind ?? 'days'} onChange={(e) => update((d) => {
                const cur = d.settings.familyGoal
                d.settings.familyGoal = { kind: e.target.value as FamilyGoal['kind'], target: cur?.target ?? 5, reward: cur?.reward ?? '' }
              })}>
                {(Object.keys(GOAL_KIND_LABEL) as FamilyGoal['kind'][]).map((k) => (
                  <option key={k} value={k}>{GOAL_KIND_LABEL[k]}</option>
                ))}
              </select>
            </div>
            <div>
              <label>目标数值</label>
              <input aria-label="共同目标数值" type="number" min={1} value={s.settings.familyGoal?.target ?? 5}
                onChange={(e) => update((d) => {
                  const cur = d.settings.familyGoal ?? { kind: 'days' as FamilyGoal['kind'], target: 5, reward: '' }
                  d.settings.familyGoal = { ...cur, target: Math.max(1, Number(e.target.value) || 1) }
                })} />
            </div>
            <div>
              <label>达成后的约定</label>
              <input aria-label="共同目标奖励" value={s.settings.familyGoal?.reward ?? ''} placeholder="如：一起去动物园"
                onChange={(e) => update((d) => {
                  const cur = d.settings.familyGoal ?? { kind: 'days' as FamilyGoal['kind'], target: 5, reward: '' }
                  d.settings.familyGoal = { ...cur, reward: e.target.value }
                })} />
            </div>
            <div style={{ alignSelf: 'end' }}>
              <button className="ghost" style={{ width: '100%' }} disabled={!s.settings.familyGoal}
                onClick={() => update((d) => { delete d.settings.familyGoal })}>清除目标</button>
            </div>
          </div>
        </div>
      </div>
      <div className="card">
        <h2>兑换商品</h2>
        <div className="shelf-hint" style={{ marginBottom: 10 }}>
          {suggest ? (
            <>
              建议价 <b>{suggest.mid} 分</b> · {suggest.hint}。
              {s.kids.length > 1 && (
                <> 按 <select aria-label="建议价参考孩子" value={suggestFor} onChange={(e) => setPriceKid(e.target.value)}>
                  {s.kids.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
                </select> 的周均收入估算。</>
              )}
            </>
          ) : '先添加一个孩子，才能按周产出反推建议价。'}
          <br />
          层级区间：即时 5–20 / 特权 40–100 / 大件 150–500。有效期填 0 = 永久；兑换批准后自动写到期日，到期在孩子端显示「已过期」。
        </div>
        <div className="grid4">
          <div><label>名称</label><input aria-label="商品名称" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><label>所需学分</label><input aria-label="商品所需学分" type="number" min={1} value={cost} onChange={(e) => setCost(Number(e.target.value))} /></div>
          <div>
            <label>层级</label>
            <select aria-label="商品层级" value={tier} onChange={(e) => setTier(e.target.value as Tier)}>
              <option value="instant">即时小确幸</option>
              <option value="privilege">特权体验</option>
              <option value="big">大件目标</option>
            </select>
          </div>
          <div style={{ alignSelf: 'end' }}>
            <button
              className="primary"
              style={{ width: '100%' }}
              onClick={() => {
                if (!name.trim()) return
                update((d) => d.products.push({ id: uid(), name: name.trim(), cost, tier, stock: 99, active: true, validDays }))
                setName('')
              }}
            >
              添加
            </button>
          </div>
        </div>
        <div className="grid4" style={{ marginTop: 4 }}>
          <div>
            <label>有效期（天，0=永久）</label>
            <input aria-label="商品有效期" type="number" min={0} value={validDays} onChange={(e) => setValidDays(Math.max(0, Number(e.target.value) || 0))} />
          </div>
        </div>
        <TableWrap wide style={{ marginTop: 12 }}>
          <thead><tr><th>商品</th><th>学分</th><th>层级</th><th>有效期</th><th>库存</th><th>状态</th><th></th></tr></thead>
          <tbody>
            {s.products.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{p.cost}</td>
                <td><span className={p.tier === 'big' ? 'chip coral' : 'chip'}>{TIER_LABEL[p.tier]}</span></td>
                <td>
                  <input
                    aria-label={`${p.name} 有效期`} type="number" min={0}
                    style={{ width: 70 }} value={p.validDays ?? 0}
                    onChange={(e) => update((d) => {
                      const x = d.products.find((y) => y.id === p.id)
                      if (x) x.validDays = Math.max(0, Number(e.target.value) || 0)
                    })}
                  />
                </td>
                <td>
                  <input
                    aria-label={`${p.name} 库存`} type="number" min={0}
                    style={{ width: 70 }} value={p.stock}
                    onChange={(e) => update((d) => {
                      const x = d.products.find((y) => y.id === p.id)
                      if (x) x.stock = Math.max(0, Number(e.target.value) || 0)
                    })}
                  />
                </td>
                <td>
                  <button onClick={() => update((d) => { const x = d.products.find((y) => y.id === p.id)!; x.active = !x.active })}>
                    {p.active ? '上架中' : '已下架'}
                  </button>
                </td>
                <td>
                  <button
                    className="ghost warn"
                    onClick={() => { if (window.confirm(`删除「${p.name}」？`)) update((d) => deleteProduct(d, p.id)) }}
                  >
                    删除
                  </button>
                </td>
              </tr>
            ))}
            {s.products.length === 0 && <tr><td colSpan={7} className="muted">还没有商品。</td></tr>}
          </tbody>
        </TableWrap>
      </div>
      <div className="card">
        <h2>积分流水（最近 20 条）</h2>
        <TableWrap wide>
          <thead><tr><th>孩子</th><th>变动</th><th>原因</th><th>时间</th></tr></thead>
          <tbody>
            {[...s.ledger].slice(-20).reverse().map((e) => {
              const kid = s.kids.find((k) => k.id === e.kidId)
              return (
                <tr key={e.id}>
                  <td>{kid ? kid.avatar + kid.name : '—'}</td>
                  <td style={{ color: e.delta > 0 ? 'var(--teal)' : 'var(--red)' }}>{e.delta > 0 ? '+' : ''}{e.delta}</td>
                  <td>{e.reason}{e.saved ? '（储蓄）' : ''}</td>
                  <td className="muted">{new Date(e.ts).toLocaleString('zh-CN')}</td>
                </tr>
              )
            })}
            {s.ledger.length === 0 && <tr><td colSpan={4} className="muted">暂无流水。</td></tr>}
          </tbody>
        </TableWrap>
      </div>
      <div className="card">
        <h2>手动奖励 / 扣分</h2>
        <div className="grid4">
          <div>
            <label>孩子</label>
            <select value={rewardKid} aria-label="奖励对象" onChange={(e) => setRewardKid(e.target.value)}>
              <option value="">请选择</option>
              {s.kids.map((k) => <option key={k.id} value={k.id}>{k.avatar} {k.name}</option>)}
            </select>
          </div>
          <div>
            <label>心意分面值</label>
            <select aria-label="奖励分值" value={rewardDelta} onChange={(e) => setRewardDelta(Number(e.target.value))}>
              {HEART_VALUES.map((v) => <option key={v} value={v}>{v > 0 ? `+${v}` : v}</option>)}
            </select>
          </div>
          <div><label>理由（必填）</label><input value={rewardReason} placeholder="如：主动帮忙做家务" onChange={(e) => setRewardReason(e.target.value)} /></div>
          <div style={{ alignSelf: 'end' }}><button className="primary" style={{ width: '100%' }} onClick={giveReward}>确认发放</button></div>
        </div>
        <p className="muted" style={{ marginTop: 8, fontSize: 12 }}>
          固定面值 +1 / +3 / +5 / +10 / −5；本周已发 +{rewardKid ? heartWeeklyUsed(s, rewardKid) : 0} / +{HEART_WEEKLY_CAP}，超额会拦下。
        </p>
        {rewardMsg && <p className="muted" style={{ marginTop: 8 }}>{rewardMsg}</p>}
        {(() => {
          const now = Date.now()
          const revocable = s.ledger.filter((e) =>
            kindOf(e) === 'heart' && e.delta > 0 && !e.reversalOf &&
            !s.ledger.some((x) => x.reversalOf === e.id) && now - e.ts <= HEART_REVERSE_WINDOW_MS)
          return revocable.length > 0 ? (
            <div style={{ marginTop: 10 }}>
              <div className="muted" style={{ fontSize: 12 }}>24 小时内可撤销（撤销本身留痕）：</div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                {revocable.slice(-8).reverse().map((e) => {
                  const k = s.kids.find((x) => x.id === e.kidId)
                  return (
                    <button key={e.id} className="ghost" aria-label={`撤销心意分 ${e.id}`} onClick={() => {
                      const err = heartReversalError(s, e.kidId, e.id)
                      if (err) { setRewardMsg(err); return }
                      if (!window.confirm(`撤销给 ${k?.name ?? ''} 的 +${e.delta} 心意分？`)) return
                      update((d) => { revokeHeart(d, e.kidId, e.id) })
                      setRewardMsg(`已撤销 ${k?.name ?? ''} 的 +${e.delta} 心意分（原记录保留）。`)
                    }}>
                      {k?.name ?? ''} +{e.delta} · 撤销 ×
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null
        })()}
      </div>
    </div>
  )
}

function ApproveTab({ s }: { s: AppState }) {
  const pending = s.redemptions.filter((r) => r.status === 'pending')
  const decided = s.redemptions.filter((r) => r.status !== 'pending').slice(-15).reverse()
  const decide = (id: string, ok: boolean) =>
    update((d) => {
      const r = d.redemptions.find((x) => x.id === id)!
      if (r.status !== 'pending') return
      r.decidedAt = Date.now()
      if (!ok) {
        r.status = 'rejected'
        return
      }
      // 审批时复核余额：走统一口径 availableOf（排除本笔自身），避免与 balanceOf 漂移
      const avail = availableOf(d, r.kidId, r.id)
      if (avail < r.cost) {
        r.status = 'rejected'
        r.note = '余额不足（可能已转入储蓄罐），已自动拒绝'
        return
      }
      r.status = 'approved'
      addCredits(d, r.kidId, -r.cost, `兑换：${r.productName}`)
      const p = d.products.find((x) => x.id === r.productId)
      if (p) {
        p.stock = Math.max(0, p.stock - 1)
        if (p.validDays && p.validDays > 0) r.expiresAt = r.decidedAt! + p.validDays * 86400000
      }
    })
  return (
    <div>
      <div className="card">
        <h2>待审批（{pending.length}）</h2>
        {pending.length === 0 && <div className="empty">暂无待审批的兑换申请。</div>}
        {pending.map((r) => {
          const kid = s.kids.find((k) => k.id === r.kidId)
          return (
            <div key={r.id} className="task-item">
              <div className="grow">
                <b>{kid?.avatar} {kid?.name}</b> 申请兑换 <b>{r.productName}</b>
                <div className="muted">{r.cost} 学分 · {new Date(r.ts).toLocaleString('zh-CN')}</div>
              </div>
              <button className="good" onClick={() => decide(r.id, true)}>批准并扣分</button>
              <button className="ghost warn" onClick={() => decide(r.id, false)}>拒绝</button>
            </div>
          )
        })}
      </div>
      <div className="card">
        <h2>最近处理</h2>
        <TableWrap>
          <thead><tr><th>孩子</th><th>商品</th><th>学分</th><th>结果</th></tr></thead>
          <tbody>
            {decided.map((r) => {
              const kid = s.kids.find((k) => k.id === r.kidId)
              return (
                <tr key={r.id}>
                  <td>{kid?.avatar} {kid?.name}</td>
                  <td>{r.productName}</td>
                  <td>-{r.cost}</td>
                  <td>
                    {r.status === 'approved' ? <span className={r.expiresAt && r.expiresAt < Date.now() ? 'chip amber' : 'chip teal'}>{r.expiresAt && r.expiresAt < Date.now() ? '已过期' : '已批准'}</span> : <span className="chip red">已拒绝</span>}
                    {r.expiresAt && <div className="muted" style={{ fontSize: 11 }}>{new Date(r.expiresAt).toLocaleDateString('zh-CN')} 到期</div>}
                  </td>
                </tr>
              )
            })}
            {decided.length === 0 && <tr><td colSpan={4} className="muted">暂无记录。</td></tr>}
          </tbody>
        </TableWrap>
      </div>
    </div>
  )
}

const EMPTY_ISE: IseConfig = { appId: '', apiKey: '', apiSecret: '' }

function fmtTime(s?: string): string {
  if (!s) return '—'
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/**
 * 跟读语音评测：凭证由管理员在云端统一配置。
 * 普通家庭只看到状态，不需要（也看不到）密钥输入框；
 * 管理员可配置云端凭证，并查看按家庭 / 孩子区分的评测使用次数。
 */
function IsePanel() {
  const [status, setStatus] = useState({ signedIn: false, email: '', isAdmin: false })
  const [meta, setMeta] = useState<CentralMeta | null>(null)
  const [cached, setCached] = useState<CentralMeta | null>(null)
  const [source, setSource] = useState<ConfigSource>('none')
  const [draft, setDraft] = useState<IseConfig>(EMPTY_ISE)
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [usage, setUsage] = useState<UsageRow[]>([])
  const [usageBusy, setUsageBusy] = useState(false)
  const [usageErr, setUsageErr] = useState('')

  const refresh = async () => {
    const st = await adminStatus()
    setStatus(st)
    setSource(await refreshCentralIseConfig())
    const m = st.signedIn ? await fetchCentralIseConfig().catch(() => null) : null
    setMeta(m)
    setCached(readCentralCache())
  }

  useEffect(() => { refresh().catch(() => {}) }, [])
  useEffect(() => {
    const h = () => { refresh().catch(() => {}) }
    window.addEventListener('auth-changed', h)
    return () => window.removeEventListener('auth-changed', h)
  }, [])

  const loadUsage = async () => {
    setUsageBusy(true)
    setUsageErr('')
    try {
      setUsage(await fetchIseUsage())
    } catch (e: any) {
      setUsageErr(e?.message ?? '用量读取失败')
    } finally {
      setUsageBusy(false)
    }
  }

  useEffect(() => {
    if (status.isAdmin) loadUsage()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.isAdmin])

  const patch = (p: Partial<IseConfig>) => setDraft({ ...draft, ...p })
  const requireDraft = (): IseConfig | null => {
    const c = { appId: draft.appId.trim(), apiKey: draft.apiKey.trim(), apiSecret: draft.apiSecret.trim() }
    if (!c.appId || !c.apiKey || !c.apiSecret) {
      setErr('APPID / APIKey / APISecret 三个都要填（可先点「载入云端现有配置」）')
      return null
    }
    return c
  }

  const saveCloud = async () => {
    const c = requireDraft()
    if (!c) return
    setBusy(true); setErr(''); setMsg('')
    try {
      await saveCentralIseConfig(c)
      await refresh()
      setMsg('已保存到云端：所有设备登录后自动获取，孩子端跟读自动出分')
    } catch (e: any) {
      setErr(e?.message ?? '保存失败')
    } finally { setBusy(false) }
  }

  const test = async () => {
    const c = requireDraft()
    if (!c) return
    setBusy(true); setErr(''); setMsg('')
    try { setMsg(await testIseConfig(c)) }
    catch (e: any) { setErr(e?.message ?? '测试失败') }
    finally { setBusy(false) }
  }

  const offCloud = async () => {
    if (!window.confirm('确定关闭云端评测？所有设备都会回到「自己评一评」模式。')) return
    setBusy(true); setErr(''); setMsg('')
    try {
      await disableCentralIseConfig()
      await refresh()
      setMsg('已关闭云端评测')
    } catch (e: any) { setErr(e?.message ?? '关闭失败') }
    finally { setBusy(false) }
  }

  const saveLocal = () => {
    const c = requireDraft()
    if (!c) return
    saveLocalOverride(c)
    setSource('local')
    setMsg('已设为本机临时覆盖（仅这台设备生效，不上传云端）')
    setErr('')
  }

  const backToCloud = async () => {
    await clearLocalOverride()
    await refresh()
    setMsg('已取消本机覆盖，回到云端统一配置')
  }

  const uploadLocal = async () => {
    setBusy(true); setErr(''); setMsg('')
    try {
      await uploadLocalToCloud()
      await refresh()
      setMsg('已把本机配置上传到云端：其他设备登录后会自动获取，无需再手填')
    } catch (e: any) { setErr(e?.message ?? '上传失败') }
    finally { setBusy(false) }
  }

  const localCfg = loadIseConfig()
  const enabled = source === 'central' || source === 'local'
  const chipText = enabled
    ? (source === 'local' ? '已启用 · 本机临时覆盖' : '已启用 · 管理员统一配置')
    : '未启用 · 用自评'

  return (
    <>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div className="row" style={{ margin: 0 }}>
            <h2 style={{ margin: 0 }}>🎧 跟读语音评测</h2>
            <span className={enabled ? 'chip teal' : 'chip muted'}>{chipText}</span>
          </div>
          <button className="ghost" onClick={() => refresh().catch(() => {})}>刷新配置</button>
        </div>

        <p className="muted" style={{ marginTop: 10 }}>
          凭证由管理员在云端统一配置，所有设备登录后自动生效，<b>不需要每台设备手填密钥</b>；
          每次有效评测会按家庭和孩子记录使用次数。
        </p>

        <div className="advice" style={{ marginTop: 10 }}>
          {enabled
            ? `本机已生效${cached?.updatedAt ? `（云端更新于 ${fmtTime(cached.updatedAt)}）` : ''}，孩子端跟读会自动出分。`
            : status.signedIn
              ? '管理员还没有在云端开启评测，跟读暂时用「自己评一评」。'
              : '还没登录云同步：请在上方「云同步」用家长邮箱登录，登录后会自动获取统一配置。'}
        </div>

        {enabled && source === 'local' && !meta && (
          <p className="muted" style={{ marginTop: 8 }}>
            注意：本机配置还没同步到云端，其他设备（如手机）暂时用不了评测，需管理员在后台点一次「一键上传到云端」。
          </p>
        )}

        {!status.isAdmin && (
          <p className="muted" style={{ marginTop: 8 }}>
            当前账号：{status.email ? maskEmail(status.email) : '未登录'} · 配置由管理员维护，无需操作。
          </p>
        )}

        {status.isAdmin && (
          <>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="ghost" onClick={() => setOpen(!open)}>{open ? '收起管理' : '⚙️ 管理员配置'}</button>
              <span className="chip amber">管理员 · {maskEmail(status.email)}</span>
            </div>

            {open && (
              <div style={{ marginTop: 10 }}>
                <p className="muted">
                  ① 打开 <b>xfyun.cn/services/ise</b>（语音评测产品页）→ 找到「新用户免费礼包」点 <b>立即领取</b>
                  （个人实名认证送 1 万次 / 90 天），领取时选择绑定应用；
                  ② 回到 <b>console.xfyun.cn</b> → 我的应用 → 顶部「服务认证信息」复制下面三个值。
                  保存后写入云端全局配置表，仅管理员账号可修改。
                </p>
                {meta && (
                  <div className="row" style={{ marginTop: 8 }}>
                    <span className="chip teal">云端已配置 · {fmtTime(meta.updatedAt)}</span>
                    <button className="ghost" onClick={() => { setDraft(meta.cfg); setErr('') }}>载入云端现有配置</button>
                  </div>
                )}
                {!meta && localCfg && (
                  <div className="row" style={{ marginTop: 8 }}>
                    <span className="chip amber">本机已有配置 · 尚未上云</span>
                    <button className="primary" onClick={uploadLocal} disabled={busy}>一键上传到云端</button>
                  </div>
                )}
                <div className="grid2" style={{ marginTop: 8 }}>
                  <div>
                    <label>APPID</label>
                    <input value={draft.appId} onChange={(e) => patch({ appId: e.target.value })} placeholder="例如 5f1a2b3c" />
                  </div>
                  <div>
                    <label>APIKey</label>
                    <input type="password" value={draft.apiKey} onChange={(e) => patch({ apiKey: e.target.value })} placeholder="32 位字符串" />
                  </div>
                </div>
                <label>APISecret（写入云端，仅管理员可改）</label>
                <input
                  type="password"
                  value={draft.apiSecret}
                  onChange={(e) => patch({ apiSecret: e.target.value })}
                  placeholder="32 位字符串"
                />
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="primary" onClick={saveCloud} disabled={busy}>{busy ? '处理中…' : '保存到云端（所有设备生效）'}</button>
                  <button className="ghost" onClick={test} disabled={busy}>测试连接</button>
                  <button className="ghost" onClick={saveLocal} disabled={busy}>仅本机临时覆盖</button>
                  {source === 'local' && <button className="ghost" onClick={backToCloud}>取消本机覆盖</button>}
                  {meta && <button className="ghost warn" onClick={offCloud} disabled={busy}>关闭云端评测</button>}
                </div>
                <p className="muted" style={{ marginTop: 6 }}>
                  测试只校验密钥和服务开通状态，不录音。安全边界：讯飞要求浏览器直连 WebSocket，
                  凭证仍会下发到已登录的浏览器；要做到密钥完全不出服务端，需要改成服务端代理。
                </p>
              </div>
            )}
          </>
        )}

        {msg && <p className="muted" style={{ marginTop: 8 }}>{msg}</p>}
        {err && <p className="err">{err}</p>}
      </div>

      {status.isAdmin && <UsageCard rows={usage} busy={usageBusy} err={usageErr} onReload={loadUsage} />}
    </>
  )
}

/** 管理员用量看板：按家庭 / 孩子区分次数，账号脱敏 */
function UsageCard({ rows, busy, err, onReload }: {
  rows: UsageRow[]
  busy: boolean
  err: string
  onReload: () => void
}) {
  const now = Date.now()
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const weekAgo = now - 7 * 864e5
  const todayCount = rows.filter((r) => r.created_at && new Date(r.created_at).getTime() >= startOfToday.getTime()).length
  const weekCount = rows.filter((r) => r.created_at && new Date(r.created_at).getTime() >= weekAgo).length
  const scores = rows.map((r) => Number(r.score)).filter((n) => Number.isFinite(n) && n > 0)
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null

  type Group = { family: string; kid: string; account: string; count: number; sum: number; n: number; last: string }
  const groups = new Map<string, Group>()
  for (const r of rows) {
    const family = r.family_name || '未命名家庭'
    const kid = r.kid_name || r.kid_id || '未知孩子'
    const key = `${family}|${kid}`
    const g = groups.get(key) ?? { family, kid, account: maskEmail(r.owner_email), count: 0, sum: 0, n: 0, last: '' }
    g.count++
    const sc = Number(r.score)
    if (Number.isFinite(sc) && sc > 0) { g.sum += sc; g.n++ }
    if (r.created_at && (!g.last || r.created_at > g.last)) g.last = r.created_at
    groups.set(key, g)
  }
  const list = [...groups.values()].sort((a, b) => b.count - a.count)

  return (
    <div className="card" style={{ marginTop: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0 }}>📊 评测使用次数（管理员）</h2>
        <button className="ghost" onClick={onReload} disabled={busy}>{busy ? '读取中…' : '刷新统计'}</button>
      </div>
      <div className="kpi">
        <div className="kpi-cell"><div className="num">{rows.length}</div><div className="muted">累计有效评测</div></div>
        <div className="kpi-cell"><div className="num">{todayCount}</div><div className="muted">今日</div></div>
        <div className="kpi-cell"><div className="num">{weekCount}</div><div className="muted">近 7 天</div></div>
        <div className="kpi-cell"><div className="num">{avg == null ? '—' : avg}<span className="sub"> 分</span></div><div className="muted">平均分</div></div>
      </div>
      <p className="muted" style={{ marginTop: 10 }}>
        按家庭 / 孩子区分次数，账号已脱敏；统计基于最近 500 条记录。免费额度 500 次/日、1 万次/90 天，可对照讯飞控制台核对。
      </p>
      <TableWrap wide style={{ marginTop: 8 }}>
        <thead><tr><th>家庭 / 孩子</th><th>账号</th><th>次数</th><th>平均分</th><th>最近一次</th></tr></thead>
        <tbody>
          {list.map((g) => (
            <tr key={`${g.family}|${g.kid}`}>
              <td>{g.family} · {g.kid}</td>
              <td className="muted">{g.account}</td>
              <td>{g.count}</td>
              <td>{g.n ? Math.round(g.sum / g.n) : '—'}</td>
              <td className="muted">{fmtTime(g.last)}</td>
            </tr>
          ))}
          {list.length === 0 && (
            <tr><td colSpan={5} className="muted">暂无记录。孩子完成一次带评分的跟读后，这里会出现数据。</td></tr>
          )}
        </tbody>
      </TableWrap>
      {err && <p className="err">{err}</p>}
    </div>
  )
}

function FamilyTab({ s }: { s: AppState }) {
  const [speakMode, setSpeakModeState] = useState<SpeakMode>(getSpeakMode())
  const [name, setName] = useState('')
  const [avatar, setAvatar] = useState('🐱')
  const [pin, setPin] = useState('')
  const AV = ['🐱', '🐶', '🐰', '🦊', '🐼', '🐯', '🐸', '🦉', '🐨', '🐵', '🦁', '🐧', '🦄', '🐢', '🐬', '🐝']
  const [editingKid, setEditingKid] = useState<string | null>(null)
  const [ename, setEname] = useState('')
  const [eavatar, setEavatar] = useState('🐱')
  const [epin, setEpin] = useState('')
  const exportJson = () => {
    const blob = new Blob([JSON.stringify(getState(), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `english-home-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
  }
  const applyImport = (text: string) => {
    try {
      // 容错：去掉 BOM 与首尾空白（记事本保存、部分复制粘贴会带入）
      const cleaned = text.replace(/^\uFEFF/, '').trim()
      const parsed = JSON.parse(cleaned)
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.kids) || !parsed.settings) {
        window.alert('这个文件不是本应用的备份数据（缺少 kids / settings 字段），请确认选对了文件。')
        return
      }
      localStorage.setItem('english-home-v1', JSON.stringify(parsed))
      window.location.reload()
    } catch (e: any) {
      window.alert(
        'JSON 解析失败：' + (e?.message ?? '未知错误') +
        '\n\n常见原因：复制时漏了开头或结尾。请改用「导出 JSON」下载的文件，通过「导入 JSON（选文件）」导入。',
      )
    }
  }
  const importJsonFile = () => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      applyImport(await file.text())
    }
    input.click()
  }
  const importJsonPaste = () => {
    const text = window.prompt('粘贴之前导出的 JSON（需完整，以 { 开头、} 结尾）：')
    if (!text) return
    applyImport(text)
  }
  return (
    <div>
      <SyncPanel />
      <IsePanel />
      <div className="card">
        <h2>朗读方式</h2>
        <p className="muted" style={{ fontSize: 13 }}>
          词组 / 例句默认先试设备整句朗读，读不出才逐词连播。若某台设备被误判，可在这里强制切换。
          <b> 仅本机生效、不随家庭数据同步</b>——每台设备的语音能力不同，孩子端不显示这个入口。
        </p>
        <select aria-label="朗读方式" value={speakMode} onChange={(e) => {
          const m = e.target.value as SpeakMode
          persistSpeakMode(m)
          setSpeakModeState(m)
        }}>
          <option value="auto">自动判断（推荐）</option>
          <option value="tts">强制整句朗读</option>
          <option value="chain">强制逐词连播</option>
        </select>
      </div>
      <div className="card">
        <h2>家庭成员</h2>
        <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
          <b>翻卡方向</b>由家长按孩子设置，孩子端不能自己改：<b>英 → 中</b> 只出英文正面（适合还不认汉字的幼儿园孩子），翻面才看中文；<b>🎲 随机</b> 把「英→中 / 中→英」按卡混合（适合认识汉字、要练英文产出的孩子）。<b>答错 −1 ⭐</b> 建议只给认识汉字的大孩子开、幼儿关（答错扣分容易挫败）；<b>计入连续打卡</b> 可给不做长周期承诺的幼儿关掉。设置随家庭数据一起云同步，换设备后同样生效。
        </p>
        <TableWrap wide>
          <thead><tr><th>孩子</th><th style={{ whiteSpace: 'nowrap' }}>翻卡方向</th><th>可学教材</th><th style={{ whiteSpace: 'nowrap' }}>可用 / 储蓄积分</th><th style={{ whiteSpace: 'nowrap' }}>能力星 / 连续打卡</th><th></th></tr></thead>
          <tbody>
            {s.kids.map((k) => {
              const b = balanceOf(s, k.id)
              const allowed = k.textbookIds?.length ? k.textbookIds : TEXTBOOK_DEFS.map((t) => t.id)
              return (
                <tr key={k.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{k.avatar} {k.name}</td>
                  <td>
                    <select
                      value={k.flashMode ?? 'en2zh'}
                      aria-label={`${k.name} 的翻卡方向`}
                      style={{ width: 'auto', minWidth: 116 }}
                      onChange={(e) => {
                        const v = e.target.value as FlashMode
                        update((d) => {
                          const kk = d.kids.find((x) => x.id === k.id)
                          if (kk) kk.flashMode = v
                        })
                      }}
                    >
                      <option value="en2zh">英 → 中</option>
                      <option value="random">🎲 随机</option>
                    </select>
                    <div className="muted" style={{ fontSize: 12, lineHeight: 1.4, marginTop: 4 }}>
                      {(k.flashMode ?? 'en2zh') === 'random'
                        ? '中英 / 英中按卡随机 · 认识汉字'
                        : '只看英文翻面看中文 · 不认汉字'}
                    </div>
                  </td>
                  <td>
                    <div className="row" style={{ margin: 0, gap: 10, flexWrap: 'wrap' }}>
                      {TEXTBOOK_DEFS.map((t) => {
                        const on = allowed.includes(t.id)
                        return (
                          <label key={t.id} className="muted" style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                            <input
                              type="checkbox" checked={on}
                              style={{ width: 'auto', margin: 0, padding: 0 }}
                              onChange={() => update((d) => {
                                const kk = d.kids.find((x) => x.id === k.id)
                                if (!kk) return
                                const cur = kk.textbookIds?.length ? kk.textbookIds : TEXTBOOK_DEFS.map((x) => x.id)
                                const next = on ? cur.filter((x) => x !== t.id) : [...cur, t.id]
                                kk.textbookIds = next
                                if (!next.includes(kk.activeTextbookId ?? '')) kk.activeTextbookId = next[0] ?? DEFAULT_TEXTBOOK_ID
                              })}
                            />
                            {t.name}
                          </label>
                        )
                      })}
                    </div>
                  </td>
                  <td>{b.spendable} / {b.saved}</td>
                  <td>
                    <div className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' }}>
                        <input
                          type="checkbox" style={{ width: 'auto', margin: 0, padding: 0 }}
                          aria-label={`${k.name} 答错扣能力星`}
                          checked={k.abilityPenalty === true}
                          onChange={(e) => update((d) => {
                            const kk = d.kids.find((x) => x.id === k.id)
                            if (kk) kk.abilityPenalty = e.target.checked
                          })}
                        />
                        答错 −1 ⭐
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' }}>
                        <input
                          type="checkbox" style={{ width: 'auto', margin: 0, padding: 0 }}
                          aria-label={`${k.name} 计入连续打卡`}
                          checked={k.streakEnabled !== false}
                          onChange={(e) => update((d) => {
                            const kk = d.kids.find((x) => x.id === k.id)
                            if (kk) kk.streakEnabled = e.target.checked
                          })}
                        />
                        计入连续打卡
                      </label>
                    </div>
                  </td>
                  <td>
                    <button
                      className="ghost"
                      onClick={() => {
                        setEditingKid(editingKid === k.id ? null : k.id)
                        setEname(k.name)
                        setEavatar(k.avatar)
                        setEpin(k.pin)
                      }}
                    >
                      编辑
                    </button>
                    <button
                      className="ghost warn"
                      onClick={() => { if (window.confirm(`删除孩子「${k.name}」？`)) update((d) => deleteKid(d, k.id)) }}
                    >
                      删除
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </TableWrap>
        {editingKid && (() => {
          const k = s.kids.find((x) => x.id === editingKid)
          if (!k) return null
          return (
            <div className="card" style={{ marginTop: 12 }}>
              <h3 style={{ marginTop: 0 }}>编辑孩子：{k.avatar} {k.name}</h3>
              <div className="grid4">
                <div><label>昵称</label><input value={ename} onChange={(e) => setEname(e.target.value)} /></div>
                <div>
                  <label>头像</label>
                  <div className="avatar-pick">
                    {AV.map((a) => (
                      <span key={a} className={a === eavatar ? 'on' : ''} onClick={() => setEavatar(a)}>{a}</span>
                    ))}
                  </div>
                </div>
                <div><label>PIN（选填，孩子登录用）</label><input value={epin} onChange={(e) => setEpin(e.target.value)} inputMode="numeric" placeholder="可留空 = 免密进入" /></div>
                <div style={{ alignSelf: 'end' }}>
                  <button
                    className="primary"
                    style={{ width: '100%' }}
                    onClick={() => {
                      if (!ename.trim()) { window.alert('需要昵称'); return }
                      if (epin && !/^\d{4,6}$/.test(epin)) { window.alert('PIN 为 4-6 位数字（可留空）'); return }
                      update((d) => {
                        const kk = d.kids.find((x) => x.id === editingKid)
                        if (!kk) return
                        kk.name = ename.trim()
                        kk.avatar = eavatar
                        kk.pin = epin
                      })
                      setEditingKid(null)
                    }}
                  >
                    保存
                  </button>
                </div>
              </div>
              <p className="muted" style={{ marginTop: 8 }}>设置了 PIN 的孩子，下次进入需要选自己的头像并输入 PIN；清除 PIN 后免密直接进入。</p>
            </div>
          )
        })()}
        <h2 style={{ marginTop: 16 }}>添加孩子</h2>
        <div className="grid4">
          <div><label>昵称</label><input value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div>
            <label>头像</label>
            <div className="avatar-pick">
              {AV.map((a) => (
                <span key={a} className={a === avatar ? 'on' : ''} onClick={() => setAvatar(a)}>{a}</span>
              ))}
            </div>
          </div>
          <div><label>PIN（选填）</label><input value={pin} onChange={(e) => setPin(e.target.value)} inputMode="numeric" placeholder="可留空" /></div>
          <div style={{ alignSelf: 'end' }}>
            <button
              className="primary"
              style={{ width: '100%' }}
              onClick={() => {
                if (!name.trim()) {
                  window.alert('需要昵称')
                  return
                }
                if (pin && !/^\d{4,6}$/.test(pin)) {
                  window.alert('PIN 为 4-6 位数字（可留空）')
                  return
                }
                const id = uid()
                update((d) => {
                  d.kids.push({ id, name: name.trim(), avatar, pin, textbookIds: TEXTBOOK_DEFS.map((t) => t.id), activeTextbookId: DEFAULT_TEXTBOOK_ID })
                  d.plans.push({ kidId: id, ...DEFAULT_PLAN })
                })
                setName('')
                setPin('')
              }}
            >
              添加
            </button>
          </div>
        </div>
      </div>
      <div className="card">
        <h2>家庭名称</h2>
        <input value={s.familyName} onChange={(e) => update((d) => { d.familyName = e.target.value })} />
      </div>
      <div className="card">
        <h2>数据备份</h2>
        <p className="muted">未登录云同步时，数据只保存在当前浏览器。换设备或清缓存前请先导出，或先登录云同步。</p>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" onClick={exportJson}>导出 JSON（下载文件）</button>
          <button onClick={importJsonFile}>导入 JSON（选文件）</button>
          <button className="ghost" onClick={importJsonPaste}>粘贴导入</button>
        </div>
      </div>
    </div>
  )
}

function SyncPanel() {
  const [method, setMethod] = useState<'emailOtp' | 'emailPwd'>('emailOtp')
  const [email, setEmail] = useState('')
  const [pwd, setPwd] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState<{ verificationId: string; isExistingUser: boolean } | null>(null)
  const [sentId, setSentId] = useState<{ email?: string } | null>(null)
  const [signedIn, setSignedIn] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [pwdMsg, setPwdMsg] = useState('')
  // 首次设置 / 忘记密码：邮箱验证码 → 新密码 → SDK 自动用新密码登录
  const [resetEmail, setResetEmail] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [resetPwd, setResetPwd] = useState('')
  const [resetChallenge, setResetChallenge] = useState<PasswordSetupChallenge | null>(null)
  const [resetMsg, setResetMsg] = useState('')
  // 整包覆盖前自动留的学习域备份：同步后发现学分 / 进度不见时可一键补回
  const [learningBackup, setLearningBackup] = useState<LearningBackup | null>(() => readLearningBackup())

  useEffect(() => {
    const e = recalledCloudEmail()
    if (e) { setEmail(e); setResetEmail(e) }
    currentSession()
      .then((session) => {
        if (session) {
          setSignedIn(session?.user?.email ?? '已登录')
          if (session?.user?.email) rememberCloudEmail(session.user.email)
        } else {
          // 真会话不在（令牌偶发读不到），但本机记过同一用户邮箱 → 直接视为已登录，
          // 让「立即同步」可用、不再弹验证码；令牌若真失效，syncNow 会优雅回落到验证码。
          const e = recalledCloudEmail()
          if (e) setSignedIn(e)
        }
      })
      .catch(() => {
        // getSession 偶发抛错（网络/环境问题）→ 同样走本机邮箱兜底
        const e = recalledCloudEmail()
        if (e) setSignedIn(e)
      })
  }, [])

  const afterAuth = async (id: string) => {
    rememberCloudEmail(id)
    const result = await syncOnLogin()
    setSignedIn(id)
    window.dispatchEvent(new CustomEvent('auth-changed'))
    setMsg(result === 'pulled' ? '登录成功，已从云端恢复数据' : '登录成功，本地数据已上传云端')
    setSent(null)
    setSentId(null)
    setCode('')
    setPwd('')
  }

  const send = async () => {
    setErr('')
    setMsg('')
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setErr('请输入正确的邮箱')
      return
    }
    setBusy(true)
    try {
      const id = { email }
      const data = await sendLoginCode(id)
      setSent({ verificationId: data.verificationId, isExistingUser: data.isExistingUser })
      setSentId(id)
      setMsg('验证码已发送，请查收邮箱')
    } catch (e: any) {
      setErr(e.message || '发送失败')
    } finally {
      setBusy(false)
    }
  }

  const verify = async () => {
    if (!sent || !sentId) return
    setErr('')
    setBusy(true)
    try {
      await verifyLoginCode(sentId as { email: string } | { phone: string }, sent.verificationId, sent.isExistingUser, code)
      await afterAuth(sentId.email ?? '')
    } catch (e: any) {
      setErr(e.message || '登录失败')
    } finally {
      setBusy(false)
    }
  }

  const loginPwd = async () => {
    setErr('')
    setMsg('')
    if (!/^\S+@\S+\.\S+$/.test(email)) { setErr('请输入正确的邮箱'); return }
    if (!pwd) { setErr('请输入密码'); return }
    setBusy(true)
    try {
      await signInWithPassword({ email, password: pwd })
      await afterAuth(email)
      markPasswordSet()
    } catch (e: any) {
      setErr(e.message || '登录失败')
    } finally {
      setBusy(false)
    }
  }

  /** 从未设过密码的账号：用邮箱验证码拿一次性重设凭证，验码后设新密码并自动登录 */
  const sendResetCode = async () => {
    setErr('')
    setResetMsg('')
    const to = (resetEmail || email).trim()
    if (!/^\S+@\S+\.\S+$/.test(to)) { setErr('请输入正确的邮箱'); return }
    setBusy(true)
    try {
      setResetChallenge(await startPasswordSetup(to))
      setResetMsg('验证码已发送到邮箱，请查收（若没收到，检查垃圾邮件）')
    } catch (e: any) {
      setErr(e.message || '发送失败')
    } finally {
      setBusy(false)
    }
  }

  const confirmReset = async () => {
    if (!resetChallenge) return
    setErr('')
    setResetMsg('')
    if (resetPwd.length < 6) { setResetMsg('新密码至少 6 位'); return }
    if (!resetCode.trim()) { setResetMsg('请输入邮箱里的验证码'); return }
    setBusy(true)
    try {
      const to = (resetEmail || email).trim()
      await finishPasswordSetup(resetChallenge, resetCode.trim(), resetPwd)
      markPasswordSet()
      await afterAuth(to)
      setResetChallenge(null)
      setResetCode('')
      setResetPwd('')
      setMethod('emailPwd')
      setMsg('密码已设置并已登录，下次在「邮箱密码」里输入邮箱 + 密码即可，不用再收验证码')
    } catch (e: any) {
      setResetMsg(e.message || '设置失败，请确认验证码正确')
    } finally {
      setBusy(false)
    }
  }

  const savePwd = async () => {
    setPwdMsg('')
    setErr('')
    if (newPwd.length < 6) { setPwdMsg('新密码至少 6 位'); return }
    setBusy(true)
    try {
      await changePassword(oldPwd, newPwd)
      markPasswordSet()
      setPwdMsg('密码已更新，下次可用邮箱 + 新密码登录')
      setOldPwd('')
      setNewPwd('')
    } catch (e: any) {
      setPwdMsg(e.message || '修改失败，请确认旧密码正确；若从未设过密码，请退出登录后用「首次设置 / 忘记密码」')
    } finally {
      setBusy(false)
    }
  }

  const logout = async () => {
    await signOut()
    forgetCloudEmail()
    setSignedIn(null)
    window.dispatchEvent(new CustomEvent('auth-changed'))
    setMsg('已退出云同步，数据仍保留在本机')
  }

  const isAuthError = (e: any) =>
    /unauthor|401|403|forbidden|auth|token|session|expired|jwt|invalid claim|permission denied|42501|row-level|登录|失效/i.test(
      e?.message ?? '',
    )

  const onAuthError = () => {
    // 令牌真失效：清掉本机记住的邮箱，但把邮箱预填进登录表单，避免重复输入。
    // 已设过密码的账号直接落到「邮箱密码」tab，输密码即可；没设过密码的回到验证码。
    const e = recalledCloudEmail()
    if (e) { setEmail(e); setResetEmail(e) }
    forgetCloudEmail()
    setSignedIn(null)
    setSent(null)
    setSentId(null)
    setCode('')
    setMethod(hasPasswordSet() ? 'emailPwd' : 'emailOtp')
    setErr('登录状态已失效，请重新验证邮箱')
  }

  const syncNow = async () => {
    setBusy(true)
    setErr('')
    setMsg('')
    // 单按钮智能同步：上传 / 下载 / 合并全自动，方向由 smartSync 依快照判断
    const r = await smartSync()
    setBusy(false)
    if (r.kind === 'need-login') {
      onAuthError()
      return
    }
    if (r.kind === 'error') {
      setErr(r.note || '同步失败')
      return
    }
    setMsg(r.note || (r.kind === 'latest' ? '已是最新' : '已同步 ✓'))
  }

  const restoreFromCloud = async () => {
    if (!window.confirm('从云端下载会用云端数据覆盖本机当前数据，确定继续？\n（若本机有未同步的改动，会被云端版本替换）')) return
    setBusy(true)
    setErr('')
    try {
      const session = await currentSession()
      if (!session) {
        onAuthError()
        return
      }
      const remote = await pullState()
      if (!remote) {
        setMsg('云端还没有这份数据，本地即为最新')
        return
      }
      replaceState(remote)
      await recordSnapshotAfterRestore()
      setMsg('已从云端恢复')
    } catch (e: any) {
      if (isAuthError(e)) onAuthError()
      else setErr(e.message || '恢复失败')
    } finally {
      setBusy(false)
    }
  }

  /** 同步后学分 / 进度不见了：把覆盖前的那份学习域备份按行补回（冲突保留当前，不重复计分） */
  const restoreBackup = () => {
    if (!window.confirm('把整包覆盖前的学习记录与学分补回当前数据（按行去重，不会重复计分）。确定继续？')) return
    const r = restoreLearningBackup()
    setErr('')
    setMsg(r.rows > 0
      ? `已补回 ${r.rows} 条学习记录，稍后会自动同步到云端（需保持登录）`
      : '没有需要补回的记录：当前数据已包含备份内容')
    if (r.rows > 0) clearLearningBackup()
    setLearningBackup(null)
  }

  return (
    <div className="card">
      <h2>☁️ 云同步</h2>
      {signedIn ? (
        <>
          <p className="muted">已登录：{signedIn} · 数据改动后会自动同步（约 3 秒内，若其他设备刚更新过会跳过自动上传，点「同步数据」合并）。「同步数据」一个按钮自动完成上传 / 下载 / 合并；「从云端恢复」仅在需要丢弃本机、以云端为准时使用。</p>
          <div className="row" style={{ marginTop: 8 }}>
            <button onClick={syncNow} disabled={busy}>{busy ? '同步中…' : '🔄 同步数据'}</button>
            <button className="ghost" onClick={restoreFromCloud} disabled={busy}>从云端恢复</button>
            <button className="ghost" onClick={logout}>退出登录</button>
          </div>
          <details style={{ marginTop: 10 }}>
            <summary className="muted" style={{ cursor: 'pointer' }}>修改登录密码（已设过密码；之后可用邮箱 + 密码直接登录）</summary>
            <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
              <input type="password" value={oldPwd} onChange={(e) => { setOldPwd(e.target.value); setPwdMsg('') }} placeholder="旧密码" style={{ width: 200 }} autoComplete="current-password" />
              <input type="password" value={newPwd} onChange={(e) => { setNewPwd(e.target.value); setPwdMsg('') }} placeholder="新密码（至少 6 位）" style={{ width: 200 }} autoComplete="new-password" />
              <button className="ghost" onClick={savePwd} disabled={busy}>保存密码</button>
            </div>
            {pwdMsg && <p className="muted" style={{ marginTop: 6 }}>{pwdMsg}</p>}
          </details>
        </>
      ) : (
        <>
          <p className="muted">用家长账号登录后，数据会同步到云端，手机、平板、其他电脑都能用同一份数据。支持邮箱验证码、邮箱 + 密码两种方式。</p>
          <p className="muted" style={{ marginTop: 6 }}>
            不想每次收邮箱验证码？展开下方「首次设置 / 忘记密码」用一次验证码设好密码，以后在「邮箱密码」里输密码即可。
          </p>
          <div className="seg-row">
            {([['emailOtp', '邮箱验证码'], ['emailPwd', '邮箱密码']] as const).map(([m, label]) => (
              <button key={m} className={method === m ? 'seg on' : 'seg'} onClick={() => { setMethod(m); setSent(null); setSentId(null); setCode(''); setErr(''); setMsg('') }}>
                {label}
              </button>
            ))}
          </div>
          {method === 'emailPwd' ? (
            <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
              <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="家长邮箱" style={{ flex: 1, minWidth: 180 }} autoComplete="email" />
              <input type="password" value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="密码" style={{ width: 140 }} autoComplete="current-password" />
              <button className="primary" onClick={loginPwd} disabled={busy}>登录</button>
            </div>
          ) : !sent ? (
            <div className="row" style={{ marginTop: 10 }}>
              <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="家长邮箱" style={{ flex: 1, minWidth: 200 }} autoComplete="email" />
              <button className="primary" onClick={send} disabled={busy}>获取验证码</button>
            </div>
          ) : (
            <div className="row" style={{ marginTop: 10 }}>
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="6 位验证码" inputMode="numeric" style={{ width: 160 }} autoComplete="one-time-code" />
              <button className="primary" onClick={verify} disabled={busy}>登录并同步</button>
              <button className="ghost" onClick={() => { setSent(null); setSentId(null); setCode(''); setMsg('') }}>重填</button>
            </div>
          )}
          <details style={{ marginTop: 12 }}>
            <summary className="muted" style={{ cursor: 'pointer' }}>首次设置 / 忘记密码（只需一次邮箱验证码，之后免收验证码）</summary>
            <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
              <input value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} placeholder="家长邮箱" style={{ flex: 1, minWidth: 180 }} autoComplete="email" />
              <button className="ghost" onClick={sendResetCode} disabled={busy}>发送设置密码的验证码</button>
            </div>
            {resetChallenge && (
              <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
                <input value={resetCode} onChange={(e) => setResetCode(e.target.value)} placeholder="邮箱里的验证码" inputMode="numeric" style={{ width: 160 }} autoComplete="one-time-code" />
                <input type="password" value={resetPwd} onChange={(e) => setResetPwd(e.target.value)} placeholder="新密码（至少 6 位）" style={{ width: 180 }} autoComplete="new-password" />
                <button className="primary" onClick={confirmReset} disabled={busy}>设置密码并登录</button>
              </div>
            )}
            {resetMsg && <p className="muted" style={{ marginTop: 6 }}>{resetMsg}</p>}
          </details>
        </>
      )}
      {learningBackup && (
        <div className="card" style={{ marginTop: 10 }}>
          <p className="muted" style={{ marginTop: 0 }}>
            🛟 检测到 <b>{new Date(learningBackup.at).toLocaleString('zh-CN')}</b> 的覆盖前备份：
            {Object.entries(learningBackup.counts).map(([k, n]) => `${KEY_LABEL[k as keyof AppState] ?? k} ${n} 条`).join('、')}。
            如果刚才同步后学习记录或学分不见了，可以在这里补回。
          </p>
          <div className="row">
            <button onClick={restoreBackup} disabled={busy}>恢复这份学习数据</button>
            <button className="ghost" onClick={() => { clearLearningBackup(); setLearningBackup(null) }}>忽略并删除备份</button>
          </div>
        </div>
      )}
      {msg && <p className="muted" style={{ marginTop: 8 }}>{msg}</p>}
      {err && <p style={{ color: 'var(--red)', marginTop: 8 }}>{err}</p>}
    </div>
  )
}
