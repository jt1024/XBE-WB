// 批次0+1 浏览器接线冒烟：家长手动奖励 / 可配分值 UI / 孩子完成任务学分轻提示 / 报告今日·近7天学分。
// 纯函数口径由 smoke-unit.mjs 覆盖，这里只验证 UI 与 store 的接线没断。
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'
import { BASE } from './_config.mjs'

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => { if (cond) log('✓ ' + m); else fail(m) }

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const ctx = await browser.newContext({ viewport: { width: 1000, height: 1100 } })
const page = await ctx.newPage()
page.on('dialog', (d) => {
  const msg = d.message()
  // 手动奖励的二次确认含「学分」，默认 accept；PIN 仍按角色应答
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

  // 初始化一个家庭 + 一个孩子 + 导入 6 个词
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
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 6/).waitFor()
  log('初始化 + 导入完成')

  // ===== 家长手动奖励 =====
  await page.getByRole('button', { name: '学分商店' }).click()
  ok(await page.getByText('手动奖励 / 扣分').count() === 1, '学分商店出现「手动奖励 / 扣分」卡片')
  ok(await page.getByLabel('奖励对象').count() === 1, '手动奖励有选孩子下拉')

  // 缺理由应被拦下
  await page.getByLabel('奖励对象').selectOption({ index: 1 })
  await page.getByRole('button', { name: '确认发放' }).click()
  ok(await page.getByText(/请填写理由/).count() === 1, '未填理由被拦下')

  // C2：心意分改为固定面值下拉 +10（原自由输入 8 已不在枚举内）
  await page.getByLabel('奖励对象').selectOption({ index: 1 })
  await page.getByLabel('奖励分值').selectOption('10')
  await page.getByPlaceholder('如：主动帮忙做家务').fill('主动整理书桌')
  await page.getByRole('button', { name: '确认发放' }).click()
  await page.getByText(/已奖励 小达 10 心意分|已奖励/).first().waitFor()
  let st = await readState()
  const kidId = st.kids[0].id
  const reward = st.ledger.find((e) => e.reason.includes('家长奖励') && e.reason.includes('主动整理书桌'))
  ok(!!reward && reward.delta === 10 && reward.kind === 'heart', '手动奖励写入 ledger：+10 心意分、reason 含「家长奖励」与理由')
  ok(await page.getByText(/本周已发 \+10 \/ \+30/).count() === 1, '心意分显示本周累计 +10 / +30 上限')
  log('家长手动奖励（心意分面值 + 周上限）通过')

  // ===== 可配分值 UI =====
  ok(await page.getByText('打卡奖励周期（天）').count() === 1, '学分规则有「打卡奖励周期（天）」')
  ok(await page.getByText('每个单元挑战学分').count() === 1, '学分规则有「每个单元挑战学分」')
  ok(await page.getByText('连续 7 天奖励').count() === 1, '默认周期 7 时文案仍显示「连续 7 天奖励」')

  // ===== 报告显示今日 / 近7天学分（手动奖励不写 log，故此时为 0）=====
  await page.getByRole('button', { name: '学习报告' }).click()
  ok(await page.getByText(/今日 \+0 · 近7天 \+0 分/).count() >= 1, '报告显示今日/近7天学分（任务口径，手动奖励不计入）')

  // ===== 孩子完成翻卡任务 → 轻提示 + 学分入账 =====
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  // 默认教材已有词，点第一个「开始」进翻卡
  await page.getByRole('button', { name: '开始', exact: true }).first().click()
  await page.locator('.flash-card').waitFor()
  // 逐卡点翻面 + 认识，直达完成页
  for (let i = 0; i < 6; i++) {
    if (await page.locator('.flash-card').count() === 0) break
    await page.locator('.flash-card').click()
    const known = page.getByRole('button', { name: /认识|✓/ }).first()
    if (await known.count()) await known.click()
  }
  // 若已到完成页，领取学分
  const claim = page.getByRole('button', { name: /领取学分/ })
  if (await claim.count()) await claim.click()
  await page.waitForTimeout(300)
  const toast = page.locator('.earn-toast')
  ok(await toast.count() === 1 && /\+2 学分 · 今日共 2 分/.test(await toast.innerText()), '完成翻卡弹出「+2 学分 · 今日共 2 分」轻提示')
  st = await readState()
  const todayLog = st.logs.find((l) => l.kidId === kidId && l.creditsEarned > 0)
  ok(!!todayLog && todayLog.creditsEarned >= 2, '完成任务写入 log.creditsEarned ≥ 2')

  // 家长报告刷新后应显示今日 +≥2
  await page.getByRole('button', { name: '切换身份' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await enterParent(page)
  await page.getByRole('button', { name: '学习报告' }).click()
  ok(await page.getByText(/今日 \+[1-9]/).count() >= 1, '报告今日获得随任务完成更新（≥1）')

  console.log(`\n✓ smoke-credit：全部断言通过`)
} catch (e) {
  fail('脚本异常: ' + (e?.stack || e))
} finally {
  await browser.close()
}
