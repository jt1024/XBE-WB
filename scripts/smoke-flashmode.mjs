/**
 * 翻卡方向回归：英→中（默认）/ 中→英（新增）
 * 重点验证：中→英正面不能出现英文、不能出现「听原音」（否则等于直接给答案）；
 *          翻面两种方向都给出完整信息；切换重置翻面；偏好刷新后保持；作答链路不受影响。
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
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

const readState = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))
// 方向偏好按孩子隔离：键名带 kidId，不写设备级全局键
const readMode = () => page.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('english-home-v1'))
  return localStorage.getItem('english-home-flash-mode:' + s.kids[0].id)
})
const globalKey = () => page.evaluate(() => localStorage.getItem('english-home-flash-mode'))
const cardText = () => page.locator('.flash-card').innerText()
const listenBtn = () => page.getByRole('button', { name: /听原音/ })
const onMode = () => page.locator('.flash-mode .seg button.on').innerText()

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 初始化 + 导入示例词条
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
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 6/).waitFor()
  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()

  // ---------- 默认：英 → 中 ----------
  await page.getByRole('button', { name: '开始' }).first().click()
  await page.locator('.flash-card').waitFor()
  const modeBtns = page.locator('.flash-mode .seg button')
  assert(await modeBtns.count() === 2, '翻卡顶部出现两档方向切换')
  assert((await onMode()).includes('英 → 中'), '默认方向是「英 → 中」')
  assert(await readMode() === null, '未切换时不写本机偏好（保持旧行为）')
  assert(await globalKey() === null, '方向偏好按孩子隔离，不写设备级全局键')

  const firstEn = (await page.locator('.flash-card .en').innerText()).trim()
  assert(firstEn.length > 0, '英→中正面显示英文：' + firstEn)
  assert(await page.locator('.flash-card .zh.front-zh').count() === 0, '英→中正面不把中文当主内容')
  assert(await listenBtn().count() === 1, '英→中正面有「听原音」')
  assert((await cardText()).includes('点卡片翻面看中文'), '英→中提示为「翻面看中文」')

  // 翻面：完整信息
  await page.locator('.flash-card').click()
  const flippedText = await cardText()
  assert(flippedText.includes(firstEn), '翻面仍显示英文')
  assert(flippedText.includes('例句：'), '翻面例句带「例句：」前缀')
  assert(!flippedText.includes('想起来了吗'), '翻面无「想起来了吗？」')
  assert(await page.getByRole('button', { name: /认识/ }).count() === 1, '翻面出现「认识」作答按钮')

  // ---------- 切到 中 → 英 ----------
  await page.getByRole('button', { name: '中 → 英' }).click()
  assert((await onMode()).includes('中 → 英'), '已切到「中 → 英」')
  assert(await readMode() === 'zh2en', '方向已写入本机偏好 zh2en（键含 kidId）')
  assert(await globalKey() === null, '切换后仍不写设备级全局键')
  assert(await page.locator('.flash-card .zh.front-zh').count() === 1, '切换后卡片回到正面，中文成为主内容')
  const zhFront = (await page.locator('.flash-card .zh.front-zh').innerText()).trim()
  assert(zhFront.length > 0, '中→英正面显示中文：' + zhFront)
  assert(!(await cardText()).includes(firstEn), '中→英正面不泄露英文答案')
  assert(await listenBtn().count() === 0, '中→英正面隐藏「听原音」（避免直接报答案）')
  assert((await cardText()).includes('点卡片翻面看英文'), '中→英提示为「翻面看英文」')

  // 中→英翻面：英文出现、发音恢复
  await page.locator('.flash-card').click()
  const zh2enFlipped = await cardText()
  assert(zh2enFlipped.includes(firstEn), '中→英翻面后出现英文')
  assert(zh2enFlipped.includes('例句：'), '中→英翻面同样显示例句')
  assert(zh2enFlipped.includes(zhFront), '中→英翻面仍显示中文释义')
  assert(await listenBtn().count() === 1, '中→英翻面后「听原音」恢复')
  assert(await page.getByRole('button', { name: /认识/ }).count() === 1, '中→英翻面可正常作答')

  // 作答链路不受方向影响
  await page.getByRole('button', { name: /认识/ }).click()
  await page.getByText(/第 2 \/ 5 个/).waitFor()
  const afterAnswer = await readState()
  const kid = afterAnswer.kids[0]
  assert(afterAnswer.progress.some((p) => p.kidId === kid.id && p.seen >= 1), '中→英模式下作答照常写入 SM-2 进度')
  assert(await page.locator('.flash-card .zh.front-zh').count() === 1, '作答后第 2 张仍是中→英正面')
  assert(await listenBtn().count() === 0, '作答后第 2 张正面仍无「听原音」')

  // ---------- 刷新后偏好保持 ----------
  await page.reload({ waitUntil: 'networkidle' })
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  await page.getByRole('button', { name: '开始' }).first().click()
  await page.locator('.flash-card').waitFor()
  assert((await onMode()).includes('中 → 英'), '刷新后仍是上次选的「中 → 英」')
  assert(await readMode() === 'zh2en', '刷新后本机偏好仍为 zh2en')
  assert(await page.locator('.flash-card .zh.front-zh').count() === 1, '刷新后新会话直接以中文开局')

  // ---------- 切回 英 → 中 ----------
  await page.getByRole('button', { name: '英 → 中' }).click()
  assert((await onMode()).includes('英 → 中'), '可切回「英 → 中」')
  assert(await readMode() === 'en2zh', '本机偏好改回 en2zh')
  assert(await page.locator('.flash-card .en').count() === 1, '切回后正面恢复英文')
  assert(await listenBtn().count() === 1, '切回后「听原音」恢复')

  console.log(`\n✓ smoke-flashmode：${passed} 项断言全过`)
} catch (e) {
  fail('脚本异常：' + (e?.stack || e?.message || String(e)))
} finally {
  await browser.close()
}
