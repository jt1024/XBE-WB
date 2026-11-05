/**
 * 整册教材导入回归：验证 Unit 1-7 + Review 的单元结构、
 * 两份官方附录 CSV 能一次导入，且自动创建的单元被识别为教材单元（不重复出现在自定义区）。
 * 用法：BASE_URL=http://127.0.0.1:5173 node scripts/smoke-textbook.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const root = fileURLToPath(new URL('..', import.meta.url))
const csvText = fs.readFileSync(path.join(root, 'docs/textbook-full.csv'), 'utf8').replace(/^\uFEFF/, '').trimEnd()

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const assert = (ok, m) => ok ? log(m) : fail(m)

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
  await page.getByText('单元总览').waitFor()

  // 1. 单元结构：Unit 1-7 + Review，共 8 张教材卡片
  const cards = page.locator('.unit-card')
  const cardText = await cards.allTextContents()
  const names = await page.locator('.unit-card b').allTextContents()
  assert(await cards.count() === 8, `总览 8 张教材单元卡片（实际 ${await cards.count()}）`)
  assert(!names.some((n) => /^Unit (8|9|1[0-2])$/.test(n)), '不再出现 Unit 8-12')
  assert(cardText.some((t) => /Review/.test(t) && /Let's Go Camping!/.test(t)), 'Review 卡片显示课本标题 Let\'s Go Camping!')
  assert(cardText.some((t) => /Unit 1/.test(t) && /Learn Words in Chunks/.test(t)), 'Unit 1 卡片显示课本标题')

  // 2. 进入 Unit 5，一次导入两份整册 CSV
  await page.locator('.unit-card', { hasText: 'Unit 5' }).click()
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.locator('textarea').last().fill(csvText)
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 227/).waitFor({ timeout: 20000 })
  log('整册 227 条一次导入通过')

  // 3. 返回总览：数据落到教材单元，且不产生「自定义单元」重复区
  await page.getByRole('button', { name: /← 返回单元总览/ }).click()
  await page.getByText('单元总览').waitFor()
  const after = await page.locator('.unit-card').allTextContents()
  assert(await page.locator('.unit-card').count() === 8, '导入后仍是 8 张教材卡片')
  assert(!(await page.getByText('自定义单元').count()), '没有出现「自定义单元」重复区')
  assert(after.some((t) => /Unit 5/.test(t) && /27 条/.test(t)), 'Unit 5 = 14 单词 + 13 词组句型 = 27 条')
  assert(after.some((t) => /Review/.test(t) && /20 条/.test(t)), 'Review = 11 单词 + 9 词组 = 20 条')
  assert(after.some((t) => /Unit 1/.test(t) && /29 条/.test(t)), 'Unit 1 = 11 单词 + 18 词组句型 = 29 条')

  // 5. 完整度：整册 CSV 每条都带例句/同类句型，导入后不应出现「待补全」
  const pending = after.filter((t) => /待补全/.test(t))
  assert(pending.length === 0, `整册导入后无「待补全」单元（实际 ${pending.length} 个）`)
  if (pending.length) {
    const missing = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('english-home-v1'))
      return s.items.filter((i) => !i.example).map((i) => `${s.units.find((u) => u.id === i.unitId)?.name} | ${i.type} | ${i.en}`)
    })
    console.log('   缺例句词条：\n     ' + missing.join('\n     '))
  }

  // 4. Review 详情页标题
  await page.locator('.unit-card', { hasText: 'Review' }).click()
  await page.getByText(/Review Let's Go Camping!/).waitFor()
  log('Review 详情页标题正确')

  // 5. 复现「粘贴时双引号被吃掉」造成的字段错位，再用整册覆盖一键修复
  const back = async () => {
    await page.getByRole('button', { name: /← 返回单元总览/ }).click()
    await page.getByText('单元总览').waitFor()
  }
  const openUnit2 = async () => {
    await page.locator('.unit-card', { hasText: 'Unit 2' }).click()
    await page.getByText('快速添加').waitFor()
    await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  }
  await back()
  await openUnit2()
  await page.locator('textarea').last().fill(csvText.replace(/"/g, ''))
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成/).waitFor({ timeout: 20000 })
  await back()
  const broken = await page.locator('.unit-card').allTextContents()
  assert(broken.some((t) => /待补全/.test(t)), '引号丢失能复现「待补全」')

  await openUnit2()
  await page.getByLabel('整册覆盖导入').check()
  await page.locator('textarea').last().fill(csvText)
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/覆盖清理/).waitFor({ timeout: 20000 })
  await back()
  const fixed = await page.locator('.unit-card').allTextContents()
  assert(!fixed.some((t) => /待补全/.test(t)), '整册覆盖后无「待补全」')
  const total = await page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')).items.length)
  assert(total === 227, `整册覆盖后总条数回到 227（实际 ${total}）`)

  if (process.exitCode) throw new Error('有断言未通过')
  log('整册教材导入回归全部通过')
} catch (e) {
  fail(e.message)
} finally {
  await browser.close()
}
