// 场地数据源 —— H5 唯一的场地取数口。
//
// 后端接口：GET /api/h5/venues（匿名，白名单见 server WebMvcConfig），
// 出参 { venues: [...] }，字段名与 H5 引擎（mock/engines/*.js）对齐，所以本层只做两件事：
//
//   1) airspace 值映射。后端按《枚举与编码规范》统一为全大写 FIT / CONTROLLED；
//      引擎里的判据沿用原型写法 `venue.airspace === 'fit'`、`=== 'controlled'`。
//      这里把大写翻回小写，引擎一行不用改 —— 反过来改引擎常量要动 6 个文件，
//      而且判断散落在判定 / 日历 / 报价 / 告知条款四处，改漏一处不会报错、只会静默走错分支。
//
//   2) null 语义不能兜 0。后端对「未实测 / 未填写」的数值一律给 null（profileLevel 也据此分级），
//      0 表示「实测为零」。引擎里 `launchAreaM2 >= need * 2` 这种比较遇到 null 会得到 false，
//      等于把「没有数据」算成「装不下」——所以这里原样保留 null，由 venues.js 的
//      fitsTier / venueCap 显式判空，返回 null（待勘察）而不是 false。
//
// 演示数据（原 fixtures.json 5 条杭州 + engines/venues.js 7 条云南）已全部删除：
// 场地档案由后端按官方资料维护（web 端也已是只读态），H5 不再自带一份，避免两边说法不一致。

import { getSilent } from '@/utils/request'
import { store, setVenues } from '@/store'

/** 后端 VenuePublicVO（33 个字段）：键名与 H5 引擎逐一对应，见 server dto/venue/VenuePublicVO.java */
export interface VenuePublicVO {
  id: number
  city: string
  name: string
  address: string
  lng: number | null
  lat: number | null
  /** 空域性质：FIT 适飞 / CONTROLLED 管制（后端全大写） */
  airspace: string | null
  heightM: number | null
  clearRadiusM: number | null
  edgeRatio: number | null
  launchAreaM2: number | null
  projectionMarginM: number | null
  circleOk: boolean
  /** 场地管理方许可：GRANTED / PENDING / NONE */
  permit: string | null
  crowd: number | null
  power: string | null
  distanceToCityKm: number | null
  dailyCapacity: number | null
  slotCapacity: number | null
  maxDronesCap: number | null
  officialEvalDone: boolean
  usesSpecificFrequency: boolean
  emcComplex: boolean
  border: boolean
  borderDistanceKm: number | null
  airportZone: boolean
  /** true = 未实测，只能给预判定 */
  virtual: boolean
  note: string | null
  sourceType: string | null
  sourceRef: string | null
  measuredAt: string | null
  validUntil: string | null
  /** 档案完整度：0 仅点位 / 1 可算容量 / 2 可出确定结论（后端按「字段能否算出结果」判） */
  profileLevel: number
}

/** 场地（H5 引擎与页面消费的形状）：与后端 VO 的区别只有 airspace 的大小写 */
export interface Venue extends Omit<
  VenuePublicVO,
  | 'airspace'
  | 'lng'
  | 'lat'
  | 'power'
  | 'note'
  | 'sourceType'
  | 'sourceRef'
  | 'measuredAt'
  | 'validUntil'
  | 'permit'
> {
  lng: number
  lat: number
  /** 适飞 / 管制：引擎判据沿用原型小写 */
  airspace: 'fit' | 'controlled'
  /** 许可：空值统一为 NONE（未取得），判定单按不通过处理，不能静默当通过 */
  permit: 'GRANTED' | 'PENDING' | 'NONE'
  power: string
  note: string
  sourceType: string
  sourceRef: string
  measuredAt: string
  validUntil: string
}

/** 空域编码映射：后端全大写 → 引擎小写。拿不准的一律按管制（保守），不按适飞 */
const AIRSPACE_OF: Record<string, 'fit' | 'controlled'> = {
  FIT: 'fit',
  CONTROLLED: 'controlled',
}

const PERMITS = ['GRANTED', 'PENDING', 'NONE'] as const

/** 后端 VO → 引擎场地。纯函数，便于单测锁定映射规则 */
export function toVenue(vo: VenuePublicVO): Venue {
  const permit = String(vo.permit || '')
  return {
    ...vo,
    // 坐标是展示字段、不参与判定；后端理论可空，给 0 保证页面 toFixed 不炸（与 web 同一口径）
    lng: Number(vo.lng) || 0,
    lat: Number(vo.lat) || 0,
    airspace: AIRSPACE_OF[String(vo.airspace || '').toUpperCase()] || 'controlled',
    // 未知许可不能当 GRANTED 放行；NONE 是「未取得」的合法取值
    permit: (PERMITS as readonly string[]).includes(permit) ? (permit as Venue['permit']) : 'NONE',
    power: vo.power || '',
    note: vo.note || '',
    sourceType: vo.sourceType || '',
    sourceRef: vo.sourceRef || '',
    measuredAt: vo.measuredAt || '',
    validUntil: vo.validUntil || '',
  }
}

/**
 * 空档案：草稿里还没选场地时，给引擎一个「能安全读、但算不出任何结论」的对象。
 *
 * 为什么需要它：第 2 步以后各页都会读 venue.city / venue.launchAreaM2 / venue.virtual 等字段，
 * 一旦是 null 就是 TypeError（整页白屏），比「显示待勘察」糟糕得多。
 * virtual=true 让 fitsTier/venueCap 返回 null、判定单落在「待勘察」，与真实缺档案的语义一致。
 * 页面拿到它时还应把用户送回第 1 步（各页 onLoad 里做），它只负责「不崩」。
 */
export const EMPTY_VENUE: Venue = {
  id: 0,
  city: '',
  name: '',
  address: '',
  lng: 0,
  lat: 0,
  airspace: 'controlled',
  heightM: null,
  clearRadiusM: null,
  edgeRatio: null,
  launchAreaM2: null,
  projectionMarginM: null,
  circleOk: false,
  permit: 'NONE',
  crowd: null,
  power: '',
  distanceToCityKm: null,
  dailyCapacity: null,
  slotCapacity: null,
  maxDronesCap: null,
  officialEvalDone: false,
  usesSpecificFrequency: false,
  emcComplex: false,
  border: false,
  borderDistanceKm: null,
  airportZone: false,
  virtual: true,
  note: '',
  sourceType: '',
  sourceRef: '',
  measuredAt: '',
  validUntil: '',
  profileLevel: 0,
}

/**
 * 拉取可预约场地清单。
 *
 * 用 getSilent：场地页要自己渲染「加载中 / 空 / 失败重试」三种状态，
 * 交给 request.ts 弹 toast 反而挡住页面里的说明（比如「演示环境尚未连后端」）。
 */
export async function fetchVenues(): Promise<Venue[]> {
  const d = await getSilent<{ venues: VenuePublicVO[] }>('/venues')
  const list = (d?.venues || []).map(toVenue)
  setVenues(list)
  return list
}

/**
 * 确保场地缓存已就绪（幂等）：缓存非空直接返回，否则拉一次并写入 store。
 *
 * 为什么把「拉取 + 写缓存」收在这里而不是 store 里：依赖方向只能 services → store，
 * store 反向依赖 services 会和 request.ts（它已经依赖 store）绕成三角形，
 * 打包时容易踩到「store 尚未初始化」的时序问题。
 */
let inflight: Promise<Venue[]> | null = null

export function ensureVenues(): Promise<Venue[]> {
  if (store.venues.length) return Promise.resolve(store.venues as Venue[])
  if (!inflight) {
    inflight = fetchVenues()
      .catch((err) => {
        setVenues([])
        throw err
      })
      .finally(() => {
        inflight = null
      })
  }
  return inflight
}
