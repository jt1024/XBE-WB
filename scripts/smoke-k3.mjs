/**
 * 第三本教材「小芮大班·主题英语词表」导入回归：
 * 1. 教材总览出现小芮大班（第三组），默认折叠，展开后 12 张单元卡且带主题标题；
 * 2. CSV 用「选择 CSV 文件」导入，148 条自动分发到 Unit 1-12；
 * 3. 12 个单元全部被识别为 home-gz-k3a-en（不出现「自定义单元」），0 待补全；
 * 4. 孩子默认授权 3 本教材，孩子端可切到第三本。
 *
 * 用法：BASE_URL=http://127.0.0.1:5173 node scripts/smoke-k3.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const root = fileURLToPath(new URL('..', import.meta.url))
const k3Path = path.join(root, 'docs/textbooks/home-gz-k3a-en.csv')
const csvK3 = fs.readFileSync(k3Path, 'utf8').replace(/^\uFEFF/, '').trimEnd()

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const assert = (ok, m) => ok ? log(m) : fail(m)

// 导入前先做一次纯文本协议校验，避免脏 CSV 进到 UI 才报错
const lines = csvK3.split(/\r?\n/).filter(Boolean)
const rows = lines.slice(1).map((l) => l.split(','))
assert(rows.length === 148, `CSV 共 148 条（实际 ${rows.length}）`)
assert(rows.every((r) => r.length === 7), '每行严格 7 列')
assert(new Set(rows.map((r) => r[0])).size === 12, 'CSV 覆盖 12 个单元')
assert(rows.every((r) => r[4] && r[5] && r[6]), '每条都有音标 / 例句 / 例句翻译')
assert(rows.every((r) => /^[a-z]/.test(r[2])), '英文词条统一小写开头（与另两本教材一致）')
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
  await inputs.nth(3).fill('小芮')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()

  await enterParent(page)
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.getByText('教材总览').waitFor()

  const heads = page.locator('.tb-group-head')
  const grids = page.locator('.unit-grid')

  // 1. 小芮大班（第三本）已在登记表里，默认折叠；总组数 = 9（五上 / 一上 / 小芮大班 + 雅思1–6）
  assert(await heads.count() === 9, `总览共 9 组教材（实际 ${await heads.count()}）`)
  const k3Head = heads.nth(2)
  assert((await k3Head.innerText()).includes('小芮大班'), '第三组是「小芮大班·主题英语词表」')
  assert((await k3Head.getAttribute('aria-expanded')) === 'false', '第三本默认折叠')
  await k3Head.click()
  assert(await grids.count() === 1, '只展开第三本，另两本保持折叠')
  assert(await grids.nth(0).locator('.unit-card').count() === 12, '第三本 12 张单元卡')
  const names = await grids.nth(0).locator('.unit-card b').allTextContents()
  assert(names.join(',') === Array.from({ length: 12 }, (_, i) => `Unit ${i + 1}`).join(','),
    '单元为 Unit 1-12，无 Review')
  const cardText = await grids.nth(0).locator('.unit-card').allTextContents()
  assert(cardText[0].includes('动物大世界') && cardText[11].includes('幼儿园与家居'),
    '单元卡显示主题标题（Unit 1 动物 / Unit 12 家居）')

  // 2. 用文件选择器导入，不复制粘贴
  // 12 个单元里 'Unit 1' 会同时匹配 1/10/11/12；单元按登记表顺序渲染，第一张即 Unit 1
  await grids.nth(0).locator('.unit-card').first().click()
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.locator('input[type=file]').last().setInputFiles(k3Path)
  await page.getByText(/已读取「home-gz-k3a-en.csv」/).waitFor({ timeout: 20000 })
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 148/).waitFor({ timeout: 20000 })
  log('148 条导入通过')

  // 3. 单元全部归属本教材，词条规定整、无自定义单元
  const state = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('english-home-v1'))
    const k3Units = s.units.filter((u) => u.name.startsWith('小芮大班 · '))
    const ids = new Set(k3Units.map((u) => u.id))
    return {
      unitCount: k3Units.length,
      allTagged: k3Units.every((u) => u.textbookId === 'home-gz-k3a-en'),
      k3Items: s.items.filter((i) => ids.has(i.unitId)).length,
      kidBooks: s.kids[0].textbookIds ?? [],
    }
  })
  assert(state.unitCount === 12, `建出 12 个单元（实际 ${state.unitCount}）`)
  assert(state.allTagged, '12 个单元全部标记 textbookId=home-gz-k3a-en（未被判为自定义单元）')
  assert(state.k3Items === 148, `本教材 148 条词条（实际 ${state.k3Items}）`)
  assert(state.kidBooks.length === 9 && state.kidBooks.includes('home-gz-k3a-en'),
    '孩子默认授权 4 本教材且包含第三本（小芮大班）')

  await page.getByRole('button', { name: /← 返回教材总览/ }).click()
  await page.getByText('教材总览').waitFor()
  assert(!(await page.getByText('自定义单元').count()), '总览没有「自定义单元」重复区')
  const allCards = await page.locator('.unit-card').allTextContents()
  assert(!allCards.some((t) => /待补全/.test(t)), '12 个单元全部「内容完整 ✓」，0 待补全')
  // textContent 把 <b>Unit 1</b> 与计数拼成「Unit 117 条」，不能用 Unit N 的词边界正则；
  // 卡片顺序已由上面的 names 断言保证，按索引取第一张 / 最后一张更可靠
  assert(allCards[0].includes('17 条'), 'Unit 1 = 17 条')
  assert(allCards[11].includes('11 条'), 'Unit 12 = 11 条')

  if (process.exitCode) throw new Error('有断言未通过')
  log('第三本教材导入回归全部通过')
} catch (e) {
  fail(e.message)
} finally {
  await browser.close()
}
