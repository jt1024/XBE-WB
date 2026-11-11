import { BASE } from './_config.mjs'
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'

const CHROME = chromePath()
const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage()
page.on('console', (m) => {
  const t = m.text()
  if (/error|fail|401|403/i.test(t)) console.log('[console]', t.slice(0, 200))
})
page.on('websocket', (ws) => {
  ws.on('socketerror', (e) => console.log('[ws] error:', String(e).slice(0, 120)))
})

const handshake = []
const cdp = await page.context().newCDPSession(page)
await cdp.send('Network.enable')
cdp.on('Network.webSocketHandshakeResponseReceived', (e) => {
  handshake.push(e.response.status)
})
cdp.on('Network.webSocketCreated', (e) => {
  handshake.push(`url=${e.url.slice(0, 60)}`)
})
cdp.on('Network.loadingFailed', (e) => {
  handshake.push(`failed=${e.errorText}/${e.blockedReason ?? '-'}`)
})

const fetched = await page.evaluate(async () => {
  try {
    const r = await fetch('https://ise-api.xfyun.cn/v2/open-ise')
    return `fetch ${r.status}`
  } catch (e) {
    return `fetch error: ${e.message}`
  }
})
console.log('页面内直连测试:', fetched)
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForTimeout(800)

const parsed = await page.evaluate(() => {
  const ise = window.__ise
  if (!ise) return { error: 'hook missing' }
  const sentenceXml = `<?xml version="1.0" encoding="UTF-8"?>
<xml_result>
  <read_sentence lan="en" type="study" version="7.0.0" total_score="84.5" accuracy_score="82.1" fluency_score="88.0" integrity_score="100">
    <rec_paper>
      <read_sentence total_score="84.5" accuracy_score="82.1" fluency_score="88.0" integrity_score="100">
        <sentence total_score="84.5">
          <word content="before" total_score="90.5" dp_message="0" />
          <word content="lunch" total_score="55.2" dp_message="128" />
        </sentence>
      </read_sentence>
    </rec_paper>
  </read_sentence>
</xml_result>`
  const wordXml = `<?xml version="1.0" encoding="UTF-8"?>
<xml_result>
  <read_word total_score="76" accuracy_score="74" fluency_score="80" integrity_score="100">
    <word content="apple" total_score="76" dp_message="0" />
  </read_word>
</xml_result>`
  return { sentence: ise.parseIseXml(sentenceXml), word: ise.parseIseXml(wordXml) }
})
console.log('句子解析:', JSON.stringify(parsed.sentence))
console.log('单词解析:', JSON.stringify(parsed.word))

const authUrl = await page.evaluate(async () => {
  return window.__ise.buildAuthUrl({ appId: '5f000000', apiKey: 'k'.repeat(32), apiSecret: 's'.repeat(32) })
})
console.log('鉴权 URL 前缀:', authUrl.slice(0, 90) + '…')
const auth = new URL(authUrl)
console.log('参数齐全:', ['authorization', 'date', 'host'].every((k) => auth.searchParams.get(k)))

const fail = await page.evaluate(async () => {
  const cfg = { appId: '5f000000', apiKey: 'k'.repeat(32), apiSecret: 's'.repeat(32) }
  const pcm = new Int16Array(16000 * 2)
  try {
    await window.__ise.evaluateSpeech(cfg, { pcm, text: 'apple' })
    return '没有报错（异常）'
  } catch (e) {
    return e.message
  }
})
console.log('假密钥请求的报错:', fail)
console.log('握手状态码:', handshake.filter(Boolean).join(', ') || '(未捕获)')

const checks = [
  ['ISE 钩子已挂载', !parsed.error],
  ['句子 XML 解析有效', !!parsed.sentence && !parsed.sentence.error],
  ['单词 XML 解析有效', !!parsed.word && !parsed.word.error],
  ['鉴权 URL 参数齐全', ['authorization', 'date', 'host'].every((k) => auth.searchParams.get(k))],
  ['假密钥请求被正确拒绝', !!fail && fail !== '没有报错（异常）'],
]

let failed = 0
for (const [name, ok] of checks) {
  console.log(`${ok ? '✅' : '❌'} ${name}`)
  if (!ok) failed++
}
await browser.close()
if (failed) {
  console.error(`check-ise 失败 ${failed} 项`)
  process.exit(1)
}
console.log('check-ise 全部通过')
