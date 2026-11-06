/**
 * 单元冲刺回归（P2）：
 * 1. 多选同教材 Unit（限同教材，不跨教材）；
 * 2. 冲刺写 SM-2 进度（progress.seen 增加），但不计入今日任务 / 不发学分 / 不影响连续打卡
 *    （logs 无该孩子记录、ledger 无该孩子积分）；
 * 3. review 模式只取 seen>0 的词（全新孩子 count=0 且开始按钮禁用）；
 * 4. 中途退出可续接（sprints 保留 doneItemIds），完成后清算（sprints 清空）。
 *
 * 用法：BASE_URL=http://127.0.0.1:5173 node scripts/smoke-sprint.mjs
 * （冲刺是 UI 功能，必须用 dev server 跑，preview/线上旧 build 没有该功能）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const root = fileURLToPath(new URL('..', import.meta.url))
const g5Path = path.join(root, 'docs/textbooks/jkj-gz-g5a-en.csv')

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const assert = (ok, m) => ok ? log(m) : fail(m)

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } })
const page = await ctx.newPage()
page.on('dialog', async (d) => d.accept(/家长 PIN/.test(d.message()) ? '1234' : '1111'))
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))

async function enterParent(pin = '1234') {
  await page.getByText('家长', { exact: true }).click()
  const input = page.locator('.pin-input')
  try {
    await input.waitFor({ state: 'visible', timeout: 2000 })
    await input.fill(pin)
    await page.getByRole('button', { name: '进入' }).click()
  } catch { /* 本会话已记住 */ }
  await page.getByText('家长后台').waitFor({ timeout: 15000 })
}

async function enterKid(name = '小达', pin = '1111') {
  await page.getByText(name).first().click()
  const input = page.locator('.pin-input')
  try {
    await input.waitFor({ state: 'visible', timeout: 2000 })
    await input.fill(pin)
    await page.getByRole('button', { name: '进入' }).click()
  } catch { /* 点头像即进（PIN 空）/ 已记住 */ }
  await page.getByText('英语小屋').first().waitFor({ timeout: 15000 })
}

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 初始化：家庭 + 家长 PIN + 一个孩子
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()

  // 以家长身份导入五上整册（孩子端才有词可冲）
  await enterParent()
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.getByText('教材总览').waitFor()
  await page.locator('.tb-group-head').nth(0).click() // 展开五上
  await page.locator('.unit-grid').nth(0).locator('.unit-card', { hasText: 'Unit 5' }).click()
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.locator('input[type=file]').last().setInputFiles(g5Path)
  await page.getByText(/已读取「jkj-gz-g5a-en.csv」/).waitFor({ timeout: 20000 })
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 227/).waitFor({ timeout: 20000 })
  log('五上 227 条导入通过')

  // 回到身份选择进孩子端
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByText('英语自学屋').first().waitFor()
  await enterKid()

  const kidId = (await state()).kids[0].id

  // 进入冲刺 Tab
  await page.getByRole('button', { name: '🚀 冲刺' }).click()
  await page.getByText('单元冲刺').waitFor()

  // 新建冲刺
  await page.getByRole('button', { name: /新建冲刺/ }).click()
  await page.getByText('新建单元冲刺').waitFor()

  // —— 限同教材：默认五上，单元复选框 8 个；切换到一上应变 6 个 ——
  await page.locator('.field select').selectOption({ value: 'swe-gz-g1a-en' })
  await page.waitForTimeout(150)
  assert(await page.locator('.unit-checks .uc').count() === 6, '切到一上：单元复选框为 6 个（Unit 1-6）')
  await page.locator('.field select').selectOption({ value: 'jkj-gz-g5a-en' })
  await page.waitForTimeout(150)
  assert(await page.locator('.unit-checks .uc').count() === 8, '切回五上：单元复选框为 8 个（Unit 1-7 + Review）')

  // —— review 模式（全新孩子没学过任何词）：count=0 且开始按钮禁用 ——
  await page.getByRole('button', { name: /只看学过的/ }).click()
  await page.waitForTimeout(120)
  const reviewDisabled = await page.getByRole('button', { name: /开始冲刺/ }).isDisabled()
  assert(reviewDisabled, '全新孩子选「只看学过的」：开始按钮禁用（count=0）')
  await page.getByRole('button', { name: /整单元过一遍/ }).click()
  await page.waitForTimeout(120)

  // 选 Unit 1 + Unit 2（多选同教材）
  const ucs = page.locator('.unit-checks .uc')
  await ucs.nth(0).click() // Unit 1
  await ucs.nth(1).click() // Unit 2
  await page.waitForTimeout(120)
  const startBtn = page.getByRole('button', { name: /开始冲刺/ })
  assert(!(await startBtn.isDisabled()), '选 2 个单元 + 全类型后：开始按钮可用')

  // 开始冲刺
  await startBtn.click()
  await page.locator('.flash-card').waitFor()
  const chip0 = await page.locator('.chip').first().innerText()
  assert(/^0\/\d+/.test(chip0.trim()), `冲刺开始计数归零（${chip0.trim()}）`)

  // 翻 3 张并标记「认识」（每张：先翻面，再点认识）
  for (let i = 0; i < 3; i++) {
    const known = page.getByRole('button', { name: '😀 认识' })
    if (!(await known.isVisible().catch(() => false))) {
      await page.locator('.flash-card').click()
      await known.waitFor({ state: 'visible', timeout: 3000 })
    }
    await known.click()
    await page.waitForTimeout(120)
  }
  const st1 = await state()
  const sp1 = st1.sprints.find((x) => x.kidId === kidId)
  assert(sp1 && sp1.doneItemIds.length === 3, `过 3 张后 sprints 记录 3 条已过关（实际 ${sp1?.doneItemIds.length}）`)
  assert(st1.progress.length >= 3, `冲刺写 SM-2 进度：progress 增加（实际 ${st1.progress.length}）`)
  assert(st1.ledger.filter((e) => e.kidId === kidId).length === 0, '冲刺不计学分：ledger 无该孩子积分')
  assert(st1.logs.filter((l) => l.kidId === kidId).length === 0, '冲刺不计入今日任务：logs 无该孩子记录')
  const chip3 = await page.locator('.chip').first().innerText()
  assert(/^3\/\d+/.test(chip3.trim()), `进度条更新为 3/N（${chip3.trim()}）`)

  // —— 中途退出，验证可续接 ——
  await page.getByRole('button', { name: /中途退出/ }).click()
  await page.getByText('单元冲刺').waitFor()
  const st2 = await state()
  assert(st2.sprints.some((x) => x.kidId === kidId && !x.finishedAt), '中途退出后 sprints 保留未完成任务')
  assert(await page.getByRole('button', { name: /继续/ }).count() === 1, '出现「继续」入口')

  // 继续冲刺，全过完（每张：翻面 → 认识；finished 后「单元过关」出现）
  await page.getByRole('button', { name: /继续/ }).click()
  await page.locator('.flash-card').waitFor()
  for (let i = 0; i < 200; i++) {
    if (await page.getByText('单元过关').count()) break
    const known = page.getByRole('button', { name: '😀 认识' })
    if (await known.isVisible().catch(() => false)) {
      await known.click()
    } else {
      await page.locator('.flash-card').click()
    }
    await page.waitForTimeout(40)
  }
  assert(await page.getByText('单元过关').count() === 1, '全部过完出现「单元过关」')
  await page.getByRole('button', { name: '完成' }).click()
  await page.getByText('单元冲刺').waitFor()
  const st3 = await state()
  assert(!st3.sprints.some((x) => x.kidId === kidId), '完成后 sprints 清算（该孩子无冲刺记录）')
  const st3p = await state()
  assert(st3p.progress.length >= 3, '完成后 SM-2 进度保留（未回滚）')

  // —— 已学过词后，review 模式可取到词 ——
  await page.getByRole('button', { name: /新建冲刺/ }).click()
  await page.getByText('新建单元冲刺').waitFor()
  const ucs2 = page.locator('.unit-checks .uc')
  await ucs2.nth(0).click()
  await ucs2.nth(1).click()
  await page.getByRole('button', { name: /只看学过的/ }).click()
  await page.waitForTimeout(120)
  const reviewBtn2 = page.getByRole('button', { name: /开始冲刺/ })
  assert(!(await reviewBtn2.isDisabled()), '学过后选「只看学过的」：开始按钮可用（count>0）')

  log('全部冲刺断言通过')
} catch (e) {
  fail('异常：' + (e?.message || e))
} finally {
  await browser.close()
}

if (process.exitCode) console.error('\n✗ 冲刺回归存在失败项')
else console.log('\n✓ 冲刺回归全部通过')
