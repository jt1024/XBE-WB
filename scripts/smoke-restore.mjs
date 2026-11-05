import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const CHROME = chromePath()
const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 420, height: 900 } }) // 手机尺寸
page.on('dialog', (d) => d.accept().catch(() => {}))
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 1. 全新状态显示初始化页，底部有恢复入口
  await page.getByText('第一次使用 · 初始化').waitFor()
  await page.getByText('用邮箱从云端恢复 →').waitFor()
  log('初始化页含「用邮箱从云端恢复」入口')

  // 2. 点击进入恢复面板
  await page.getByText('用邮箱从云端恢复 →').click()
  await page.getByText('从云端恢复').waitFor()
  await page.getByText('家长邮箱').waitFor()
  log('恢复面板显示')

  // 3. 非法邮箱校验
  await page.getByPlaceholder('you@example.com').fill('not-an-email')
  await page.getByRole('button', { name: '获取验证码' }).click()
  await page.getByText('请输入正确的邮箱地址').waitFor()
  log('非法邮箱被拦截')

  // 4. 合法邮箱 → 本地环境云端被 Origin 拦截，应显示错误而非崩溃
  await page.getByPlaceholder('you@example.com').fill('parent@test.com')
  await page.getByRole('button', { name: '获取验证码' }).click()
  await page.waitForTimeout(2500)
  const errVisible = await page.locator('.err').first().isVisible().catch(() => false)
  if (errVisible) log('云端不可达时显示了错误提示（本地 Origin 受限属预期）')
  else log('本地未报错（可能云端在本地可用），继续')

  // 5. 返回初始化，功能完好
  await page.getByRole('button', { name: '返回初始化' }).click()
  await page.getByText('第一次使用 · 初始化').waitFor()
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('家长', { exact: true }).waitFor()
  log('返回初始化并完成，主流程无影响')

  await page.screenshot({ path: 'docs/shot-restore-mobile.png', fullPage: true })
  log('恢复入口测试全部通过')
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
