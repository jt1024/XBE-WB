/**
 * 积分体系 C3 呈现层接线冒烟（浏览器）：
 *  1) 家长学分商店「三本账仪表盘」分账显示，心意分占比 >50% 预警；
 *  2) 货架三层定价建议价、库存编辑、层级写入；
 *  3) 家庭共同目标配置写入 Settings.familyGoal，孩子端只读看进度；
 *  4) 孩子端学分页 HUD（等级环 / 三本账 / 本周收支）与三层货架分区；
 *  5) 孩子端成长页徽章墙 / 家庭目标 / 能力星明细。
 * 纯函数口径由 smoke-unit.mjs 覆盖，这里只验证 UI 与状态接线。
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
const ctx = await browser.newContext({ viewport: { width: 1200, height: 1200 } })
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
  await page.getByRole('button', { name: '学分商店' }).click()

  // ===== 三本账仪表盘 + 通胀预警 =====
  ok(await page.getByText('三本账仪表盘').count() === 1, '学分商店出现「三本账仪表盘」')
  ok(await page.getByText(/能力星是「学会了」的证据/).count() === 1, '仪表盘说明三额度口径')
  await page.getByLabel('奖励对象').selectOption({ index: 1 })
  await page.getByLabel('奖励分值').selectOption('10')
  await page.getByPlaceholder('如：主动帮忙做家务').fill('整理书桌')
  await page.getByRole('button', { name: '确认发放' }).click()
  ok(await page.getByText(/心意分占比超过 50%/).count() >= 1, '心意分占比 >50% 触发通胀预警')

  // ===== 货架台：建议价 / 层级 / 库存 =====
  ok(await page.getByText(/建议价/).count() >= 1, '货架台显示按周产出反推的建议价')
  ok(await page.getByText(/层级区间：即时 5–20/).count() === 1, '货架台显示三层定价区间与有效期说明')
  await page.getByLabel('商品层级').selectOption('big')
  await page.getByLabel('商品名称').fill('乐高小套装')
  await page.getByLabel('商品所需学分').fill('200')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  let st = await readState()
  ok(st.products.length === 1 && st.products[0].tier === 'big' && st.products[0].cost === 200, '新增大件商品写入 AppState（tier=big / cost=200）')
  ok(await page.getByText('库存').count() >= 1, '商品表出现库存列')
  await page.getByLabel('乐高小套装 库存').fill('3')
  st = await readState()
  ok(st.products[0].stock === 3, '库存编辑写入 Product.stock')
  await page.getByLabel('商品层级').selectOption('privilege')
  await page.getByLabel('商品名称').fill('睡前多 20 分钟')
  await page.getByLabel('商品所需学分').fill('60')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  st = await readState()
  ok(st.products.length === 2 && st.products[1].tier === 'privilege', '新增特权商品写入 AppState（tier=privilege）')

  // ===== 家庭共同目标 =====
  await page.getByLabel('共同目标类型').selectOption('days')
  await page.getByLabel('共同目标数值').fill('5')
  await page.getByLabel('共同目标奖励').fill('一起去动物园')
  st = await readState()
  ok(st.settings.familyGoal?.kind === 'days' && st.settings.familyGoal?.target === 5 && st.settings.familyGoal?.reward === '一起去动物园',
    '家庭共同目标写入 Settings.familyGoal')

  // ===== 孩子端 HUD / 三层货架 =====
  await page.getByRole('button', { name: '退出', exact: true }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await enterKid(page, '小达')
  await page.getByRole('button', { name: '⭐ 学分' }).click()
  ok(await page.locator('.hud-ring').count() === 1, '孩子学分页出现等级环')
  ok(await page.locator('.hud-book').count() === 3, 'HUD 三本账（⭐ / 🪙 / 💛）都出现')
  ok(await page.getByText('本周获得').count() === 1 && await page.getByText('本周消费').count() === 1, 'HUD 显示本周获得 vs 消费')
  ok(await page.getByText(/只有 🪙 成就币和 💛 心意分能换东西/).count() === 1, '商店提示能力星不可消费')
  ok(await page.getByText('大件层').count() === 1, '兑换商店按三层分区显示（大件层）')
  ok(await page.getByText(/家长批准后生效/).count() === 1, '特权层显示审批说明')

  // ===== 孩子端成长页 =====
  await page.getByRole('button', { name: '🎯 成长' }).click()
  ok(await page.getByText('🏅 我的徽章墙').count() === 1, '成长页出现徽章墙')
  ok(await page.getByText('🤝 本周全家目标').count() === 1, '成长页出现本周全家目标')
  ok(await page.getByText(/一起去动物园/).count() >= 1, '孩子端只读看到家长设的达成约定')
  ok(await page.getByText('⭐ 能力星明细').count() === 1, '成长页出现能力星明细')
  ok(await page.getByText('家庭内榜', { exact: false }).count() >= 1, '原有自比较 / 家庭内榜保留（不被 C3 覆盖）')

  if (!process.exitCode) console.log('\n✓ smoke-c3：全部断言通过')
} catch (e) {
  console.error('✗ 脚本异常: ' + (e?.stack || e))
  process.exitCode = 1
} finally {
  await browser.close()
}
