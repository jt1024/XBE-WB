/**
 * 删除墓碑回归（第 ④ 层，11-11 拍板采纳）。
 *
 * 根除场景：一台从未同步过的旧设备 / 线上旧客户端，把「删除前整包」回传云端时，
 * 该行在基线里已不存在，旧合并逻辑判成「云端新增」而复活已删词条。
 * 墓碑 = 业务主键集合，跨设备取并集、合并时过滤、重新导入自动摘除。
 *
 * 用法：node scripts/smoke-tombstone.mjs（纯逻辑，无需浏览器）
 */
import { build } from 'esbuild'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'

const dir = join(fileURLToPath(import.meta.url), '..')
const root = join(dir, '..')
const mergeBundle = join(dir, '.tmp-tombstone-merge.mjs')
const storeBundle = join(dir, '.tmp-tombstone-store.mjs')

try {
  await build({
    entryPoints: [join(root, 'src', 'syncMerge.ts')],
    bundle: true, format: 'esm', platform: 'node',
    outfile: mergeBundle, logLevel: 'error',
  })
  await build({
    entryPoints: [join(root, 'src', 'store.ts')],
    bundle: true, format: 'esm', platform: 'node',
    outfile: storeBundle, logLevel: 'error',
  })
} catch (e) {
  console.error('esbuild 打包失败:', e?.message ?? e)
  process.exit(1)
}

const m = await import(pathToFileURL(mergeBundle).href)
const { mergeStates, hashState, hashContentRows, contentRowKey } = m
const store = await import(pathToFileURL(storeBundle).href)
const { deleteItems, deleteProduct, deleteKid, unTombstoneItems } = store

let pass = 0
let failed = 0
const ok = (cond, msg) => {
  console.log(`${cond ? '✅' : '❌'} ${msg}`)
  if (cond) pass++
  else failed++
}
const clone = (o) => JSON.parse(JSON.stringify(o))

const unit = (id, name) => ({ id, name, grade: '五年级', subject: 'english', order: 1 })
const item = (id, unitId, en, zh, source = 'official') => ({ id, unitId, type: 'word', en, zh, createdAt: 1000, source })

const base = () => ({
  version: 3, familyName: 'Tad 家', parentPin: '1234',
  kids: [{ id: 'k1', name: '小达', avatar: '🐱', pin: '' }],
  units: [unit('U1', '雅思1 · Unit 1')],
  items: [item('I1', 'U1', 'ability', '能力'), item('I2', 'U1', 'banana', '香蕉')],
  plans: [], logs: [], progress: [], ledger: [],
  products: [{ id: 'P1', name: '冰淇淋', cost: 5, tier: 'instant', stock: 10, active: true }],
  redemptions: [], dictations: [], follows: [], sprints: [], sprintRewards: [], tombstones: [],
  settings: { baseCredit: 10, taskCredit: 2, streakBonus: 2, dictationBonus: 5 },
})
const snap = (s) => ({ hashes: hashState(s), rows: hashContentRows(s) })

/* ---- 1. 旧设备整包回传：云端已删 + 墓碑在云端，旧包里的行不得复活 ---- */
{
  const b = base()
  // 家长在 A 设备删除 ability 并同步 → 云端没有该行，但墓碑记录了业务键
  const cloud = clone(b)
  cloud.items = cloud.items.filter((i) => i.en !== 'ability')
  cloud.tombstones = [contentRowKey('items', b.items[0], b)]
  // 旧设备 B 从未同步：本地还是删除前的整包（含 ability），无墓碑、无快照
  const oldDevice = clone(b)
  const r = mergeStates(oldDevice, cloud, null)
  ok(!r.merged.items.some((i) => i.en === 'ability'), '旧设备整包回传已删词条 → 不复活（旧逻辑会判成新增）')
  ok(r.merged.items.some((i) => i.en === 'banana'), '未删除的词条照常保留')
  ok(r.merged.tombstones.includes(cloud.tombstones[0]), '墓碑并入合并结果，继续向其它设备传播')
}

/* ---- 2. 墓碑跨设备并集：双方各自删了不同内容，两个墓碑都要在 ---- */
{
  const b = base()
  const local = clone(b)
  local.items = local.items.filter((i) => i.en !== 'ability')
  local.tombstones = [contentRowKey('items', b.items[0], b)]
  const remote = clone(b)
  remote.items = remote.items.filter((i) => i.en !== 'banana')
  remote.tombstones = [contentRowKey('items', b.items[1], b)]
  const r = mergeStates(local, remote, snap(b))
  ok(r.merged.items.length === 0, '双方各删一条 → 两条都保持删除')
  ok(r.merged.tombstones.length === 2, '墓碑取并集（2 条）')
}

/* ---- 3. 删除孩子的商品 / 孩子档案同样受墓碑保护 ---- */
{
  const b = base()
  const cloud = clone(b)
  cloud.products = []
  cloud.kids = []
  cloud.tombstones = ['products|冰淇淋|instant', 'kids|小达', 'plans|k1']
  const oldDevice = clone(b)
  const r = mergeStates(oldDevice, cloud, null)
  ok(r.merged.products.length === 0, '旧包里的已删商品不复活')
  ok(r.merged.kids.length === 0, '旧包里的已删孩子档案不复活')
  ok(!r.merged.plans.some((p) => p.kidId === 'k1'), '孩子的计划一并保持删除')
}

/* ---- 4. store 删除助手：删词条 → 登记墓碑 + 清进度；重加 → 摘除墓碑 ---- */
{
  const s = base()
  const i1 = s.items[0]
  const key1 = contentRowKey('items', i1, s)
  s.progress.push({ kidId: 'k1', itemId: i1.id, seen: 3, known: 2, wrong: 0, weak: false, lastAt: 1 })
  deleteItems(s, [i1.id])
  ok(!s.items.some((i) => i.id === i1.id), 'deleteItems：词条被删')
  ok(!s.progress.some((p) => p.itemId === i1.id), 'deleteItems：学习进度一并清除')
  ok(s.tombstones.includes(key1), 'deleteItems：业务键进入墓碑')

  // 家长重新添加同一词（同单元同来源）→ 摘除墓碑
  unTombstoneItems(s, [{ unitId: i1.unitId, en: i1.en, source: i1.source }])
  ok(!s.tombstones.includes(key1), 'unTombstoneItems：重新入库摘除墓碑，整册覆盖不受阻')
}

/* ---- 5. store 删除助手：删商品 / 删孩子 ---- */
{
  const s = base()
  deleteProduct(s, 'P1')
  ok(s.products.length === 0 && s.tombstones.includes('products|冰淇淋|instant'), 'deleteProduct：商品删除并登记墓碑')

  deleteKid(s, 'k1')
  ok(s.kids.length === 0, 'deleteKid：孩子删除')
  ok(!s.plans.some((p) => p.kidId === 'k1'), 'deleteKid：孩子计划一并清除')
  ok(s.tombstones.includes('kids|小达') && s.tombstones.includes('plans|k1'), 'deleteKid：孩子与计划墓碑齐全')
}

/* ---- 6. 端到端：删除 → 模拟同步到云端 → 旧设备回传 → 仍不复活 ---- */
{
  const b = base()
  // A 设备删除 banana，得到合并结果（即上传云端的新状态）
  const a = clone(b)
  deleteItems(a, [b.items[1].id])
  const cloud = clone(a)
  // B 旧设备带着删除前整包上线，无快照
  const oldDevice = clone(b)
  const r = mergeStates(oldDevice, cloud, null)
  ok(!r.merged.items.some((i) => i.en === 'banana'), '端到端：store 删除 + 旧设备回传 → 不复活')
  ok(r.merged.tombstones.length === 1, '端到端：墓碑随合并传播')
}

if (failed) {
  console.error(`smoke-tombstone 失败 ${failed} 项`)
  process.exit(1)
}
console.log(`smoke-tombstone 全部通过（${pass} 项）`)
