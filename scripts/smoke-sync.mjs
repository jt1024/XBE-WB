import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const CHROME = chromePath()

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1000 } })
const page = await ctx.newPage()

page.on('dialog', async (d) => {
  const msg = d.message()
  if (/家长 PIN/.test(msg)) return d.accept('1234')
  if (/PIN/.test(msg)) return d.accept('1111')
  return d.accept()
})
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 1. 首次初始化（建立家长 PIN，否则进不了家长后台）
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  log('首次初始化通过')

  // 2. 进入家长后台 → 家庭设置 → 云同步
  await enterParent(page)
  await page.getByRole('button', { name: '家庭设置' }).click()
  const cloudCard = page.locator('.card', { hasText: '☁️ 云同步' })
  await cloudCard.waitFor()

  // 3. 未登录：应显示「获取验证码」（验证码登录流程），不应有「立即同步」
  const codeBtn = cloudCard.getByRole('button', { name: '获取验证码' })
  if (await codeBtn.count() === 0) fail('未登录时未出现「获取验证码」')
  else log('未登录：显示验证码登录流程（基线正确）')
  if (await cloudCard.getByRole('button', { name: '立即同步' }).count() !== 0) fail('未登录时不应出现「立即同步」')
  else log('未登录：未出现「立即同步」（基线正确）')

  // 4. 模拟「本机记过同一用户邮箱」：写 localStorage 后重进家庭设置（组件重挂载读取）
  await page.evaluate(() => localStorage.setItem('english-cloud-email', 'tad@example.com'))
  await page.getByRole('button', { name: '学习报告' }).click()
  await page.getByRole('button', { name: '家庭设置' }).click()
  await cloudCard.waitFor()

  // 5. 已记录邮箱：直接显示「立即同步」，不再弹「获取验证码」
  if (await cloudCard.getByRole('button', { name: '立即同步' }).count() === 0) fail('记下邮箱后仍无「立即同步」')
  else log('记下邮箱：直接显示「立即同步」✓')
  if (await cloudCard.getByRole('button', { name: '获取验证码' }).count() !== 0) fail('记下邮箱后仍出现「获取验证码」')
  else log('记下邮箱：不再弹验证码 ✓（满足简化需求）')
  if (!(await cloudCard.getByText('已登录：tad@example.com').count())) fail('未显示已登录邮箱')
  else log('已登录邮箱正确显示')

  log('云同步简化回归全部通过')
} catch (e) {
  fail('脚本异常: ' + (e?.message ?? e))
} finally {
  await browser.close()
}
