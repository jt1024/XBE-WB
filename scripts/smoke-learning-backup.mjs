/**
 * 回归：整包覆盖前的学习域自动备份 + 家长端一键恢复（src/store.ts）。
 * 这是 11-11「同步后积分清零」事故的最后一道兜底：合并规则万一再误判，
 * 本机仍留有一份不含 6964 条词条的小体积学习域快照可补回。
 * 注意与 smoke-backup.mjs 区分：后者测的是家长手工「导出/导入 JSON」。
 *
 * 用法：node scripts/smoke-learning-backup.mjs（需 dev server，默认 5173，可用 BASE_URL 覆盖）
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const CHROME = chromePath()

let pass = 0
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => { if (cond) { pass++; console.log('· ✓ ' + m) } else fail(m) }

const browser = await chromium.launch({ executablePath: CHROME, headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 900 } })
const page = await ctx.newPage()
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.clear())
  await page.reload({ waitUntil: 'networkidle' })

  const out = await page.evaluate(async () => {
    const m = await import('/src/store.ts')
    const ledger = [
      { id: 'L1', kidId: 'k1', ts: 1000, delta: 10, reason: '完成任务' },
      { id: 'L2', kidId: 'k1', ts: 1001, delta: 2, reason: '听写全对' },
    ]
    const local = {
      ...m.defaultState(), parentPin: '1234',
      kids: [{ id: 'k1', name: '小达', avatar: '🐱', pin: '', textbookIds: [], activeTextbookId: '' }],
      ledger,
      logs: [{ kidId: 'k1', date: '2026-11-11', tasks: [], creditsEarned: 12, allDone: false }],
      progress: [{ kidId: 'k1', itemId: 'i1', seen: 1, known: 1, wrong: 0, weak: false, lastAt: 1000 }],
      items: [{ id: 'i1', unitId: 'u1', type: 'word', en: 'cat', zh: '猫', createdAt: 1 }],
    }
    // 先写入本机有数据的状态（此时 store 内存为空 → 不产生备份）
    m.replaceState(local)
    const beforeBackup = m.readLearningBackup()

    // 家长设备上传的旧整包：内容域新、学习域空
    const cloud = { ...m.defaultState(), parentPin: '1234' }
    cloud.kids = local.kids
    cloud.items = [{ id: 'i9', unitId: 'u1', type: 'word', en: 'ielts', zh: '雅思', createdAt: 2 }]
    m.replaceState(cloud)
    const backup = m.readLearningBackup()
    const afterOverwrite = m.getState().ledger.length
    const at1 = backup?.at

    // 同内容再覆盖一次：不应刷掉更早的备份
    m.replaceState(m.getState())
    const at2 = m.readLearningBackup()?.at

    const restored = m.restoreLearningBackup()
    const s = m.getState()
    const again = m.restoreLearningBackup()   // 幂等：不能重复计分
    const s2 = m.getState()
    const saved = JSON.parse(localStorage.getItem('english-home-v1') || '{}')
    m.clearLearningBackup()

    // 正常 smartSync 的合并结果是本机超集（只补行不删行），不该留下误导性的「覆盖前备份」
    const ss = m.getState()
    const superset = { ...ss, ledger: [...ss.ledger, { id: 'L3', kidId: 'k1', ts: 1002, delta: 1, reason: '云端补回' }] }
    m.replaceState(superset)
    const noFalseBackup = m.readLearningBackup() === null
    m.clearLearningBackup()

    return {
      noFalseBackup,
      beforeBackup: !!beforeBackup,
      hasBackup: !!backup,
      counts: backup?.counts ?? {},
      afterOverwrite,
      atStable: at1 === at2,
      restoredRows: restored.rows,
      ledgerAfter: s.ledger.length,
      balanceAfter: s.ledger.reduce((a, e) => a + e.delta, 0),
      logsAfter: s.logs.length,
      progressAfter: s.progress.length,
      itemsAfter: s.items.length,
      againRows: again.rows,
      balanceAgain: s2.ledger.reduce((a, e) => a + e.delta, 0),
      savedLedger: (saved.ledger || []).length,
      cleared: m.readLearningBackup() === null,
    }
  })

  ok(!out.beforeBackup, '本机初始为空时不产生无意义备份')
  ok(out.hasBackup, '整包覆盖前自动写入学习域备份')
  ok(out.counts.ledger === 2 && out.counts.logs === 1 && out.counts.progress === 1, '备份覆盖学分 / 打卡 / 进度三类数据')
  ok(out.afterOverwrite === 0, '模拟事故：覆盖后本机学分流水确实被清空')
  ok(out.atStable, '同内容重复覆盖不会刷新或冲掉更早的备份')
  ok(out.restoredRows >= 2 && out.ledgerAfter === 2, '一键恢复补回 2 条学分流水（连同打卡 / 进度共 ' + out.restoredRows + ' 行）')
  ok(out.balanceAfter === 12, '恢复后学分余额回到 12（旧事故表现为 0）')
  ok(out.logsAfter === 1 && out.progressAfter === 1, '恢复后打卡与学习进度一并补回')
  ok(out.itemsAfter === 1, '恢复只动学习域，不回滚家长新导入的词条')
  ok(out.againRows === 0 && out.balanceAgain === 12, '重复恢复幂等，不重复计分')
  ok(out.savedLedger === 2, '恢复结果已写回 localStorage 主状态（后续会自动上传）')
  ok(out.cleared, '恢复成功后备份可清理')
  ok(out.noFalseBackup, '正常并集合并（本机超集）不产生误导性备份')

  console.log(`\nSMOKE-LEARNING-BACKUP ${process.exitCode ? 'FAIL' : 'PASS'} · ${pass} 项通过`)
} catch (e) {
  fail('异常: ' + (e?.message ?? String(e)))
} finally {
  await browser.close()
}
