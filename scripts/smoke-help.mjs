/**
 * 24 回归：「怎么学」默认隐藏，点标题行 ? 才内联展开。
 * 重点验证：展开面板刻意不复用 .task-hint / 「收起」按钮，
 *           否则会串到「无词提示」的计数与定位（smoke-start.mjs 依赖它们）。
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'

import { BASE } from './_config.mjs'
const CHROME = chromePath()

let passed = 0
const assert = (cond, msg) => {
  if (!cond) { console.error('✗ ' + msg); process.exitCode = 1 }
  else { passed++; console.log('· ' + msg) }
}
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 } })
const page = await ctx.newPage()
page.on('dialog', (d) => d.accept(/PIN/.test(d.message()) ? (/家长/.test(d.message()) ? '1234' : '1111') : undefined))
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

const helpBtn = () => page.getByRole('button', { name: '怎么学' })
const panel = () => page.locator('.howto-panel')
const taskHint = () => page.locator('.task-hint')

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

  // ---------- 默认隐藏 ----------
  assert(await panel().count() === 0, '进入孩子端默认不显示「怎么学」说明')
  assert(await page.getByText('📋 怎么学').count() === 0, '常驻的「📋 怎么学」卡片已移除')
  assert(await helpBtn().count() === 1, '标题行出现唯一一个 ? 帮助按钮（aria-label=怎么学）')
  assert(await helpBtn().getAttribute('aria-expanded') === 'false', '按钮初始 aria-expanded=false')
  assert((await helpBtn().innerText()).trim() === '?', '帮助按钮显示为 ? 图标')

  // ---------- 点开 ----------
  await helpBtn().click()
  assert(await panel().count() === 1, '点 ? 后内联展开说明面板')
  assert(await helpBtn().getAttribute('aria-expanded') === 'true', '展开后 aria-expanded=true')
  const text = await panel().innerText()
  for (const w of ['翻卡', '复习', '听写', '随机', '正面不播原音']) {
    assert(text.includes(w), '说明包含「' + w + '」')
  }
  assert(text.includes('中 → 英'), '说明保留「中 → 英」方向口径')
  assert(await taskHint().count() === 0, '帮助面板不复用 .task-hint 类名（不干扰无词提示计数）')
  assert(await page.getByRole('button', { name: '收起' }).count() === 0, '帮助面板不提供「收起」按钮（不与无词提示串定位）')

  // ---------- 收起 / 再开 ----------
  await page.getByRole('button', { name: /知道了/ }).click()
  assert(await panel().count() === 0, '「知道了 ✓」可收起说明')
  assert(await helpBtn().getAttribute('aria-expanded') === 'false', '收起后 aria-expanded 回到 false')
  await helpBtn().click()
  assert(await panel().count() === 1, '再点 ? 可重新展开')

  // ---------- 帮助展开时，无词提示链路仍独立工作 ----------
  await page.getByLabel('选择学习教材').selectOption({ value: 'home-gz-k3a-en' })
  const startBtn = page.locator('.task-item').first().getByRole('button', { name: '开始', exact: true })
  await startBtn.click()
  assert(await taskHint().count() === 1, '帮助展开时无词提示仍恰好 1 条（计数未被污染）')
  assert(await panel().count() === 1, '无词提示出现时帮助面板保持展开')
  assert(await page.getByRole('button', { name: '收起' }).count() === 1, '「收起」按钮仍唯一')
  await page.getByRole('button', { name: '收起' }).click()
  assert(await taskHint().count() === 0, '点「收起」只关掉无词提示')
  assert(await panel().count() === 1, '点「收起」不会误关帮助面板')
  await page.getByLabel('选择学习教材').selectOption({ value: 'jkj-gz-g5a-en' })
  assert(await panel().count() === 1, '切换教材不影响帮助面板')

  console.log(`\n✓ smoke-help：${passed} 项断言全过`)
} catch (e) {
  fail('脚本异常：' + (e?.stack || e?.message || String(e)))
} finally {
  await browser.close()
}
