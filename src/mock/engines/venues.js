/**
 * 场地容量判据（纯函数）—— 场地档案本身不再由 H5 自带。
 *
 * 档案来源：GET /api/h5/venues（drone-dispatch-server 按官方资料维护，web 端已是只读展示）。
 * 原先这里有两份演示数据，已删除：engines/venues.js 的 7 条云南（26 字段）与 fixtures.json 的
 * 5 条杭州（6 字段）—— 同一产品里下单页与申请页看到的是两份不同的场地清单，接真后两边对不上。
 *
 * 留在这里的是「给定一份场地档案 + 一个规模，这个场地装不装得下」的判据：
 *   净空中心半径 500 m 内无高压线 / 高楼 / 树木（团体标准 T/CUA 2022）；
 *   边缘水平距离 ≥ 飞行高度 1.5 倍；起降面积 ≥ 集群展开面积 2 倍；
 *   画面垂直投射地面边界外延 30 m 保持无人清空（武汉规范第十四条）。
 * 圈层防护（武汉规范第十五条）：核心区 → 10 m 隔离区（≥2 m 不透视硬质隔离、保安 ≥10 m/人）
 *   → 20 m 缓冲区（≥1.5 m 硬质隔离、保安 ≥5 m/人）→ 缓冲区外软质隔离（保安 ≥3 m/人）。
 * 效力层级要分清：500 m 净空 / 1.5 倍 / 2 倍面积来自团体标准，不是行政法规；
 * 武汉规范只要求「面积满足相应集群数量规模要求 + 投射边界外延 30 m 无人清空」。
 *
 * null 语义（与后端 VenuePublicVO 一致）：数值 null = 未实测 / 未填写，0 = 实测为零。
 * 判据遇到 null 必须返回 null（「给不出可承诺的上限」，只能预判定 · 待实地勘察），
 * 不能落到 false —— 下游写的是 `if (!fitsTier(venue, n))`，false 会被当成「装不下」，
 * 等于把「还没测」误报成「这个场地接不了单」。
 */

// 编队间距（决定展开面积）：规模越大间距越密
export const SPACING = { 100: 4.0, 200: 3.5, 300: 3.0, 500: 2.8, 1000: 2.5 }

export function spacingOf(drones) {
  const keys = Object.keys(SPACING)
    .map(Number)
    .sort((a, b) => a - b)
  let s = SPACING[keys[keys.length - 1]]
  for (const k of keys) {
    if (drones <= k) {
      s = SPACING[k]
      break
    }
  }
  return s
}

/** 场地硬上限：档案给了就用，没给按 1000 架算（面积判据仍然生效） */
function hardCapOf(venue) {
  return venue.maxDronesCap == null ? 1000 : venue.maxDronesCap
}

/**
 * 这个场地装不装得下这个规模 —— 用在第 2 步的档位过滤，不是「选完再判 FAIL」。
 * 判据：起降面积 ≥ 2 × 集群展开面积（团体标准），且不超过场地档案的硬上限。
 * 还有一层是动态的：CCAR-92 第92.517条 容量按「空域或起降场在特定时间内最多能接受的数量」评估，
 * 第92.533条 流量管理可在飞行前把已提交的架数改小 —— 这里是静态物理上限，日期时段步还要按当日容量再核对。
 *
 * 返回：true 装得下 / false 装不下 / null 档案不足（未实测，给不出结论）。
 */
export function fitsTier(venue, drones) {
  if (!venue || venue.virtual) return null
  // 面积都没实测 → 算不出结论，不能当成「装不下」
  if (venue.launchAreaM2 == null) return null
  const need = Math.round(drones * spacingOf(drones) ** 2)
  return venue.launchAreaM2 >= need * 2 && drones <= hardCapOf(venue)
}

/** 该场地的物理上限（按最密间距反推），用于第 1 步的场地列表；档案不足返回 null */
export function venueCap(venue) {
  if (!venue || venue.virtual || venue.launchAreaM2 == null) return null
  return Math.min(hardCapOf(venue), Math.floor(venue.launchAreaM2 / (2 * spacingOf(1000) ** 2)))
}

export function maxDronesOf(venue, drones = 1000) {
  if (!venue || venue.launchAreaM2 == null) return null
  // 起降面积 ≥ 2 × 集群展开面积，展开面积 ≈ 架数 × 间距²
  const byArea = Math.floor(venue.launchAreaM2 / (2 * spacingOf(drones) ** 2))
  return Math.min(hardCapOf(venue), byArea)
}
