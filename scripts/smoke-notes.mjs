/**
 * P1 学习笔记 + 内容双来源回归：
 *  1. 孩子写文字笔记 → 修改 → 追加，history 留痕，笔记不进 family_state 整包；
 *  2. 家长端时间线能看到、能按关键词筛选，且是只读（没有编辑/删除按钮）；
 *  3. 单元详情可「单条手动添加」家长补充，来源徽标与来源筛选生效；
 *  4. 「整册覆盖」清掉官方词条但保留家长补充（§3.3 的核心承诺）；
 *  5. 孩子能把学习范围限定到某个 Unit（P0 收尾，需求 4.1）。
 *
 * 用法：BASE_URL=http://127.0.0.1:4173 node scripts/smoke-notes.mjs
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'
import { enterParent } from './enter-parent.mjs'

const BASE = process.env.BASE_URL || 'http://localhost:4173'
const log = (m) => console.log('· ' + m)
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const assert = (ok, m) => ok ? log(m) : fail(m)

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const ctx = await browser.newContext({ viewport: { width: 1100, height: 1000 } })
const page = await ctx.newPage()
page.on('dialog', (d) => d.accept())
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

const notesInStorage = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-notes-v1') || '[]'))
const stateInStorage = () => page.evaluate(() => JSON.parse(localStorage.getItem('english-home-v1') || '{}'))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => {
    localStorage.clear()
    try { indexedDB.deleteDatabase('english-home-audio-v1') } catch { /* 忽略 */ }
  })
  await page.reload({ waitUntil: 'networkidle' })
  const inputs = page.locator('input')
  await inputs.nth(0).fill('Tad 家')
  await inputs.nth(1).fill('1234')
  await inputs.nth(2).fill('1234')
  await inputs.nth(3).fill('小达')
  await inputs.nth(4).fill('1111')
  await page.getByRole('button', { name: '完成初始化' }).click()
  await page.getByText('英语自学屋').first().waitFor()

  // ---------- 1. 孩子端文字笔记 ----------
  await page.locator('.role-card', { hasText: '小达' }).click()
  await page.getByRole('button', { name: '📝 我的笔记' }).click()
  await page.getByRole('button', { name: '写一条笔记' }).click()
  await page.locator('.modal textarea').first().fill('space travel 的 travel 我老写成 travle')
  await page.getByRole('button', { name: '保存笔记' }).click()
  await page.getByText('space travel 的 travel 我老写成 travle').first().waitFor()
  log('文字笔记写入成功')

  await page.getByRole('button', { name: '✏️ 修改' }).click()
  await page.locator('.note-card textarea').first().fill('改成：travel 要先读一遍再写')
  await page.getByRole('button', { name: '保存修改' }).click()
  await page.getByText('改成：travel 要先读一遍再写').first().waitFor()

  await page.getByRole('button', { name: '➕ 追加' }).click()
  await page.locator('.note-card textarea').first().fill('后来发现拆成 tra-vel 就不容易错')
  await page.getByRole('button', { name: '追加', exact: true }).click()
  await page.getByText(/后来发现拆成 tra-vel/).first().waitFor()

  const stored = await notesInStorage()
  assert(stored.length === 1, `本地独立 key 只有 1 条笔记（实际 ${stored.length}）`)
  assert(stored[0]?.kind === 'text' && stored[0]?.asrStatus === 'none', '笔记类型/ASR 状态正确')
  assert((stored[0]?.history?.length ?? 0) === 2, `修改 + 追加共留下 2 条 history（实际 ${stored[0]?.history?.length ?? 0}）`)
  assert(stored[0]?.text?.includes('改成：travel') && stored[0]?.text?.includes('tra-vel'), '追加不覆盖原文')
  const mainState = await stateInStorage()
  assert(!JSON.stringify(mainState).includes('tra-vel'), '笔记没有塞进 family_state 整包（物理隔离）')
  assert(Array.isArray(mainState.notes) === false, 'AppState 里没有 notes 字段')

  // ---------- 2. 家长时间线 ----------
  await page.getByRole('button', { name: '切换身份' }).click()
  await enterParent(page)
  await page.getByRole('button', { name: '学习笔记' }).click()
  await page.getByText(/后来发现拆成 tra-vel/).first().waitFor()
  assert(!(await page.getByRole('button', { name: '✏️ 修改' }).count()), '家长时间线只读，没有修改按钮')
  assert(!(await page.getByRole('button', { name: '删除', exact: true }).count()), '家长时间线只读，没有删除按钮')
  await page.getByPlaceholder('留空看全部，例：travel').fill('完全不存在的关键词')
  assert((await page.locator('.note-timeline > .card').count()) === 0, '关键词筛选生效')
  await page.getByPlaceholder('留空看全部，例：travel').fill('')
  assert((await page.locator('.note-timeline > .card').count()) === 1, '清空关键词后恢复 1 条')
  log('家长时间线查看与筛选通过')

  // ---------- 3. 双来源：手动添加家长补充 ----------
  await page.getByRole('button', { name: '内容管理' }).click()
  await page.getByText('教材总览').waitFor()
  await page.locator('.tb-group-head').first().click() // 教材总览默认折叠，先展开第一本
  await page.locator('.unit-grid').first().locator('.unit-card', { hasText: 'Unit 1' }).click()
  await page.getByText('快速添加').waitFor()
  await page.getByLabel('内容来源').selectOption('parent')
  await page.getByLabel('手动添加英文').fill('astronaut')
  await page.getByLabel('手动添加中文').fill('宇航员')
  await page.getByLabel('家长补充备注').fill('课文里出现的超纲词')
  await page.getByRole('button', { name: '直接添加' }).click()
  await page.getByText('已添加「astronaut」（家长补充）').waitFor()
  await page.getByLabel('按来源筛选词条').selectOption('parent')
  const parentRows = await page.locator('tbody tr').allTextContents()
  assert(parentRows.length === 1 && parentRows[0].includes('astronaut'), `来源筛选只剩 1 条家长补充（实际 ${parentRows.length} 条）`)
  const before = await stateInStorage()
  const parentItem = before.items.find((i) => i.en === 'astronaut')
  assert(parentItem?.source === 'parent' && parentItem?.parentNote === '课文里出现的超纲词', '家长补充带 source + parentNote')

  // ---------- 4. 整册覆盖保留家长补充 ----------
  await page.getByRole('button', { name: 'CSV 批量导入' }).click()
  await page.getByLabel('整册覆盖导入').check()
  await page.locator('textarea').last().fill(
    '单元,类型,英文,中文,音标,例句,例句翻译\n教科版（广州） 五年级上册 · Unit 1,单词,testofficial,测试官方,,,',
  )
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.getByText(/覆盖清理/).waitFor({ timeout: 20000 })
  const after = await stateInStorage()
  assert(after.items.some((i) => i.en === 'testofficial' && (i.source ?? 'official') === 'official'), '整册覆盖导入了官方词条')
  assert(after.items.some((i) => i.en === 'astronaut' && i.source === 'parent'), '整册覆盖保留了家长补充')
  assert(!after.items.some((i) => i.en === 'astronaut' && i.source !== 'parent'), '家长补充没有被误标成官方')
  log('整册覆盖 + 家长补充保留通过')

  // ---------- 5. 孩子选 Unit（P0 收尾） ----------
  const scope = await page.evaluate(async () => {
    try {
      const m = await import('/src/store.ts')
      const s0 = m.getState()
      const kid = s0.kids[0]
      m.update((d) => { const k = d.kids.find((x) => x.id === kid.id); k.activeTextbookId = 'jkj-gz-g5a-en'; k.activeUnit = 'Unit 1' })
      const all = m.scopedItems(m.getState(), kid.id)
      const names = [...new Set(all.map((i) => m.getState().units.find((u) => u.id === i.unitId)?.name ?? ''))]
      m.update((d) => { const k = d.kids.find((x) => x.id === kid.id); k.activeUnit = undefined })
      const back = m.scopedItems(m.getState(), kid.id).length
      return { ok: true, names, unitOnly: all.length, back }
    } catch (e) { return { ok: false, err: String(e) } }
  })
  if (!scope.ok) {
    log('跳过 Unit 范围断言（非 dev server，/src/store.ts 不可动态导入）：' + scope.err)
  } else {
    assert(scope.names.length > 0 && scope.names.every((n) => n.endsWith(' · Unit 1')), `选 Unit 1 后只取该单元词条（实际 ${scope.names.join(' / ')}）`)
    assert(scope.back >= scope.unitOnly, '清空单元选择后回到整本教材范围')
  }

  // ---------- 6. 本机音频存储（IndexedDB，不依赖麦克风） ----------
  const audio = await page.evaluate(async () => {
    try {
      const m = await import('/src/notes.ts')
      const blob = new Blob(['fake-audio-bytes'], { type: 'audio/webm' })
      await m.putAudio('smoke-clip', blob)
      const got = await m.getAudio('smoke-clip')
      const url = await m.audioUrl('smoke-clip')
      await m.deleteAudio('smoke-clip')
      const gone = await m.getAudio('smoke-clip')
      return { ok: true, size: got?.size, type: got?.type, hasUrl: !!url, gone: gone === null }
    } catch (e) { return { ok: false, err: String(e) } }
  })
  if (!audio.ok) {
    log('跳过音频存储断言（非 dev server）：' + audio.err)
  } else {
    assert(audio.size > 0 && audio.type === 'audio/webm' && audio.hasUrl, '音频 Blob 能写入 / 读出 / 生成播放 URL')
    assert(audio.gone === true, '音频可删除')
    assert(!(await stateInStorage()) || !JSON.stringify(await stateInStorage()).includes('fake-audio-bytes'), '音频没有混进业务 state')
  }

  if (process.exitCode) throw new Error('有断言未通过')
  log('P1 学习笔记 + 双来源回归全部通过')
} catch (e) {
  fail(e.message)
} finally {
  await browser.close()
}
