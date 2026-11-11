/**
 * P2 回归：学习报告按教材拆分 + 家庭内榜 / 个人最佳曲线 / 单元闯关地图 / 每周一页。
 * 纯计算断言走 /src/growth.ts 与 /src/store.ts 动态 import，只在 dev server 下执行。
 *
 * 用法：BASE_URL=http://127.0.0.1:5173 node scripts/smoke-growth.mjs
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const assert = (ok, m) => ok ? log(m) : fail(m)

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } })
const page = await ctx.newPage()
page.on('dialog', (d) => d.accept())
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()

  // ---------- 1. 纯计算层：造一份两本教材 + 两孩跟读成绩的假数据 ----------
  const calc = await page.evaluate(async () => {
    const g = await import('/src/growth.ts')
    const st = await import('/src/store.ts')
    const now = Date.now()
    const s = {
      ...st.defaultState(),
      kids: [
        { id: 'k1', name: '小达', avatar: '🐯', pin: '1111', activeTextbookId: 'jkj-gz-g5a-en' },
        { id: 'k2', name: '小妹', avatar: '🐰', pin: '2222', activeTextbookId: 'jkj-gz-g5a-en' },
      ],
      units: [
        { id: 'u5', name: '教科版（广州） 五年级上册 · Unit 1', textbookId: 'jkj-gz-g5a-en', grade: '五年级', subject: '英语', order: 1 },
        { id: 'u1', name: '英语口语（广州） 一年级上册 · Unit 1', textbookId: 'swe-gz-g1a-en', grade: '一年级', subject: '英语', order: 1 },
      ],
      items: [
        { id: 'i5', unitId: 'u5', type: 'word', en: 'space', zh: '太空', createdAt: 1 },
        { id: 'i1', unitId: 'u1', type: 'word', en: 'bag', zh: '书包', createdAt: 1 },
      ],
      follows: [
        { id: 'f1', kidId: 'k1', date: '2026-11-01', ts: now - 3 * 864e5, entries: [{ itemId: 'i5', selfScore: 3, score: 80 }] },
        { id: 'f2', kidId: 'k2', date: '2026-11-02', ts: now - 2 * 864e5, entries: [{ itemId: 'i5', selfScore: 2 }] },
        { id: 'f3', kidId: 'k1', date: '2026-11-03', ts: now - 864e5, entries: [{ itemId: 'i5', selfScore: 3, score: 95 }] },
      ],
      dictations: [{
        id: 'd1', kidId: 'k1', date: '2026-11-05', ts: 4000,
        entries: [
          { itemId: 'i5', expected: 'space', answer: 'space', correct: true },
          { itemId: 'i1', expected: 'bag', answer: 'beg', correct: false },
        ],
      }],
      progress: [{ kidId: 'k1', itemId: 'i5', seen: 3, known: 3, wrong: 0, weak: false, lastAt: Date.now(), reps: 3 }],
    }
    const board = g.familyBoard(s)
    const curve = g.bestCurve(s, 'k1')
    const stages5 = g.unitStages(s, 'k1', 'jkj-gz-g5a-en')
    const stages1 = g.unitStages(s, 'k1', 'swe-gz-g1a-en')
    const all = st.reportFor(s, 'k1')
    const only5 = st.reportFor(s, 'k1', 'jkj-gz-g5a-en')
    const only1 = st.reportFor(s, 'k1', 'swe-gz-g1a-en')
    const notes = [
      { kidId: 'k1', createdAt: Date.now(), textbookId: 'jkj-gz-g5a-en', deleted: false },
      { kidId: 'k1', createdAt: Date.now(), textbookId: 'swe-gz-g1a-en', deleted: true },
    ]
    const w = g.weeklySummary(s, s.kids[0], notes, 'jkj-gz-g5a-en')
    return {
      boardLen: board.length,
      boardEn: board[0]?.en,
      boardWinner: board[0]?.winnerId,
      boardBest: board[0]?.rows[0]?.best,
      boardRowCount: board[0]?.rows.length,
      boardSelf: board[0]?.rows.some((r) => !r.system),
      curveLen: curve.length,
      curvePeak: curve.at(-1)?.peak,
      curveBest: curve.at(-1)?.best,
      stage5: stages5.length,
      stage1: stages1.length,
      reviewBoss: stages5.find((x) => x.label === 'Review')?.boss === true,
      stageTotal: stages5[0]?.total,
      stageCleared: stages5[0]?.cleared,
      allTotal: all.totalItems, t5Total: only5.totalItems, t1Total: only1.totalItems,
      allAcc: all.accuracy, t5Acc: only5.accuracy, t1Acc: only1.accuracy,
      items5Len: st.itemsForTextbook(s, 'jkj-gz-g5a-en').length,
      weekNew: w.newWords, weekBest: w.bestScore, weekNotes: w.noteCount, weekAcc: w.accuracy,
      activeDefault: g.activeTextbookId(s.kids[0]),
    }
  })

  assert(calc.boardLen === 1 && calc.boardEn === 'space', '家庭内榜只收录「两个孩子都跟读过」的同一个词')
  assert(calc.boardRowCount === 2 && calc.boardWinner === 'k1' && calc.boardBest === 95,
    '同词 PK 按各自最高分排序，系统评分 95 胜过自评折算 60')
  assert(calc.boardSelf === true, '没配讯飞的自评成绩也能上榜并标注为自评')
  assert(calc.curveLen === 2 && calc.curvePeak === 95 && calc.curveBest === 95,
    '个人最佳曲线按有跟读的日期累计历史最高分')
  assert(calc.stage5 === 8 && calc.stage1 === 6, '闯关关卡数来自登记表（五上 8 / 一上 6）')
  assert(calc.reviewBoss === true, '五上 Review 被标为 Boss 关')
  assert(calc.stageTotal === 1 && calc.stageCleared === true, '单元掌握度按该单元词条计算，80% 以上判定通关')
  assert(calc.allTotal === 2 && calc.t5Total === 1 && calc.t1Total === 1,
    '报告默认全部教材，切到单本后词库分母按教材收窄')
  assert(calc.allAcc === 50 && calc.t5Acc === 100 && calc.t1Acc === 0,
    '听写正确率也随教材拆分（全部 50% / 五上 100% / 一上 0%）')
  assert(calc.items5Len === 1, 'itemsForTextbook 按单元前缀取词，不混入另一本教材')
  assert(calc.weekNew === 1 && calc.weekBest === 95 && calc.weekNotes === 1 && calc.weekAcc === 100,
    '每周一页按近 7 天 + 当前教材汇总新词 / 最高分 / 笔记条数 / 正确率')
  assert(calc.activeDefault === 'jkj-gz-g5a-en', '未设当前教材时回落到登记表第一本')

  // ---------- 2. 家长端 UI：教材下拉 / 拆分表 / 每周一页 ----------
  await enterParent(page)
  await page.getByText('按教材拆开看').waitFor({ timeout: 15000 })
  const select = page.getByLabel('选择报告教材')
  // 登记表现有九本（五上 / 一上 / 小芮大班 / 雅思1–6），下拉 = 全部 + 9 本
  assert(await select.locator('option').count() === 10, '报告教材下拉 = 全部 + 九本登记教材')
  assert(await page.getByRole('button', { name: /打印这一页/ }).count() === 1, '每周一页有打印按钮')
  assert(await page.getByText('📄 每周一页').count() >= 1, '每周一页卡片在报告页可见')
  await select.selectOption('swe-gz-g1a-en')
  assert(await page.getByText('按教材拆开看').count() === 0, '切到单本教材后收起拆分概览表')
  assert(await page.getByText('统计口径：', { exact: false }).count() >= 1, '每周一页标注当前统计口径')

  // ---------- 3. 孩子端 UI：成长 Tab 三块内容 ----------
  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByRole('button', { name: '🎯 成长' }).click()
  await page.getByText('🏆 家庭内榜').waitFor({ timeout: 15000 })
  assert(await page.getByText('📈 我的最佳曲线').count() === 1, '孩子端可见个人最佳曲线')
  assert(await page.getByText('🗺️ 单元闯关地图').count() === 1, '孩子端可见单元闯关地图')
  const stageCards = await page.locator('.stage').count()
  assert(stageCards === 8, `五上默认教材渲染 8 个关卡（实际 ${stageCards}）`)

  if (process.exitCode) throw new Error('有断言未通过')
  log('P2 四项 + 报告拆分回归全部通过')
} catch (e) {
  fail(e.message)
} finally {
  await browser.close()
}
