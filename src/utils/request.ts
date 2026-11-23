// 统一请求封装：自动带 token、统一错误提示、401 引导重新登录。
//
// 数据来源由 VITE_API_MODE 决定（见 config/env.ts）：
//   mock —— 全部落到 @/mock/router（浏览器内存渲染，clone 即跑）
//   real —— 先问 @/services/backend「这个 url 后端有没有」：
//           有 → 真调 drone-dispatch-server；没有 → 仍然回落到内存 mock。
//   页面代码不关心这件事，它们照旧写 /config/pricing、/orders…
//
// 为什么用「后端有才走真」而不是把整站切到真接口：后端的订单/咨询还在 roadmap 阶段 3，
// 一刀切会让下单、咨询这些还没后端的流程直接断掉。反过来按接口逐个接，才能一边联调一边保持可用。
//
// 登录相关：本文件不做登录编排（避免 request ↔ auth ↔ store 循环引用），
// 401 只负责「清干净本地登录态 + 把用户带到登录页」，真实微信授权的发起交给 services/auth.ts。
import { store } from '@/store'
import { curRoute, hideToastSafely, handleAuthExpired } from '@/utils/auth-expired'
import { API_MODE } from '@/config/env'
import { planOf, callBackend, callMock } from '@/services/backend'

export interface ApiError {
  code?: number
  msg?: string
  data?: Record<string, any>
}

interface RequestOptions {
  silent?: boolean
}

/**
 * 把后端信封归一成 mock 的形状，让页面侧的错误分支只写一套：
 * 后端 { code: 200, message } → { code: 0, msg }
 * 后端未认证 401（管理端信封）与用户端拦截器的 40100 语义相同，统一收口到 40100。
 */
function normalize(env: any): any {
  if (!env) return env
  if (env.msg == null && env.message != null) env.msg = env.message
  if (env.code === 200) env.code = 0
  if (env.code === 401) env.code = 40100
  return env
}

/**
 * real 模式下后端不可用（没启动 / 网关错 / 5xx）时的兜底。
 * 刻意回落而不是直接报错：页面大多 .catch(() => {})，硬报错只会让首页价格、档期整块空白，
 * 而联调阶段「后端没起」是常态。用 console.warn 明确标记，F12 里能看到哪条降级了，
 * 也就不会把 mock 数据误当成真数据。
 */
function fallback(method: string, url: string, data: Record<string, any>, err: any) {
  console.warn('[后端未连通，回落内存 mock]', method, url, err && (err.msg || err.message || err))
  return callMock(method, url, data)
}

function dispatch(method: string, url: string, data: Record<string, any>): Promise<any> {
  if (API_MODE !== 'real') return callMock(method, url, data)
  const plan = planOf(url)
  if (!plan) return callMock(method, url, data)
  return callBackend(method, plan, data, store.token)
    .then(normalize)
    .catch((err) => {
      // 登录失效不能回落：否则会拿假的登录态继续跑，比直接跳登录更难查
      if (err && err.code === 40100) return Promise.reject(err)
      return fallback(method, url, data, err)
    })
}

export function api<T = any>(
  method: string,
  url: string,
  data: Record<string, any> = {},
  opts: RequestOptions = {},
): Promise<T> {
  const silent = opts.silent === true

  return dispatch(method, url, data).then(
    (res: any) => {
      if (!res) return res as T
      if (res.code === 0) return res.data as T
      if (res.code === 40100) {
        // 登录凭证失效：统一走 handleAuthExpired（清内存与 storage + 提示 + 带回跳登录），
        // 草稿等绕过本文件全局层的请求路径也复用同一份逻辑，避免行为分叉。
        if (!silent) handleAuthExpired()
        else {
          try {
            uni.removeStorageSync('token')
            uni.removeStorageSync('user')
          } catch {
            /* ignore */
          }
          store.token = ''
          store.user = null
        }
        return Promise.reject(res as ApiError)
      }
      if (!silent) uni.showToast({ title: res.msg || '请求失败', icon: 'none', duration: 2500 })
      return Promise.reject(res as ApiError)
    },
    (err: ApiError & { message?: string }) => {
      if (err && err.code === 40100) {
        // HTTP 层错误也可能带 40100：与信封分支同源，统一走 handleAuthExpired
        if (!silent) handleAuthExpired()
        else {
          try {
            uni.removeStorageSync('token')
            uni.removeStorageSync('user')
          } catch {
            /* ignore */
          }
          store.token = ''
          store.user = null
        }
        return Promise.reject(err)
      }
      if (!silent) {
        uni.showToast({ title: (err && err.message) || '请求失败', icon: 'none', duration: 2500 })
      }
      return Promise.reject(err)
    },
  )
}

export const get = <T = any>(url: string): Promise<T> => api<T>('GET', url)
export const post = <T = any>(url: string, data: Record<string, any> = {}): Promise<T> =>
  api<T>('POST', url, data)
// 需要自己处理失败（弹自定义层 / 轮询）的请求走这两个
export const getSilent = <T = any>(url: string): Promise<T> =>
  api<T>('GET', url, {}, { silent: true })
export const postSilent = <T = any>(url: string, data: Record<string, any> = {}): Promise<T> =>
  api<T>('POST', url, data, { silent: true })
