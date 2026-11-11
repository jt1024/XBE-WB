import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const CHROME = chromePath()

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
})
const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 }, permissions: ['microphone'] })
const page = await ctx.newPage()
page.on('dialog', (d) => d.accept(/PIN/.test(d.message()) ? (/家长/.test(d.message()) ? '1234' : '1111') : undefined))
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

const readState = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    localStorage.clear()
    // 假凭证：只为验证「配置生效 → 走评测 → 失败有友好提示」这条链路
    localStorage.setItem('english-ise-config', JSON.stringify({
      appId: '5f000000', apiKey: 'k'.repeat(32), apiSecret: 's'.repeat(32),
    }))
  })
  await page.reload({ waitUntil: 'networkidle' })

  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()

  // 家长端：凭证已改为管理员云端统一配置，普通家庭不再手填密钥
  await enterParent(page)
  await page.getByRole('button', { name: '家庭设置' }).click()
  const iseCard = page.locator('.card', { hasText: '跟读语音评测' })
  const chip = await iseCard.locator('.chip').first().innerText()
  if (!chip.includes('已启用')) fail(`配置面板状态应为已启用，实际「${chip}」`)
  const pwdCount = await iseCard.locator('input[type="password"]').count()
  if (pwdCount !== 0) fail('普通家长不应看到密钥输入框')
  const adminEntry = await iseCard.getByRole('button', { name: '管理员配置' }).count()
  if (adminEntry !== 0) fail('非管理员不应看到管理员配置入口')
  log(`家长端：${chip.trim()}，本机凭证仍生效且无需手填密钥`)
  await page.screenshot({ path: 'docs/shot-ise-config.png', fullPage: true })

  await page.getByRole('button', { name: '内容管理' }).click()
  await page.locator('.tb-group-head').first().click() // 教材总览默认折叠，先展开第一本
  await page.getByRole('button', { name: /^Unit 1 / }).first().click()
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 6/).waitFor()

  // 孩子端：学几个词 → 跟读 → 录音触发评测
  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  await page.getByRole('button', { name: '开始' }).first().click()
  for (let i = 0; i < 5; i++) {
    await page.locator('.flash-card').click()
    await page.getByRole('button', { name: /认识/ }).click()
  }
  await page.getByText(/本组完成/).waitFor()
  await page.getByRole('button', { name: /领取学分/ }).click()
  await page.waitForTimeout(300)

  await page.locator('.task-item', { hasText: '跟读练习' }).getByRole('button', { name: '开始' }).click()
  await page.getByText(/第 1 \/ 3 个/).waitFor()
  await page.getByRole('button', { name: /开始跟读/ }).click()
  await page.waitForTimeout(1500)
  await page.getByRole('button', { name: /停止/ }).click()

  // 录音后应进入「评分中」，且不再显示占位区
  const scoring = page.locator('.scoring')
  await scoring.waitFor({ timeout: 5000 })
  log('录音结束 → 自动进入「正在评分」状态')
  const ghostWhileScoring = await page.locator('.score-ghost').count()
  if (ghostWhileScoring > 0) fail('评测中不应再显示占位区')

  // 假密钥必然鉴权失败：应给友好提示，并回落到自评
  const err = page.locator('.err')
  await err.waitFor({ timeout: 20000 })
  const errText = await err.innerText()
  if (!/密钥|连接|评测/.test(errText)) fail(`报错文案不友好：${errText}`)
  log(`鉴权失败的提示：${errText.slice(0, 40)}…`)

  const ghostAfterFail = await page.locator('.score-ghost').count()
  if (ghostAfterFail === 0) fail('评测失败后应回落到自评占位区')
  const rateBtns = await page.locator('.modal button', { hasText: '再练练' }).count()
  if (rateBtns === 0) fail('评测失败后自评按钮不可用')
  log('失败后自动回落自评，孩子仍可继续练')
  await page.screenshot({ path: 'docs/shot-ise-fail.png', fullPage: true })

  const st = await readState()
  if (!st) fail('状态丢失')
  log('ISE 链路测试通过')
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
