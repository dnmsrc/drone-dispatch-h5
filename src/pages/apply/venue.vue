<template>
  <view class="page">
    <NavBar title="申请单 · 场地" />
    <StepBar :current="1" />

    <scroll-view scroll-y class="body">
      <view class="sec card">
        <!-- 填报页只保留用户需要作出的选择；档案与条款统一在下一步确认或右下角回看。 -->
        <SecHead title="表演场地" />

        <view v-if="loading" class="venue-empty">正在获取场地清单…</view>
        <view v-else-if="loadErr" class="venue-empty">
          <text class="venue-empty-text">{{ loadErr }}</text>
          <button class="venue-retry" @tap="load">重新获取</button>
        </view>
        <view v-else-if="!venues.length" class="venue-empty">
          <text class="venue-empty-text">暂无可用场地</text>
          <text class="venue-empty-sub"
            >场地档案由管理端维护；当前没有启用中的场地，请联系业务方开通。</text
          >
        </view>
        <view v-else class="venue-list">
          <view
            v-for="v in venues"
            :key="v.id"
            class="venue-item"
            :class="{ on: venue && venue.id === v.id }"
            @click="pick(v)"
          >
            <view class="venue-radio"></view>
            <view class="venue-info">
              <text class="venue-name">{{ v.name }}</text>
              <!-- 后端地址已带城市前缀（如「昆明市 · 滇池路 148 号」），
                   再拼一次 cityOf 会变成「昆明 · 昆明市 · 滇池路 148 号」；
                   只有地址为空时才用城市名兜底。 -->
              <text class="venue-addr">{{ v.address || cityOf(v.city).name }}</text>
              <view class="venue-line">
                <!-- 行里的短值只留「这一屏要用到的」：可承接上限决定第 2 步能选哪档。
                     净空 / 面积 / 每日 N 场都不平铺，减少填写时的干扰；条款统一在下一步确认。 -->
                <text class="venue-meta"
                  >可承接上限 {{ capOf(v) === null ? '未实测（需勘察）' : capOf(v) }} 架</text
                >
              </view>
            </view>
            <text class="badge" :class="v.airspace === 'fit' ? 'ok' : 'warn'">{{
              v.airspace === 'fit' ? '适飞空域' : '管制空域'
            }}</text>
          </view>
        </view>
      </view>

      <!-- 填报页只保留场地列表，不展示「这个场地决定什么」等只读说明。
           被这个场地触发的条款（场地管理部门未同意、管制空域违规飞行）不在选择时打断，
           统一在点击下一步时由 gate 弹出并逐条确认。 -->

      <view style="height: 180rpx"></view>
    </scroll-view>

    <view class="price-bar">
      <button class="pb-btn" :class="{ dis: !venue }" @click="next">
        {{ !venue ? '请选择场地' : '下一步 · 按这个场地的上限定规模' }}
      </button>
    </view>

    <BasisPop
      :show="pop.show"
      :title="pop.title"
      :lines="pop.lines"
      :sec="pop.sec"
      :touch="pop.touch"
      :must="pop.must"
      @close="pop.show = false"
    />
    <WxAuthSheet />
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import NavBar from '@/components/NavBar.vue'
import StepBar from '@/components/StepBar.vue'
import BasisPop from '@/components/BasisPop.vue'
import SecHead from '@/components/SecHead.vue'
import WxAuthSheet from '@/components/WxAuthSheet.vue'
import { store, invalidateFrom, hydrateForPage, persistApplyNow } from '@/store'
import { requireLogin } from '@/services/auth'
import { fetchVenues, type Venue } from '@/services/venue'
import { useAckPop } from '@/composables/useAckPop'
import { venueCap } from '@/mock/engines/venues.js'
import { cityOf } from '@/mock/engines/policy.js'

// 这一页固定是第 1 步：门只拦「这一步及之前真的遇到的条款」，
// 原型按路由反查步骤号，这里页面自己就知道，不必再依赖页面栈。
const STEP = 1
const apply = hydrateForPage(STEP)
const venue = ref<Venue | null>(apply.venue as Venue | null)
// 场地清单来自后端（GET /api/h5/venues）：H5 不再自带演示场地，见 services/venue.ts
const venues = ref<Venue[]>([])
const loading = ref(true)
const loadErr = ref('')

// 弹窗与条款门统一走 useAckPop（等价原型 mixins/ackPop.js）；confirmClause 的留痕由 BasisPop 内部写 store。
const { pop, gate } = useAckPop()

// 登录门兜底（2026-11-03 用户要求：没登录不允许点进预约）：首页入口已经拦一层，
// 这里再拦一层，防止直接改地址、或从别的页面深链进来绕过入口。
// 未登录时弹的是自定义授权确认卡，用户点「允许」才跳微信授权（有交互，不会被微信判成快照页）
onLoad(() => {
  requireLogin('/pages/apply/venue')
  load()
})

async function load() {
  loading.value = true
  loadErr.value = ''
  try {
    venues.value = await fetchVenues()
    reconcileDraft()
  } catch (e: any) {
    venues.value = []
    loadErr.value = e?.msg || e?.message || '场地清单获取失败，请检查后端是否可用'
  } finally {
    loading.value = false
  }
}

/**
 * 草稿里可能残留列表里已经没有的场地：升级前 mock 的 V01/V02…、或管理端后来停用/删除的场地。
 * 下拉列表里找不到它，就不能带着它走完判定与报价 —— 否则页面会拿一份后端已不存在的档案算价。
 * id 对得上但档案有更新（面积、许可、真高等）时也用最新档案覆盖草稿，避免快照与后端不一致。
 */
function reconcileDraft() {
  const cur = apply.venue
  if (!cur) return
  const hit = venues.value.find((v) => v.id === (cur as Venue).id)
  if (!hit) {
    store.apply.venue = null
    venue.value = null
    invalidateFrom(1)
    return
  }
  store.apply.venue = hit
  venue.value = hit
}

function capOf(v: Venue) {
  return venueCap(v)
}

// 改场地只更新业务选择，不在填写途中打断用户；未确认条款由下一步的 gate 统一弹出。
function pick(v: Venue) {
  venue.value = v
  store.apply.venue = v
  invalidateFrom(1)
}

function next() {
  if (!venue.value) {
    uni.showToast({ title: '请选择场地', icon: 'none' })
    return
  }
  // 门在每一步的「下一步」（2026-10-29 用户指出：没确认就该拦住）：
  // 选场地时触发的条款没确认完，不能进第 2 步——弹窗是阻断式，确认完才能继续。
  if (!gate()) return
  store.apply.step = 2
  // 每个下一步都立即落库（2026-11-22 口径），不等 800ms 节流
  persistApplyNow()
  uni.navigateTo({ url: '/pages/apply/need' })
}
</script>

<style scoped>
.page {
  height: 100vh;
  background: var(--bg);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.body {
  flex: 1;
  min-height: 0;
}
/* 间距标准（2026-10-28）：节奏 = 4 的倍数；卡片留白 24、卡片内边距 24、标题→内容 20、可点目标 ≥88rpx(44px)。
   标题行与入口在共用组件里（SecHead / EntryChip）——这里不再各页写一份，这是「不统一」的根因。 */
.sec {
  margin: 24rpx;
}
.sec-sub {
  font-size: var(--fs-2);
  color: var(--text-3);
  font-weight: 400;
  margin-left: 12rpx;
}
.venue-list {
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}
/* 三态（加载 / 失败 / 空）：场地清单来自后端，页面必须自己说清「为什么这里是空的」，
   不能只留一块白 —— 后端没起、没启用场地、加载中，用户看到的应该是三种不同的说明。 */
.venue-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12rpx;
  padding: 40rpx 24rpx;
  text-align: center;
}
.venue-empty-text {
  font-size: var(--fs-3);
  color: var(--text-2);
}
.venue-empty-sub {
  font-size: var(--fs-2);
  color: var(--text-3);
  line-height: 1.6;
}
.venue-retry {
  margin-top: 8rpx;
  height: 88rpx;
  line-height: 1.5;
  padding: 0 40rpx;
  font-size: var(--fs-4);
  color: var(--primary);
  background: rgba(74, 108, 247, 0.08);
  border: none;
  border-radius: 999rpx;
}
.venue-retry::after {
  border: none;
}
.venue-item {
  display: flex;
  align-items: center;
  gap: 16rpx;
  border: 2rpx solid var(--line);
  border-radius: 16rpx;
  padding: 20rpx;
  box-sizing: border-box;
  min-height: 88rpx;
}
.venue-item.on {
  border-color: var(--primary);
  background: rgba(74, 108, 247, 0.05);
}
.venue-radio {
  width: 30rpx;
  height: 30rpx;
  border-radius: 50%;
  border: 2rpx solid #d5daea;
  flex: none;
}
.venue-item.on .venue-radio {
  border-color: var(--primary);
  background: radial-gradient(circle, var(--primary) 45%, transparent 50%);
}
.venue-info {
  flex: 1;
  min-width: 116rpx;
  display: flex;
  flex-direction: column;
  gap: 4rpx;
}
.venue-name {
  font-size: var(--fs-4);
  font-weight: var(--fw-semibold);
}
.venue-addr {
  font-size: var(--fs-2);
  color: var(--text-3);
}
/* 行里只留短值（2026-10-29 九次调整）；入口在标题行右侧（十次调整），行尾不再挂东西。 */
.venue-line {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
}
.venue-meta {
  flex: 1;
  min-width: 116rpx;
  font-size: var(--fs-1);
  color: var(--text-3);
}
.badge {
  flex: none;
  font-size: var(--fs-1);
  padding: 8rpx 12rpx;
  border-radius: 999rpx;
}
.badge.ok {
  color: var(--success);
  background: rgba(43, 164, 113, 0.12);
}
.badge.warn {
  color: var(--warn);
  background: rgba(230, 162, 60, 0.12);
}
.price-bar {
  flex: none;
  background: rgba(255, 255, 255, 0.97);
  border-top: 1rpx solid var(--line);
  padding: 20rpx 24rpx calc(20rpx + env(safe-area-inset-bottom));
}
.pb-btn {
  width: 100%;
  border: none;
  border-radius: 999rpx;
  background: linear-gradient(135deg, var(--primary), var(--primary-2));
  color: #fff;
  font-size: var(--fs-6);
  font-weight: var(--fw-bold);
  padding: 20rpx 0;
  min-height: 88rpx;
  box-sizing: border-box;
}
.pb-btn::after {
  border: none;
}
.pb-btn.dis {
  background: #e3e6f0;
  color: var(--text-3);
}
</style>
