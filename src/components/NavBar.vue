<template>
  <!-- 自定义导航栏 -->
  <view class="navbar" :class="{ dark }">
    <view class="status-bar" :style="{ height: statusBarHeight + 'px' }"></view>
    <view class="bar">
      <view class="left" @click="back">
        <svg
          v-if="showBack"
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          :stroke="dark ? '#fff' : '#1A1D2E'"
          stroke-width="2.4"
          stroke-linecap="round"
          stroke-linejoin="round"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </view>
      <text class="title">{{ title }}</text>
      <view class="right"><slot name="right" /></view>
    </view>
    <!-- 申请说明与已确认条款统一放在右下角；导航栏不再放占宽度的大入口。 -->
    <AckDock v-if="dockStep" :step="dockStep" />
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import AckDock from './AckDock.vue'
import { APPLY_PAGES } from '@/store'

withDefaults(
  defineProps<{
    title?: string
    dark?: boolean
    showBack?: boolean
  }>(),
  { title: '', dark: false, showBack: true },
)

const statusBarHeight = ref(0)
try {
  const info = uni.getSystemInfoSync()
  statusBarHeight.value = info.statusBarHeight || 0
} catch {
  statusBarHeight.value = 0
}

// 只在申请流程页出现，说明页本身不再悬浮一个入口
function currentRoute(): string {
  const ps = typeof getCurrentPages === 'function' ? getCurrentPages() : []
  return ps.length ? ps[ps.length - 1].route || '' : ''
}
function pageName(route: string): string {
  return route.split('/').pop() || ''
}
const dockStep = (() => {
  const i = APPLY_PAGES.indexOf(pageName(currentRoute()))
  return i >= 0 ? i + 1 : 0
})()

/**
 * 返回（2026-11-25 用户拍板：申请流程页点返回 = 退出预约，而不是回上一步）。
 * 历史：最初只看页栈长度（退出到首页）→ 改成「回上一步」→ 用户确认要回「退出预约」，
 * 最终语义定版：流程页返回 = 离开整个申请流程。
 *
 * 实现：流程页之间是 navigateTo 逐层压栈的，直接 navigateBack(delta:1) 会落回上一步，
 * 所以要从栈顶往下跳过所有申请流程页（APPLY_PAGES），回到进入流程前的页面
 * （从首页进的回首页，从「我的预约」进的回我的预约）；整个栈都是流程页（刷新后）则 reLaunch 首页。
 * 已填内容实时存在 apply 草稿里，退出不丢，可从「继续上次填写」续填。
 */
function back() {
  const ps = typeof getCurrentPages === 'function' ? getCurrentPages() : []
  const cur = pageName(ps.length ? ps[ps.length - 1].route || '' : '')
  const i = APPLY_PAGES.indexOf(cur)
  if (i >= 0) {
    let n = 0
    for (let k = ps.length - 1; k >= 0; k--) {
      if (APPLY_PAGES.indexOf(pageName(ps[k].route || '')) >= 0) n++
      else break
    }
    if (n > 0 && n < ps.length) {
      uni.navigateBack({ delta: n })
      return
    }
    uni.reLaunch({ url: '/pages/index/index' })
    return
  }
  if (ps.length > 1) {
    uni.navigateBack({ delta: 1 })
    return
  }
  uni.reLaunch({ url: '/pages/index/index' })
}
</script>

<style scoped>
/* 顶部操作栏不随滚动走：定高页（申请流程 / 下单 / 订单列表）里顶栏在滚动区之外，天然固定；
   自然滚动的页面靠 sticky 顶住 —— 所以两层都要：sticky + z-index。 */
.navbar {
  background: var(--bg);
  position: sticky;
  top: 0;
  z-index: 70;
}
/* dark 版原本透明，sticky 后内容会从它底下穿过、和标题叠在一起，所以给半透明底 + 模糊 */
.navbar.dark {
  background: rgba(11, 16, 38, 0.92);
  backdrop-filter: blur(10px);
}
/* 标题从绝对定位改成 flex：入口出现在同一行时，绝对居中的标题会和入口叠在一起。
   flex 之后标题在剩下的空间里居中，几何上不会相交。 */
.bar {
  height: 88rpx;
  display: flex;
  align-items: center;
  padding: 0 20rpx;
}
.left {
  width: 64rpx;
  flex: none;
  display: flex;
  align-items: center;
}
.title {
  flex: 1;
  min-width: 116rpx;
  text-align: center;
  font-size: var(--fs-7);
  font-weight: var(--fw-semibold);
  color: var(--text-1);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.dark .title {
  color: #fff;
}
.right {
  flex: none;
  margin-left: auto;
  display: flex;
  justify-content: flex-end;
}
</style>
