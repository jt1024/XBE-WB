import { chromium } from 'playwright-core'
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
const page = await browser.newPage()
let body = ''
page.on('response', async (r) => { if (r.url().endsWith('/.cloud/llm/models')) body = await r.text().catch(() => '') })
await page.goto('http://localhost:4173', { waitUntil: 'networkidle' })
await page.evaluate(async () => {
  const m = await import('/assets/' + '')
}).catch(() => {})
await page.waitForTimeout(1500)
console.log(body.slice(0, 2000))
await browser.close()
