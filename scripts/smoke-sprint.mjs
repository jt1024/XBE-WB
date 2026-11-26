/**
 * 单元挑战（原「单元冲刺」）回归：
 * 1. 孩子端 Tab 顺序与文案：今天打卡 / 单元挑战 / 学分 / 笔记 / 成长；
 * 2. 多选同教材 Unit（限同教材，不跨教材）；
 * 3. 写 SM-2 进度（progress.seen 增加），但未完成前不发学分、不写 logs；
 * 4. review 模式只取 seen>0 的词（全新孩子 count=0 且开始按钮禁用）；
 * 5. 中途退出可续接，完成后清算；
 * 6. 【19:46 新增】完成挑战按 Unit 发学分：每个 Unit 10 分、同一单元只发一次，
 *    仍不写 logs（不计入今日任务 / 不影响连续打卡）。
 *
 * 用法：BASE_URL=http://127.0.0.1:5173 node scripts/smoke-sprint.mjs
 * （单元挑战是 UI 功能，必须用 dev server 跑，preview/线上旧 build 没有该功能）
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'

import { BASE } from './_config.mjs'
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
const challengeHeading = () => page.getByRole('heading', { name: '🚀 单元挑战', exact: true })
const wizardHeading = () => page.getByRole('heading', { name: '新建单元挑战', exact: true })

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

/** 一路点「认识」把当前挑战全部过完，直到出现「单元过关」 */
async function finishAllCards() {
  await page.locator('.flash-card').waitFor()
  for (let i = 0; i < 260; i++) {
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
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await challengeHeading().waitFor()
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

  // 以家长身份导入五上整册（孩子端才有词可挑战）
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

  // —— Tab 文案与顺序（19:46 要求）——
  const tabNames = await page.locator('.tabs button').allTextContents()
  assert(
    tabNames.join(',') === '📅 今天打卡,🚀 单元挑战,⭐ 学分,📝 笔记,🎯 成长',
    `Tab 顺序与文案正确（实际 ${tabNames.join(',')}）`,
  )

  // 进入单元挑战 Tab
  await page.getByRole('button', { name: '🚀 单元挑战', exact: true }).click()
  await challengeHeading().waitFor()

  // 新建单元挑战
  await page.getByRole('button', { name: /新建单元挑战/ }).click()
  await wizardHeading().waitFor()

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
  const reviewDisabled = await page.getByRole('button', { name: /开始挑战/ }).isDisabled()
  assert(reviewDisabled, '全新孩子选「只看学过的」：开始按钮禁用（count=0）')
  await page.getByRole('button', { name: /整单元过一遍/ }).click()
  await page.waitForTimeout(120)

  // 选 Unit 1 + Unit 2（多选同教材）
  const ucs = page.locator('.unit-checks .uc')
  await ucs.nth(0).click() // Unit 1
  await ucs.nth(1).click() // Unit 2
  await page.waitForTimeout(120)
  const startBtn = page.getByRole('button', { name: /开始挑战/ })
  assert(!(await startBtn.isDisabled()), '选 2 个单元 + 全类型后：开始按钮可用')
  assert(await page.getByText(/全部过关可得 ⭐ 20 学分/).count() === 1, '向导预告本次可得 20 学分')

  // 开始挑战
  await startBtn.click()
  await page.locator('.flash-card').waitFor()
  const chip0 = await page.locator('.chip').first().innerText()
  assert(/^0\/\d+/.test(chip0.trim()), `挑战开始计数归零（${chip0.trim()}）`)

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
  assert(st1.progress.length >= 3, `挑战写 SM-2 进度：progress 增加（实际 ${st1.progress.length}）`)
  assert(st1.ledger.filter((e) => e.kidId === kidId).length === 0, '未完成挑战前不发学分：ledger 无该孩子积分')
  assert(st1.logs.filter((l) => l.kidId === kidId).length === 0, '挑战不计入今日任务：logs 无该孩子记录')
  const chip3 = await page.locator('.chip').first().innerText()
  assert(/^3\/\d+/.test(chip3.trim()), `进度条更新为 3/N（${chip3.trim()}）`)

  // —— 中途退出，验证可续接 ——
  await page.getByRole('button', { name: /中途退出/ }).click()
  await challengeHeading().waitFor()
  const st2 = await state()
  assert(st2.sprints.some((x) => x.kidId === kidId && !x.finishedAt), '中途退出后 sprints 保留未完成任务')
  assert(await page.getByRole('button', { name: /继续/ }).count() === 1, '出现「继续」入口')

  // 继续挑战，全过完并结算学分
  await page.getByRole('button', { name: /继续/ }).click()
  await finishAllCards()
  const st3 = await state()
  assert(!st3.sprints.some((x) => x.kidId === kidId), '完成后 sprints 清算（该孩子无挑战记录）')
  const e3 = st3.ledger.filter((x) => x.kidId === kidId)
  const coin3 = e3.filter((x) => (x.kind ?? 'coin') === 'coin')
  const star3 = e3.filter((x) => x.kind === 'ability')
  assert(coin3.length === 2, `完成 2 个单元：成就币 ledger 新增 2 条（实际 ${coin3.length}）`)
  assert(coin3.every((x) => x.delta === 10), '每完成一个单元 +10 成就币')
  assert(coin3.reduce((a, x) => a + x.delta, 0) === 20, '首轮共获得 20 成就币')
  assert(star3.length === 2 && star3.every((x) => x.delta === 5), 'C2 满分挑战每单元另发 +5 能力星')
  assert((st3.sprintRewards ?? []).length === 2, 'sprintRewards 记录 2 个已发分单元')
  assert((st3.sprintStarRewards ?? []).length === 2, 'C2 sprintStarRewards 记录 2 个已发能力星单元')
  assert((st3.sprintRewards ?? []).every((k) => k.startsWith(kidId + '|jkj-gz-g5a-en|')), '发分键含孩子 / 教材 / 单元')
  assert(st3.logs.filter((l) => l.kidId === kidId).length === 0, '发分后仍不影响今日任务：logs 无该孩子记录')
  assert(st3.progress.length >= 3, '完成后 SM-2 进度保留（未回滚）')
  assert(await page.getByText(/获得 20 学分/).count() === 1, '页面提示获得 20 学分（成就币口径）')

  // —— 第二轮：Unit 1（已领过）+ Unit 3（新单元），验证不重复发分 ——
  await page.getByRole('button', { name: /新建单元挑战/ }).click()
  await wizardHeading().waitFor()
  const ucs2 = page.locator('.unit-checks .uc')
  await ucs2.nth(0).click() // Unit 1（已领过）
  await ucs2.nth(2).click() // Unit 3（新）
  await page.waitForTimeout(120)
  assert(await page.getByText(/全部过关可得 ⭐ 10 学分/).count() === 1, '向导预告本次只得 10 学分（Unit 1 已领过）')
  await page.getByRole('button', { name: /开始挑战/ }).click()
  await finishAllCards()
  const st4 = await state()
  const e4 = st4.ledger.filter((x) => x.kidId === kidId)
  const coin4 = e4.filter((x) => (x.kind ?? 'coin') === 'coin')
  const star4 = e4.filter((x) => x.kind === 'ability')
  assert(coin4.length === 3, `重复挑战不重复发分：成就币 ledger 共 3 条（实际 ${coin4.length}）`)
  assert(coin4.reduce((a, x) => a + x.delta, 0) === 30, '累计 30 成就币（20 + 新单元 10）')
  assert(star4.length === 3, 'C2 能力星同样幂等：共 3 个满分单元，无重复星')
  assert((st4.sprintRewards ?? []).length === 3, 'sprintRewards 共 3 个单元，无重复键')
  assert((st4.sprintStarRewards ?? []).length === 3, 'C2 sprintStarRewards 共 3 个满分单元，无重复键')
  assert((st4.sprintRewards ?? []).some((k) => k.endsWith('|Unit 3')), '新单元 Unit 3 已记入发分键')
  assert(st4.logs.filter((l) => l.kidId === kidId).length === 0, '两轮挑战后 logs 仍无该孩子记录')

  // —— 已学过词后，review 模式可取到词 ——
  await page.getByRole('button', { name: /新建单元挑战/ }).click()
  await wizardHeading().waitFor()
  const ucs3 = page.locator('.unit-checks .uc')
  await ucs3.nth(0).click()
  await ucs3.nth(1).click()
  await page.getByRole('button', { name: /只看学过的/ }).click()
  await page.waitForTimeout(120)
  const reviewBtn2 = page.getByRole('button', { name: /开始挑战/ })
  assert(!(await reviewBtn2.isDisabled()), '学过后选「只看学过的」：开始按钮可用（count>0）')

  log('全部单元挑战断言通过')
} catch (e) {
  fail('异常：' + (e?.message || e))
} finally {
  await browser.close()
}

if (process.exitCode) console.error('\n✗ 单元挑战回归存在失败项')
else console.log('\n✓ 单元挑战回归全部通过')
