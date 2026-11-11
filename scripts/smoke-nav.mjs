import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const CHROME = chromePath()

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 } })
const page = await ctx.newPage()

page.on('dialog', (d) => d.accept(/PIN/.test(d.message()) ? (/家长/.test(d.message()) ? '1234' : '1111') : undefined))
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

const readState = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 初始化 + 导入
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
  await page.locator('.tb-group-head').first().click() // 教材总览默认折叠，先展开第一本
  await page.getByRole('button', { name: /^Unit 1 / }).first().click()
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 6/).waitFor()
  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  log('初始化 + 导入 + 登录完成')

  // 进入翻卡
  await page.getByRole('button', { name: '开始' }).first().click()
  const prevBtn = page.getByRole('button', { name: /上一个/ })
  const nextBtn = page.getByRole('button', { name: /下一个/ })
  await prevBtn.waitFor()
  if (!(await prevBtn.isDisabled())) fail('第 1 张时「上一个」应禁用')
  if (!(await nextBtn.innerText()).includes('下一个')) fail('导航按钮应统一显示「下一个」')
  if (await page.getByRole('button', { name: /跳过/ }).count()) fail('不应再出现「跳过」按钮')
  if (await page.getByRole('button', { name: /跟读/ }).count()) fail('翻卡里不应出现「跟读」按钮')
  if (await page.getByRole('button', { name: /记一句/ }).count()) fail('翻卡里不应出现「记一句」按钮')
  log('导航条渲染正确：按钮为「下一个」，翻卡无跟读 / 记一句')

  // 第 1 张：翻面 → 认识
  await page.locator('.flash-card').click()
  const cardText = await page.locator('.flash-card').innerText()
  if (cardText.includes('想起来了吗')) fail('翻面卡片不应再显示「想起来了吗？」')
  if (!cardText.includes('例句：')) fail('翻面卡片例句前应显示「例句：」')
  await page.getByRole('button', { name: /认识/ }).click()
  await page.getByText(/第 2 \/ 5 个/).waitFor()
  log('作答后自动跳到第 2 张')

  // 回到第 1 张
  await prevBtn.click()
  await page.getByText(/第 1 \/ 5 个/).waitFor()
  await page.getByText(/这张已经记过了/).waitFor()
  log('「上一个」回退成功，并提示已记录的成绩')

  // 改答案：认识 → 再看看
  await page.locator('.flash-card').click()
  await page.getByRole('button', { name: /再看看/ }).click()
  await page.waitForTimeout(300)

  const st = await readState()
  const firstItemId = st.items[0].id
  const p = st.progress.find((x) => x.itemId === firstItemId)
  if (!p) fail('改答案后进度记录丢失')
  if (p.seen !== 1) fail(`改答案不应重复计次，seen 应为 1，实际 ${p.seen}`)
  if (p.known !== 1 - 1) fail(`改选「再看看」后 known 应为 0，实际 ${p.known}`)
  if (!p.weak) fail('「再看看」应标记为弱项')
  log(`改答案未重复计分：seen=${p.seen} known=${p.known} weak=${p.weak} ease=${p.ease}`)

  // 继续答完剩下的（此时已跳到第 2 张或后续未答卡）
  for (let i = 0; i < 6; i++) {
    if (await page.getByText(/本组完成/).count()) break
    await page.locator('.flash-card').click()
    await page.getByRole('button', { name: /认识/ }).click()
    await page.waitForTimeout(150)
  }
  // 最后一张用「下一个」
  if (!(await page.getByText(/本组完成/).count())) {
    await page.getByRole('button', { name: /下一个/ }).click()
  }
  await page.getByText(/本组完成/).waitFor()
  const finishText = await page.locator('.modal').innerText()
  log(`完成页文案：${finishText.replace(/\n+/g, ' | ').slice(0, 90)}`)

  const done = await readState()
  const seenTotal = done.progress.filter((x) => x.kidId === done.kids[0].id).reduce((a, x) => a + x.seen, 0)
  log(`全部词条 seen 合计 ${seenTotal}（5 张卡，改答案未重复计次）`)

  // 回看最后一张
  await page.getByRole('button', { name: /上一张回看/ }).click()
  await page.getByText(/这张已经记过了|第 5 \/ 5 个/).first().waitFor()
  log('完成页「上一张回看」可进入末张复查')

  await page.screenshot({ path: 'docs/shot-flash-nav.png', fullPage: true })
  log('导航测试全部通过')
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
