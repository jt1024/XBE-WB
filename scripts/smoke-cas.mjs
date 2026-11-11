/**
 * 云端 version / CAS 编排回归（11-11 彻底方案第 ③ 层）。
 *
 * 在浏览器里把 cloud.database 换成内存假表（严格实现「条件更新 + 服务端 version
 * 自增」语义），验证 smartSync / schedulePush 的并发冲突重试与降级路径。
 * 不访问真实云端、不需要登录凭证、不改用户数据。
 *
 * 用法：BASE_URL=http://127.0.0.1:5173 node scripts/smoke-cas.mjs
 */
import { chromePath } from './browser.mjs'
import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
let pass = 0
const fail = (m) => { console.error('✗ ' + m); process.exitCode = 1 }
const ok = (cond, m) => { if (cond) { pass++; console.log('· ✓ ' + m) } else fail(m) }

const browser = await chromium.launch({ executablePath: chromePath(), headless: true })
const ctx = await browser.newContext({ viewport: { width: 900, height: 900 } })
const page = await ctx.newPage()
page.on('pageerror', (e) => fail('页面报错: ' + e.message))

try {
  await page.goto(BASE, { waitUntil: 'networkidle' })

  const out = await page.evaluate(async () => {
    // Vite dev 会给被 HMR 过的模块加 ?t= 时间戳；直接 import('/src/store.ts')
    // 会拿到另一份实例，注入的本机状态对 cloudSync 不可见。这里从 cloudSync 的
    // 编译产物里解析出它真正引用的 store / cloud URL，保证是同一个模块实例。
    const cs = await import('/src/cloudSync.ts')
    const src = await (await fetch('/src/cloudSync.ts')).text()
    const pick = (name) => {
      const m = src.match(new RegExp('from\\s*["\']([^"\']*\\/' + name + '[^"\']*)["\']'))
      return m ? m[1] : '/src/' + name
    }
    const store = await import(pick('store.ts'))
    const { cloud } = await import(pick('cloud.ts'))

    const unit = (id, name) => ({ id, name, grade: '五年级', subject: 'english', order: 1 })
    const item = (id, unitId, en, zh) => ({ id, unitId, type: 'word', en, zh, createdAt: 1000, source: 'official' })
    const ledger = (id, delta) => ({ id, kidId: 'k1', ts: 1000, delta, reason: '完成任务' })
    const clone = (o) => JSON.parse(JSON.stringify(o))
    const mk = (items, ledgers = []) => ({
      version: 3, familyName: 'Tad 家', parentPin: '1234',
      kids: [{ id: 'k1', name: '小达', avatar: '🐱', pin: '' }],
      units: [unit('U1', '雅思1 · Unit 1')],
      items, plans: [], logs: [], progress: [], ledger: ledgers,
      products: [], redemptions: [], dictations: [], follows: [], sprints: [], sprintRewards: [],
      settings: { baseCredit: 10, taskCredit: 2, streakBonus: 2, dictationBonus: 5 },
    })

    const table = { row: null }
    let noVersionColumn = false
    let rivalBump = 0
    let updateCalls = 0
    let lastUpdateEq = null
    const events = []
    window.addEventListener('sync-status', (e) => events.push(e.detail))

    const missing = () => ({ code: 'PGRST204', message: "Could not find the 'version' column of 'family_state' in the schema cache" })
    const project = (r, cols) => {
      const o = { data: r.data, updated_at: r.updated_at }
      if (!noVersionColumn && /version/.test(cols || '')) o.version = r.version
      return o
    }

    Object.defineProperty(cloud.auth, 'getSession', {
      configurable: true, value: async () => ({ data: { user: { id: 'test-user' } }, error: null }),
    })
    Object.defineProperty(cloud.database, 'from', {
      configurable: true, writable: true,
      value: () => {
        const chain = (op, payload) => {
          const c = {
            _cols: '', _col: null, _val: null,
            select(cols) { this._cols = cols; return this },
            eq(col, val) { this._col = col; this._val = val; return this },
            maybeSingle() {
              if (op === 'select') {
                if (noVersionColumn && /version/.test(this._cols)) return Promise.resolve({ data: null, error: missing() })
                return Promise.resolve({ data: table.row ? project(table.row, this._cols) : null, error: null })
              }
              if (op === 'update') {
                updateCalls++
                lastUpdateEq = { col: this._col, val: this._val }
                // 模拟另一台设备赶在我们写入前抢先提交
                if (rivalBump > 0) {
                  rivalBump--
                  table.row = {
                    ...table.row,
                    version: (table.row.version ?? 0) + 1,
                    updated_at: new Date(Date.parse(table.row.updated_at) + 5000).toISOString(),
                    data: {
                      ...table.row.data,
                      items: [...table.row.data.items, item('RIVAL', 'U1', 'rival' + updateCalls, '对手新增')],
                    },
                  }
                }
                const r = table.row
                if (!r) return Promise.resolve({ data: null, error: null })
                const match = this._col === 'version' ? r.version === this._val : r.updated_at === this._val
                if (!match) return Promise.resolve({ data: null, error: null })
                if (noVersionColumn && /version/.test(this._cols)) return Promise.resolve({ data: null, error: missing() })
                const next = { ...r, data: payload.data, updated_at: payload.updated_at, version: (r.version ?? 0) + 1 }
                table.row = next
                return Promise.resolve({ data: { updated_at: next.updated_at, version: next.version }, error: null })
              }
              if (op === 'insert') {
                if (noVersionColumn && /version/.test(this._cols)) return Promise.resolve({ data: null, error: missing() })
                table.row = { data: payload.data, updated_at: payload.updated_at, version: 1 }
                return Promise.resolve({ data: { updated_at: table.row.updated_at, version: 1 }, error: null })
              }
              return Promise.resolve({ data: null, error: null })
            },
          }
          return c
        }
        return {
          select: (cols) => chain('select').select(cols),
          update: (p) => chain('update', p),
          insert: (p) => chain('insert', p),
        }
      },
    })

    const reset = (remote, version = 5) => {
      table.row = { data: clone(remote), updated_at: '2026-11-11T08:00:00.000Z', version }
      localStorage.removeItem('english-home-last-sync')
      updateCalls = 0
      lastUpdateEq = null
      rivalBump = 0
      events.length = 0
    }

    // ---- 1. 正常同步：CAS 成功、版本递增、内容域行级合并生效 ----
    const remote = mk([item('RA', 'U1', 'ability', '能力')], [ledger('L0', 5)])
    const local = mk([item('LA', 'U1', 'ability', '能力'), item('LB', 'U1', 'book', '书')], [ledger('L0', 5), ledger('L1', 10)])
    store.replaceState(clone(local))
    reset(remote)
    const r1 = await cs.smartSync()
    const v1 = table.row.version
    const ledger1 = table.row.data.ledger.length
    const snap1 = JSON.parse(localStorage.getItem('english-home-last-sync') || '{}')
    const ens1 = table.row.data.items.map((i) => i.en)

    // ---- 2. 并发：另一台设备抢先写一次 → CAS 失败 → 自动重新拉取合并再试 ----
    store.replaceState({
      ...clone(local),
      items: [...clone(local).items, item('LC', 'U1', 'cat', '猫')],
    })
    rivalBump = 1
    const r2 = await cs.smartSync()
    const v2 = table.row.version
    const ens2 = table.row.data.items.map((i) => i.en)
    const snap2 = JSON.parse(localStorage.getItem('english-home-last-sync') || '{}')

    // ---- 3. 持续并发超过重试上限 → 明确返回 conflict ----
    store.replaceState({
      ...clone(local),
      items: [...clone(local).items, item('LD', 'U1', 'dog', '狗')],
    })
    rivalBump = 9
    const r3 = await cs.smartSync()

    // ---- 4. 旧 schema（没有 version 列）→ 回落 updated_at 条件更新 ----
    noVersionColumn = true
    store.replaceState(clone(local))
    reset(mk([item('RA', 'U1', 'ability', '能力')]))
    noVersionColumn = true
    const r4 = await cs.smartSync()
    const fallbackEq = lastUpdateEq
    noVersionColumn = false

    // ---- 5. 自动上传遇到并发 → 广播 conflict 且不覆盖云端 ----
    reset(mk([item('RA', 'U1', 'ability', '能力')]))
    store.replaceState(clone(local))
    rivalBump = 1
    cs.schedulePush()
    await new Promise((r) => setTimeout(r, 3200))
    const autoEvents = events.slice()
    const autoVersion = table.row.version
    rivalBump = 0

    return {
      r1: { kind: r1.kind, version: v1, ens: ens1, ledger: ledger1,
            snapVersion: snap1.version, hasRows: !!snap1.rows, note: r1.note },
      r2: { kind: r2.kind, version: v2, ens: ens2, snapVersion: snap2.version, note: r2.note },
      r3: { kind: r3.kind, note: r3.note },
      r4: { kind: r4.kind, eqCol: fallbackEq?.col, eqVal: fallbackEq?.val },
      auto: { events: autoEvents, version: autoVersion },
    }
  })

  ok(out.r1.kind === 'synced', '正常同步返回 synced')
  ok(out.r1.version === 6, 'CAS 写入后云端 version 5 → 6')
  ok(out.r1.ens.includes('ability') && out.r1.ens.includes('book'), '内容域行级合并：云端词条 + 本机新词条都在')
  ok(out.r1.ledger === 2, '学习域行级并集：两条学分流水都在')
  ok(out.r1.snapVersion === 6 && out.r1.hasRows, '快照记录了 version 与内容域逐行指纹')

  ok(out.r2.kind === 'synced', '并发抢先写入后仍能同步成功（自动重试）')
  ok(out.r2.ens.includes('rival1') || out.r2.ens.some((e) => e.startsWith('rival')), '重试后把对方抢先写入的词条合并进来')
  ok(out.r2.ens.includes('cat'), '重试后本机自己的新词条也没丢')
  ok(out.r2.version >= 8, '冲突重试后版本继续单调递增')

  ok(out.r3.kind === 'conflict', '持续并发超过重试上限 → 返回 conflict 而不是静默覆盖')
  ok(/再点一次/.test(out.r3.note || ''), 'conflict 提示用户再点一次')

  ok(out.r4.kind === 'synced', '旧 schema（无 version 列）仍能同步')
  ok(out.r4.eqCol === 'updated_at' || out.r4.eqCol === 'version', `旧 schema 用条件更新（${out.r4.eqCol}）`)
  ok(out.r4.eqCol === 'updated_at', '旧 schema 回落到 updated_at 作 CAS 令牌')

  ok(out.auto.events.includes('conflict'), '自动上传被 CAS 挡下时广播 conflict')
  ok(out.auto.version === 6, '自动上传冲突时不覆盖云端版本')

  console.log(`SMOKE-CAS ${process.exitCode ? 'FAIL' : 'PASS'} · ${pass} 项通过`)
} catch (e) {
  fail('脚本异常: ' + (e?.stack ?? e))
} finally {
  await browser.close()
}
