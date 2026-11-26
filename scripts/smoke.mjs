import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'

import { BASE } from './_config.mjs'
const CHROME = chromePath()

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1000 } })
const page = await ctx.newPage()

page.on('dialog', async (d) => {
  const msg = d.message()
  if (/家长 PIN/.test(msg)) return d.accept('1234')
  if (/PIN/.test(msg)) return d.accept('1111')
  return d.accept()
})
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 1. 首次初始化
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  log('首次初始化通过')

  // 2. 进入家长后台（默认落在学习报告页）
  await enterParent(page)
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.locator('.tb-group-head').first().click() // 教材总览默认折叠，先展开第一本
  await page.getByRole('button', { name: /^Unit 1 / }).first().click()
  await page.getByText('快速添加').waitFor()
  log('家长 PIN 登录通过')

  // 3. 批量导入示例内容
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 6/).waitFor()
  log('CSV 批量导入通过（6 条）')

  // 4. 学习计划
  await page.getByRole('button', { name: '学习计划' }).click()
  await page.getByText(/每日学习量/).waitFor()
  log('学习计划页正常')

  // 5. 加一个兑换商品
  await page.getByRole('button', { name: '学分商店' }).click()
  await page.getByLabel('商品名称').fill('冰淇淋')
  await page.getByLabel('商品所需学分').fill('1')
  // 11-26 起即时层申请即到账；本脚本要覆盖家长审批链路，故显式选特权层
  await page.getByLabel('商品层级').selectOption('privilege')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await page.getByText('冰淇淋').first().waitFor()
  log('商品上架通过')

  // 6. 退出，孩子登录
  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  log('孩子 PIN 登录通过')

  // 7. 做完翻卡任务
  await page.getByRole('button', { name: '开始' }).first().click()
  for (let i = 0; i < 5; i++) {
    await page.locator('.flash-card').click()
    await page.getByRole('button', { name: /认识/ }).click()
  }
  await page.getByText(/本组完成/).waitFor()
  log('翻卡 5 张完成')
  await page.getByRole('button', { name: /领取学分/ }).click()
  await page.getByText(/已领取|完成/).first().waitFor()

  // 8. 校验学分与任务状态
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))
  const kidId = state.kids[0].id
  const total = state.ledger.filter((e) => e.kidId === kidId).reduce((a, e) => a + e.delta, 0)
  const doneTasks = state.logs[0].tasks.filter((t) => t.done).length
  if (total !== 2) fail(`学分应为 2，实际 ${total}`)
  if (doneTasks !== 1) fail(`应完成 1 项任务，实际 ${doneTasks}`)
  log(`学分记账正确：${total} 分，任务完成 ${doneTasks} 项`)

  // 9. 兑换申请 -> 家长审批
  await page.getByRole('button', { name: '⭐ 学分' }).click()
  await page.getByText('兑换商店').waitFor()
  const before = await page.locator('.num').first().innerText()
  log(`学分页可用余额：${before}`)
  await page.getByRole('button', { name: '申请兑换' }).first().click()
  await page.getByText('等待家长批准').first().waitFor()
  log('兑换申请提交通过')

  await page.screenshot({ path: 'docs/shot-kid.png', fullPage: true })
  await page.getByRole('button', { name: /切换身份/ }).click()
  await enterParent(page)
  await page.getByRole('button', { name: /兑换审批/ }).click()
  await page.getByRole('heading', { name: /待审批/ }).waitFor()
  await page.getByRole('button', { name: '批准并扣分' }).click()
  await page.getByRole('button', { name: /兑换审批/ }).click()
  const after = await page.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('english-home-v1'))
    const kidId = st.kids[0].id
    return {
      status: st.redemptions[0]?.status,
      total: st.ledger.filter((e) => e.kidId === kidId).reduce((a, e) => a + e.delta, 0),
    }
  })
  if (after.status !== 'approved') fail(`兑换状态应为 approved，实际 ${after.status}`)
  if (after.total !== 1) fail(`审批扣分后应为 1 分，实际 ${after.total}`)
  log(`家长审批通过：兑换状态 ${after.status}，余额扣至 ${after.total}`)
  await page.screenshot({ path: 'docs/shot-parent.png', fullPage: true })

  log('冒烟测试全部通过')
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
