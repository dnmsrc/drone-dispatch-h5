# drone-dispatch-h5（用户端 H5 / 微信小程序 · 正式版）

> 本目录是四个平级独立 Git 仓库之一（仓库名即目录名 `drone-dispatch-h5`），提交记录与用户端相关，
> 与 `drone-dispatch-prototype`、`drone-dispatch-web`、`drone-dispatch-server` 三仓互不混杂。
> 四仓总览与 GitHub 地址见 [`drone-dispatch-prototype` 的 README](https://github.com/dnmsrc/drone-dispatch-prototype#项目全貌与仓库分布)。

- 原型基线：`drone-dispatch-prototype/h5`（uni-app Vue3 + Vite）
- 负责：微信授权登录、选参计价、档期日历、下单支付、退款申请、评价、售前咨询与申请流程

## 当前状态

原型 H5 的 22 个页面已全部迁入本仓，模板/class/rpx/样式逐段对搬，交互链路（下单 → 确认 → 收银台 → 结果 → 详情 → 退款/评价/相册；申请 8 步 → 合同 → 付款 → 进度）在本地可点通。构建、类型检查、格式化全绿。

- **业务数据仍不连后端**：订单、报价、合同、支付、退款、评价、咨询等页面里的 `get` / `post` 落到 `src/mock/router.ts` 的浏览器内存 Mock 路由（种子数据 `src/mock/fixtures.json`），刷新即恢复。
- **登录已接真后端**：`VITE_WX_AUTH_MODE=real` 时，只把「认人」的 7 个接口（微信登录、短信发码/登录、微信资料、绑手机号、绑微信）经 Vite `/api` 代理打到 `drone-dispatch-server` 的 `/api/h5/**`，其余接口照旧走 mock。分流在 `src/utils/request.ts` 的 `needRealBackend()` 一处，页面不感知。
- **接其余业务接口时**：改 `request.ts` 的 transport 与那份接口名单即可，页面与 store 不用动。
- 原型专有的评审辅助浮层（`proto-tip.js`）按约定不迁入，这是与原型唯一的预期视觉差异。

## 登录（微信静默登录 / 手机号验证码；个人资料单独授权）

入口只有一个：**扫码打开 H5，落在首页**。扫码第一屏不做任何登录，匿名可浏览全部内容；只有点到「立即预约」「我的」「订单」这类需要身份的动作时才登录，且按环境自动选通道：

- **微信内**：先弹**我们自己写的授权确认卡**（应用名 / 这次拿什么 / 不拿什么 / 拒绝 · 允许），
  点「允许」才走 `snsapi_base` **静默授权**（微信侧不弹授权页、不问昵称头像），跳一圈回来就登录好并回到刚才那页；
  点「拒绝」则什么都不发生，留在原页。
- **微信外**（网页授权在浏览器里发起不了）：直接进**手机号 + 验证码**登录页。

**登录 ≠ 拿资料**：登录只换 openid。昵称头像由用户自己在「我的 → 微信资料」里点一下，先过同一张确认卡，
再走 `snsapi_userinfo`（这一档微信才会真弹「是否允许获取昵称头像」），拿到后 `patchUser` 回填、不动 token。

- 编排集中在 `src/services/auth.ts`（`beginLogin` / `requireLogin` / `beginProfileAuth` / `resumeFromCallback` / `logout`，手机号通道 `sendSmsCode` / `loginWithSms`），页面不自己拼跳转；微信环境判断与授权 URL 在 `src/utils/wechat.ts`。
- 确认卡在 `src/components/WxAuthSheet.vue`，状态在 `src/services/wxAuthSheet.ts`（`askWxAuth` 返回 Promise）；能触发登录的页面模板里都要放一行 `<WxAuthSheet />`，漏了会退化成系统弹窗兜底。
- 一次授权往返只干一件事：回跳按 `wx_oauth_intent` 分派（`login` 换 token / `profile` 只回填资料）。
- 两种模式（`VITE_WX_AUTH_MODE`）：`mock`＝本地模拟（微信内同样先弹确认卡再模拟静默登录，无需公众号资质；开发/演示/自动化默认）；`real`＝真实跳转微信授权（需 AppID + 公众平台「网页授权域名」，未配 AppID 自动降级 mock）。
- 确认卡点「允许」才跳授权，天然满足微信「必须有用户交互才能跳授权」的规则：不点不会被固化成快照页（只显示「点击访问完整网页」）。
- 手机号验证码：60s 重发倒计时；Mock 环境验证码固定 `123456`（发码后由接口返回的 `demoCode` 决定是否提示）。
- 真实环境的资质、后端接口契约（`/auth/wechat-login`、`/user/wechat-profile`、短信两条）、部署与排错清单见 [docs/微信登录接入说明.md](docs/微信登录接入说明.md)。
- **想自己真跑一遍微信登录**（申请测试号 → 起后端 → 内网穿透 → 填授权域名 → 扫码验证，约 15 分钟）：[docs/测试号快速跑通.md](docs/测试号快速跑通.md)。配完先跑 `npm run wx-doctor`，它会逐项指出前端 AppID、后端 secret、授权域名三处还缺什么；加 `-- --online` 可连凭证一起验。
- 自动化：`node ../.shots-tmp/h5-login-e2e.mjs`（mock 全流程含确认卡、静默登录与资料授权，33 断言）、`node ../.shots-tmp/h5-login-real-e2e.mjs`（real 协议链路，21 断言）。

**授权往返时的白屏，分两段、只有一段归我们管**：网页授权（登录和取资料都一样）是**整页跳转**，微信那一跳在 `open.weixin.qq.com` 上渲染，中间那一下空白由微信决定，前端改不了。真正能优化的是「回来之后」——SPA 要重新下载执行全部模块，这段时间 `#app` 是空的。现在做了三层：

- `index.html` 里内联了一屏纯 HTML+CSS 骨架（`#boot`：夜空 + 悬浮 logo + 流光进度条 +「正在进入…」）。它不依赖任何框架，JS 还没执行就能画出来，所以用户看到的不再是白屏，而是「正在进入」。撤掉它由 `src/utils/boot.ts` 负责：正常启动等页面首帧画完再撤；**回跳途中要等换完 token 才撤**（那段时间页面还是未登录态，撤早了会露出半成品），并带 8 秒兜底，请求悬挂也不会把人永远留在转圈页；
- 回跳地址里带的 `back` 参数会被一段内联脚本**提前写进 hash**，应用启动时直接落在目标页，省掉「先渲染首页、再 reLaunch 到目标页」那次多余的闪烁；
- **真机验收要用生产构建**（`npm run build:h5` 后 `vite preview`），不要用 dev server：dev 模式下微信内要逐个模块现下载，首屏慢一个数量级，那才是白屏时间长的主因。

## 技术栈

- uni-app（Vue 3 + `<script setup>` + TypeScript）+ Vite，一套代码同时产出 H5 与微信小程序（`mp-weixin`）
- 状态管理用本仓自带的轻量 store（`src/store/index.ts`，`reactive` + `watch` 持久化），页面与组件统一从它取状态；**规划中的 Pinia 暂未引入**，等接后端、状态复杂化后再评估替换
- 申请引擎（判定 / 日历 / 报价 / 合同 / 告知条款 / 里程碑）整包复用原型基线的纯函数实现，集中在 `src/mock/engines/`
- 环境差异一律走 `.env` 分层，业务代码只从 `src/config/env.ts` 读，不散落 `import.meta.env.VITE_*`

## 目录

```
src/
  pages/            页面（pages.json 注册，navigationStyle=自定义）
    index/          首页
    login/          登录（微信授权发起 / 模拟授权 / 手机号验证码）
    apply/          申请流程 9 页：disclosure 申请说明 / venue 场地 / need 规模与内容 /
                    date 日期时段 / quote 报价区间 / consult 人工咨询与派单 /
                    contract 电子合同 / pay 付款节点 / progress 进度
    order/          订单流程 9 页：create 下单配置 / confirm 确认 / cashier 收银台 /
                    result 支付结果 / list 列表 / detail 详情 / refund 退款 /
                    review 评价 / gallery 现场回传
    user/           我的
    consult/        售前咨询
  components/       共用组件（NavBar / StepBar / BasisPop 条款弹窗 / AckDock 留痕徽标 /
                    Calendar / ApplyCalendar / StatusTag / TabBar / Empty 等）
  composables/      useAckPop（条款门的弹窗与拦截，等价原型 mixins/ackPop.js）
  store/            全局状态 + 申请草稿 + 条款留痕 + 持久化
  mock/
    engines/        原型同款业务引擎（纯函数，无 UI 依赖）
    router.ts       内存 Mock 路由（接口形状与原型 mock-server 一致）
    fixtures.json   种子数据（场地 / 订单 / 咨询单 / 合同 / 配置）
    media.ts        头像与现场照片的占位图（data URI / SVG）
  services/         业务服务层：auth 登录编排（微信授权 / 回跳换票 / 登出）、config 品牌档案
  utils/            request 统一封装（带 token / 401 引导重新登录 / 错误提示）、
                    wechat 微信环境判断与授权 URL、format 格式化
  config/env.ts     品牌、环境、端口、微信授权的唯一出口
docs/              接入说明（微信登录：资质 / 后端接口契约 / 部署 / 排错）
```

## 命令

```bash
cd drone-dispatch-h5
npm install
npm run dev:h5          # H5 开发调试（默认 5174，见 .env 的 VITE_DEV_PORT）
npm run build:h5        # 产物 dist/build/h5
# 用生产产物做真机 / 微信验收（预览服务沿用 vite.config 里的 /api 代理，端口与 dev 一致）：
npx vite preview --outDir dist/build/h5 --port 5174 --host
npm run build:mp-weixin # 微信小程序产物 dist/build/mp-weixin，用微信开发者工具导入（AppID 自行配置）
npm run type-check      # vue-tsc 类型检查
npm run format          # prettier --write；只检查用 npm run format:check
```

机器读的目录名、接口路径、字段 key 一律英文 ASCII，文档与注释用中文。