/**
 * 回归：家长 + 孩子共用「全设备只保留最新解锁的一个角色」标记
 * 1) 输 PIN 进入 A 后，退出再进 A / 刷新页面再进 A 都免 PIN（不切换角色）；
 * 2) 切到 B 需输 B 的 PIN；切回 A 需重新输 A 的 PIN（旧解锁标记被覆盖）；
 * 3) 重输 A 的 PIN 后刷新仍免 PIN；
 * 4) localStorage 只保留一个 xb-role-unlocked-latest 标记，旧版 per-kid / 家长标记已清理；
 * 5) 家长 → 孩子 → 家长：重新进家长必须输家长 PIN（用户 11-11 反馈的修复点）；
 *    家长 → 退出 → 家长（没切角色）仍免输；家长 → 孩子需输孩子 PIN；
 * 6) 家长改了孩子 PIN 后，旧标记失效，必须重新输新 PIN。
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const CHROME = chromePath()

const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => cond ? log('✓ ' + m) : fail(m)

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 1000 } })
const page = await ctx.newPage()
page.on('pageerror', (e) => fail('页面报错: ' + e.message))
page.on('dialog', async (d) => {
  const msg = d.message()
  if (/家长 PIN/.test(msg)) return d.accept('1234')
  if (/PIN/.test(msg)) return d.accept('1111')
  return d.accept()
})

const roleCard = (name) => page.locator('.role-card', { hasText: name }).first()
const pinInput = () => page.locator('.pin-input')

async function enterKid(name, pin) {
  await roleCard(name).click()
  const input = pinInput()
  if (await input.count() === 0) return false
  await input.fill(pin)
  await page.getByRole('button', { name: '进入' }).click()
  await page.getByText(name + ' 的英语小屋').waitFor({ timeout: 5000 })
  return true
}

async function backToSelect() {
  await page.getByRole('button', { name: '切换身份' }).click()
  await page.getByText('英语自学屋').first().waitFor()
}

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.reload({ waitUntil: 'networkidle' })

  // 初始化：小达 PIN 1111
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  log('首次初始化通过')

  // 家长后台添加第二个带 PIN 的孩子：二宝 2222
  await enterParent(page)
  await page.getByRole('button', { name: '家庭设置' }).click()
  const grid = page.locator('.grid4 input')
  await grid.nth(0).fill('二宝')
  await grid.nth(1).fill('2222')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  ok(await page.locator('td', { hasText: '二宝' }).count() >= 1, '已添加带 PIN 的二宝')
  await page.getByRole('button', { name: '退出' }).click()
  await page.getByText('英语自学屋').first().waitFor()

  // 一、A 首次进入要 PIN
  ok(await enterKid('小达', '1111'), '小达首次进入需要输 PIN 1111')

  // 二、不切换角色：退出再进、刷新页面再进都免 PIN
  await backToSelect()
  await roleCard('小达').click()
  await page.getByText('小达 的英语小屋').waitFor({ timeout: 5000 })
  ok(await pinInput().count() === 0, '退出到选人页再进同一角色：免输 PIN')

  await page.reload({ waitUntil: 'networkidle' })
  await roleCard('小达').click()
  await page.getByText('小达 的英语小屋').waitFor({ timeout: 5000 })
  ok(await pinInput().count() === 0, '刷新页面后仍是同一角色：免输 PIN')

  // 三、切到 B 要 PIN，且 A 的旧解锁标记被覆盖
  await backToSelect()
  ok(await enterKid('二宝', '2222'), '切换到二宝需要输二宝的 PIN')

  await backToSelect()
  await roleCard('小达').click()
  await pinInput().waitFor({ state: 'visible', timeout: 3000 })
  ok(true, '切回小达：仍需重新输 PIN（只保留最新解锁角色）')
  await page.getByRole('button', { name: '取消' }).click()

  // 四、重输 A 的 PIN 后，刷新仍免 PIN
  ok(await enterKid('小达', '1111'), '重输小达 PIN 后进入')
  await page.reload({ waitUntil: 'networkidle' })
  await roleCard('小达').click()
  await page.getByText('小达 的英语小屋').waitFor({ timeout: 5000 })
  ok(await pinInput().count() === 0, '再次刷新：小达仍免输 PIN')

  // 五、只有一个标记，旧版 per-kid 键已清
  const marker = await page.evaluate(() => {
    const raw = localStorage.getItem('xb-role-unlocked-latest')
    const state = JSON.parse(localStorage.getItem('english-home-v1') || '{}')
    const legacy = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i)
      if (k && (k.startsWith('xb-kid-unlocked-') || k === 'xb-parent-unlocked')) legacy.push(k)
    }
    return { raw, kidId: (state.kids || []).find((x) => x.name === '小达')?.id, legacy }
  })
  ok(!!marker.raw, 'localStorage 存在唯一解锁标记')
  ok(marker.raw && JSON.parse(marker.raw).role === 'kid' && JSON.parse(marker.raw).id === marker.kidId, '解锁标记指向当前角色（孩子小达）')
  ok(marker.legacy.length === 0, `旧版 per-kid / 家长 sessionStorage 键已清理（实际 ${marker.legacy.length} 个）`)

  // 六、家长也遵守「只保留最新解锁角色」：家长 → 孩子 → 家长必须重输家长 PIN
  await backToSelect()
  await enterParent(page) // 从孩子切到家长：helper 会自动填家长 PIN
  await page.getByRole('button', { name: '退出' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await roleCard('家长').click()
  await page.getByText('家长后台').waitFor({ timeout: 5000 })
  ok(await pinInput().count() === 0, '家长退出后直接再进（没切换角色）：免输 PIN')

  const parentMarker = await page.evaluate(() => ({
    raw: localStorage.getItem('xb-role-unlocked-latest'),
    legacyKid: localStorage.getItem('xb-kid-unlocked-latest'),
    legacyParent: sessionStorage.getItem('xb-parent-unlocked'),
    legacyTrust: localStorage.getItem('xb-parent-trusted-until'),
  }))
  ok(parentMarker.raw && JSON.parse(parentMarker.raw).role === 'parent', '解锁标记被家长覆盖（孩子标记已失效）')
  ok(!parentMarker.legacyKid && !parentMarker.legacyParent && !parentMarker.legacyTrust, '旧版孩子 / 家长解锁标记全部清理')

  await page.getByRole('button', { name: '退出' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  ok(await enterKid('二宝', '2222'), '家长切到孩子：需要孩子的 PIN')
  await backToSelect()
  await roleCard('家长').click()
  await pinInput().waitFor({ state: 'visible', timeout: 3000 })
  ok(true, '孩子切回家长：必须重新输家长 PIN（本次修复点）')
  await pinInput().fill('1234')
  await page.getByRole('button', { name: '进入' }).click()
  await page.getByText('家长后台').waitFor({ timeout: 5000 })
  ok(true, '输对家长 PIN 后进入家长后台')

  // 七、家长改 PIN 后旧标记失效
  await page.getByRole('button', { name: '退出' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await enterParent(page)
  await page.getByRole('button', { name: '家庭设置' }).click()
  await page.getByRole('button', { name: '编辑', exact: true }).first().click()
  const editCard = page.locator('.card', { hasText: '编辑孩子' }).last()
  await editCard.locator('input').last().fill('3333')
  await editCard.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByRole('button', { name: '退出' }).click()
  await page.getByText('英语自学屋').first().waitFor()
  await roleCard('小达').click()
  await pinInput().waitFor({ state: 'visible', timeout: 3000 })
  ok(true, '家长改 PIN 后旧解锁标记失效，需输新 PIN')

  log('\nSMOKE-KIDPIN ' + (process.exitCode ? 'FAIL' : 'PASS'))
} catch (e) {
  fail('脚本异常: ' + (e?.message ?? String(e)))
} finally {
  await browser.close()
}
