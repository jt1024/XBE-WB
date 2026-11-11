/**
 * 回归：账号体系轻量方案（孩子 PIN 登录 / 头像昵称编辑 / 同步按钮显隐 / 三种登录方式）。
 * 1) 设了 PIN 的孩子：首次进入要输 PIN（错误 PIN 报错、正确进入），本会话记住免重输；
 * 2) 未设 PIN 的孩子：点头像直接进入；
 * 3) 未登录云账号时，孩子端与家长端顶栏不出现「同步数据」按钮；
 * 4) 家庭设置的云同步面板出现三种登录方式 seg，切「邮箱密码」出密码框；
 * 5) 家庭成员可编辑昵称 / 头像 / PIN，保存后生效。
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const CHROME = chromePath()

const log = (m) => console.log('· ' + m)
let pass = 0
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => { if (cond) { pass++; log('✓ ' + m) } else fail(m) }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 } })
const page = await ctx.newPage()
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 初始化：小达（带 PIN 1111）
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()

  // 一、孩子 PIN 登录
  ok(await page.getByText('点击进入 · 需要你的 PIN').count() === 1, '设了 PIN 的孩子卡片提示需要 PIN')
  await page.getByText('小达').first().click()
  const pinInput = page.locator('.pin-input')
  await pinInput.waitFor({ timeout: 3000 })
  ok(true, '点孩子卡片弹出 PIN 面板（没有浏览器原生弹窗）')
  await pinInput.fill('9999')
  await page.getByRole('button', { name: '进入' }).click()
  ok(await page.getByText('PIN 不正确，再试一次').count() === 1, '错误 PIN 有内联报错')
  await pinInput.fill('1111')
  await page.getByRole('button', { name: '进入' }).click()
  await page.getByText('小达 的英语小屋').waitFor({ timeout: 5000 })
  ok(true, '正确 PIN 后进入孩子端')
  ok(await page.getByRole('button', { name: /同步数据/ }).count() === 0, '未登录云账号：孩子端顶栏无「同步数据」按钮')

  // 二、本会话记住，切换身份后再进免 PIN
  await page.getByRole('button', { name: '切换身份' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await page.getByText('小达').first().click()
  await page.getByText('小达 的英语小屋').waitFor({ timeout: 5000 })
  ok(await page.locator('.pin-input').count() === 0, '本会话已验证过：再次进入免输 PIN')

  // 三、家长端：添加免 PIN 的二宝 + 编辑小达头像
  await page.getByRole('button', { name: '切换身份' }).click()
  await enterParent(page)
  ok(await page.getByRole('button', { name: /同步数据/ }).count() === 0, '未登录云账号：家长端顶栏无「同步数据」按钮')
  await page.getByRole('button', { name: '家庭设置' }).click()
  const segs = page.locator('.seg-row .seg')
  ok(await segs.count() === 3, '云同步登录面板出现三种方式（邮箱验证码 / 邮箱密码 / 手机验证码）')
  await page.locator('.seg', { hasText: '邮箱密码' }).click()
  ok(await page.locator('input[placeholder="密码"]').count() === 1, '切「邮箱密码」出现密码输入框')
  ok(await page.getByRole('button', { name: '获取验证码' }).count() === 0, '密码方式下不再显示验证码按钮')

  await page.getByRole('button', { name: '编辑', exact: true }).first().click()
  // 家庭卡里嵌套了编辑卡，取含「编辑孩子」的最内层（last）
  const editCard = page.locator('.card', { hasText: '编辑孩子' }).last()
  await editCard.locator('.avatar-pick span.on').waitFor({ timeout: 3000 })
  await editCard.locator('.avatar-pick span', { hasText: '🦁' }).click()
  await editCard.getByRole('button', { name: '保存', exact: true }).click()
  ok(await page.locator('td', { hasText: '🦁' }).count() >= 1, '头像编辑保存后表格生效')

  // 添加免 PIN 的二宝（「添加孩子」区第一个 input 是昵称）
  await page.locator('.grid4 input').first().fill('二宝')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  ok(await page.locator('td', { hasText: '二宝' }).count() >= 1, '免 PIN 孩子「二宝」添加成功')

  // 四、二宝免 PIN 直接进入
  await page.getByRole('button', { name: '退出' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await page.getByText('二宝').first().click()
  await page.getByText('二宝 的英语小屋').waitFor({ timeout: 5000 })
  ok(await page.locator('.pin-input').count() === 0, '未设 PIN 的孩子点头像直接进入')

  console.log(`\nSMOKE-ACCOUNT ${process.exitCode ? 'FAIL' : 'PASS'} · ${pass} 项通过`)
} catch (e) {
  fail('异常: ' + (e?.message ?? String(e)))
} finally {
  await browser.close()
}
