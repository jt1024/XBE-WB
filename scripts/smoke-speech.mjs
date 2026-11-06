import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const CHROME = chromePath()
const MP3 = fs.readFileSync(path.join(os.tmpdir(), 'xbe-apple.mp3'))
const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 420, height: 900 } })
await page.addInitScript(() => {
  window.__ttsCalls = 0
  const orig = SpeechSynthesis.prototype.speak
  SpeechSynthesis.prototype.speak = function (...args) {
    window.__ttsCalls++
    return orig.apply(this, args)
  }
})
page.on('dialog', (d) => {
  const msg = d.message()
  if (/家长 PIN/.test(msg)) return d.accept('1234').catch(() => {})
  if (/PIN/.test(msg)) return d.accept('1111').catch(() => {})
  return d.accept().catch(() => {})
})
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

const dictRequests = []
await page.route('**/dictvoice**', async (route) => {
  dictRequests.push(route.request().url())
  if (process.env.FAIL_AUDIO === '1') return route.abort()
  await route.fulfill({ status: 200, contentType: 'audio/mpeg', body: MP3 })
})

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 初始化 + 导入示例内容，才能进翻卡
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await enterParent(page)
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.locator('.tb-group-head').first().click() // 教材总览默认折叠，先展开第一本
  await page.getByRole('button', { name: /^Unit 1 / }).first().click()
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 6/).waitFor()
  await page.getByRole('button', { name: '退出' }).click()
  await page.getByText('小达').click()
  await page.getByRole('button', { name: '开始' }).first().click()

  // 1. 单词点「听原音」→ 应请求在线 MP3，而不是 setTimeout 里的系统 TTS
  await page.getByRole('button', { name: '🔊 听原音' }).click()
  await page.waitForTimeout(1200)
  if (dictRequests.length === 0) fail('单词朗读没有走在线词典音频')
  else log(`单词朗读走在线 MP3：${dictRequests[0]}`)
  if (!/audio=/.test(dictRequests[0] ?? '')) fail('在线音频 URL 缺少 audio 参数')

  // 2. 在线音频可用时不应出现诊断条
  if (process.env.FAIL_AUDIO !== '1') {
    const diag = await page.locator('.speech-diag').isVisible().catch(() => false)
    if (diag) fail('音频正常时不应显示诊断条')
    else log('音频正常时无诊断条')
    const tts = await page.evaluate(() => window.__ttsCalls)
    if (tts !== 0) fail(`在线音频可用时不应再调系统 TTS，实际 ${tts} 次`)
    else log('在线音频可用时未重复调用系统 TTS')
  } else {
    const tts = await page.evaluate(() => window.__ttsCalls)
    if (tts === 0) fail('在线音频失败后没有降级到系统 TTS')
    else log(`在线音频失败 → 已降级调用系统 TTS ${tts} 次`)
    const diag = page.locator('.speech-diag')
    if (await diag.isVisible().catch(() => false)) log('诊断条：' + (await diag.innerText()).slice(0, 60))
    else log('系统 TTS 降级成功（无需诊断条）')
  }
  log('朗读路径测试通过')
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
