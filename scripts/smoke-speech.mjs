import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const CHROME = chromePath()
// 夹具放在系统临时目录，会被系统清理；缺失时自动从公开词典重拉一份，
// 否则整套回归会以一个与代码无关的 ENOENT 挂掉（11-09 曾发生）。
const mp3Path = path.join(os.tmpdir(), 'xbe-apple.mp3')
if (!fs.existsSync(mp3Path)) {
  const res = await fetch('https://dict.youdao.com/dictvoice?audio=apple&type=2')
  if (!res.ok) throw new Error(`音频夹具缺失且无法重新下载（HTTP ${res.status}）：${mp3Path}`)
  fs.writeFileSync(mp3Path, Buffer.from(await res.arrayBuffer()))
  console.log('· 音频夹具已从词典重新下载')
}
const MP3 = fs.readFileSync(mp3Path)
const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const FAIL_AUDIO = process.env.FAIL_AUDIO === '1'

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const page = await browser.newPage({ viewport: { width: 420, height: 900 } })
// 用可控 stub 模拟两类设备：
//   __ttsMode='ok'     → 桌面 Chrome/Safari，speak() 真发声（onstart/onend 都会触发）
//   __ttsMode='silent' → 手机内置 WebView，speak() 调用成功但永远静默
await page.addInitScript(() => {
  window.__ttsCalls = 0
  window.__ttsTexts = []
  window.__ttsMode = 'ok'
  const proto = window.SpeechSynthesis && window.SpeechSynthesis.prototype
  if (proto) {
    proto.speak = function (u) {
      window.__ttsCalls++
      window.__ttsTexts.push((u && u.text) || '')
      if (window.__ttsMode === 'silent') return
      if (typeof u.onstart === 'function') u.onstart({})
      setTimeout(() => { if (typeof u.onend === 'function') u.onend({}) }, 30)
    }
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
  if (FAIL_AUDIO) return route.abort()
  await route.fulfill({ status: 200, contentType: 'audio/mpeg', body: MP3 })
})
const wordsOf = (from) => dictRequests.slice(from).map((u) =>
  decodeURIComponent((u.match(/audio=([^&]+)/) || [])[1] || ''))

const LONG = 'The school groups students by ability and provides extra support after class.'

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
  await enterKid(page, '小达')
  await page.getByRole('button', { name: '开始' }).first().click()

  // 1. 单词点「听原音」→ 应请求在线 MP3，不碰系统 TTS
  await page.getByRole('button', { name: '🔊 听原音' }).click()
  await page.waitForTimeout(1200)
  if (dictRequests.length === 0) fail('单词朗读没有走在线词典音频')
  else log(`单词朗读走在线 MP3：${dictRequests[0]}`)
  if (!/audio=/.test(dictRequests[0] ?? '')) fail('在线音频 URL 缺少 audio 参数')
  const ttsAfterWord = await page.evaluate(() => window.__ttsCalls)
  if (!FAIL_AUDIO) {
    if (ttsAfterWord !== 0) fail(`纯单词不应调用系统 TTS，实际 ${ttsAfterWord} 次`)
    else log('纯单词未调用系统 TTS')
  }
  await page.evaluate(async () => (await import('/src/kid/speech.tsx')).stopSpeaking())

  // 2. 在线音频可用时不应出现诊断条；失败时降级到系统 TTS
  if (!FAIL_AUDIO) {
    const diag = await page.locator('.speech-diag').isVisible().catch(() => false)
    if (diag) fail('音频正常时不应显示诊断条')
    else log('音频正常时无诊断条')
  } else {
    const tts = await page.evaluate(() => window.__ttsCalls)
    if (tts === 0) fail('在线音频失败后没有降级到系统 TTS')
    else log(`在线音频失败 → 已降级调用系统 TTS ${tts} 次`)
    const diag = page.locator('.speech-diag')
    if (await diag.isVisible().catch(() => false)) log('诊断条：' + (await diag.innerText()).slice(0, 60))
    else log('系统 TTS 降级成功（无需诊断条）')
  }

  // 3. 设备能整段读 → 词组必须整段连读，不拆词（用户 11-11 12:30 反馈的核心诉求）
  if (!FAIL_AUDIO) {
    const beforePhrase = dictRequests.length
    const phrase = await page.evaluate(async () => {
      const m = await import('/src/kid/speech.tsx')
      window.__ttsCalls = 0
      window.__ttsTexts = []
      await m.speak('ability grouping')
      return { tts: window.__ttsCalls, texts: window.__ttsTexts.slice(), cap: localStorage.getItem('xb-tts-capability') }
    })
    if (phrase.tts !== 1) fail(`桌面词组应整段读一次 TTS，实际 ${phrase.tts} 次`)
    else log('桌面词组整段朗读：TTS 调用 1 次')
    if (phrase.texts[0] !== 'ability grouping') {
      fail(`整段朗读应传完整词组，实际 ${JSON.stringify(phrase.texts)}`)
    } else log('TTS 收到完整词组 ability grouping（没有拆词）')
    if (dictRequests.length !== beforePhrase) fail('桌面词组不应再请求逐词 MP3')
    else log('桌面词组未请求逐词 MP3')
    if (!phrase.cap || JSON.parse(phrase.cap).state !== 'ok') fail('真发声后应把设备标记为 ok')
    else log('能力探测写入缓存：ok')
  }

  // 4. 拆词函数：标点、连字符、整句都拆成词典可播的纯单词
  const split = await page.evaluate(async () => {
    const m = await import('/src/kid/speech.tsx')
    return {
      phrase: m.splitSpeakableWords('ability grouping'),
      sentence: m.splitSpeakableWords('There are twelve months in a year.'),
      punct: m.splitSpeakableWords('fast-food / e-mail!'),
    }
  })
  if (split.phrase.join(',') !== 'ability,grouping') fail(`拆词（词组）不符：${split.phrase.join(',')}`)
  else log('拆词：ability grouping → ability / grouping')
  if (split.sentence.length !== 7 || split.sentence[6] !== 'year') {
    fail(`拆词（整句去标点）不符：${split.sentence.join(',')}`)
  } else log('拆词：整句 7 词、句点已去除')
  if (split.punct.join(',') !== 'fast-food,e-mail') fail(`拆词（连字符/标点）不符：${split.punct.join(',')}`)
  else log('拆词：连字符保留、标点去除')

  // 5. 桌面长例句同样整段连读，不因这次修复退化
  if (!FAIL_AUDIO) {
    const beforeLong = dictRequests.length
    const longTts = await page.evaluate(async (sentence) => {
      const m = await import('/src/kid/speech.tsx')
      window.__ttsCalls = 0
      window.__ttsTexts = []
      await m.speak(sentence)
      return { tts: window.__ttsCalls, text: window.__ttsTexts[0] }
    }, LONG)
    if (longTts.tts === 0) fail('桌面长句没有走系统 TTS')
    else log(`桌面长句整段朗读（调用 ${longTts.tts} 次）`)
    if (longTts.text !== LONG) fail('长句 TTS 文本不完整')
    if (dictRequests.length !== beforeLong) fail('桌面长句不应额外请求逐词 MP3')
    else log('桌面长句未触发逐词 MP3')
  }

  if (!FAIL_AUDIO) {
    // 6. 模拟手机内置浏览器静默：首次点读做一次探测 → 1 秒后回落逐词 MP3，结论缓存
    await page.evaluate(async () => {
      const m = await import('/src/kid/speech.tsx')
      m.setSpeakMode('auto') // 清能力缓存，回到「这台设备第一次点读」
      window.__ttsMode = 'silent'
    })
    const beforeSilent = dictRequests.length
    const first = await page.evaluate(async () => {
      const m = await import('/src/kid/speech.tsx')
      window.__ttsCalls = 0
      const t0 = performance.now()
      await m.speak('ability grouping')
      return {
        ms: Math.round(performance.now() - t0),
        tts: window.__ttsCalls,
        cap: localStorage.getItem('xb-tts-capability'),
      }
    })
    const firstWords = wordsOf(beforeSilent)
    if (first.tts !== 1) fail(`静默设备首次点读应探测一次 TTS，实际 ${first.tts} 次`)
    else log('静默设备首次点读：TTS 探测 1 次')
    if (firstWords.join(',') !== 'ability,grouping') {
      fail(`静默设备应回落逐词 MP3，实际 ${firstWords.join(' → ') || '无请求'}`)
    } else log(`TTS 静默 → 自动回落逐词 MP3（耗时 ${first.ms} ms）`)
    if (!first.cap || JSON.parse(first.cap).state !== 'silent') fail('应把设备标记为 silent')
    else log('能力探测写入缓存：silent')

    // 7. 已判定静默的设备：第二次点读零等待、零 TTS，直接逐词播
    const beforeSecond = dictRequests.length
    const secondTts = await page.evaluate(async () => {
      const m = await import('/src/kid/speech.tsx')
      window.__ttsCalls = 0
      const t0 = performance.now()
      await m.speak('ability grouping')
      return { tts: window.__ttsCalls, ms: Math.round(performance.now() - t0) }
    })
    if (secondTts.tts !== 0) fail(`已判定静默的设备不应再调 TTS，实际 ${secondTts.tts} 次`)
    else log('二次点读未再调 TTS（不再等 1 秒探测）')
    if (wordsOf(beforeSecond).join(',') !== 'ability,grouping') fail('二次点读应直接逐词连播 MP3')
    else log(`二次点读直接逐词连播（耗时 ${secondTts.ms} ms）`)

    // 8. 彻底没有 speechSynthesis 的浏览器：长句也要能回落到逐词 MP3
    const beforeNoTts = dictRequests.length
    await page.evaluate(async (sentence) => {
      const m = await import('/src/kid/speech.tsx')
      m.setSpeakMode('auto')
      const original = window.speechSynthesis
      Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true })
      try {
        const p = m.speak(sentence)
        await new Promise((r) => setTimeout(r, 1200))
        m.stopSpeaking()
        await p
      } finally {
        // 部分 Chrome 版本 speechSynthesis 是 window 自有属性，delete 后不会从原型链恢复
        Object.defineProperty(window, 'speechSynthesis', { value: original, configurable: true, writable: true })
      }
    }, LONG)
    const noTtsCount = dictRequests.length - beforeNoTts
    if (noTtsCount === 0) fail('无 TTS 浏览器长句没有回落到逐词 MP3')
    else log(`无 TTS 浏览器长句回落逐词 MP3：已发出 ${noTtsCount} 段`)

    // 9. 手动覆盖：强制逐词 / 强制整句 / 恢复自动，三态循环
    const forced = await page.evaluate(async () => {
      const m = await import('/src/kid/speech.tsx')
      window.__ttsMode = 'ok'
      m.setSpeakMode('chain')
      window.__ttsCalls = 0
      await m.speak('ability grouping')
      const chainTts = window.__ttsCalls
      m.setSpeakMode('tts')
      window.__ttsCalls = 0
      await m.speak('ability grouping')
      const ttsTts = window.__ttsCalls
      m.setSpeakMode('auto')
      const cycle = [m.flipSpeakMode(), m.flipSpeakMode(), m.flipSpeakMode()]
      return { chainTts, ttsTts, cycle, mode: m.getSpeakMode() }
    })
    if (forced.chainTts !== 0) fail('强制逐词模式仍调用了系统 TTS')
    else log('强制逐词：跳过 TTS，直接连播 MP3')
    if (forced.ttsTts !== 1) fail('强制整句模式没有调用系统 TTS')
    else log('强制整句：即使曾被判静默也整段朗读')
    if (forced.cycle.join(',') !== 'tts,chain,auto' || forced.mode !== 'auto') {
      fail(`朗读方式三态循环不符：${forced.cycle.join(',')} / ${forced.mode}`)
    } else log('三态循环：auto → tts → chain → auto')
  }

  log('朗读路径测试通过' + (FAIL_AUDIO ? '（在线音频失败模式）' : ''))
} catch (e) {
  fail('测试中断: ' + e.message)
  await page.screenshot({ path: 'docs/shot-error.png', fullPage: true })
} finally {
  await browser.close()
}
