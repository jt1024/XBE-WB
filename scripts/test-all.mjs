// 本地回归汇总 runner：自动拉起 Vite dev server，顺序执行所有本地冒烟/自检脚本，
// 汇总退出码，任一失败即整体非零退出。用法：npm test（可 BASE_URL 覆盖端口/地址）。
import { spawn, spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const dir = join(fileURLToPath(import.meta.url), '..')
const root = join(dir, '..')
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'

// 需要生产域名 / 真实云登录会话，不应纳入本地汇总的自检：
// check-online* 比对线上构建；list-models 需已登录云账号才有 /.cloud/llm/models 响应
const EXCLUDE = new Set(['check-online.mjs', 'check-online-backup.mjs', 'list-models.mjs', 'test-all.mjs', '.tmp-portfix.mjs'])

const tests = readdirSync(dir)
  .filter((f) => f.endsWith('.mjs'))
  .filter((f) => /^smoke|^check-|^ise-contract|^list-models/.test(f))
  .filter((f) => !EXCLUDE.has(f))
  .sort()

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url)
      if (r.status < 500) return true
    } catch {}
    await sleep(500)
  }
  return false
}

const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const vite = spawn(process.execPath, [viteBin, '--port', '5173', '--strictPort', '--host', '127.0.0.1'], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: process.env,
})

let shouldKill = true
try {
  const ready = await waitForServer(BASE)
  if (!ready) {
    console.error('❌ dev server 在 30s 内未能就绪，终止回归')
    process.exitCode = 1
    shouldKill = false
    process.exit(1)
  }

  const results = []
  for (const f of tests) {
    console.log(`\n========== ${f} ==========`)
    const res = spawnSync(process.execPath, [join(dir, f)], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, BASE_URL: BASE },
      timeout: 120000,
    })
    const code = res.status ?? (res.error ? 1 : 0)
    results.push({ f, code })
    if (code !== 0) console.error(`✗ ${f} 退出码 ${code}`)
  }

  const failed = results.filter((r) => r.code !== 0)
  console.log('\n==================== 汇总 ====================')
  for (const r of results) console.log(`${r.code === 0 ? '✅' : '❌'} ${r.f}`)
  console.log(`共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
  process.exitCode = failed.length ? 1 : 0
} finally {
  if (shouldKill) {
    try { vite.kill('SIGTERM') } catch {}
  }
}
