// 登录凭证失效的统一出口：清干净本地登录态 + 提示 + 带回跳登录页。
//
// 独立成一个模块的原因：request.ts（全局请求层）与 store/index.ts（草稿持久化，
// 走 services/backend 的 callBackend、不经过 request.ts 全局层）都要用它；
// 本模块只依赖 @/store，两边都能引而不成环。
import { store } from '@/store'

/** 当前页路由（登录后回跳用）；拿不到就返回空串，登录页退化成「返回上一页」 */
export function curRoute(): string {
  try {
    const ps = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    if (!ps.length) return ''
    const route = ps[ps.length - 1].route || ''
    return route ? '/' + route : ''
  } catch {
    return ''
  }
}

export function hideToastSafely(): void {
  try {
    uni.hideToast()
  } catch {
    /* ignore */
  }
}

/** 带去登录页；已经在登录页就不再压栈（否则过期循环会把页面栈刷满） */
function toLogin(back: string): void {
  if (curRoute().startsWith('/pages/login/login')) return
  uni.navigateTo({
    url: '/pages/login/login' + (back ? '?redirect=' + encodeURIComponent(back) : ''),
  })
}

/**
 * 登录凭证失效（40100）的统一出口：清干净内存与 storage 的登录态，
 * toast 提示后带回当前页跳登录。任何请求路径收到 40100 都应走这里，
 * 而不是各自静默吞掉——否则会出现「界面还显示已登录、请求却一直被拒」。
 */
export function handleAuthExpired(): void {
  try {
    uni.removeStorageSync('token')
    uni.removeStorageSync('user')
  } catch {
    /* ignore */
  }
  store.token = ''
  store.user = null
  uni.showToast({ title: '登录状态已失效，请重新登录', icon: 'none', duration: 2500 })
  const back = curRoute()
  setTimeout(() => {
    hideToastSafely()
    toLogin(back)
  }, 800)
}
