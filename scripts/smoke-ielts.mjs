/**
 * 雅思 6.5 核心词汇（多册主题分册）导入回归：
 * 1. 教材总览出现 9 组卡片（含 6 册雅思），雅思1 默认折叠，展开后 12 张单元卡且带主题标题；
 * 2. CSV 用「选择 CSV 文件」导入，1191 条自动分发到 雅思1 · Unit 1-12（每主题 6 个 Unit）；
 * 3. 12 个单元全部被识别为 ielts-edu-work-en（不出现「自定义单元」），0 待补全；
 * 4. 孩子默认授权 9 本教材，孩子端可切到雅思1。
 *
 * 用法：BASE_URL=http://127.0.0.1:5173 node scripts/smoke-ielts.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const root = fileURLToPath(new URL('..', import.meta.url))
const ieltsPath = path.join(root, 'docs/textbooks/ielts-edu-work-en.csv')
const csvIelts = fs.readFileSync(ieltsPath, 'utf8').replace(/^\uFEFF/, '').trimEnd()

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const assert = (ok, m) => ok ? log(m) : fail(m)

// 引号感知切分（与 src/csv.ts 的 splitLine 一致）：例句含逗号时靠半角双引号括住，不能朴素按逗号切
function splitLine(line) {
  const tabs = line.split('\t').length - 1
  const sep = tabs >= 3 ? '\t' : ','
  const out = []
  let cur = '', inQ = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === '"') { if (inQ && line[i + 1] === '"') { cur += '"'; i++ } else inQ = !inQ }
    else if (c === sep && !inQ) { out.push(cur); cur = '' }
    else cur += c
  }
  out.push(cur)
  return out.map((x) => x.trim())
}

// 导入前先做一次纯文本协议校验，避免脏 CSV 进到 UI 才报错
const lines = csvIelts.split(/\r?\n/).filter(Boolean)
const rows = lines.slice(1).map(splitLine)
assert(rows.length === 1191, `CSV 共 1191 条（实际 ${rows.length}）`)
assert(rows.every((r) => r.length === 7), '每行严格 7 列（引号内逗号不切碎）')
assert(new Set(rows.map((r) => r[0])).size === 12, 'CSV 覆盖 12 个单元')
assert(rows.every((r) => r[4] && r[5] && r[6]), '每条都有音标 / 例句 / 例句翻译')
assert(rows.every((r) => /^[a-zA-Z]/.test(r[2])), '英文词条以字母开头（缩写/专有名词可大写，如 PhD/DNA/GDP）')
assert(rows.every((r) => /^[A-Z]/.test(r[5])), '例句保留英文句首大写（英语句法）')

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } })
const page = await ctx.newPage()
page.on('dialog', async (d) => d.accept(/家长 PIN/.test(d.message()) ? '1234' : '1111'))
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

  await enterParent(page)
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.getByText('教材总览').waitFor()

  const heads = page.locator('.tb-group-head')
  const grids = page.locator('.unit-grid')

  // 1. 9 组教材（3 本原有 + 6 册雅思），雅思1 是第 4 组（索引 3），默认折叠
  assert(await heads.count() === 9, `总览共 9 组教材（实际 ${await heads.count()}）`)
  const ieltsHead = heads.nth(3)
  assert((await ieltsHead.innerText()).includes('雅思1'), '第四组是「雅思1 · 教育与工作」')
  assert((await ieltsHead.getAttribute('aria-expanded')) === 'false', '雅思1 默认折叠')
  await ieltsHead.click()
  assert(await grids.count() === 1, '只展开雅思1，其余保持折叠')
  assert(await grids.nth(0).locator('.unit-card').count() === 12, '雅思1 12 张单元卡')
  const names = await grids.nth(0).locator('.unit-card b').allTextContents()
  assert(names.join(',') === Array.from({ length: 12 }, (_, i) => `Unit ${i + 1}`).join(','),
    '单元为 Unit 1-12')
  const cardText = await grids.nth(0).locator('.unit-card').allTextContents()
  assert(cardText[0].includes('教育') && cardText[6].includes('工作'),
    '单元卡显示主题标题（Unit 1-6 教育 / Unit 7-12 工作与职业）')

  // 2. 用文件选择器导入，不复制粘贴
  await grids.nth(0).locator('.unit-card').first().click()
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.locator('input[type=file]').last().setInputFiles(ieltsPath)
  await page.getByText(/已读取「ielts-edu-work-en.csv」/).waitFor({ timeout: 20000 })
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 1191/).waitFor({ timeout: 20000 })
  log('1191 条导入通过')

  // 3. 单元全部归属本教材，词条规定整、无自定义单元
  const state = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('english-home-v1'))
    const ieltsUnits = s.units.filter((u) => u.name.startsWith('雅思1 · '))
    const ids = new Set(ieltsUnits.map((u) => u.id))
    return {
      unitCount: ieltsUnits.length,
      allTagged: ieltsUnits.every((u) => u.textbookId === 'ielts-edu-work-en'),
      ieltsItems: s.items.filter((i) => ids.has(i.unitId)).length,
      kidBooks: s.kids[0].textbookIds ?? [],
    }
  })
  assert(state.unitCount === 12, `建出 12 个单元（实际 ${state.unitCount}）`)
  assert(state.allTagged, '12 个单元全部标记 textbookId=ielts-edu-work-en（未被判为自定义单元）')
  assert(state.ieltsItems === 1191, `本教材 1191 条词条（实际 ${state.ieltsItems}）`)
  assert(state.kidBooks.length === 9 && state.kidBooks.includes('ielts-edu-work-en'),
    '孩子默认授权 9 本教材且包含雅思1')

  await page.getByRole('button', { name: /← 返回教材总览/ }).click()
  await page.getByText('教材总览').waitFor()
  assert(!(await page.getByText('自定义单元').count()), '总览没有「自定义单元」重复区')
  const allCards = await page.locator('.unit-card').allTextContents()
  assert(!allCards.some((t) => /待补全/.test(t)), '雅思1 十二个单元全部「内容完整 ✓」，0 待补全')

  if (process.exitCode) throw new Error('有断言未通过')
  log('雅思1（教育与工作）导入回归全部通过')
} catch (e) {
  fail(e.message)
} finally {
  await browser.close()
}
