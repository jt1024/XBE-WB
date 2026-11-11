import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { execSync } from 'node:child_process'

const URL = process.env.ONLINE_URL || 'https://kids-english-home.app.workbuddy.host/?sharecode=3ON7DDCKUO'

const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: true,
})
const page = await browser.newPage()
await page.goto(URL, { waitUntil: 'networkidle', timeout: 60000 })

const checks = []

// 1. 应用启动：能渲染出主标题
let booted = false
try {
  await page.getByText('英语自学屋').first().waitFor({ timeout: 15000 })
  booted = true
} catch {}
checks.push(['应用正常启动（出现「英语自学屋」）', booted])

// 2. 读取已部署构建清单，并比对本地 HEAD
const build = await page.evaluate(() => window.__BUILD__ || null)
checks.push(['构建清单已注入（window.__BUILD__）', !!build])
if (build) {
  console.log(`· 线上已部署 commit = ${build.commit}`)
  console.log(`· 线上构建时间   = ${build.time}`)
  let local = null
  try { local = execSync('git rev-parse HEAD').toString().trim() } catch {}
  if (local) {
    const match = local === build.commit
    console.log(`· 本地 HEAD       = ${local}（${match ? '一致 ✓' : '不一致 ✗'}）`)
    checks.push(['线上 commit 与本地 HEAD 一致', match])
  } else {
    console.log('· 本地无 git，跳过 commit 比对')
  }
}

// 3. 云端大模型流式可用（沿用原有链路）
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
checks.push(['云端大模型可流式返回', result.ok])
if (result.ok) console.log(`· 模型 ${result.model} 返回：${result.preview}`)
else console.log(`· 云模型不可用（${result.step}）：${result.msg}`)

await browser.close()

let failed = 0
for (const [name, ok] of checks) {
  console.log(`${ok ? '✅' : '❌'} ${name}`)
  if (!ok) failed++
}
if (failed) {
  console.error(`check-online 失败 ${failed} 项`)
  process.exit(1)
}
console.log('check-online 全部通过')
