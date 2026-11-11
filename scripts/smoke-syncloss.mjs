/**
 * 事故回归：11-11「孩子本机已有学习数据与积分，点同步后被云端旧包覆盖、积分清零」。
 *
 * 复现链条：云端 family_state 是单行整包 upsert；家长设备导入教材 / 改设置后
 * 自动上传，会把自己那份旧学习域写回云端；孩子设备的积分此前已同步过
 * （本机哈希 == 快照），三方比对遂判成「本机没改、只云端改了」，
 * 旧逻辑在 mergeStates 里直接 merged[k] = remote，把 ledger / logs / progress 抹掉。
 * 学分是 balanceOf() 实时累加 ledger 算出来的，ledger 一换余额立即归零。
 *
 * 用法：node scripts/smoke-syncloss.mjs（纯逻辑，无需浏览器）
 */
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const tmp = path.join(dir, '.tmp-sync-loss.mjs')

let pass = 0
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => { if (cond) { pass++; console.log('· ✓ ' + m) } else fail(m) }

const ledger = (id, delta, kidId = 'k1') => ({ id, kidId, ts: 1000, delta, reason: '完成任务' })
const log = (date) => ({ kidId: 'k1', date, tasks: [], creditsEarned: 2, allDone: false })
const prog = (itemId) => ({ kidId: 'k1', itemId, seen: 1, known: 1, wrong: 0, weak: false, lastAt: 1000 })
const item = (id, en) => ({ id, unitId: 'u1', type: 'word', en, zh: en, createdAt: 1 })
const balance = (s) => (s.ledger || []).reduce((a, e) => a + e.delta, 0)
const clone = (o) => JSON.parse(JSON.stringify(o))

try {
  execSync('npx esbuild src/syncMerge.ts --bundle --format=esm --outfile=' + tmp, { cwd: path.join(dir, '..'), stdio: 'pipe' })
  const { mergeStates, hashState } = await import('file://' + tmp)

  const baseState = () => ({
    version: 3, familyName: 'Tad 家', parentPin: '1234',
    kids: [{ id: 'k1', name: '小达', avatar: '🐱', pin: '' }],
    units: [], items: [], plans: [], logs: [], progress: [], ledger: [],
    products: [], redemptions: [], dictations: [], follows: [], sprints: [], sprintRewards: [],
    settings: { baseCredit: 10, taskCredit: 2, streakBonus: 2, dictationBonus: 5 },
  })

  // ---- 1. 事故原样复现：本机积分已同步（== 快照），云端被家长旧包覆盖 ----
  const synced = baseState()
  synced.ledger = [ledger('L1', 10), ledger('L2', 2)]
  synced.logs = [log('2026-11-11')]
  synced.progress = [prog('i1')]
  const baseHashes = hashState(synced)          // 上次同步成功时的快照
  const local = clone(synced)                   // 本机没再改动：本机哈希 == 快照
  const remote = clone(synced)                  // 家长设备上的旧包
  remote.items = [item('i9', 'ielts')]          // 内容域：家长刚导入了六册教材
  remote.parentPin = '9999'
  remote.ledger = []                            // 学习域：家长那台还是空的
  remote.logs = []
  remote.progress = []

  let r = mergeStates(local, remote, baseHashes)
  ok(balance(r.merged) === 12, '事故场景：本机 12 学分在同步后仍在（旧逻辑会归零）')
  ok(r.merged.ledger.length === 2, '事故场景：学分流水 2 条未被云端空数组替换')
  ok(r.merged.logs.length === 1 && r.merged.logs[0].date === '2026-11-11', '事故场景：今日打卡记录保留')
  ok(r.merged.progress.length === 1, '事故场景：学习进度保留')
  ok(r.merged.items.length === 1 && r.merged.items[0].en === 'ielts', '事故场景：家长导入的新词条仍从云端采纳')
  ok(r.learningAdded === 0, '事故场景：云端没有可补的学习记录')
  ok(!r.mergedKeys.includes('学分账本'), '事故场景：学习域不进「以云端为准」裁决列表')

  // ---- 2. 行级并集：另一台设备真赚了新学分，不能二选一丢掉 ----
  const l2 = clone(synced)
  const r2 = clone(synced)
  r2.ledger = [ledger('L1', 10), ledger('L2', 2), ledger('L3', 3)] // 云端多一条
  r2.logs = [log('2026-11-11'), log('2026-11-10')]                  // 云端多一天打卡
  r = mergeStates(l2, r2, hashState(synced))
  ok(balance(r.merged) === 15, '行级并集：两台设备的学分都保留（12 + 3）')
  ok(r.merged.logs.length === 2, '行级并集：两台设备的打卡都保留')
  ok(r.learningAdded === 2, '学习域补回行数进入家长提示')
  ok(r.merged.ledger.filter((e) => e.id === 'L1').length === 1, '同 id 学分只记一次，不重复计分')

  // ---- 3. 新设备首次登录：本机学习域为空，应完整恢复云端数据 ----
  const fresh = baseState()
  const cloudFull = clone(synced)
  r = mergeStates(fresh, cloudFull, null)
  ok(balance(r.merged) === 12 && r.merged.logs.length === 1, '新设备：本机空 → 完整恢复云端学习数据')

  // ---- 4. 无快照退化：也不得用云端旧学习域覆盖本机 ----
  r = mergeStates(local, remote, null)
  ok(balance(r.merged) === 12 && r.merged.items.length === 1, '无快照：积分保住、新词条仍采纳')

  // ---- 5. 兑换审批状态：家长在另一台设备批准，应取云端已裁决版本 ----
  const l5 = baseState()
  l5.redemptions = [{ id: 'R1', kidId: 'k1', productId: 'p1', productName: '贴纸', cost: 5, ts: 1, status: 'pending' }]
  const r5 = clone(l5)
  r5.redemptions[0] = { ...r5.redemptions[0], status: 'approved', decidedAt: 2 }
  r = mergeStates(l5, r5, hashState(baseState()))
  ok(r.merged.redemptions[0].status === 'approved', '兑换同 id 冲突：取云端已批准状态')
  const l5b = clone(r5), r5b = clone(l5)
  r = mergeStates(l5b, r5b, hashState(baseState()))
  ok(r.merged.redemptions[0].status === 'approved', '本机已批准、云端仍 pending 时不被回退')

  // ---- 6. 内容域三方裁决不回归 ----
  const l6 = baseState(); l6.parentPin = '1111'
  const c6 = baseState(); c6.parentPin = '2222'
  r = mergeStates(l6, c6, hashState(baseState()))
  ok(r.merged.parentPin === '2222' && r.mergedKeys.includes('家长 PIN'), '内容域双方都改仍以云端为准')

  console.log(`\nSMOKE-SYNCLOSS ${process.exitCode ? 'FAIL' : 'PASS'} · ${pass} 项通过`)
} catch (e) {
  fail('异常: ' + (e?.message ?? String(e)))
} finally {
  try { fs.unlinkSync(tmp) } catch { /* 忽略 */ }
}
