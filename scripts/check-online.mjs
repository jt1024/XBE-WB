import { chromePath } from './browser.mjs'
/**
 * 线上域名自检：验证云端大模型在正式域名下能真正流式返回（本地 localhost 曾被 Origin 校验拦住）。
 * 直接 import 页面自身的 cloud 模块，走与「智能补全」完全相同的链路。
 */
import { chromium } from 'playwright-core'

const URL = 'https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO'
const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: true,
})
const page = await browser.newPage()
await page.goto(URL, { waitUntil: 'networkidle', timeout: 60000 })

const result = await page.evaluate(async () => {
  try {
    const mod = await import('/src/cloud.ts')
    const cloud = mod.cloud
    const models = await cloud.llm.models.list()
    const usable = models.filter((m) => m.disabled !== true)
    if (!usable.length) return { ok: false, step: 'models', msg: '没有可用模型' }
    let text = ''
    for await (const chunk of cloud.llm.chat.completions.create({
      model: usable[0].id,
      messages: [{ role: 'user', content: '只回复两个字：你好' }],
      stream: true,
      temperature: 0.1,
    })) {
      text += chunk.choices?.[0]?.delta?.content ?? ''
    }
    return { ok: true, model: usable[0].id, preview: text.slice(0, 40) }
  } catch (e) {
    return { ok: false, step: 'chat', msg: String(e?.message ?? e).slice(0, 200) }
  }
})
await browser.close()

if (result.ok) {
  console.log(`✅ 正式域名下云端模型可用（model=${result.model}）`)
  console.log(`   返回内容：${result.preview}`)
} else {
  console.log(`❌ 云端模型不可用（${result.step}）：${result.msg}`)
  process.exit(1)
}
