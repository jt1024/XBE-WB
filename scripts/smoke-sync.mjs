import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

import { BASE } from './_config.mjs'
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

  // 3. 未登录：默认显示「邮箱验证码」流程（可切「邮箱密码」），不应有「同步数据」；
  //    手机验证码是独立账号（看不到邮箱账号数据），入口已于 11-11 拍板下掉
  const segs = cloudCard.locator('.seg-row .seg')
  if (await segs.count() !== 2) fail(`未登录登录方式 seg 应为 2 个，实际 ${await segs.count()}`)
  else log('未登录：出现两种登录方式（邮箱验证码 / 邮箱密码），手机验证码入口已下掉')
  const codeBtn = cloudCard.getByRole('button', { name: '获取验证码' })
  if (await codeBtn.count() === 0) fail('未登录时未出现「获取验证码」')
  else log('未登录：显示验证码登录流程（基线正确）')
  if (await cloudCard.getByRole('button', { name: '同步数据' }).count() !== 0) fail('未登录时不应出现「同步数据」')
  else log('未登录：未出现「同步数据」（基线正确）')

  // 4. 模拟「本机记过同一用户邮箱」：写 localStorage 后重进家庭设置（组件重挂载读取）
  await page.evaluate(() => localStorage.setItem('english-cloud-email', 'tad@example.com'))
  await page.getByRole('button', { name: '学习报告' }).click()
  await page.getByRole('button', { name: '家庭设置' }).click()
  await cloudCard.waitFor()

  // 5. 已记录邮箱：直接显示「同步数据」，不再弹「获取验证码」
  if (await cloudCard.getByRole('button', { name: '同步数据' }).count() === 0) fail('记下邮箱后仍无「同步数据」')
  else log('记下邮箱：直接显示「同步数据」✓')
  if (await cloudCard.getByRole('button', { name: '获取验证码' }).count() !== 0) fail('记下邮箱后仍出现「获取验证码」')
  else log('记下邮箱：不再弹验证码 ✓（满足简化需求）')
  if (!(await cloudCard.getByText('已登录：tad@example.com').count())) fail('未显示已登录邮箱')
  else log('已登录邮箱正确显示')

  // 6. 本机邮箱 ≠ 有效令牌：dev 环境没有真会话，点「立即同步」应校验出令牌缺失，
  //    回落到验证码登录并清掉本机邮箱，而不是真的发起上传（线上曾因此暴露
  //    「permission denied for table family_state」的原始报错）。
  await cloudCard.getByRole('button', { name: '同步数据' }).click()
  await cloudCard.getByText('登录状态已失效，请重新验证邮箱').waitFor({ timeout: 10000 })
  log('无真会话点「同步数据」：提示登录失效并回落验证码登录')
  if (await cloudCard.getByText(/permission denied/).count()) fail('原始权限报错不应直接暴露给用户')
  else log('原始 permission denied 报错未暴露 ✓')
  if (await cloudCard.getByRole('button', { name: '获取验证码' }).count() === 0) fail('失效后应回到验证码登录流程')
  else log('失效后回到验证码登录流程 ✓')
  const remembered = await page.evaluate(() => localStorage.getItem('english-cloud-email'))
  if (remembered) fail(`本机记住的邮箱应被清掉，实际仍为 ${remembered}`)
  else log('本机记住的邮箱已清除 ✓')

  log('云同步简化回归全部通过')
} catch (e) {
  fail('脚本异常: ' + (e?.message ?? e))
} finally {
  await browser.close()
}
