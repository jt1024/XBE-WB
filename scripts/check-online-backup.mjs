import { chromium } from 'playwright-core'

const BASE = 'https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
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
  // 线上是独立 origin：先清空再快速初始化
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
} catch (e) {
  fail('验证中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
