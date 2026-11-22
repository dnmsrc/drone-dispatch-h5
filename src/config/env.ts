// 品牌/环境配置的唯一出口：业务代码只从这里读，不直接散落 import.meta.env。
export const APP_ENV = import.meta.env.VITE_APP_ENV || 'development'
export const APP_TITLE = import.meta.env.VITE_APP_TITLE || '星穹 SkyShow · 无人机编队表演'
export const BRAND_NAME = import.meta.env.VITE_BRAND_NAME || '星穹 SkyShow'
export const API_BASE = import.meta.env.VITE_API_BASE || '/api'
export const DEV_PORT = Number(import.meta.env.VITE_DEV_PORT || 5174)
export const MOCK_DELAY = Number(import.meta.env.VITE_MOCK_DELAY || 0)

// ── 微信网页授权（H5 登录）──
// mock：本地模拟授权，不需要公众号资质（开发/演示/自动化默认）
// real：真实跳转微信授权页，必须配好服务号 AppID 与公众平台「网页授权域名」
export const WX_AUTH_MODE = (import.meta.env.VITE_WX_AUTH_MODE || 'mock') as 'mock' | 'real'
// 服务号 AppID 是公开标识（不是密钥），可以进仓库；AppSecret 只能放后端环境变量
export const WX_APP_ID = import.meta.env.VITE_WX_APP_ID || ''
// 登录用授权作用域。snsapi_base（默认）：微信侧静默授权、不弹授权页，只拿 openid —— 登录只需要「能认人」的标识，
// 不该为了登录逼用户同意「获取昵称头像」。微信侧虽无弹窗，但发起前会由我们自己的授权确认卡
// （components/WxAuthSheet.vue）告知用户「这次拿什么、不拿什么」，点「允许」才跳转。
// 昵称头像改由用户在「我的」里主动触发 snsapi_userinfo（见 services/auth.ts 的 beginProfileAuth），
// 那时微信才会真弹它自己的授权页。若确实想在登录时就弹微信授权页顺手拿资料，把这里改成 snsapi_userinfo。
export const WX_SCOPE = import.meta.env.VITE_WX_SCOPE || 'snsapi_base'
// 授权回调基址，必须是「网页授权域名」下的地址；留空取当前站点根目录
export const WX_REDIRECT_URI = import.meta.env.VITE_WX_REDIRECT_URI || ''

// ── 数据来源（与「微信授权真不真」解耦）──
// mock：请求落到浏览器内存 Mock 路由，不需要后端参与，clone 即跑；
// real：按接口逐个交给 drone-dispatch-server —— 后端已实现的（认人 / 报价 / 档期）真调，
//       尚未实现的（订单 / 咨询 / 品牌档案 / 场地）自动回落到内存 mock。路由判断在 services/backend.ts。
// 不配时跟随 WX_AUTH_MODE，老配置行为不变。
//
// 为什么要拆成两个开关：微信授权需要「每人自己的 AppID + 自己的网页授权域名」，
// 别人 clone 之后必然配不出来；而「真后端 + 手机号验证码」不需要任何微信资质。
// 把两者绑在同一个开关上，等于把那条不需要资质的路也堵死了 —— 只剩「纯演示」和「必须搞微信」两档。
export const API_MODE = (import.meta.env.VITE_API_MODE ||
  (WX_AUTH_MODE === 'real' ? 'real' : 'mock')) as 'mock' | 'real'

// ── 开发调试：默认测试账号 ──
// 登录页在 dev server（import.meta.env.DEV）下提供「一键登录测试账号」，
// 免手输手机号与验证码；正式构建该常量恒为 false，此配置不会被读到。
// 换测试号用 VITE_DEV_LOGIN_PHONE 覆盖（*.local 里配，不入库）。
export const DEV_LOGIN_PHONE = import.meta.env.VITE_DEV_LOGIN_PHONE || '13800138000'

export const env = {
  APP_ENV,
  APP_TITLE,
  BRAND_NAME,
  API_BASE,
  DEV_PORT,
  MOCK_DELAY,
  API_MODE,
  WX_AUTH_MODE,
  WX_APP_ID,
  WX_SCOPE,
  WX_REDIRECT_URI,
  DEV_LOGIN_PHONE,
}
