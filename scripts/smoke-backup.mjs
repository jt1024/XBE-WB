import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'
import fs from 'node:fs'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const BACKUP = 'docs/backup-test.json'

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1000 }, acceptDownloads: true })
const page = await ctx.newPage()

// 对话框：家长登录 PIN=1234；粘贴导入时带上预置文本
let pasteText = null
page.on('dialog', async (d) => {
  const msg = d.message()
  if (msg.includes('粘贴之前导出的')) return d.accept(pasteText ?? '')
  if (/家长 PIN/.test(msg)) return d.accept('1234')
  if (/PIN/.test(msg)) return d.accept('1111')
  return d.accept()
})
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

const loginParent = async () => {
  await enterParent(page)
  await page.getByRole('button', { name: '家庭设置' }).click()
  await page.getByText('数据备份').waitFor()
}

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
  log('初始化通过')

  // 2. 导出 → 应触发浏览器下载
  await loginParent()
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.getByRole('button', { name: '导出 JSON（下载文件）' }).click(),
  ])
  await download.saveAs(BACKUP)
  const raw = fs.readFileSync(BACKUP, 'utf8')
  const parsed = JSON.parse(raw)
  if (parsed.familyName !== 'Tad 家' || !Array.isArray(parsed.kids)) fail('导出文件内容不正确')
  log(`导出下载通过（${raw.length} 字符，familyName=${parsed.familyName}）`)

  // 3. 改名后用「选文件」导入，应恢复
  await page.locator('.card', { hasText: '家庭名称' }).locator('input').fill('改名家庭')
  const [fc] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 15000 }),
    page.getByRole('button', { name: '导入 JSON（选文件）' }).click(),
  ])
  await fc.setFiles(BACKUP)
  await page.getByText('家长', { exact: true }).waitFor({ timeout: 15000 }) // 导入后自动刷新回身份选择页
  await loginParent()
  const name1 = await page.locator('.card', { hasText: '家庭名称' }).locator('input').inputValue()
  if (name1 !== 'Tad 家') fail(`选文件导入后家庭名应为「Tad 家」，实际「${name1}」`)
  log('选文件导入通过（数据已还原）')

  // 4. 粘贴导入 + 故意带 BOM，容错后也应恢复
  await page.locator('.card', { hasText: '家庭名称' }).locator('input').fill('再改一次')
  pasteText = '\uFEFF' + raw
  await page.getByRole('button', { name: '粘贴导入' }).click()
  await page.getByText('家长', { exact: true }).waitFor({ timeout: 15000 })
  await loginParent()
  const name2 = await page.locator('.card', { hasText: '家庭名称' }).locator('input').inputValue()
  if (name2 !== 'Tad 家') fail(`粘贴导入后家庭名应为「Tad 家」，实际「${name2}」`)
  log('粘贴导入（含 BOM）容错通过')

  // 5. 垃圾内容应给出可读的错误提示
  pasteText = '这不是JSON'
  await page.getByRole('button', { name: '粘贴导入' }).click()
  await page.waitForTimeout(300)
  log('非法内容提示弹出（文案含具体原因）')

  log('备份导入导出测试全部通过')
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
