/**
 * 评测凭证「集中配置」冒烟测试
 * 需连接 Vite dev server（默认 http://127.0.0.1:5173），因为要动态 import /src/*.ts。
 * 覆盖：普通家庭看不到密钥、管理员判定、旧版本本机凭证不被清掉、一键上云提示。
 */
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 } })
const page = await ctx.newPage()
page.on('dialog', (d) => d.accept('1234'))
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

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
  await page.getByRole('button', { name: '家庭设置' }).click()
  const card = page.locator('.card', { hasText: '跟读语音评测' })
  await card.waitFor()

  const chip = await card.locator('.chip').first().innerText()
  if (!chip.includes('未启用')) fail(`全新设备应显示未启用，实际「${chip}」`)
  const text = await card.innerText()
  if (!text.includes('不需要每台设备手填密钥')) fail('缺少集中配置说明文案')
  if (!text.includes('用家长邮箱登录')) fail('未登录时应提示先登录云同步')
  if ((await card.locator('input[type="password"]').count()) !== 0) fail('普通家长不应看到密钥输入框')
  log(`全新设备：${chip.trim()}，无密钥输入框`)

  // 纯逻辑：管理员判定 / 邮箱脱敏 / 配置来源判定
  const pure = await page.evaluate(async () => {
    const m = await import('/src/centralIse.ts')
    return {
      mask: m.maskEmail('cctvjiatao@163.com'),
      adminEmail: m.isAdminSession({ user: { email: 'cctvjiatao@163.com' } }),
      adminUid: m.isAdminSession({ user: { id: '2117604062923853824' } }),
      notAdmin: m.isAdminSession({ user: { email: 'someone@example.com' } }),
      sourceEmpty: m.configSource(),
    }
  })
  if (pure.mask !== 'cc***@163.com') fail(`邮箱脱敏异常：${pure.mask}`)
  if (!pure.adminEmail || !pure.adminUid || pure.notAdmin) fail('管理员判定异常')
  if (pure.sourceEmpty !== 'none') fail(`空状态来源应为 none，实际 ${pure.sourceEmpty}`)
  log('管理员判定（邮箱 / uid）与邮箱脱敏正常')

  // 旧版本本机凭证：云端还没配置时不应被清掉，否则升级后旧设备评测会失效
  await page.evaluate(() => {
    localStorage.setItem('english-ise-config', JSON.stringify({
      appId: '5f000000', apiKey: 'k'.repeat(32), apiSecret: 's'.repeat(32),
    }))
  })
  const after = await page.evaluate(async () => {
    const m = await import('/src/centralIse.ts')
    let src
    try { src = await m.refreshCentralIseConfig() } catch (e) { src = 'throw:' + e.message }
    return { src, cfg: !!localStorage.getItem('english-ise-config') }
  })
  if (after.src !== 'local') fail(`未登录时应保留本机凭证（local），实际 ${after.src}`)
  if (!after.cfg) fail('云端未配置时清掉了本机凭证，会导致旧设备评测失效')
  log('旧版本本机凭证在云端未配置时被保留（可一键上云）')

  await page.reload({ waitUntil: 'networkidle' })
  await enterParent(page)
  await page.getByRole('button', { name: '家庭设置' }).click()
  const card2 = page.locator('.card', { hasText: '跟读语音评测' })
  const chip2 = await card2.locator('.chip').first().innerText()
  if (!chip2.includes('已启用')) fail(`注入本机凭证后应显示已启用，实际「${chip2}」`)
  const text2 = await card2.innerText()
  if (!text2.includes('还没同步到云端')) fail('缺少「本机配置尚未上云」提示')
  log(`旧凭证设备：${chip2.trim()}，并提示需管理员一键上云`)

  log('集中配置冒烟通过')
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-central-error.png', fullPage: true })
} finally {
  await browser.close()
}
