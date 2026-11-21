#!/usr/bin/env node
/**
 * 后端联调自检（H5 ↔ drone-dispatch-server）
 *
 * 只检查「H5 已经接过去的那几个接口」——报价、退款规则、档期。
 * 三件事一次说清：
 *   1. 后端是否可达、数据库是否连上
 *   2. 出参形状是否还和 H5 期望的一致（后端改字段时这里会先红）
 *   3. 档期窗口是否自洽（后端 bookingWindowDays 不能超过 /schedule/public 的 30 天上限）
 *
 * 无第三方依赖，只用 Node 原生 fetch，clone 下来就能跑。
 *
 * 用法：
 *   npm run check-backend                     # 检查 development 模式配置
 *   npm run check-backend -- --mode=production
 *   npm run check-backend -- --target=http://127.0.0.1:8080
 *
 * 退出码：0 = 全部通过；1 = 有失败项（会逐条说明）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const opt = { mode: 'development', target: '' }
for (const a of process.argv.slice(2)) {
  if (a.startsWith('--mode=')) opt.mode = a.slice('--mode='.length)
  else if (a.startsWith('--target=')) opt.target = a.slice('--target='.length)
  else if (a === '-h' || a === '--help') {
    console.log(
      '用法: node scripts/check-backend.mjs [--mode=development|production] [--target=http://127.0.0.1:8080]',
    )
    process.exit(0)
  }
}

/* ── 读 vite 的 .env 分层 ───────────────────────────────────────
 * 顺序：.env → .env.local → .env.[mode] → .env.[mode].local，后者覆盖前者。
 * 与 scripts/wx-doctor.mjs 保持同一套解析，避免两处规则漂移。
 */
const CHAIN = ['.env', '.env.local', `.env.${opt.mode}`, `.env.${opt.mode}.local`]

function parseEnvFile(file) {
  const out = {}
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const eq = t.indexOf('=')
    if (eq <= 0) continue
    const key = t.slice(0, eq).trim()
    let val = t.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    out[key] = val
  }
  return out
}

const fe = {}
for (const name of CHAIN) Object.assign(fe, parseEnvFile(path.join(ROOT, name)))

/* 与 src/config/env.ts 同一套规则：API_MODE 未配置时跟随 VITE_WX_AUTH_MODE */
const wxRaw = fe.VITE_WX_AUTH_MODE || 'mock'
const apiMode = fe.VITE_API_MODE || (wxRaw === 'real' ? 'real' : 'mock')
const apiBase = fe.VITE_API_BASE || '/api'
const target = (opt.target || fe.VITE_API_TARGET || 'http://localhost:8080').replace(/\/+$/, '')
const base = target + apiBase

const results = []
const line = (mark, text) => console.log(`  ${mark} ${text}`)
function check(ok, label, detail) {
  results.push({ ok, label })
  line(ok ? '✓' : '✗', label + (detail && !ok ? `  →  ${detail}` : ''))
}
function warn(text) {
  line('!', text)
}

/* 后端对档期查询的硬上限（ScheduleService 里的校验值） */
const MAX_WINDOW = 30

const pad = (n) => String(n).padStart(2, '0')
const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const todayStr = () => fmt(new Date())
const plusDays = (n) => fmt(new Date(Date.now() + n * 86400000))

async function jget(p, timeoutMs = 6000) {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    const r = await fetch(base + p, { signal: ac.signal })
    const body = await r.json().catch(() => null)
    return { http: r.status, body }
  } finally {
    clearTimeout(timer)
  }
}

console.log('')
console.log('后端联调自检')
console.log('─'.repeat(64))
console.log(`模式: ${opt.mode}    数据来源: ${apiMode}    后端: ${target}${apiBase}`)
console.log(`阅读的文件: ${CHAIN.join(' → ')}`)
console.log('')

if (apiMode !== 'real') {
  warn('当前 VITE_API_MODE 不是 real：页面不会请求后端，下面的检查只是提前验证后端是否可用。')
  warn('要让页面真正连后端，在 .env.development.local 里写 VITE_API_MODE=real。')
  console.log('')
}

// ── 1. 可达性 ──
let health = null
try {
  health = await jget('/health')
} catch (e) {
  check(false, '后端可达（GET /api/health）', String(e && e.message).slice(0, 80))
}
if (health) {
  const ok =
    health.http === 200 && health.body && health.body.data && health.body.data.db === 'connected'
  check(ok, '后端可达且数据库已连接', JSON.stringify(health.body).slice(0, 120))
}

// ── 2. 报价（/config/pricing 的三大来源之一）──
let pricing = null
try {
  const r = await jget('/pricing/public')
  pricing = r.body && r.body.code === 200 ? r.body.data : null
  check(!!pricing, 'GET /api/pricing/public 返回成功', JSON.stringify(r.body).slice(0, 120))
} catch (e) {
  check(false, 'GET /api/pricing/public 可访问', String(e && e.message).slice(0, 80))
}
if (pricing) {
  check(
    Array.isArray(pricing.tiers) && pricing.tiers.length > 0,
    '报价含架次档位 tiers（H5 首页卡片要用）',
  )
  check(
    Array.isArray(pricing.durations) &&
      Array.isArray(pricing.addons) &&
      Array.isArray(pricing.patterns),
    '报价含 durations / addons / patterns（H5 下单页要用）',
  )
  const t = (pricing.tiers || [])[0]
  check(
    !!t && t.drones != null && t.price != null,
    '档位字段形状 drones / price 未变',
    t ? JSON.stringify(t).slice(0, 100) : 'tiers 为空',
  )
  check(
    pricing.payExpireMinutes != null,
    '报价含 payExpireMinutes（下单页支付倒计时要用）',
    '字段缺失时前端会拿不到支付时限',
  )
}

// ── 3. 退款规则 ──
try {
  const r = await jget('/pricing/refund-rules')
  const arr = r.body && r.body.code === 200 ? r.body.data : null
  check(Array.isArray(arr) && arr.length > 0, 'GET /api/pricing/refund-rules 返回到账规则数组')
} catch (e) {
  check(false, 'GET /api/pricing/refund-rules 可访问', String(e && e.message).slice(0, 80))
}

// ── 4. 档期（含窗口自洽）──
let sched = null
try {
  const r = await jget(`/schedule/public?from=${todayStr()}&to=${plusDays(MAX_WINDOW)}`)
  sched = r.body && r.body.code === 200 ? r.body.data : null
  check(
    !!sched,
    `GET /api/schedule/public（未来 ${MAX_WINDOW} 天）返回成功`,
    JSON.stringify(r.body).slice(0, 140),
  )
} catch (e) {
  check(false, 'GET /api/schedule/public 可访问', String(e && e.message).slice(0, 80))
}
if (sched) {
  check(Array.isArray(sched.days) && sched.days.length > 0, '档期含 days 数组')
  const d = (sched.days || [])[0]
  check(
    !!d && d.date != null && Array.isArray(d.slots) && d.closed != null,
    '档日字段形状 date / slots / closed 未变',
    d ? JSON.stringify(d).slice(0, 120) : 'days 为空',
  )
  const w = sched.bookingWindowDays
  check(w != null, '档期返回 bookingWindowDays（H5 用它决定日历窗口）')
  if (w != null) {
    check(
      w >= 1 && w <= MAX_WINDOW,
      `bookingWindowDays=${w} 不超过接口上限 ${MAX_WINDOW}`,
      `超过 ${MAX_WINDOW} 时前端按它查询会被整批拒绝`,
    )
    // 用后端自己给的窗口再查一次：能通说明「窗口值」与「接口上限」自洽
    try {
      const r2 = await jget(`/schedule/public?from=${todayStr()}&to=${plusDays(w)}`)
      check(
        r2.body && r2.body.code === 200,
        `按 bookingWindowDays=${w} 查询能通（窗口与接口上限自洽）`,
        JSON.stringify(r2.body).slice(0, 140),
      )
    } catch (e) {
      check(false, `按 bookingWindowDays=${w} 查询可访问`, String(e && e.message).slice(0, 80))
    }
  }
}

// ── 汇总 ──
const failed = results.filter((r) => !r.ok)
console.log('')
console.log('─'.repeat(64))
console.log(`结果：${results.length - failed.length} 通过 / ${failed.length} 失败`)
if (failed.length) {
  console.log('')
  for (const f of failed) console.log('  ✗ ' + f.label)
}
console.log('')
// 用 exitCode 而不是 process.exit()：Windows 上强行退出会触发 libuv 的
// "Assertion failed ... UV_HANDLE_CLOSING" 噪音，虽然不影响结果但会让人以为脚本崩了。
process.exitCode = failed.length ? 1 : 0
