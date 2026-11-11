import { BASE } from './_config.mjs'
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import crypto from 'node:crypto'

const DATE = 'Tue, 03 Nov 2026 11:00:00 GMT'
const cfg = { appId: 'testapp', apiKey: '0123456789abcdef0123456789abcdef', apiSecret: 'fedcba9876543210fedcba9876543210' }

// 独立实现（Node 原生 crypto）作为对照
const origin = `host: ise-api.xfyun.cn\ndate: ${DATE}\nGET /v2/open-ise HTTP/1.1`
const sig = crypto.createHmac('sha256', cfg.apiSecret).update(origin, 'utf8').digest('base64')
const authOrigin = `api_key="${cfg.apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${sig}"`
const expectedAuth = Buffer.from(authOrigin, 'utf8').toString('base64')

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const page = await browser.newPage()
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForTimeout(600)
const url = await page.evaluate(({ cfg, DATE }) => window.__ise.buildAuthUrl(cfg, DATE), { cfg, DATE })
const got = new URL(url).searchParams.get('authorization')

console.log('签名原文:', JSON.stringify(origin))
console.log('对照签名 :', sig)
console.log('浏览器签名一致:', got === expectedAuth)
console.log('日期参数:', new URL(url).searchParams.get('date') === DATE)
console.log('authorization 解码一致:', Buffer.from(got, 'base64').toString('utf8') === authOrigin)

const checks = [
  ['浏览器签名与对照一致', got === expectedAuth],
  ['日期参数一致', new URL(url).searchParams.get('date') === DATE],
  ['authorization 解码一致', Buffer.from(got, 'base64').toString('utf8') === authOrigin],
]

let failed = 0
for (const [name, ok] of checks) {
  console.log(`${ok ? '✅' : '❌'} ${name}`)
  if (!ok) failed++
}
await browser.close()
if (failed) {
  console.error(`check-sign 失败 ${failed} 项`)
  process.exit(1)
}
console.log('check-sign 全部通过')
