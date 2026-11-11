/**
 * 回归：孩子端「今天要做的事」点「开始」不再被浏览器弹窗拦住。
 * 1) 有词时点「开始」直接进会话；
 * 2) 切到没导入词条的新教材后，四类任务点「开始」都不弹窗、不进遮罩会话、不写进度，
 *    只在对应任务卡下方显示内联提示，按钮仍可点、可收起；
 * 3) 切换教材会清掉旧提示，回到有词教材后仍能正常开始。
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const CHROME = chromePath()

const log = (m) => console.log('· ' + m)
let pass = 0
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => { if (cond) { pass++; log('✓ ' + m) } else fail(m) }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 } })
const page = await ctx.newPage()

const dialogs = []
page.on('dialog', async (d) => {
  dialogs.push(d.message())
  await d.accept(/PIN/.test(d.message()) ? (/家长/.test(d.message()) ? '1234' : '1111') : undefined)
})
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 初始化 + 家长后台导入示例词条（五上 Unit 1，6 条）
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
  await page.locator('.tb-group-head').first().click()
  await page.getByRole('button', { name: /^Unit 1 / }).first().click()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 6/).waitFor()
  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  log('初始化 + 导入 6 条 + 进入孩子端完成')

  // 一、有词时点「开始」应直接进会话，且没有无词弹窗
  const firstStart = page.getByRole('button', { name: '开始', exact: true }).first()
  await firstStart.click()
  await page.locator('.flash-card').waitFor({ timeout: 5000 })
  ok(true, '有词时点「开始」直接进入翻卡会话')
  ok(
    dialogs.every((m) => !/还没有学过的词|没有新词可学|暂无需要复习/.test(m)),
    '进入会话未触发任何无词弹窗',
  )
  await page.getByRole('button', { name: '中途退出' }).click()

  // 二、切到还没导入词条的第三本教材「小芮大班」
  await page.getByLabel('选择学习教材').selectOption({ value: 'home-gz-k3a-en' })
  const dialogBefore = dialogs.length
  const cards = page.locator('.task-item')
  const n = await cards.count()
  ok(n >= 3, `无词教材下仍有 ${n} 张任务卡可点`)
  const hintWords = ['新词可翻', '到期要复习', '听写', '跟读']
  for (let i = 0; i < n; i++) {
    const btn = cards.nth(i).getByRole('button', { name: '开始', exact: true })
    if (!(await btn.count())) continue
    const label = await cards.nth(i).locator('b').first().innerText()
    await btn.click()
    const hints = page.locator('.task-hint')
    ok(await hints.count() === 1, `「${label}」无词时显示内联提示（不是弹窗）`)
    const text = await hints.first().innerText()
    ok(hintWords.some((w) => text.includes(w)), `「${label}」提示文案对应当前任务`)
    ok(await btn.isEnabled(), `「${label}」提示后「开始」仍可点`)
  }
  ok(dialogs.length === dialogBefore, '无词时逐个点「开始」全程没有浏览器弹窗')
  ok(await page.locator('.overlay').count() === 0, '无词时不进入遮罩会话')
  const st = await page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))
  ok(st.progress.length === 0, '无词点击未写 SM-2 进度')
  ok((st.ledger ?? []).length === 0, '无词点击未写学分流水')

  // 三、提示可收起；切换教材会清掉旧提示
  await page.getByRole('button', { name: '收起' }).click()
  ok(await page.locator('.task-hint').count() === 0, '「收起」可关闭内联提示')
  await cards.first().getByRole('button', { name: '开始', exact: true }).click()
  ok(await page.locator('.task-hint').count() === 1, '收起后仍可再次点「开始」并重新提示')
  await page.getByLabel('选择学习教材').selectOption({ value: 'jkj-gz-g5a-en' })
  ok(await page.locator('.task-hint').count() === 0, '切换教材会清掉旧的无词提示')
  await page.getByRole('button', { name: '开始', exact: true }).first().click()
  await page.locator('.flash-card').waitFor({ timeout: 5000 })
  ok(true, '切回有词教材后点「开始」仍能正常进入会话')

  console.log(`\nSMOKE-START ${process.exitCode ? 'FAIL' : 'PASS'} · ${pass} 项通过`)
} catch (e) {
  fail('异常: ' + (e?.message ?? String(e)))
} finally {
  await browser.close()
}
