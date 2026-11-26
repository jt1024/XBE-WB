// 响应式适配专项冒烟：验证关键断点下不出现横向溢出、宽屏容器正确放宽、
// 孩子端保持窄列（不被拉宽）、多列表格在手机上仍可读。
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'
import { BASE } from './_config.mjs'

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => { if (cond) log('✓ ' + m); else fail(m) }

/**
 * 页面级横向溢出检测：返回超宽元素摘要。
 * 排除位于 .table-wrap 内的元素——那些是「表格内容超出、被滚动容器正确裁剪」，
 * 属于预期行为，不是页面溢出（页面级是否溢出看 scrollWidth vs clientWidth）。
 */
const overflow = (page) => page.evaluate(() => {
  const de = document.documentElement
  const bad = []
  document.querySelectorAll('*').forEach((el) => {
    if (el.closest('.table-wrap')) return
    const r = el.getBoundingClientRect()
    if (r.width > 0 && (r.right > de.clientWidth + 2 || r.left < -2)) {
      bad.push(`${el.tagName}.${String(el.className || '').slice(0, 24)}`)
    }
  })
  return { cw: de.clientWidth, sw: de.scrollWidth, bad: [...new Set(bad)].slice(0, 6) }
})

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })

try {
  // ---- 1. 手机 375px：逐页检查无横向溢出 ----
  const phone = await browser.newPage({ viewport: { width: 375, height: 812 } })
  phone.on('dialog', (d) => d.accept(/PIN/.test(d.message()) ? (/家长/.test(d.message()) ? '1234' : '1111') : undefined))
  phone.on('pageerror', (e) => fail('页面报错: ' + e.message))
  await phone.goto(BASE, { waitUntil: 'networkidle' })
  await phone.evaluate(() => localStorage.clear())
  await phone.reload({ waitUntil: 'networkidle' })

  const inputs = phone.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await phone.getByRole('button', { name: '完成初始化' }).click()
  await phone.getByText('英语自学屋').first().waitFor()
  await enterParent(phone)
  await phone.getByRole('button', { name: '内容管理' }).click()
  await phone.locator('.tb-group-head').first().click()
  await phone.getByRole('button', { name: /^Unit 1 / }).first().click()
  await phone.getByRole('button', { name: 'CSV 批量导入' }).click()
  await phone.getByRole('button', { name: '填入示例' }).click()
  await phone.getByRole('button', { name: '导入', exact: true }).click()
  await phone.getByText(/导入完成：新增 6/).waitFor()

  const parentTabs = ['学习报告', '学习笔记', '学习计划', '学分商店', '兑换审批', '家庭设置']
  for (const t of parentTabs) {
    await phone.getByRole('button', { name: t }).click()
    await phone.waitForTimeout(120)
    const ov = await overflow(phone)
    ok(ov.sw <= ov.cw + 1, `手机 375px「${t}」无横向溢出（scrollW=${ov.sw} clientW=${ov.cw}）`)
    if (ov.bad.length) log(`  溢出元素: ${ov.bad.join(', ')}`)
  }

  // 词条表：多列表格在手机上保持可读列宽（可横向滑动），而不是压成竖排
  // 内容管理默认停在「教材总览」（折叠），需点开单元才进到词条列表
  await phone.getByRole('button', { name: '内容管理' }).click()
  await phone.waitForTimeout(150)
  await phone.locator('.tb-group-head').first().click()
  await phone.getByRole('button', { name: /^Unit 1 / }).first().click()
  await phone.waitForTimeout(200)
  const wideTable = phone.locator('.table-wrap.wide').first()
  ok(await wideTable.count() === 1, '手机端词条表有横向滚动容器')
  const wm = await wideTable.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }))
  ok(wm.sw > wm.cw && wm.sw >= 520, `手机端词条表保持可读列宽并可横滑（${wm.sw} > ${wm.cw}）`)
  const cell = await phone.locator('.table-wrap.wide td').first().evaluate((e) => e.getBoundingClientRect().width)
  ok(cell >= 90, `手机端词条单元格宽度正常（${Math.round(cell)}px，未被压成竖排）`)

  // 孩子端
  await phone.getByRole('button', { name: '退出', exact: true }).click()
  await phone.getByText('英语自学屋').first().waitFor()
  await enterKid(phone, '小达')
  await phone.getByText('今天要做的事').waitFor()
  let ov = await overflow(phone)
  ok(ov.sw <= ov.cw + 1, `手机 375px 孩子端首页无横向溢出（scrollW=${ov.sw}）`)
  await phone.getByRole('button', { name: '开始', exact: true }).first().click()
  await phone.locator('.flash-card').waitFor()
  ov = await overflow(phone)
  ok(ov.sw <= ov.cw + 1, '手机 375px 翻卡会话无横向溢出')
  await phone.close()

  // ---- 2. 平板 768px：栅格降为 2 列 ----
  const pad = await browser.newPage({ viewport: { width: 768, height: 1024 } })
  await pad.goto(BASE, { waitUntil: 'networkidle' })
  await pad.evaluate(() => localStorage.clear())
  await pad.reload({ waitUntil: 'networkidle' })
  const pi = pad.locator('input')
  await pi.nth(0).fill('Tad 家')
  await pi.nth(1).fill('1234')
  await pi.nth(2).fill('1234')
  await pi.nth(3).fill('小达')
  await pi.nth(4).fill('1111')
  await pad.getByRole('button', { name: '完成初始化' }).click()
  await pad.getByText('英语自学屋').first().waitFor()
  await enterParent(pad)
  await pad.getByRole('button', { name: '学分商店' }).click()
  await pad.waitForTimeout(150)
  const cols768 = await pad.locator('.grid4').first().evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length)
  ok(cols768 === 2, `平板 768px 四列栅格降为 2 列（实际 ${cols768} 列）`)
  ov = await overflow(pad)
  ok(ov.sw <= ov.cw + 1, '平板 768px 无横向溢出')
  await pad.close()

  // ---- 3. 宽屏 1920px：家长端容器放宽、孩子端保持窄列 ----
  const widePage = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  await widePage.goto(BASE, { waitUntil: 'networkidle' })
  await widePage.evaluate(() => localStorage.clear())
  await widePage.reload({ waitUntil: 'networkidle' })
  const wi = widePage.locator('input')
  await wi.nth(0).fill('Tad 家')
  await wi.nth(1).fill('1234')
  await wi.nth(2).fill('1234')
  await wi.nth(3).fill('小达')
  await wi.nth(4).fill('1111')
  await widePage.getByRole('button', { name: '完成初始化' }).click()
  await widePage.getByText('英语自学屋').first().waitFor()
  await enterParent(widePage)
  const parentW = await widePage.locator('.shell-parent').evaluate((e) => e.getBoundingClientRect().width)
  ok(parentW >= 1200, `宽屏 1920px 家长端容器放宽到 ${Math.round(parentW)}px`)
  ov = await overflow(widePage)
  ok(ov.sw <= ov.cw + 1, '宽屏 1920px 无横向溢出')

  // 孩子端容器不被拉宽（专注学习）
  await widePage.getByRole('button', { name: '退出', exact: true }).click()
  await widePage.getByText('英语自学屋').first().waitFor()
  await enterKid(widePage, '小达')
  await widePage.getByText('今天要做的事').waitFor()
  const kidW = await widePage.locator('.shell-kid').evaluate((e) => e.getBoundingClientRect().width)
  ok(kidW <= 760, `宽屏下孩子端保持窄列 ${Math.round(kidW)}px（不被拉宽）`)
  await widePage.close()

  console.log(`\n✓ smoke-responsive：全部断言通过`)
} catch (e) {
  fail('脚本异常: ' + (e?.stack || e))
} finally {
  await browser.close()
}
