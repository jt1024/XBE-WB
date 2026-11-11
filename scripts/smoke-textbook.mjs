/**
 * 多教材导入回归：
 * 1. 总览按登记表分九组（五上 8 单元 / 一上 6 单元 / 小芮大班 12 单元 / 雅思1–6 各 12 单元），一上没有 Review/Unit 7；
 * 2. 两本教材 CSV 各自导入，均被识别为教材单元（不出现「自定义单元」重复区）；
 * 3. 「整册覆盖」只清本次 CSV 所属教材，另一本一条不少；
 * 4. 错位 CSV 整次拒绝、文件导入可一键修复；
 * 5. 孩子按 activeTextbookId 切换教材后，pick*Items 只从对应教材取词。
 *
 * 用法：BASE_URL=http://127.0.0.1:5173 node scripts/smoke-textbook.mjs
 * （第 5 项需要 dev server 才能动态 import /src/store.ts；preview/线上会跳过并提示）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const root = fileURLToPath(new URL('..', import.meta.url))
const g5Path = path.join(root, 'docs/textbooks/jkj-gz-g5a-en.csv')
const g1Path = path.join(root, 'docs/textbooks/swe-gz-g1a-en.csv')
const csvG5 = fs.readFileSync(g5Path, 'utf8').replace(/^\uFEFF/, '').trimEnd()
const csvG1 = fs.readFileSync(g1Path, 'utf8').replace(/^\uFEFF/, '').trimEnd()

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const assert = (ok, m) => ok ? log(m) : fail(m)

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } })
const page = await ctx.newPage()
page.on('dialog', async (d) => d.accept(/家长 PIN/.test(d.message()) ? '1234' : '1111'))
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

/** 读 localStorage 里按教材前缀分组的词条数 */
const counts = () => page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('english-home-v1'))
  const byUnit = new Map(s.units.map((u) => [u.id, u.name]))
  const g5 = s.items.filter((i) => byUnit.get(i.unitId)?.startsWith('教科版（广州）')).length
  const g1 = s.items.filter((i) => byUnit.get(i.unitId)?.startsWith('英语口语（广州）')).length
  return { g5, g1, total: s.items.length }
})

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

  await enterParent(page)
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.getByText('教材总览').waitFor()

  const heads = page.locator('.tb-group-head')
  const grids = page.locator('.unit-grid')
  const back = async () => {
    await page.getByRole('button', { name: /← 返回教材总览/ }).click()
    await page.getByText('教材总览').waitFor()
    assert(await grids.count() === 2, '从单元详情返回后仍保持两本教材的展开状态')
  }
  const openCsvIn = async (gridIndex, cardText) => {
    await grids.nth(gridIndex).locator('.unit-card', { hasText: cardText }).click()
    await page.getByText('快速添加').waitFor()
    await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  }

  // 1. 教材总览默认折叠，点击分组头才展开该教材的全部单元；结构仍来自登记表
  assert(await heads.count() === 9, `总览按登记表分九组教材（实际 ${await heads.count()} 组）`)
  assert(await grids.count() === 0, '默认折叠：未展开时不渲染任何单元网格')
  assert((await heads.nth(0).getAttribute('aria-expanded')) === 'false', '第一本默认 aria-expanded=false')
  const emptyHead = await heads.nth(0).innerText()
  assert(emptyHead.includes('尚未录入') && !emptyHead.includes('内容完整'), '空教材不误报「内容完整 ✓」')
  await heads.nth(0).click()
  assert(await grids.count() === 1 && await grids.nth(0).locator('.unit-card').count() === 8,
    '点开第一本只展开五上 8 张单元卡')
  await heads.nth(1).click()
  assert(await grids.count() === 2, '两本教材可各自独立展开')
  assert(await grids.nth(0).locator('.unit-card').count() === 8, '五上 8 张单元卡（Unit 1-7 + Review）')
  assert(await grids.nth(1).locator('.unit-card').count() === 6, '一上 6 张单元卡（Unit 1-6）')
  const g1Names = await grids.nth(1).locator('.unit-card b').allTextContents()
  assert(g1Names.join(',') === 'Unit 1,Unit 2,Unit 3,Unit 4,Unit 5,Unit 6', '一上只有 Unit 1-6，无 Review')
  const g1CardText = await grids.nth(1).locator('.unit-card').allTextContents()
  assert(g1CardText[0].includes("HELLO, I'M ANDY"), '一上 Unit 1 显示课本标题')
  const g5CardText = await grids.nth(0).locator('.unit-card').allTextContents()
  assert(g5CardText.some((t) => /Review/.test(t) && /Let's Go Camping!/.test(t)), '五上 Review 显示课本标题')

  // 2. 五上整册导入
  await openCsvIn(0, 'Unit 5')
  await page.locator('input[type=file]').last().setInputFiles(g5Path)
  await page.getByText(/已读取「jkj-gz-g5a-en.csv」/).waitFor({ timeout: 20000 })
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 227/).waitFor({ timeout: 20000 })
  log('五上 227 条导入通过')

  // 3. 一上整册导入（新教材、新单元名前缀）
  await back()
  await openCsvIn(1, 'Unit 1')
  await page.locator('input[type=file]').last().setInputFiles(g1Path)
  await page.getByText(/已读取「swe-gz-g1a-en.csv」/).waitFor({ timeout: 20000 })
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 56/).waitFor({ timeout: 20000 })
  log('一上 56 条导入通过')

  // 4. 两本并存：单元被正确识别，条数互不干扰，均无待补全
  await back()
  const c0 = await counts()
  assert(c0.total === 283 && c0.g5 === 227 && c0.g1 === 56, `两本合计 283 条（五上 ${c0.g5} / 一上 ${c0.g1}）`)
  assert(await grids.count() === 2, '仍只有前两本教材处于展开状态（第三本未展开）')
  assert(!(await page.getByText('自定义单元').count()), '一上单元未被误判为「自定义单元」')
  const allText = [
    ...(await grids.nth(0).locator('.unit-card').allTextContents()),
    ...(await grids.nth(1).locator('.unit-card').allTextContents()),
  ]
  assert(!allText.some((t) => /待补全/.test(t)), '两本教材全部「内容完整 ✓」')
  const g1After = await grids.nth(1).locator('.unit-card').allTextContents()
  assert(g1After.some((t) => /Unit 3/.test(t) && /14 条/.test(t)), '一上 Unit 3 = 14 条')
  assert(g1After.some((t) => /Unit 6/.test(t) && /13 条/.test(t)), '一上 Unit 6 = 13 条')

  // 5. 整册覆盖按教材范围清理：只清一上，五上 227 条一条不少
  await openCsvIn(1, 'Unit 2')
  await page.getByLabel('整册覆盖导入').check()
  await page.locator('textarea').last().fill(
    csvG1.split(/\r?\n/)[0] + '\n' +
    '英语口语（广州） 一年级上册 · Unit 2,单词,testword,测试词,/test/,,',
  )
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/覆盖清理/).waitFor({ timeout: 20000 })
  const c1 = await counts()
  assert(c1.g5 === 227, `覆盖一上后五上仍是 227 条（实际 ${c1.g5}）`)
  assert(c1.g1 === 1, `覆盖只清一上官方词条（剩 ${c1.g1} 条测试词）`)

  // 6. 用一上原文件 + 覆盖恢复，验证幂等
  await page.locator('input[type=file]').last().setInputFiles(g1Path)
  await page.getByText(/已读取「swe-gz-g1a-en.csv」/).waitFor({ timeout: 20000 })
  await page.getByLabel('整册覆盖导入').check()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/覆盖清理/).waitFor({ timeout: 20000 })
  const c2 = await counts()
  assert(c2.g1 === 56 && c2.g5 === 227 && c2.total === 283, `覆盖后回到 283 条（五上 ${c2.g5} / 一上 ${c2.g1}）`)
  await back()
  const fixed = await page.locator('.unit-card').allTextContents()
  assert(!fixed.some((t) => /待补全/.test(t)), '恢复后无「待补全」')

  // 7. 引号被吞的错位内容整次拒绝，不污染数据
  await openCsvIn(0, 'Unit 2')
  const beforeBroken = (await counts()).total
  await page.locator('textarea').last().fill(csvG5.replace(/"/g, ''))
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/已阻止导入/).waitFor({ timeout: 20000 })
  const afterBroken = (await counts()).total
  assert(afterBroken === beforeBroken, '错位 CSV 被整次拒绝，数据未被污染')
  await back()

  // 7b. 再点一次分组头可收起该教材，另一本不受影响
  await heads.nth(0).click()
  assert(await grids.count() === 1 && (await heads.nth(0).getAttribute('aria-expanded')) === 'false',
    '再点一次收起五上，只留一上展开')

  // 8. 孩子切换教材后，scopedItems / pickLearnItems 只取对应教材
  const scope = await page.evaluate(async () => {
    try {
      const m = await import('/src/store.ts')
      const s0 = m.getState()
      const kid = s0.kids[0]
      const prefixOf = (item) => {
        const u = s0.units.find((x) => x.id === item.unitId)
        return u?.name.split(' · ')[0] ?? ''
      }
      m.update((d) => { d.kids.find((k) => k.id === kid.id).activeTextbookId = 'swe-gz-g1a-en' })
      const a = m.scopedItems(m.getState(), kid.id)
      const learnA = m.pickLearnItems(m.getState(), kid.id, 5)
      m.update((d) => { d.kids.find((k) => k.id === kid.id).activeTextbookId = 'jkj-gz-g5a-en' })
      const b = m.scopedItems(m.getState(), kid.id)
      const learnB = m.pickLearnItems(m.getState(), kid.id, 5)
      return {
        ok: true, kidIds: kid.textbookIds ?? [],
        a: a.length, b: b.length,
        aPrefixes: [...new Set(learnA.map(prefixOf))],
        bPrefixes: [...new Set(learnB.map(prefixOf))],
      }
    } catch (e) {
      return { ok: false, err: String(e) }
    }
  })
  if (!scope.ok) {
    log('跳过选词隔离断言（非 dev server，/src/store.ts 不可动态导入）：' + scope.err)
  } else {
    // 空数组 = 默认全部教材（老数据 / 旧版线上初始化不会写这个字段），与显式全部等价
    assert(scope.kidIds.length === 9 || scope.kidIds.length === 0,
      `孩子默认可学全部教材（授权列表 ${scope.kidIds.length} 本；空 = 全部）`)
    assert(scope.a === 56 && scope.b === 227, `scopedItems 按教材隔离（一上 ${scope.a} / 五上 ${scope.b}）`)
    assert(scope.aPrefixes.length > 0 && scope.aPrefixes.every((p) => p.startsWith('英语口语')), '选一上时只翻一上的词')
    assert(scope.bPrefixes.length > 0 && scope.bPrefixes.every((p) => p.startsWith('教科版')), '选五上时只翻五上的词')
  }

  if (process.exitCode) throw new Error('有断言未通过')
  log('多教材导入回归全部通过')
} catch (e) {
  fail(e.message)
} finally {
  await browser.close()
}
