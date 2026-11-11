import { BASE } from './_config.mjs'
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const page = await browser.newPage()
let body = ''
page.on('response', async (r) => { if (r.url().endsWith('/.cloud/llm/models')) body = await r.text().catch(() => '') })
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.evaluate(async () => {
  const m = await import('/assets/' + '')
}).catch(() => {})
await page.waitForTimeout(1500)
console.log(body.slice(0, 2000))

let parsed = null
try { parsed = JSON.parse(body) } catch {}
const checks = [
  ['models 响应非空', body.trim().length > 0],
  ['models 响应为合法 JSON', parsed !== null],
]
const arr = Array.isArray(parsed) ? parsed : (parsed && (parsed.data ?? parsed.models)) || null
if (parsed) {
  checks.push(['models 含可用列表', Array.isArray(arr)])
  if (Array.isArray(arr)) console.log(`模型数量: ${arr.length}`)
}

let failed = 0
for (const [name, ok] of checks) {
  console.log(`${ok ? '✅' : '❌'} ${name}`)
  if (!ok) failed++
}
await browser.close()
if (failed) {
  console.error(`check-ai(list-models) 失败 ${failed} 项`)
  process.exit(1)
}
console.log('check-ai(list-models) 全部通过')
