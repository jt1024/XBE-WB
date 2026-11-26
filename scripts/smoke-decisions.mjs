/**
 * 11-26 八项拍板的浏览器接线冒烟：
 *  1) 初始化按孩子问识字情况 → Kid.flashMode；
 *  2) 学段默认表 / 家长覆盖 / 恢复默认；
 *  3) 家长端常驻朗读方式开关；
 *  4) 心意分 24h 撤销；
 *  5) 即时层自动到账 + 商品有效期；
 *  6) 习惯徽章自评 / 家长确认；
 *  7) 亲子同词挑战只对比不进榜。
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent, enterKid } from './enter-parent.mjs'
import { BASE } from './_config.mjs'

const ok = (cond, m) => {
  if (cond) console.log('· ' + m)
  else { console.error('✗ ' + m); process.exitCode = 1 }
}
const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1400 } })
const page = await ctx.newPage()
page.on('dialog', (d) => d.accept(/PIN/.test(d.message()) ? '1111' : undefined))
page.on('pageerror', (e) => { console.error('✗ 页面报错: ' + e.message); process.exitCode = 1 })
const readState = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1')))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  // ===== 1. 初始化识字选择 =====
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByLabel('孩子认汉字吗').selectOption('yes')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  let st = await readState()
  ok(st.kids[0].flashMode === 'random', '初始化选「认字」写入 Kid.flashMode=random')

  await enterParent(page)

  // ===== 2. 学段默认表 + 家长覆盖 + 恢复 =====
  await page.getByRole('button', { name: '学习计划' }).click()
  ok(await page.getByText('学段：小学高年级').count() === 1, '学习计划显示按教材推导的学段')
  ok(await page.getByText(/按学段自动/).count() >= 1, '未手工改词量时显示「按学段自动」')
  await page.getByLabel('新词数（翻卡）').fill('8')
  st = await readState()
  ok(st.plans[0].newWords === 8 && st.plans[0].manual === true, '家长手改词量锁定 manual=true')
  ok(await page.getByText(/家长设定/).count() >= 1, 'UI 标记当前目标来自家长设定')
  await page.getByRole('button', { name: '恢复学段默认' }).click()
  st = await readState()
  ok(st.plans[0].manual === false, '点「恢复学段默认」清除家长覆盖标记')

  // ===== 3. 家长端朗读方式常驻开关 =====
  await page.getByRole('button', { name: '家庭设置' }).click()
  await page.getByLabel('朗读方式').selectOption('chain')
  ok(await page.evaluate(() => localStorage.getItem('xb-speak-mode')) === 'chain', '朗读方式写入本机 xb-speak-mode（逐词）')

  // ===== 4. 心意分 24h 撤销 + 5. 即时兑换与有效期 =====
  await page.getByRole('button', { name: '学分商店' }).click()
  await page.getByLabel('商品名称').fill('小贴纸')
  await page.getByLabel('商品所需学分').fill('10')
  await page.getByLabel('商品层级').selectOption('instant')
  await page.getByLabel('商品有效期').fill('7')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await page.getByLabel('小贴纸 库存').fill('2')
  st = await readState()
  ok(st.products[0].tier === 'instant' && st.products[0].validDays === 7 && st.products[0].stock === 2, '即时商品写入层级 / 7 天有效期 / 库存')

  const grant = async () => {
    await page.getByLabel('奖励对象').selectOption({ index: 1 })
    await page.getByLabel('奖励分值').selectOption('10')
    await page.getByPlaceholder('如：主动帮忙做家务').fill('主动帮忙')
    await page.getByRole('button', { name: '确认发放' }).click()
  }
  await grant()
  ok(await page.getByText(/24 小时内可撤销/).count() === 1, '心意分发放后出现 24h 撤销入口')
  await page.locator('button[aria-label^="撤销心意分"]').first().click()
  st = await readState()
  ok(st.ledger.some((e) => e.delta === -10 && e.reversalOf), '撤销写入带 reversalOf 的负向流水、原笔保留')

  await grant()
  await grant()
  st = await readState()
  ok(st.ledger.filter((e) => e.kind === 'heart' && e.delta === 10 && !e.reversalOf && !st.ledger.some((x) => x.reversalOf === e.id)).length === 2, '两次未撤销的心意分共 +20，可用于兑换')

  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByRole('button', { name: '⭐ 学分' }).click()
  ok(await page.getByRole('button', { name: '立即兑换' }).count() === 1, '即时层商品按钮显示「立即兑换」')
  await page.getByRole('button', { name: '立即兑换' }).click()
  st = await readState()
  const inst = st.redemptions.find((r) => r.productName === '小贴纸')
  ok(inst && inst.status === 'approved' && !!inst.expiresAt, '即时兑换直接批准并写入到期时间')
  ok(st.products[0].stock === 1, '即时兑换扣减库存 99→1（本次 2→1）')
  ok(st.ledger.some((e) => e.reason === '兑换：小贴纸' && e.delta === -10), '即时兑换当场扣分')
  ok(await page.getByText(/到期/).count() >= 1, '孩子端显示有效期')

  // ===== 6/7. 注入已学词与 7 天达成，验证徽章与亲子挑战 UI =====
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('english-home-v1'))
    s.units = [{ id: 'u1', name: 'Unit 1', grade: '', subject: '', order: 1 }]
    if (!s.items.some((i) => i.id === 'seed')) s.items.push({ id: 'seed', unitId: 'u1', type: 'word', en: 'apple', zh: '苹果', createdAt: 0 })
    if (!s.progress.some((p) => p.itemId === 'seed')) s.progress.push({ kidId: s.kids[0].id, itemId: 'seed', seen: 1, known: 1, wrong: 0, weak: false, lastAt: Date.now(), ease: 2.5, reps: 1, lapses: 0 })
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(); d.setDate(d.getDate() - i)
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      return { kidId: s.kids[0].id, date, tasks: [], creditsEarned: 0, allDone: false, achieved: true }
    })
    s.logs = [...s.logs.filter((l) => !days.some((d) => d.date === l.date)), ...days]
    localStorage.setItem('english-home-v1', JSON.stringify(s))
  })
  await page.reload({ waitUntil: 'networkidle' })
  await enterKid(page, '小达')
  await page.getByRole('button', { name: '🎯 成长' }).click()
  ok(await page.getByText('👨‍👩‍👧 亲子同词挑战').count() === 1, '成长页出现亲子同词挑战（不进榜）')
  ok(await page.getByRole('button', { name: '我做到了 · 请确认' }).count() >= 1, '习惯徽章达成后出现孩子自评申请按钮')
  await page.getByRole('button', { name: '我做到了 · 请确认' }).first().click()
  st = await readState()
  ok(st.badges?.some((b) => b.code === 'habit7' && b.status === 'pending'), '孩子自评写入徽章 pending 记录')

  await page.getByRole('button', { name: '切换身份' }).click()
  await enterParent(page)
  await page.getByRole('button', { name: '学习报告' }).click()
  ok(await page.getByLabel('确认徽章 habit7').count() === 1, '家长报告出现习惯徽章确认按钮')
  await page.getByLabel('确认徽章 habit7').click()
  st = await readState()
  ok(st.badges.some((b) => b.code === 'habit7' && b.status === 'confirmed'), '家长确认后徽章状态为 confirmed')
  await page.getByLabel('亲子挑战词条').selectOption('seed')
  await page.getByLabel('亲子挑战分数').fill('91')
  await page.getByRole('button', { name: '登记分数' }).click()
  st = await readState()
  ok(st.parentFollows?.length === 1 && st.parentFollows[0].score === 91, '家长登记亲子挑战成绩写入独立同步键')

  await page.getByRole('button', { name: '退出' }).click()
  await enterKid(page, '小达')
  await page.getByRole('button', { name: '🎯 成长' }).click()
  ok(await page.getByText('家长').count() >= 1 && await page.getByText(/apple/).count() >= 1, '孩子成长页并排显示家长与同词成绩')
  ok(await page.getByText('🏆 家庭内榜').count() === 1, '家庭内榜仍在，亲子挑战未替换它')

  if (!process.exitCode) console.log('\n✓ smoke-decisions：全部断言通过')
} catch (e) {
  console.error('✗ 脚本异常: ' + (e?.stack || e))
  process.exitCode = 1
} finally {
  await browser.close()
}
