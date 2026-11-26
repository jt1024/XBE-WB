/**
 * 内容域行级三方合并回归（11-11 彻底方案第 ② 层）。
 *
 * 重点验证上一轮指出的三个陷阱：
 *  1. items / units 的 id 是导入时随机 uid()，两台设备各导一次同一册不能变成两套词条；
 *  2. 内容域有删除 / 改名，简单并集会把已删词条「复活」，必须用三方 diff；
 *  3. 冲突取云端内容时要保留本机 id，否则 progress.itemId 等学习域引用会变孤儿。
 *
 * 用法：node scripts/smoke-contentmerge.mjs（纯逻辑，无需浏览器）
 */
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const dir = path.dirname(fileURLToPath(import.meta.url))
const tmp = path.join(dir, '.tmp-contentmerge.mjs')

let pass = 0
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => { if (cond) { pass++; console.log('· ✓ ' + m) } else fail(m) }
const clone = (o) => JSON.parse(JSON.stringify(o))

const unit = (id, name) => ({ id, name, grade: '五年级', subject: 'english', order: 1 })
const item = (id, unitId, en, zh, source = 'official') => ({
  id, unitId, type: 'word', en, zh, createdAt: 1000, source,
})
const ledger = (id, delta) => ({ id, kidId: 'k1', ts: 1000, delta, reason: '完成任务' })

const base = () => ({
  version: 3, familyName: 'Tad 家', parentPin: '1234',
  kids: [{ id: 'k1', name: '小达', avatar: '🐱', pin: '' }],
  units: [unit('U1', '雅思1 · Unit 1')],
  items: [item('I1', 'U1', 'ability', '能力')],
  plans: [], logs: [], progress: [], ledger: [],
  products: [], redemptions: [], dictations: [], follows: [], sprints: [], sprintRewards: [],
  settings: { baseCredit: 10, taskCredit: 2, streakBonus: 2, dictationBonus: 5 },
})

try {
  execSync('npx esbuild src/syncMerge.ts --bundle --format=esm --outfile=' + tmp, {
    cwd: path.join(dir, '..'), stdio: 'pipe',
  })
  const m = await import('file://' + tmp)
  const { mergeStates, hashState, hashContentRows, contentRowKey, hashOf } = m
  const snap = (s) => ({ hashes: hashState(s), rows: hashContentRows(s) })

  // ---- 0. C2 分龄开关必须登记 kids 行指纹，否则家长改档同步不到孩子设备 ----
  {
    const b = base()
    const local = clone(b)
    local.kids[0].abilityPenalty = true
    local.kids[0].streakEnabled = false
    const key = hashOf(contentRowKey('kids', b.kids[0], b))
    ok(
      hashContentRows(b).kids[key] !== hashContentRows(local).kids[key],
      'C2 kids 行指纹登记 abilityPenalty / streakEnabled（家长改档可同步）',
    )
  }

  // ---- 0b. 词量双轨：Plan.manual 必须登记行指纹，否则家长「恢复学段默认」同步不到孩子设备 ----
  {
    const b = base()
    const local = clone(b)
    b.plans = [{ kidId: 'k1', newWords: 5, reviewWords: 5, dictationWords: 0, dictationRepeats: 2, playIntervalSec: 15, followCount: 3, dialogMinutes: 5, manual: false }]
    local.plans = [{ ...b.plans[0], manual: true }]
    const key = hashOf(contentRowKey('plans', b.plans[0], b))
    ok(
      hashContentRows(b).plans[key] !== hashContentRows(local).plans[key],
      '词量双轨 Plan.manual 登记行指纹（家长覆盖 / 恢复默认可同步）',
    )
  }

  // ---- 0c. 商品有效期必须登记 products 行指纹，否则家长改期限同步不到孩子设备 ----
  {
    const b = base()
    const local = clone(b)
    b.products = [{ id: 'p1', name: '小奖励', cost: 10, tier: 'instant', stock: 99, active: true, validDays: 0 }]
    local.products = [{ ...b.products[0], validDays: 7 }]
    const key = hashOf(contentRowKey('products', b.products[0], b))
    ok(
      hashContentRows(b).products[key] !== hashContentRows(local).products[key],
      '商品有效期 validDays 登记 products 行指纹',
    )
  }

  // ---- 1. 两台设备分别导入同一册：随机 id 不同，但业务键相同，不能复制成两套 ----
  {
    const b = base()
    const local = clone(b)
    local.units = [unit('LA1', '雅思1 · Unit 1')]
    local.items = [item('LI1', 'LA1', 'ability', '能力')]
    const remote = clone(b)
    remote.units = [unit('RA1', '雅思1 · Unit 1')]
    remote.items = [item('RI1', 'RA1', 'ability', '能力')]

    ok(
      contentRowKey('items', local.items[0], local) === contentRowKey('items', remote.items[0], remote),
      '业务行键不依赖随机 id / unitId',
    )
    ok(
      JSON.stringify(hashContentRows(local).items) === JSON.stringify(hashContentRows(remote).items),
      '跨设备同名词条行指纹一致（不会误判成双方都改）',
    )
    const r = mergeStates(local, remote, snap(b))
    ok(r.merged.items.length === 1, '两设备各导一次同一册 → 词条仍只有 1 条（旧逻辑会变 2 条）')
    ok(r.merged.units.length === 1, '两设备各导一次同一册 → 单元仍只有 1 个')
    ok(r.contentConflicts === 0, 'id 不同不算内容冲突')
  }

  // ---- 2. 双方各自新增不同词条：都要保留（旧逻辑整包二选一必丢一方） ----
  {
    const b = base()
    const local = clone(b)
    local.items.push(item('LB', 'U1', 'book', '书'))
    const remote = clone(b)
    remote.items.push(item('RB', 'U1', 'cat', '猫'))
    const r = mergeStates(local, remote, snap(b))
    const ens = r.merged.items.map((i) => i.en)
    ok(ens.includes('ability') && ens.includes('book') && ens.includes('cat'), '双方各自新增的词条都保留')
    ok(r.contentAdded >= 1, '从云端补入的行数计入提示')
  }

  // ---- 3. 单方改中文 → 采用改的那方 ----
  {
    const b = base()
    const local = clone(b)
    local.items[0].zh = '能力（本机修订）'
    let r = mergeStates(local, clone(b), snap(b))
    ok(r.merged.items[0].zh === '能力（本机修订）', '只本机改词条 → 保留本机')

    const remote = clone(b)
    remote.items[0].zh = '能力（云端修订）'
    r = mergeStates(clone(b), remote, snap(b))
    ok(r.merged.items[0].zh === '能力（云端修订）', '只云端改词条 → 采用云端')
  }

  // ---- 4. 单方删除 → 删除生效，绝不复活 ----
  {
    const b = base()
    const local = clone(b)
    local.items = []
    let r = mergeStates(local, clone(b), snap(b))
    ok(r.merged.items.length === 0, '本机单方删除词条 → 云端不能把它复活')
    ok(r.contentRemoved >= 1, '删除行数计入提示')

    const remote = clone(b)
    remote.items = []
    r = mergeStates(clone(b), remote, snap(b))
    ok(r.merged.items.length === 0, '云端单方删除词条 → 删除生效')
  }

  // ---- 5. 双方改同一词条 → 内容以云端为准，但保留本机 id（保住学习域引用） ----
  {
    const b = base()
    const local = clone(b)
    local.items[0].id = 'LOCAL_ID'
    local.items[0].zh = '本机版本'
    const remote = clone(b)
    remote.items[0].id = 'REMOTE_ID'
    remote.items[0].zh = '云端版本'
    const r = mergeStates(local, remote, snap(b))
    ok(r.merged.items[0].zh === '云端版本', '双方冲突 → 内容以云端为准')
    ok(r.merged.items[0].id === 'LOCAL_ID', '冲突时保留本机 id，progress.itemId 不会变孤儿')
    ok(r.contentConflicts >= 1, '冲突行数计入提示')
    ok(r.mergedKeys.includes('词条'), '冲突键进入家长提示列表')
  }

  // ---- 6. 一方删、另一方改 → 保留编辑，不静默丢内容 ----
  {
    const b = base()
    const local = clone(b)
    local.items = []
    const remote = clone(b)
    remote.items[0].zh = '云端还在编辑'
    const r = mergeStates(local, remote, snap(b))
    ok(r.merged.items.length === 1 && r.merged.items[0].zh === '云端还在编辑', '删改冲突 → 保留编辑方')
    ok(r.contentConflicts >= 1, '删改冲突计数')
  }

  // ---- 7. settings 逐字段合并：两边改不同字段都要在 ----
  {
    const b = base()
    const local = clone(b)
    local.settings.baseCredit = 20
    const remote = clone(b)
    remote.settings.taskCredit = 5
    const r = mergeStates(local, remote, snap(b))
    ok(r.merged.settings.baseCredit === 20, '积分规则：本机改的字段保留')
    ok(r.merged.settings.taskCredit === 5, '积分规则：云端改的字段保留（旧逻辑整包二选一会丢一个）')
  }

  // ---- 8. 标量键仍整包裁决 ----
  {
    const b = base()
    const local = clone(b)
    local.parentPin = '1111'
    const remote = clone(b)
    remote.parentPin = '9999'
    const r = mergeStates(local, remote, snap(b))
    ok(r.merged.parentPin === '9999', '家长 PIN 双方改 → 以云端为准')
    ok(r.mergedKeys.includes('家长 PIN'), '标量冲突进入提示列表')
  }

  // ---- 9. 学习域行级并集不回归 ----
  {
    const b = base()
    b.ledger = [ledger('L0', 5)]
    const local = clone(b)
    local.ledger.push(ledger('L1', 10))
    const remote = clone(b)
    remote.ledger.push(ledger('L2', 3))
    const r = mergeStates(local, remote, snap(b))
    ok(r.merged.ledger.length === 3, '学分流水仍行级并集（3 条）')
    ok(!r.mergedKeys.includes('学分账本'), '学习域不进内容冲突提示')
  }

  // ---- 10. 旧快照（只有 hashes）向后兼容，不崩且至少不比旧逻辑差 ----
  {
    const b = base()
    const local = clone(b)
    local.items.push(item('LB2', 'U1', 'desk', '桌子'))
    const remote = clone(b)
    remote.items.push(item('RB2', 'U1', 'chair', '椅子'))
    const r = mergeStates(local, remote, hashState(b))
    ok(r.merged.items.length >= 3, '旧快照退化：仍能合并双方新增')
    ok(r.merged.items.every((i) => i.unitId), '旧快照退化：unitId 不为空')
  }

  // ---- 11. 云端独有单元 + 云端独有词条 → unitId 重映射到最终单元 ----
  {
    const b = base()
    const local = clone(b)
    const remote = clone(b)
    remote.units.push(unit('RU2', '雅思1 · Unit 2'))
    remote.items.push(item('RI2', 'RU2', 'benefit', '益处'))
    const r = mergeStates(local, remote, snap(b))
    const u2 = r.merged.units.find((u) => u.name === '雅思1 · Unit 2')
    const i2 = r.merged.items.find((i) => i.en === 'benefit')
    ok(!!u2 && !!i2, '云端新增的单元与词条都被采纳')
    ok(i2.unitId === u2.id, '云端新增词条的 unitId 指向最终单元 id')

    // units 有差异但 items 完全一致时也要重映射，不能留孤儿
    const local2 = clone(b)
    const remote2 = clone(b)
    remote2.units = [unit('RX1', '雅思1 · Unit 1')]
    const r2 = mergeStates(local2, remote2, snap(b))
    ok(
      r2.merged.items.every((i) => r2.merged.units.some((u) => u.id === i.unitId)),
      'units 换 id 而 items 未变时也不产生孤儿词条',
    )
  }

  // ---- 12. 删除已同步到云端后再同步，不复活；其它新词条照常采纳 ----
  // 已知边界（需服务端历史版本才能根除）：一台始终没同步过的旧设备 / 线上旧客户端
  // 把删除前的整包回传时，该行在基线里已不存在，会被判成「云端新增」而复活。
  {
    const b = base()
    const local = clone(b)
    local.items = []
    const r1 = mergeStates(local, clone(b), snap(b))
    const after = clone(r1.merged)          // 本机 = 合并结果
    const cloud = clone(r1.merged)          // 合并结果已 CAS 上传云端
    cloud.items.push(item('RNEW', 'U1', 'new', '新词'))
    const r2 = mergeStates(after, cloud, snap(r1.merged))
    ok(r2.merged.items.length === 1 && r2.merged.items[0].en === 'new', '删除已同步后不复活，云端新词条仍采纳')
  }

  // ---- 13. 6964 条规模下快照体积与耗时可控 ----
  {
    const big = base()
    big.items = []
    for (let i = 0; i < 6964; i++) {
      big.items.push(item('B' + i, 'U1', 'word' + i, '释义' + i))
    }
    const t0 = Date.now()
    const rows = hashContentRows(big)
    const cost = Date.now() - t0
    const bytes = JSON.stringify(rows).length
    ok(Object.keys(rows.items).length === 6964, '6964 条词条逐行指纹齐全')
    ok(cost < 3000, `6964 条生成指纹耗时 ${cost}ms < 3s`)
    ok(bytes < 1024 * 1024, `行级快照 ${(bytes / 1024).toFixed(0)}KB < 1MB（localStorage 5MB 内）`)
  }

  // ---- 14. 家长设置的 Kid.flashMode 必须进 kids 行指纹，否则改档不会跨设备同步 ----
  {
    const b = base()
    const before = hashContentRows(b)
    const after = clone(b)
    after.kids[0].flashMode = 'random'
    const afterRows = hashContentRows(after)
    ok(Object.keys(before.kids).length === 1, 'kids 行指纹纳入内容域快照')
    ok(
      JSON.stringify(before.kids) !== JSON.stringify(afterRows.kids),
      '只改 flashMode 也会让 kids 行指纹变化（不登记就会被云同步判成「无变化」）',
    )
    ok(JSON.stringify(before.items) === JSON.stringify(afterRows.items), '改孩子档位不影响 items 行指纹')

    const r1 = mergeStates(clone(after), clone(b), snap(b))
    ok(r1.merged.kids[0].flashMode === 'random', '本机家长改档、云端未改 → 合并保留本机 random')
    const r2 = mergeStates(clone(b), clone(after), snap(b))
    ok(r2.merged.kids[0].flashMode === 'random', '云端改档、本机未改 → 合并采纳云端 random')

    const legacy = clone(b)
    delete legacy.kids[0].flashMode
    ok(
      JSON.stringify(hashContentRows(legacy).kids) === JSON.stringify(before.kids),
      '旧数据无 flashMode 时行指纹不变（undefined 被 JSON.stringify 忽略，无需数据迁移）',
    )
  }

  console.log(`SMOKE-CONTENTMERGE ${process.exitCode ? 'FAIL' : 'PASS'} · ${pass} 项通过`)
} catch (e) {
  fail('脚本异常: ' + (e?.stack ?? e))
}
