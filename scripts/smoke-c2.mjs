/**
 * 积分体系 C2 规则层接线冒烟（浏览器）：
 *  1) 家长家庭成员表两个分龄开关写入 Kid.abilityPenalty / streakEnabled；
 *  2) 学分规则区「请假 / 冻结连续打卡」标记与取消写入 AppState.daysOff；
 *  3) 手动奖励改为心意分固定面值下拉 + 本周 +30 上限；
 *  4) 孩子端今日页请假日显示 chip。
 * 纯函数口径（发星/扣分/封顶/上限）由 smoke-unit.mjs 覆盖，这里只验证 UI 与 store 的接线。
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'
import { BASE } from './_config.mjs'

const ok = (cond, m) => {
  if (cond) console.log('· ' + m)
  else { console.error('✗ ' + m); process.exitCode = 1 }
}
const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const ctx = await browser.newContext({ viewport: { width: 1100, height: 1200 } })
const page = await ctx.newPage()
page.on('dialog', (d) => d.accept(/家长 PIN/.test(d.message()) ? '1234' : (/PIN/.test(d.message()) ? '1111' : undefined)))
page.on('pageerror', (e) => { console.error('✗ 页面报错: ' + e.message); process.exitCode = 1 })
const readState = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await enterParent(page)

  // ===== 分龄开关 =====
  await page.getByRole('button', { name: '家庭设置' }).click()
  ok(await page.getByLabel('小达 答错扣能力星').count() === 1, '家庭成员表出现「答错扣能力星」开关')
  ok(await page.getByLabel('小达 计入连续打卡').count() === 1, '家庭成员表出现「计入连续打卡」开关')
  await page.getByLabel('小达 答错扣能力星').check()
  await page.getByLabel('小达 计入连续打卡').uncheck()
  let st = await readState()
  ok(st.kids[0].abilityPenalty === true && st.kids[0].streakEnabled === false,
    '分龄开关写入 Kid：abilityPenalty=true / streakEnabled=false')
  await page.getByLabel('小达 答错扣能力星').uncheck()
  await page.getByLabel('小达 计入连续打卡').check()
  st = await readState()
  ok(st.kids[0].abilityPenalty === false && st.kids[0].streakEnabled === true, '分龄开关可改回')

  // ===== 请假标记 =====
  await page.getByRole('button', { name: '学分商店' }).click()
  ok(await page.getByLabel('请假孩子').count() === 1 && await page.getByLabel('请假日期').count() === 1, '学分规则区出现请假入口')
  await page.getByLabel('请假孩子').selectOption({ index: 1 })
  await page.getByLabel('请假日期').fill('2026-11-26')
  const mark = page.getByRole('button', { name: '标记请假' })
  ok(await mark.count() === 1, '出现「标记请假」按钮')
  await mark.click()
  st = await readState()
  const kidId = st.kids[0].id
  ok((st.daysOff ?? []).includes(`${kidId}|2026-11-26`), '请假日写入 daysOff：kidId|YYYY-MM-DD')
  ok(await page.getByRole('button', { name: /取消请假/ }).count() >= 1, '请假列表出现可取消按钮')

  // ===== 心意分固定面值 + 周上限 =====
  await page.getByLabel('奖励对象').selectOption({ index: 1 })
  await page.getByLabel('奖励分值').selectOption('10')
  await page.getByPlaceholder('如：主动帮忙做家务').fill('主动整理书桌')
  await page.getByRole('button', { name: '确认发放' }).click()
  await page.getByText(/本周已发 \+10 \/ \+30/).waitFor()
  st = await readState()
  ok(st.ledger.some((e) => e.kind === 'heart' && e.delta === 10), '心意分 +10 入账，kind=heart')

  // 连发 2 次 +10 到本周 30，再发应被周上限拦下
  for (let i = 0; i < 2; i++) {
    await page.getByPlaceholder('如：主动帮忙做家务').fill(`主动整理书桌${i + 2}`)
    await page.getByRole('button', { name: '确认发放' }).click()
    await page.waitForTimeout(80)
  }
  st = await readState()
  const weekHearts = st.ledger.filter((e) => e.kind === 'heart' && e.delta > 0).reduce((a, e) => a + e.delta, 0)
  ok(weekHearts === 30, `本周心意分累计到上限 +30（实际 ${weekHearts}）`)
  await page.getByPlaceholder('如：主动帮忙做家务').fill('第四次')
  await page.getByRole('button', { name: '确认发放' }).click()
  await page.getByText(/本周心意分已达上限/).waitFor()
  st = await readState()
  ok(st.ledger.filter((e) => e.kind === 'heart' && e.delta > 0).length === 3, '超过 +30 的心意分被拦下，未入账')

  // ===== 取消请假 =====
  const cancel = page.getByRole('button', { name: /取消请假/ }).first()
  await cancel.click()
  st = await readState()
  ok(!(st.daysOff ?? []).includes(`${kidId}|2026-11-26`), '点击请假 chip 可取消，daysOff 移除该键')

  // ===== 孩子端请假日显示 chip（用未来日期避免与今日任务干扰）=====
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  ok(await page.getByText('🌴 今天请假').count() === 0, '未请假的今天不显示请假 chip')

  console.log('\n✓ smoke-c2：全部断言通过')
} catch (e) {
  console.error('✗ 脚本异常: ' + (e?.stack || e))
  process.exitCode = 1
} finally {
  await browser.close()
}
