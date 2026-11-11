import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'

const BASE = process.env.ONLINE_URL || 'https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO'
const ALLOW_RESET = process.env.ONLINE_RESET === '1'

const CHROME = chromePath()
const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage()
page.on('dialog', (d) => {
  const msg = d.message()
  if (/PIN/.test(msg)) return d.accept('1234').catch(() => {})
  return d.accept().catch(() => {})
})

try {
  await page.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 })
  const build = await page.evaluate(() => window.__BUILD__ || null)
  if (build) log(`线上已部署 commit=${build.commit} time=${build.time}`)
  else log('未检测到 window.__BUILD__（构建清单未注入）')

  if (!ALLOW_RESET) {
    // 安全路径：不清理生产数据，仅确认应用启动与构建清单
    const booted = await page.getByText('英语自学屋').first().waitFor({ timeout: 15000 }).then(() => true).catch(() => false)
    if (!booted) fail('线上应用未启动')
    else log('线上应用启动正常（未执行 localStorage.clear，需全量破坏性校验请设 ONLINE_RESET=1）')
  } else {
    // 破坏性路径：仅在显式确认时清理并重新初始化，用于发布后全量校验
    await page.evaluate(() => localStorage.clear())
    await page.reload({ waitUntil: 'networkidle' })
    const inputs = page.locator('input')
    await inputs.nth(0).fill('验证用')
    await inputs.nth(1).fill('1234')
    await inputs.nth(2).fill('1234')
    await inputs.nth(3).fill('测试')
    await inputs.nth(4).fill('1111')
    await page.getByRole('button', { name: '完成初始化' }).click()
    await page.getByText('家长', { exact: true }).waitFor()
    log('线上初始化通过')

    await page.getByText('家长', { exact: true }).click()
    await page.getByText('家长后台').waitFor()
    await page.getByRole('button', { name: '家庭设置' }).click()
    await page.getByText('数据备份').waitFor()

    const hasFile = await page.getByRole('button', { name: '导出 JSON（下载文件）' }).isVisible()
    const hasChooser = await page.getByRole('button', { name: '导入 JSON（选文件）' }).isVisible()
    const hasPaste = await page.getByRole('button', { name: '粘贴导入' }).isVisible()
    if (!hasFile || !hasChooser || !hasPaste) fail(`线上按钮缺失: 导出=${hasFile} 选文件=${hasChooser} 粘贴=${hasPaste}`)
    else log('线上已包含新备份按钮（导出下载 / 选文件导入 / 粘贴导入）')
    await page.screenshot({ path: 'docs/shot-online-backup.png', fullPage: true })
  }
} catch (e) {
  fail('验证中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}

if (process.exitCode) {
  console.error('check-online-backup 失败')
  process.exit(1)
}
console.log('check-online-backup 通过')
