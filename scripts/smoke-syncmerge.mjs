/**
 * 回归：智能同步的纯合并逻辑（src/syncMerge.ts，经 esbuild 打包后在 Node 里直测）。
 * 覆盖：无快照退化、只本机改、只云端改、双方同键冲突按域偏好裁决、哈希稳定性。
 * 用法：node scripts/smoke-syncmerge.mjs（无需浏览器）
 */
import { execSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const tmp = path.join(dir, '.tmp-sync-merge.mjs')

let pass = 0
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => { if (cond) { pass++; console.log('· ✓ ' + m) } else fail(m) }

try {
  execSync('npx esbuild src/syncMerge.ts --bundle --format=esm --outfile=' + tmp, { cwd: path.join(dir, '..'), stdio: 'pipe' })
  const { mergeStates, hashState, LEARNING_KEYS, CONTENT_KEYS } = await import('file://' + tmp)

  const base = () => ({
    version: 1, familyName: 'Tad 家', parentPin: '1234',
    kids: [{ id: 'k1', name: '小达', avatar: '🐱', pin: '' }],
    units: [], items: [], plans: [], logs: [], progress: [], ledger: [],
    products: [], redemptions: [], dictations: [], follows: [], sprints: [],
    settings: { baseCredit: 10, taskCredit: 2, streakBonus: 2, dictationBonus: 5 },
  })
  const clone = (s) => JSON.parse(JSON.stringify(s))

  // 0. 哈希稳定性
  const a = base(), b = clone(a)
  ok(hashState(a)['logs'] === hashState(b)['logs'], '相同内容哈希一致')
  b.logs = [{ kidId: 'k1', date: '2026-11-10', tasks: [], creditsEarned: 2, allDone: false }]
  ok(hashState(a)['logs'] !== hashState(b)['logs'], '内容变化哈希变化')
  ok(LEARNING_KEYS.includes('ledger') && CONTENT_KEYS.includes('items'), '学习域 / 内容域键划分正确')
  ok(LEARNING_KEYS.includes('badges') && !CONTENT_KEYS.includes('badges'), '习惯 / 挑战徽章记录归学习域行级并集')
  ok(LEARNING_KEYS.includes('parentFollows') && !CONTENT_KEYS.includes('parentFollows'), '亲子挑战成绩归学习域行级并集')
  ok(LEARNING_KEYS.includes('daysOff') && LEARNING_KEYS.includes('sprintStarRewards'), 'C2 新键 daysOff / sprintStarRewards 归入学习域（行级并集）')

  // 1. 有快照：只本机改（学习域 logs）→ 保留本机（后续会上传本机）
  const s1 = base(), c1 = clone(s1)
  s1.logs = [{ kidId: 'k1', date: '2026-11-10', tasks: [], creditsEarned: 5, allDone: false }]
  const baseHashes = hashState(c1)
  let r = mergeStates(s1, c1, baseHashes)
  ok(JSON.stringify(r.merged) === JSON.stringify(s1), '只本机改学习域 → 合并结果 = 本机')
  ok(r.mergedKeys.length === 0, '只本机改 → 无被裁决键')

  // 2. 有快照：只云端改（内容域 items）→ 用云端
  const s2 = base(), c2 = clone(s2)
  c2.items = [{ id: 'i1', unitId: 'u1', type: 'word', en: 'cat', zh: '猫', createdAt: 1 }]
  r = mergeStates(s2, c2, hashState(s2))
  ok(r.merged.items?.length === 1 && r.merged.items[0].en === 'cat', '只云端改内容域 → 用云端')

  // 3. 双方同键冲突：学习域优先本机、内容域优先云端
  const s3 = base(), c3 = clone(s3), bh3 = hashState(s3)
  s3.logs = [{ kidId: 'k1', date: 'd1', tasks: [], creditsEarned: 9, allDone: false }]   // 本机改 logs
  c3.logs = [{ kidId: 'k1', date: 'd2', tasks: [], creditsEarned: 1, allDone: false }]   // 云端也改 logs
  s3.parentPin = '9999'                                                                   // 本机改 parentPin
  c3.parentPin = '8888'                                                                   // 云端也改 parentPin
  r = mergeStates(s3, c3, bh3)
  ok(r.merged.logs[0].creditsEarned === 9, '双方改学习域 logs → 以本机为准（保孩子进度）')
  ok(r.merged.parentPin === '8888', '双方改内容域 parentPin → 以云端为准')
  ok(r.mergedKeys.includes('家长 PIN'), '被裁决键进入家长提示列表')
  ok(!r.mergedKeys.includes('每日打卡记录'), '学习域键不进提示列表')

  // 4. 无快照退化：与云端不同的键按域偏好裁决
  const s4 = base(), c4 = clone(s4)
  s4.logs = [{ kidId: 'k1', date: 'd1', tasks: [], creditsEarned: 3, allDone: false }]
  c4.items = [{ id: 'i2', unitId: 'u1', type: 'word', en: 'dog', zh: '狗', createdAt: 2 }]
  r = mergeStates(s4, c4, null)
  ok(r.merged.logs.length === 1 && r.merged.logs[0].creditsEarned === 3, '无快照：学习域差异保留本机')
  ok(r.merged.items?.length === 1 && r.merged.items[0].en === 'dog', '无快照：内容域差异用云端')

  // 5. 云端新增本机没有的键（旧云端行补字段）
  const s5 = base(), c5 = clone(s5), bh5 = hashState(s5)
  delete s5.sprintRewards
  c5.sprintRewards = ['k1|tb|Unit 1']
  r = mergeStates(s5, c5, bh5)
  ok(Array.isArray(r.merged.sprintRewards) && r.merged.sprintRewards.length === 1, '云端补字段 → 本机采纳')

  console.log(`\nSMOKE-SYNCMERGE ${process.exitCode ? 'FAIL' : 'PASS'} · ${pass} 项通过`)
} catch (e) {
  fail('异常: ' + (e?.message ?? String(e)))
} finally {
  try { fs.unlinkSync(tmp) } catch { /* 忽略 */ }
}
