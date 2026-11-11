import { BASE } from './_config.mjs'
import { chromePath } from './browser.mjs'
/**
 * 讯飞评测协议契约测试：不连服务器，只按官方文档逐条断言帧结构。
 * 覆盖这次踩的坑：英文试题标记、固定 1280B 帧、结束帧不带音频。
 */
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: true,
})
const page = await browser.newPage()
await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForFunction(() => window.__ise?.buildSsbFrame, null, { timeout: 15000 })

const out = await page.evaluate(() => {
  const { buildSsbFrame, buildAudioFrames, iseKindOf } = window.__ise
  const cfg = { appId: 'APPID', apiKey: 'k', apiSecret: 's' }

  const wordSsb = buildSsbFrame(cfg, 'anything', iseKindOf('anything'))
  const sentSsb = buildSsbFrame(cfg, 'Do you need anything from the shop?', iseKindOf('Do you need anything from the shop?'))
  const phraseSsb = buildSsbFrame(cfg, 'before lunch', iseKindOf('before lunch'))

  const pcm = new Int16Array(1000) // 非 640 整数倍，专门测尾帧补齐
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(Math.sin(i / 5) * 8000)
  const frames = buildAudioFrames(pcm)

  const bytesOf = (b64) => atob(b64).length

  return {
    word: {
      category: wordSsb.business.category,
      text: wordSsb.business.text,
      ent: wordSsb.business.ent,
      aue: wordSsb.business.aue,
      auf: wordSsb.business.auf,
      rst: wordSsb.business.rst,
      unite: wordSsb.business.ise_unite,
      extra: wordSsb.business.extra_ability,
      status: wordSsb.data.status,
      hasBom: wordSsb.business.text.charCodeAt(0) === 0xfeff,
    },
    sentence: { category: sentSsb.business.category, text: sentSsb.business.text },
    phrase: { category: phraseSsb.business.category, text: phraseSsb.business.text },
    frames: frames.map((f) => ({
      aus: f.business.aus,
      status: f.data.status,
      bytes: f.data.data ? bytesOf(f.data.data) : 0,
    })),
  }
})

let failed = 0
const check = (name, cond, detail = '') => {
  console.log(`${cond ? '  ✅' : '  ❌'} ${name}${detail ? ' — ' + detail : ''}`)
  if (!cond) failed++
}

console.log('【单词帧】')
check('category = read_word', out.word.category === 'read_word', out.word.category)
check('text 带 UTF-8 BOM', out.word.hasBom)
check('text = [word]\\nanything', out.word.text === '\uFEFF[word]\nanything', JSON.stringify(out.word.text))
check('ent = en_vip', out.word.ent === 'en_vip', out.word.ent)
check('aue = raw', out.word.aue === 'raw', out.word.aue)
check('auf = audio/L16;rate=16000', out.word.auf === 'audio/L16;rate=16000', out.word.auf)
check('rst = entirety', out.word.rst === 'entirety', out.word.rst)
check('ise_unite = 1（百分制）', out.word.unite === '1', out.word.unite)
check('extra_ability = multi_dimension', out.word.extra === 'multi_dimension', out.word.extra)
check('参数帧 data.status = 0', out.word.status === 0, String(out.word.status))

console.log('【句子 / 词组帧】')
check('句子用 read_sentence', out.sentence.category === 'read_sentence', out.sentence.category)
check('句子 text = [content]\\n…', out.sentence.text === '\uFEFF[content]\nDo you need anything from the shop?', JSON.stringify(out.sentence.text))
check('词组（含空格）走 read_sentence', out.phrase.category === 'read_sentence', out.phrase.category)

console.log('【音频帧】')
const dataFrames = out.frames.filter((f) => f.aus !== 4)
const tail = out.frames[out.frames.length - 1]
check('帧数 = ceil(1000/640) + 1 结束帧', out.frames.length === 3, `${out.frames.length} 帧`)
check('首帧 aus=1 / status=1', dataFrames[0].aus === 1 && dataFrames[0].status === 1)
check('中间帧 aus=2 / status=1', dataFrames[1].aus === 2 && dataFrames[1].status === 1)
check('每帧音频都补齐到 1280 字节', out.frames.filter((f) => f.aus !== 4).every((f) => f.bytes === 1280), dataFrames.map((f) => f.bytes).join('/'))
check('结束帧 aus=4 / status=2', tail.aus === 4 && tail.status === 2, `aus=${tail.aus} status=${tail.status}`)
check('结束帧不带音频', tail.bytes === 0, `${tail.bytes} 字节`)

console.log('【结果 XML 解析（真实嵌套结构，来自官方文档示例）】')
// 官方文档原文结构：分数在 rec_paper 下的同名字节点上，题型根节点没有分数
const REAL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<xml_result>
  <read_sentence lan="cn" type="study" version="7,0,0,1024">
    <rec_paper>
      <read_sentence accuracy_score="100.000000" beg_pos="0" content="今天天气怎么样。" end_pos="150" except_info="0" fluency_score="87.620300" integrity_score="100.000000" is_rejected="false" phone_score="100.000000" time_len="150" total_score="92.511200">
        <sentence beg_pos="0" content="今天天气怎么样" end_pos="150" total_score="86.959984">
          <word beg_pos="0" content="今" end_pos="22" symbol="jin1" time_len="22">
            <syll beg_pos="0" content="今" dp_message="0" end_pos="22" rec_node_type="paper" symbol="jin1" time_len="21">
              <phone beg_pos="1" content="j" dp_message="0" end_pos="4" time_len="3"></phone>
            </syll>
          </word>
          <word beg_pos="22" content="天" end_pos="40" symbol="tian1" time_len="18" total_score="88.4" dp_message="0">
            <syll beg_pos="22" content="天" dp_message="0" end_pos="40" rec_node_type="paper" symbol="tian1" time_len="18"></syll>
          </word>
          <word beg_pos="93" content="样" end_pos="150" symbol="yang4" time_len="57" total_score="55.2" dp_message="128"></word>
        </sentence>
      </read_sentence>
    </rec_paper>
  </read_sentence>
</xml_result>`

const r1 = await page.evaluate((xml) => window.__ise.parseIseXml(xml), REAL_XML)
check('total_score 取 rec_paper 层（92.51，不是句子层的 86.96）', Math.abs(r1.total - 92.5112) < 0.01, String(r1.total))
check('accuracy = 100', Math.abs(r1.accuracy - 100) < 0.01, String(r1.accuracy))
check('fluency = 87.62', Math.abs(r1.fluency - 87.6203) < 0.01, String(r1.fluency))
check('integrity = 100', Math.abs(r1.integrity - 100) < 0.01, String(r1.integrity))
check('逐词分数解析（88.4 / 55.2，dp=128 替换）', r1.words.length === 3 && Math.abs(r1.words[1].score - 88.4) < 0.01 && r1.words[2].dp === 128, JSON.stringify(r1.words))
check('正常结果无 tip', r1.tip === null, String(r1.tip))

console.log('【引擎诊断解析】')
const NOISY_XML = REAL_XML
  .replace('except_info="0"', 'except_info="28673"')
  .replace('is_rejected="false"', 'is_rejected="true"')
const r2 = await page.evaluate((xml) => window.__ise.parseIseXml(xml), NOISY_XML)
check('is_rejected=true → 提示没听清', r2.tip?.includes('没听清') === true, r2.tip)

const QUIET_XML = REAL_XML.replace('except_info="0"', 'except_info="28673"')
const r3 = await page.evaluate((xml) => window.__ise.parseIseXml(xml), QUIET_XML)
check('except_info=28673 → 提示音量小', r3.tip?.includes('声音太小') === true, r3.tip)

// 兼容旧扁平结构（分数直接在题型根节点上）
const FLAT_XML = `<xml_result><read_sentence total_score="84.5" accuracy_score="90.5" fluency_score="80" integrity_score="88"><word content="apple" total_score="90.5" dp_message="0"></word></read_sentence></xml_result>`
const r4 = await page.evaluate((xml) => window.__ise.parseIseXml(xml), FLAT_XML)
check('兼容扁平结构（分数在根节点）', Math.abs(r4.total - 84.5) < 0.01 && Math.abs(r4.accuracy - 90.5) < 0.01, `total=${r4.total}`)

console.log('【单词题型缺流利度/完整度】')
// 英文 read_word 层只有 total_score / accuracy_score，没有 fluency_score / integrity_score
const WORD_XML = `<xml_result><read_word lan="en" type="study"><rec_paper><read_word accuracy_score="72" except_info="0" is_rejected="false" total_score="72.4"><word content="loud" total_score="72.4" dp_message="0"></word></read_word></rec_paper></read_word></xml_result>`
const r5 = await page.evaluate((xml) => window.__ise.parseIseXml(xml), WORD_XML)
check('单词 total/accuracy 正常', Math.abs(r5.total - 72.4) < 0.01 && Math.abs(r5.accuracy - 72) < 0.01, `total=${r5.total}`)
check('单词 fluency/integrity 为 null（界面显示 —）', r5.fluency === null && r5.integrity === null, `fluency=${r5.fluency} integrity=${r5.integrity}`)

await browser.close()

console.log(failed === 0 ? '\n全部通过' : `\n有 ${failed} 项不符合文档`)
process.exit(failed === 0 ? 0 : 1)
