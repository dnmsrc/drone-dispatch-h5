// 后端可用接口的路由适配层。
//
// 背景：H5 页面沿用原型 mock 的接口写法（/config/pricing、/schedule、/orders…），
// 接 drone-dispatch-server 时不该让页面去认后端的路径与出参形状 —— 切换成本全部收在本层。
// 页面代码一行不改，改的是「这个 url 到底发给谁」。
//
// 当前后端能力（2026-11，见 drone-dispatch-server/docs/roadmap.md）：
//   ✅ GET /api/pricing/public          报价规则（匿名，形状按 H5 设计，零改名）
//   ✅ GET /api/pricing/refund-rules    退款规则（匿名）
//   ✅ GET /api/schedule/public         档期（匿名，出参是 mock /schedule 的超集）
//   ✅ GET /api/h5/venues               场地清单（匿名，6 条云南、33 个字段，见 services/venue.ts）
//   ✅ /api/h5/auth/*、/api/h5/user/*    认人（见 services/auth.ts）
//   ✅ /api/h5/apply-draft               申请单草稿（登录，GET/PUT/DELETE，见 store/index.ts）
//   ⬜ /api/orders、/api/consults        roadmap 阶段 3 尚未开始
//
// 因此本层只接「后端有、且 H5 能直接用」的接口；其余一律回落到浏览器内存 mock。
// 场地不回落：H5 已删掉自带的两份演示场地（fixtures 5 条杭州 + engines 7 条云南），
// 演示数据与后端档案两边说法不一致，留着只会让页面显示后端根本不存在的场地。

import { mockRequest } from '@/mock/router'
import { API_BASE } from '@/config/env'

type Json = Record<string, any>

export interface Envelope {
  code: number
  msg?: string
  data?: any
}

/** 一个 url 该往哪走：null = 后端还没有，交给 mock */
export type BackendPlan =
  /** 路径一一对应，只加前缀；query 原样带走 */
  | { mode: 'proxy'; path: string }
  /** 后端拆成多个接口，需要拼回 mock 的单一形状 */
  | { mode: 'compose'; key: 'pricing' }

/**
 * 认人接口：后端统一挂在 /api/h5 下，路径与页面写法一一对应（只差一个 /h5 前缀）。
 *
 * 这里用精确清单而不是 /auth/、/user/ 整段前缀，是为了把后端**没有**的几个排除掉：
 *   POST /auth/logout —— 后端是 JWT 无状态，没有注销接口，走 mock 只清本地内存、不影响真实登录态；
 *   GET  /auth/me     —— 后端有 /api/h5/auth/me，但 H5 页面从不调用（登录态由 login 响应直接写入）。
 * 用整段前缀会让 logout 打到不存在的路径上，返回 404 再回落，白绕一圈。
 */
const AUTH_PROXY = [
  '/auth/wechat-login',
  '/auth/sms/code',
  '/auth/sms/login',
  '/user/wechat-profile',
  '/user/bind-phone',
  '/user/bind-wechat',
]

/**
 * 后端已实现的匿名只读接口。key 是页面在用的 mock 路径前缀。
 */
const PROXY: Array<{ from: string; to: string }> = [
  // 档期：/schedule?from=&to=  →  /api/schedule/public?from=&to=
  // 后端返回 { days, defaultSlots, bookingWindowDays }，day 内含 date/slots/openSlots/closed/booked/limit，
  // 与页面读取的字段同名同义，直接透传。
  { from: '/schedule', to: '/schedule/public' },
  // 场地：/venues → /api/h5/venues（匿名，{ venues: [...] }）
  // 后端 VenuePublicVO 的键名就是按原型引擎对齐的，只差 airspace 的大小写，
  // 值映射与 null 语义收在 services/venue.ts 的 toVenue()，页面不感知。
  { from: '/venues', to: '/h5/venues' },
  // 申请单草稿：/apply-draft → /api/h5/apply-draft（登录，GET/PUT/DELETE）。
  // 2026-11-22 口径：草稿不再只存浏览器 sessionStorage —— 每次改动（含每一步的「下一步」）
  // 都 PUT 整份草稿，登录后拉一次整体覆盖本地（跨设备续填），主动放弃时 DELETE。
  { from: '/apply-draft', to: '/h5/apply-draft' },
]

/** 把 query 从 url 里切出来，避免拼接前缀时把 ? 弄丢或重复 */
function splitUrl(url: string): { path: string; query: string } {
  const i = url.indexOf('?')
  return i < 0 ? { path: url, query: '' } : { path: url.slice(0, i), query: url.slice(i) }
}

export function planOf(url: string): BackendPlan | null {
  const { path, query } = splitUrl(url)

  // 认人：换 openid / 发验证码 / 绑手机都必须在后端做（AppSecret 不能进浏览器）
  if (AUTH_PROXY.includes(path)) return { mode: 'proxy', path: '/h5' + path + query }

  // 报价：后端拆成 3 个接口（报价规则 / 退款规则 / 档期窗口），页面要的是 mock 那一种形状 → 拼装
  if (path === '/config/pricing') return { mode: 'compose', key: 'pricing' }

  for (const p of PROXY) {
    if (path === p.from || path.startsWith(p.from + '/')) {
      return { mode: 'proxy', path: p.to + path.slice(p.from.length) + query }
    }
  }
  return null
}

// ── 真实 HTTP ─────────────────────────────────────────────
// 返回与 mock 同形状的信封 { code, msg, data }，错误码归一化交给 request.ts 统一处理。

async function http(method: string, path: string, body?: Json, token?: string): Promise<Envelope> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = 'Bearer ' + token
  const resp = await fetch(API_BASE + path, {
    method,
    headers,
    body: method === 'GET' ? undefined : JSON.stringify(body || {}),
  })
  let env: any = null
  try {
    env = await resp.json()
  } catch {
    /* 非 JSON（网关错误页等）走下面的兜底 */
  }
  if (!env) throw { code: resp.status, msg: 'HTTP ' + resp.status }
  // 后端信封是 { code, message, data }，成功码 200；mock 是 { code: 0, msg }
  const msg = env.msg ?? env.message
  return { code: env.code === 200 ? 0 : (env.code ?? resp.status), msg, data: env.data }
}

/** 深拷贝，避免 merge 时改到 mock 侧的种子对象 */
function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v))
}

const pad = (n: number) => String(n).padStart(2, '0')
const fmtDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * 报价全景：mock 的 /config/pricing 一次给全（含 venues、dailyLimit、bookingWindowDays），
 * 后端把它拆成了三个匿名接口。做法是「以 mock 为底、用后端真实字段覆盖」：
 *   - 后端有的字段 → 用真值（改数据库立刻生效）
 *   - 后端没有的字段（venues 物理条件、dailyLimit）→ 保留 mock 值
 * 任何一个子请求失败都只是少覆盖一块，页面不会因为某个接口抖一下就空白。
 */
async function composePricing(token?: string): Promise<Envelope> {
  const base = await mockRequest('GET', '/config/pricing', {})
  const out = clone(base.data || {})

  const from = fmtDate(new Date())
  // 只问 30 天：后端 /api/schedule/public 有硬上限「只能查询未来 30 天内的档期」，
  // 这里要的只是 bookingWindowDays 这个配置值，不需要把整个窗口拉全。
  // （H5 自己的日历窗口随后端返回的 bookingWindowDays 走，见 order/create.vue）
  const to = fmtDate(new Date(Date.now() + 30 * 86400000))

  const [price, refund, sched] = await Promise.allSettled([
    http('GET', '/pricing/public', undefined, token),
    http('GET', '/pricing/refund-rules', undefined, token),
    http('GET', `/schedule/public?from=${from}&to=${to}`, undefined, token),
  ])

  const rules = out.priceRules || {}
  if (price.status === 'fulfilled' && price.value.code === 0 && price.value.data) {
    const p = price.value.data
    // 后端按决策 P4 不再返回 timeSlots（时段改由档期 openSlots 驱动），页面也早就不用它了；
    // 这里只覆盖后端确实提供的字段，timeSlots 保留 mock 值以免有漏改的读取点拿到 undefined。
    for (const k of [
      'tiers',
      'durations',
      'customTextPrice',
      'customLogoPrice',
      'addons',
      'patterns',
      'payExpireMinutes',
    ]) {
      if (p[k] != null) rules[k] = p[k]
    }
  }
  out.priceRules = rules

  if (
    refund.status === 'fulfilled' &&
    refund.value.code === 0 &&
    Array.isArray(refund.value.data)
  ) {
    out.refundRules = refund.value.data
  }

  if (sched.status === 'fulfilled' && sched.value.code === 0 && sched.value.data) {
    const s = sched.value.data
    if (s.bookingWindowDays != null) out.bookingWindowDays = s.bookingWindowDays
    if (Array.isArray(s.defaultSlots) && s.defaultSlots.length) {
      // 兜底时段以后端全局配置为准（之前 mock 也有一份，两边不一致时以真值为准）
      out.defaultSlots = s.defaultSlots
      rules.timeSlots = s.defaultSlots
    }
  }

  return { code: 0, msg: 'ok', data: out }
}

/**
 * 执行一次真实调用。任何失败都抛错，由 request.ts 决定是走错误提示还是静默回落。
 * 注意：这里不吞异常 —— 「后端没起」和「后端返回业务错误」是两种要区分的情况。
 */
export async function callBackend(
  method: string,
  plan: BackendPlan,
  body: Json = {},
  token?: string,
): Promise<Envelope> {
  if (plan.mode === 'compose') return composePricing(token)
  return http(method, plan.path, body, token)
}

/** mock 兜底：与页面原本的行为完全一致（mock 路由也返回 { code, msg, data } 信封） */
export const callMock = async (method: string, url: string, body: Json = {}): Promise<Envelope> =>
  (await mockRequest(method, url, body)) as Envelope
