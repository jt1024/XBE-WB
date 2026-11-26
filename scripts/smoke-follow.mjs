import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'

import { BASE } from './_config.mjs'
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

  // 学习计划里应出现「跟读个数」，默认 3
  await page.getByRole('button', { name: '学习计划' }).click()
  await page.getByText(/每日学习量/).waitFor()
  const plan = (await readState()).plans[0]
  if (plan.followCount !== 3) fail(`跟读默认个数应为 3，实际 ${plan.followCount}`)
  log('学习计划已含「跟读个数」（默认 3）')

  // 孩子登录，先翻卡把词学掉（跟读素材从已学词里挑）
  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  const labels = await page.locator('.task-item b').allInnerTexts()
  if (!labels.some((t) => t.includes('跟读练习 3 个'))) fail(`未出现跟读任务：${labels.join('|')}`)
  log(`每日任务：${labels.join(' / ')}`)

  await page.getByRole('button', { name: '开始' }).first().click()
  for (let i = 0; i < 5; i++) {
    await page.locator('.flash-card').click()
    await page.getByRole('button', { name: /认识/ }).click()
  }
  await page.getByText(/本组完成/).waitFor()
  await page.getByRole('button', { name: /领取学分/ }).click()
  await page.waitForTimeout(300)

  // 进入跟读（第二个「开始」按钮是复习，第三个是跟读 —— 用文字定位）
  await page.locator('.task-item', { hasText: '跟读练习' }).getByRole('button', { name: '开始' }).click()
  await page.getByText(/第 1 \/ 3 个/).waitFor()
  await page.getByRole('button', { name: /听原音/ }).waitFor()
  log('跟读界面打开：显示英文/音标/中文 + 听原音 + 开始跟读')

  // 第 1 条：录音 → 评分位留白 → 自评「读得很好」
  await page.getByRole('button', { name: /开始跟读/ }).click()
  await page.waitForTimeout(1600)
  await page.getByRole('button', { name: /停止/ }).click()
  await page.waitForTimeout(600)
  const ghost = await page.locator('.score-ghost').innerText()
  if (!ghost.includes('准确度') || !ghost.includes('流利度')) fail('评分占位区未渲染')
  const audioCount = await page.locator('.modal audio').count()
  if (audioCount === 0) fail('录音回放未生成')
  log('录音成功，回放音频已生成，评分区以「—」占位待接入')
  await page.screenshot({ path: 'docs/shot-follow-item.png', fullPage: true })
  await page.getByRole('button', { name: /读得很好/ }).click()
  await page.getByText(/第 2 \/ 3 个/).waitFor()
  log('自评「读得很好」后自动跳到第 2 条')

  // 第 2 条：点「下一个」跳过不自评
  await page.getByRole('button', { name: /下一个/ }).click()
  await page.getByText(/第 3 \/ 3 个/).waitFor()
  log('第 2 条点「下一个」跳过成功')

  // 第 3 条：录音 + 「再练练」
  await page.getByRole('button', { name: /开始跟读/ }).click()
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: /停止/ }).click()
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: /再练练/ }).click()
  await page.getByText(/跟读完成/).waitFor()
  await page.screenshot({ path: 'docs/shot-follow.png', fullPage: true })
  await page.getByRole('button', { name: /领取学分/ }).click()
  await page.waitForTimeout(400)

  // 数据校验
  const st = await readState()
  const kidId = st.kids[0].id
  const rec = st.follows[0]
  if (!rec) fail('跟读记录未写入')
  if (rec.entries.length !== 2) fail(`应有 2 条自评记录（跳过 1 条），实际 ${rec.entries.length}`)
  const good = rec.entries.find((e) => e.selfScore === 3)
  const bad = rec.entries.find((e) => e.selfScore === 1)
  if (!good || !bad) fail('自评档位记录不正确')
  const badProg = st.progress.find((p) => p.kidId === kidId && p.itemId === bad.itemId)
  if (!badProg.weak) fail('「再练练」应标记为弱项')
  if ((badProg.lapses ?? 0) < 1) fail('「再练练」应记一次遗忘')
  const goodProg = st.progress.find((p) => p.kidId === kidId && p.itemId === good.itemId)
  if ((goodProg.reps ?? 0) < 1) fail('「读得很好」应推进复习间隔')
  const mine = st.ledger.filter((e) => e.kidId === kidId)
  const coin = mine.filter((e) => (e.kind ?? 'coin') === 'coin').reduce((a, e) => a + e.delta, 0)
  const star = mine.filter((e) => e.kind === 'ability').reduce((a, e) => a + e.delta, 0)
  if (coin !== 4) fail(`翻卡+跟读应得 4 成就币，实际 ${coin}`)
  // C2：跟读自评「很好」+2 能力星（1 条达标，另 1 条跳过 / 1 条再练练）
  if (star !== 2) fail(`跟读达标应得 2 能力星，实际 ${star}`)
  log(`跟读记录落库：${rec.entries.length} 条自评，「再练练」入弱项(lapses=${badProg.lapses})，成就币 ${coin} / 能力星 ${star}`)

  log('跟读界面测试全部通过')
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
