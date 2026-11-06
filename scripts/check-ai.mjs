import { chromePath } from './browser.mjs'
/**
 * 快速添加（AI 自动分类补全）链路验证。
 * 内置一个 OpenAI 兼容的本地 mock 模型服务，验证 粘贴 → 补全 → 预览 → 入库 全链路，
 * 不依赖真实云端模型（localhost 下云端 LLM 有 Origin 限制）。
 */
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const MOCK_PORT = 5199

// mock：单词（无空格）→ word；问句/句号结尾 → sentence；其余 → phrase
function classify(en) {
  if (!en.includes(' ')) return 'word'
  if (/[?.!]$/.test(en)) return 'sentence'
  return 'phrase'
}

const server = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', '*')
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
  let body = ''
  req.on('data', (d) => (body += d))
  req.on('end', () => {
    let items = []
    try {
      const payload = JSON.parse(body)
      const userMsg = payload.messages?.find((m) => m.role === 'user')?.content ?? ''
      // 词条 JSON 数组在提示词最后一行（前面的说明文字里含有字面 [...]）
      const arrText = userMsg.slice(userMsg.lastIndexOf('\n[') + 1)
      const inputs = JSON.parse(arrText)
      items = inputs.map((i) => {
        const type = classify(i.en)
        return {
          en: i.en,
          type,
          zh: `${type}的中文释义`,
          ipa: type === 'word' ? '/mɒk/' : '',
          example: `Mock example for ${i.en.replace(/[?.!]$/, '')}.`,
          exampleZh: '示例翻译。',
        }
      })
    } catch { /* 返回空 items 让前端报解析错误 */ }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items }) } }] }))
  })
})
server.listen(MOCK_PORT)

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const page = await browser.newPage({ viewport: { width: 1100, height: 1200 } })
page.on('dialog', (d) => d.accept('1234'))
page.on('pageerror', (e) => console.log('页面错误:', e.message))

let failed = false
try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  // 注入 mock 模型配置，避免依赖真实云端/Key
  await page.evaluate((port) => {
    localStorage.setItem('english-ai-config', JSON.stringify({ mode: 'key', baseUrl: `http://localhost:${port}/v1`, apiKey: 'mock', model: 'mock' }))
  }, MOCK_PORT)
  await page.reload({ waitUntil: 'networkidle' })

  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await enterParent(page)
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.locator('.tb-group-head').first().click() // 教材总览默认折叠，先展开第一本
  await page.getByRole('button', { name: /^Unit 1 / }).first().click()
  await page.getByText('快速添加').waitFor()
  console.log('✓ 快速添加界面渲染')

  // 混合输入：单词 + 词组 + 句子，验证自动分类
  await page.locator('textarea').first().fill('water\nlook after\nHow was your weekend?')
  await page.getByRole('button', { name: /补全并核对/ }).click()
  await page.getByText('补全结果').waitFor({ timeout: 15000 })
  const draftCard = page.locator('.card').filter({ hasText: '补全结果' })
  const types = await draftCard.locator('select').evaluateAll((els) => els.map((e) => e.value))
  console.log('✓ 补全结果出现，自动分类:', JSON.stringify(types))
  if (JSON.stringify(types) !== JSON.stringify(['word', 'phrase', 'sentence'])) {
    console.log('△ 分类与预期不符（预期 word/phrase/sentence）')
    failed = true
  }
  await page.screenshot({ path: 'docs/shot-quick-add.png', fullPage: true })

  // 确认入库 → 落到当前单元（Unit 1）
  await draftCard.getByRole('button', { name: '全部确认入库' }).click()
  await page.getByText(/已入库 3 条/).waitFor({ timeout: 8000 })
  const st = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('english-home-v1'))
    const u1 = s.units.find((u) => u.name.includes('Unit 1'))
    const items = s.items.filter((i) => i.unitId === u1.id)
    return { count: items.length, types: items.map((i) => i.type) }
  })
  console.log('✓ 入库到 Unit 1:', st.count, '条', JSON.stringify(st.types))
  if (st.count !== 3) failed = true

  await page.getByRole('button', { name: '家庭设置' }).click()
  await page.getByRole('heading', { name: '☁️ 云同步' }).waitFor()
  console.log('✓ 云同步面板渲染')
  await page.screenshot({ path: 'docs/shot-sync.png', fullPage: true })
} catch (e) {
  failed = true
  console.log('中断:', e.message)
  await page.screenshot({ path: 'docs/shot-ai-error.png', fullPage: true })
} finally {
  await browser.close()
  server.close()
}
process.exit(failed ? 1 : 0)
