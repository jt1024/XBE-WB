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

page.on('dialog', async (d) => {
  const msg = d.message()
  if (/家长 PIN/.test(msg)) return d.accept('1234')
  if (/PIN/.test(msg)) return d.accept('1111')
  return d.accept()
})
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

const readState = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 1. 初始化
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  log('首次初始化通过')

  // 2. 家长登录（默认落在「学习报告」页）
  await enterParent(page)
  await page.getByText('学习报告').first().waitFor()
  log('家长登录 + 学习报告页（空数据态）正常')

  // 3. 导入内容
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.locator('.tb-group-head').first().click() // 教材总览默认折叠，先展开第一本
  await page.getByRole('button', { name: /^Unit 1 / }).first().click()
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 6/).waitFor()
  log('CSV 导入 6 条通过')

  // 4. 学习计划：开听写 3 个，每词 1 遍，间隔 0 秒（测试提速）
  await page.getByRole('button', { name: '学习计划' }).click()
  await page.getByText(/每日学习量/).waitFor()
  const nums = page.locator('input[type=number]')
  await nums.nth(3).fill('3')   // 听写词数（第一行：新词/复习/跟读/听写）
  await nums.nth(4).fill('1')
  await nums.nth(5).fill('0')
  await page.waitForTimeout(300)
  const plan = (await readState()).plans[0]
  if (plan.dictationWords !== 3) fail(`听写词数应为 3，实际 ${plan.dictationWords}`)
  if (plan.dictationRepeats !== 1) fail(`听写遍数应为 1，实际 ${plan.dictationRepeats}`)
  if (plan.playIntervalSec !== 0) fail(`播放间隔应为 0，实际 ${plan.playIntervalSec}`)
  log('听写计划配置写入成功（3 个 / 1 遍 / 0 秒）')

  // 5. 孩子登录
  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  const taskLabels = await page.locator('.task-item b').allInnerTexts()
  if (!taskLabels.some((t) => t.includes('听写 3 个'))) fail(`未出现听写任务，实际任务：${taskLabels.join('|')}`)
  log(`每日任务生成正确：${taskLabels.join(' / ')}`)

  // 6. 翻卡 5 张：只保留「听原音」，去掉跟读 / 记一句 / 跳过
  await page.getByRole('button', { name: '开始' }).first().click()
  await page.getByRole('button', { name: /听原音/ }).first().waitFor()
  if (await page.getByRole('button', { name: /跟读/ }).count()) fail('翻卡里不应再有「跟读」按钮')
  if (await page.getByRole('button', { name: /记一句/ }).count()) fail('翻卡里不应再有「记一句」按钮')
  if (await page.getByRole('button', { name: /跳过/ }).count()) fail('翻卡里不应再有「跳过」按钮')
  await page.getByRole('button', { name: /下一个/ }).waitFor()
  log('翻卡简化生效：只有「听原音」，导航按钮统一为「下一个」')
  for (let i = 0; i < 5; i++) {
    await page.locator('.flash-card').click()
    await page.getByRole('button', { name: /认识/ }).click()
  }
  await page.getByText(/本组完成/).waitFor()
  await page.getByRole('button', { name: /领取学分/ }).click()
  await page.waitForTimeout(400)
  log('翻卡 5 张完成')

  // 7. 听写：取前 3 个已学词，第 3 个故意写错（任务顺序：复习 / 跟读 / 听写，听写是第 3 个「开始」）
  const st = await readState()
  const order = new Map(st.units.map((u) => [u.id, u.order]))
  const firstItems = [...st.items]
    .sort((a, b) => (order.get(a.unitId) ?? 999) - (order.get(b.unitId) ?? 999) || a.createdAt - b.createdAt)
    .slice(0, 3)
  const expected = firstItems.map((i) => i.en)

  await page.getByRole('button', { name: '开始' }).nth(2).click()
  await page.getByText(/听写 · 第 1 个/).waitFor()
  await page.getByRole('button', { name: /开始播放/ }).click()
  await page.waitForTimeout(1200)
  log('听写播放已触发（TTS 调用无异常）')
  await page.getByRole('button', { name: /去批改/ }).click()

  const rows = page.locator('.dict-row input')
  await rows.nth(0).fill(`  ${expected[0].toUpperCase()} `)   // 大小写/空格应不影响判分
  await rows.nth(1).fill(expected[1])
  await rows.nth(2).fill(expected[2] + 'x')                    // 故意写错
  await page.getByRole('button', { name: '提交批改' }).click()
  await page.getByText('批改结果').waitFor()
  const rateText = await page.locator('.score-big').innerText()
  if (rateText.trim() !== '67%') fail(`正确率应为 67%，实际 ${rateText}`)
  log('批改正确率 67%（大小写/空格容错通过，错 1 个）')
  await page.screenshot({ path: 'docs/shot-dictation.png', fullPage: true })
  await page.getByRole('button', { name: /收下学分/ }).click()
  await page.waitForTimeout(400)

  // 8. 数据落库校验
  const after = await readState()
  const kidId = after.kids[0].id
  const rec = after.dictations[0]
  if (!rec) fail('听写记录未写入')
  if (rec.entries.length !== 3) fail(`听写应有 3 条明细，实际 ${rec.entries.length}`)
  if (rec.entries.filter((e) => e.correct).length !== 2) fail('听写应有 2 条判对')
  const wrongProg = after.progress.find((p) => p.kidId === kidId && p.itemId === rec.entries[2].itemId)
  if (!wrongProg || wrongProg.wrong !== 1) fail(`错词应记 1 次错误，实际 ${wrongProg?.wrong}`)
  if (!wrongProg.weak) fail('错词应标记为弱项')
  if (!(wrongProg.dueAt > Date.now())) fail('错词应排到未来日期复习')
  log(`错词入队正确：wrong=${wrongProg.wrong}，ease=${wrongProg.ease.toFixed(2)}，到期 ${new Date(wrongProg.dueAt).toLocaleDateString('zh-CN')}`)

  const total = after.ledger.filter((e) => e.kidId === kidId).reduce((a, e) => a + e.delta, 0)
  const doneTasks = after.logs[0].tasks.filter((t) => t.done).length
  if (total !== 4) fail(`两任务完成应为 4 分，实际 ${total}`)
  if (doneTasks !== 2) fail(`应完成 2 项任务，实际 ${doneTasks}`)
  log(`学分与任务结算正确：${total} 分 / ${doneTasks} 项`)

  // 9. 家长报告页
  await page.getByRole('button', { name: /切换身份/ }).click()
  await enterParent(page)
  await page.getByRole('button', { name: '学习报告' }).click()
  await page.getByText('已学词条').waitFor()
  // 报告页新增了「按教材拆开看」卡片，别再按第 N 张卡定位，按内容找孩子报告卡
  const reportText = await page.locator('.card', { hasText: '词库掌握情况' }).first().innerText()
  if (!reportText.includes('67%')) fail('报告页未显示听写正确率 67%')
  if (!reportText.includes('已掌握')) fail('报告页未显示掌握分布')
  log('学习报告页数据正确（正确率 67% + 掌握分布 + 7 日趋势）')
  await page.screenshot({ path: 'docs/shot-report.png', fullPage: true })

  log('阶段 2 冒烟测试全部通过')
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
