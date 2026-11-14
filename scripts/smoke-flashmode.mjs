/**
 * 翻卡方向回归（11-14 改版：方向改由家长在「家庭设置」按孩子设定，孩子端只读受控）。
 *
 * 两档：'en2zh'（默认，只出英文正面，适合还不认汉字的幼儿）/ 'random'（英→中、中→英按卡混合）。
 * 重点验证：
 *  1) 设置写进 AppState 的 Kid.flashMode（随云同步），不再写本机 localStorage 偏好；
 *  2) 按孩子隔离：小达英→中、二宝随机，互不影响；孩子端没有任何切换入口；
 *  3) 随机档 zh2en 防泄题按卡生效（正面无英文 / 无听原音），方向表稳定、两向都出现；
 *  4) 家长改档后孩子端刷新即生效，且能改回。
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'

import { BASE } from './_config.mjs'
const CHROME = chromePath()

let passed = 0
const assert = (cond, msg) => {
  if (!cond) { console.error('✗ ' + msg); process.exitCode = 1 }
  else { passed++; console.log('· ' + msg) }
}
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1100 } })
const page = await ctx.newPage()
page.on('dialog', (d) => d.accept(/PIN/.test(d.message()) ? (/家长/.test(d.message()) ? '1234' : '1111') : undefined))
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

const readState = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))
const kidMode = (name) => page.evaluate((n) => {
  const s = JSON.parse(localStorage.getItem('english-home-v1'))
  return s.kids.find((k) => k.name === n)?.flashMode ?? 'en2zh'
}, name)
const oldLocalKeys = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('english-home-flash-mode')))
const cardText = () => page.locator('.flash-card').innerText()
const listenBtn = () => page.getByRole('button', { name: /听原音/ })
const modeChip = () => page.locator('.flash-mode .chip[data-flash-mode]')
const switchBtns = () => page.locator('.flash-mode button')

const gotoParentSettings = async () => {
  await page.getByRole('button', { name: '切换身份' }).click()
  await enterParent(page)
  await page.getByRole('button', { name: '家庭设置' }).click()
}
const backToRole = async () => {
  // 家长端顶栏是「退出」，孩子端顶栏是「切换身份」；会话里的「中途退出」不能误点，故用 exact
  const parentExit = page.getByRole('button', { name: '退出', exact: true })
  if (await parentExit.count() > 0) await parentExit.click()
  else await page.getByRole('button', { name: '切换身份' }).click()
  await page.getByText('英语自学屋').first().waitFor()
}

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // 初始化 + 导入示例词条（五上 Unit 1，6 条）
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await enterParent(page)
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.locator('.tb-group-head').first().click()
  await page.getByRole('button', { name: /^Unit 1 / }).first().click()
  await page.getByText('快速添加').waitFor()
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/导入完成：新增 6/).waitFor()

  // ---------- 家长设置：两档可控选项 ----------
  await page.getByRole('button', { name: '家庭设置' }).click()
  await page.locator('.grid4 input').first().fill('二宝')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  assert(await page.locator('td', { hasText: '二宝' }).count() >= 1, '家庭设置新增第二个孩子「二宝」（免 PIN）')

  const selectX = page.getByLabel('小达 的翻卡方向')
  const selectE = page.getByLabel('二宝 的翻卡方向')
  assert(await selectX.count() === 1 && await selectE.count() === 1, '每个孩子各有一个「翻卡方向」下拉')
  assert(await selectX.locator('option').count() === 2, '下拉只有两档（英 → 中 / 随机），没有单独的中 → 英')
  assert(await selectX.inputValue() === 'en2zh', '旧数据 / 未设置默认「英 → 中」')
  assert((await page.locator('td', { hasText: '不认汉字' }).count()) >= 1, '默认档写明适合「不认汉字」的孩子')

  await selectE.selectOption('random')
  assert(await kidMode('二宝') === 'random', '家长设置写入 AppState 的 Kid.flashMode=random')
  assert(await kidMode('小达') === 'en2zh', '小达仍为默认 en2zh（按孩子隔离，互不影响）')
  assert((await page.locator('td', { hasText: '认识汉字' }).count()) >= 1, '随机档写明适合「认识汉字」的孩子')
  assert((await oldLocalKeys()).length === 0, '不再写本机 english-home-flash-mode:* 偏好（设置随云同步）')

  // ---------- 孩子端小达：英 → 中，只读受控 ----------
  await backToRole()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  await page.getByRole('button', { name: '开始' }).first().click()
  await page.locator('.flash-card').waitFor()
  assert(await modeChip().getAttribute('data-flash-mode') === 'en2zh', '孩子端只读档位为 en2zh')
  assert((await modeChip().innerText()).includes('家长设置'), '孩子端标注「家长设置」')
  assert(await switchBtns().count() === 0, '孩子端翻卡区没有任何方向切换按钮')
  assert(await page.getByRole('button', { name: '中 → 英' }).count() === 0, '孩子端不再有「中 → 英」入口')
  assert(await page.getByRole('button', { name: '🎲 随机' }).count() === 0, '孩子端不再有「随机」入口')

  const firstEn = (await page.locator('.flash-card .en').innerText()).trim()
  assert(firstEn.length > 0, '英→中正面显示英文：' + firstEn)
  assert(await page.locator('.flash-card .zh.front-zh').count() === 0, '英→中正面不把中文当题面（幼儿读不懂汉字）')
  assert(await listenBtn().count() === 1, '英→中正面有「听原音」')
  assert((await cardText()).includes('点卡片翻面看中文'), '英→中提示为「翻面看中文」')
  assert(await page.locator('.flash-card .dir-chip').count() === 0, '固定档不显示逐卡方向标签')

  await page.locator('.flash-card').click()
  const flippedText = await cardText()
  assert(flippedText.includes(firstEn), '翻面仍显示英文')
  assert(flippedText.includes('例句：'), '翻面例句带「例句：」前缀')
  assert(await page.getByRole('button', { name: /认识/ }).count() === 1, '翻面出现「认识」作答按钮')
  await page.getByRole('button', { name: /认识/ }).click()
  await page.getByText(/第 2 \/ 5 个/).waitFor()
  const afterAnswer = await readState()
  assert(afterAnswer.progress.some((p) => p.seen >= 1), '固定档作答照常写入 SM-2 进度')
  assert(await page.locator('.flash-card .en').count() === 1, '作答后第 2 张仍是英文正面')
  assert(await listenBtn().count() === 1, '作答后第 2 张仍有「听原音」')
  await page.getByRole('button', { name: '中途退出' }).click()

  // ---------- 孩子端二宝：随机（按卡防泄题） ----------
  await backToRole()
  await enterKid(page, '二宝')
  await page.getByText('今天要做的事').waitFor()
  await page.getByRole('button', { name: '开始' }).first().click()
  await page.locator('.flash-card').waitFor()
  assert(await modeChip().getAttribute('data-flash-mode') === 'random', '二宝的孩子端只读档位为 random')
  assert((await modeChip().innerText()).includes('随机'), '孩子端显示「随机混合」')
  assert(await switchBtns().count() === 0, '随机档下孩子端同样没有切换按钮')
  assert(await page.locator('.flash-card .dir-chip').count() === 1, '随机档正面标出本张方向')

  const chips = []
  const seenDirs = new Set()
  for (let i = 0; i < 5; i++) {
    const chip = (await page.locator('.flash-card .dir-chip').innerText()).trim()
    chips.push(chip)
    seenDirs.add(chip)
    const zh2enCard = chip.includes('中 → 英')
    const front = await cardText()
    assert(
      zh2enCard
        ? await page.locator('.flash-card .zh.front-zh').count() === 1
        : await page.locator('.flash-card .en').count() === 1,
      `第 ${i + 1} 张（${chip}）正面语言与逐卡方向一致`,
    )
    assert(
      zh2enCard ? front.includes('点卡片翻面看英文') : front.includes('点卡片翻面看中文'),
      `第 ${i + 1} 张（${chip}）提示文案按卡切换`,
    )
    assert(
      zh2enCard ? await listenBtn().count() === 0 : await listenBtn().count() === 1,
      `第 ${i + 1} 张（${chip}）防泄题按卡生效：${zh2enCard ? '中→英正面隐藏「听原音」' : '英→中正面保留「听原音」'}`,
    )

    await page.locator('.flash-card').click()
    const enText = (await page.locator('.flash-card .en').first().innerText()).trim()
    assert(await listenBtn().count() === 1, `第 ${i + 1} 张翻面后「听原音」恢复`)
    assert((await cardText()).includes('例句：'), `第 ${i + 1} 张翻面仍显示例句`)
    await page.locator('.flash-card').click()
    const front2 = await cardText()
    assert(front2.includes(chip), `第 ${i + 1} 张翻面往返后方向稳定`)
    if (zh2enCard) assert(!front2.includes(enText), `第 ${i + 1} 张中→英正面不泄露英文答案 ${enText}`)
    if (i < 4) {
      await page.getByRole('button', { name: /下一个/ }).click()
      await page.locator('.flash-card .dir-chip').waitFor()
    }
  }
  assert(seenDirs.size === 2, '一组卡里两种方向都出现（成对交替，不会连出一片同向）')
  await page.getByRole('button', { name: /上一个/ }).click()
  assert((await page.locator('.flash-card .dir-chip').innerText()).trim() === chips[3], '翻回上一张方向不重新随机')
  await page.getByRole('button', { name: '中途退出' }).click()

  // ---------- 家长改档 → 孩子端刷新即生效 ----------
  await gotoParentSettings()
  await page.getByLabel('小达 的翻卡方向').selectOption('random')
  assert(await kidMode('小达') === 'random', '家长可把小达从英→中改到随机')
  assert((await oldLocalKeys()).length === 0, '改档仍不写本机偏好键')
  await backToRole()
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  await page.getByRole('button', { name: '开始' }).first().click()
  await page.locator('.flash-card').waitFor()
  assert(await modeChip().getAttribute('data-flash-mode') === 'random', '刷新/重进后孩子端立刻按家长新设置走')
  assert(await page.locator('.flash-card .dir-chip').count() === 1, '改档后新会话按卡生成方向')

  await page.reload({ waitUntil: 'networkidle' })
  await enterKid(page, '小达')
  await page.getByText('今天要做的事').waitFor()
  await page.getByRole('button', { name: '开始' }).first().click()
  await page.locator('.flash-card').waitFor()
  assert(await modeChip().getAttribute('data-flash-mode') === 'random', '刷新后设置持久化（存在 AppState 而非会话内存）')
  assert(await kidMode('小达') === 'random', '刷新后 Kid.flashMode 仍为 random')

  console.log(`\n✓ smoke-flashmode：${passed} 项断言全过`)
} catch (e) {
  fail('脚本异常：' + (e?.stack || e?.message || String(e)))
} finally {
  await browser.close()
}
