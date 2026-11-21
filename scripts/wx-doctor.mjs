#!/usr/bin/env node
/**
 * 登录链路自检（H5 侧 .env + 后端环境变量 + 后端可达性）
 *
 * 为什么需要它：这个项目有「三种跑法」，缺什么、卡在哪一层，光看报错看不出来。
 * 微信登录失败的原因几乎都不在代码里，而在三处配置没对上——前端 AppID、后端
 * AppID/AppSecret、公众号后台的网页授权域名。这三处任一不匹配，表现却都只是
 * 「跳过去又回来了」或「登录没反应」，排查成本很高。
 *
 * 三种跑法（脚本会先告诉你当前属于哪一种）：
 *   A 纯前端演示      什么都不需要，npm run dev:h5 就能跑完整个登录与下单流程
 *   B 真后端 + 手机号  只需要 MySQL 与后端，不需要任何微信资质 ← 开源接手最常用
 *   C 真后端 + 微信    额外需要自己的测试号 + 内网穿透 + 后台填网页授权域名
 *
 * 用法：
 *   npm run wx-doctor                    # 检查 development 模式（默认）
 *   npm run wx-doctor -- --mode=production
 *   npm run wx-doctor -- --online        # 额外调微信接口验证 AppID/AppSecret 是否配对
 *
 * 默认不联网（只探一次本机 8080，1.5 秒超时，失败不算阻塞）。
 * --online 会把 secret 发给微信官方接口（这是验证凭证的唯一办法），
 * 只在明确要求时执行，且任何输出里都不打印 secret 原文。
 *
 * 退出码：0 = 没有阻塞项；1 = 有阻塞项（会逐条说明缺什么）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const opt = { mode: 'development', online: false }
for (const a of process.argv.slice(2)) {
  if (a === '--online') opt.online = true
  else if (a.startsWith('--mode=')) opt.mode = a.slice('--mode='.length)
  else if (a === '-h' || a === '--help') {
    console.log('用法: node scripts/wx-doctor.mjs [--mode=development|production] [--online]')
    process.exit(0)
  }
}

/* ── 读取 vite 的 .env 分层 ─────────────────────────────────────────
 * 加载顺序：.env → .env.local → .env.[mode] → .env.[mode].local，后者覆盖前者。
 * 顺序弄反是实测踩过的坑：把 real 写进 .env.local 会被 .env.development 的 mock 覆盖。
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
const feSource = {}
for (const name of CHAIN) {
  const parsed = parseEnvFile(path.join(ROOT, name))
  for (const [k, v] of Object.entries(parsed)) {
    fe[k] = v
    feSource[k] = name
  }
}

const mask = (v) => {
  if (!v) return '(空)'
  if (v.length <= 10) return v
  return v.slice(0, 6) + '****' + v.slice(-4)
}

/* ── 推导当前跑法 ────────────────────────────────────────────────
 * 与 src/config/env.ts、src/services/auth.ts 保持同一套规则：
 *   API_MODE 未配置时跟随 VITE_WX_AUTH_MODE；
 *   微信模式 real 但没配 AppID 时，loginMode() 会静默降级为 mock。
 */
const wxRaw = fe.VITE_WX_AUTH_MODE || 'mock'
const appId = fe.VITE_WX_APP_ID || ''
const apiMode = fe.VITE_API_MODE || (wxRaw === 'real' ? 'real' : 'mock')
const wxEffective = wxRaw === 'real' && appId ? 'real' : 'mock'
const tier = apiMode === 'mock' ? 'A' : wxEffective === 'real' ? 'C' : 'B'

const TIER_TITLE = {
  A: '纯前端演示（浏览器内存，不连后端）',
  B: '真后端 + 手机号验证码（不需要任何微信资质）',
  C: '真后端 + 真实微信网页授权',
}

/* ── 收集问题 ──────────────────────────────────────────────────── */
const blocks = [] // 阻塞项：不解决就一定失败
const wxEnvBlocks = [] // 微信环境变量类阻塞：只有后端自报 wechat=false 时才真正成立
const warns = [] // 提醒：能跑但容易误解
const notes = [] // 信息

const redirect = fe.VITE_WX_REDIRECT_URI || ''
const scope = fe.VITE_WX_SCOPE || 'snsapi_base'

const beEnabled = (process.env.APP_WECHAT_ENABLED || '').toLowerCase() === 'true'
const beAppId = process.env.WX_APP_ID || ''
const beSecret = process.env.WX_APP_SECRET || ''
const beSmsExpose = (process.env.APP_SMS_DEMO_EXPOSE || 'true').toLowerCase() !== 'false'
const beSmsCode = process.env.APP_SMS_DEMO_CODE || '123456'

const line = (mark, text) => console.log(`  ${mark} ${text}`)

console.log('')
console.log('登录链路自检')
console.log('─'.repeat(64))
console.log(`模式: ${opt.mode}    阅读的文件: ${CHAIN.join(' → ')}`)
console.log('')

// 1. 当前跑法
console.log('【当前跑法】')
line('▶', `${tier} · ${TIER_TITLE[tier]}`)
line(
  '·',
  `VITE_API_MODE      = ${apiMode}` +
    (fe.VITE_API_MODE
      ? `   (来自 ${feSource.VITE_API_MODE})`
      : '   (未配置 → 跟随 VITE_WX_AUTH_MODE)'),
)
line(
  '·',
  `VITE_WX_AUTH_MODE  = ${wxRaw}` +
    (wxEffective !== wxRaw ? ` → 实际生效 mock（未配置 AppID）` : ''),
)
if (tier === 'B') {
  notes.push(
    'B 层是最省事的「别人 clone 下来也能跑通」的形态：数据真进 MySQL，登录走手机号验证码，' +
      '不需要任何人去申请公众号或填域名。',
  )
}

// 2. 前端
console.log('')
console.log('【前端 .env】')
line('·', `VITE_WX_APP_ID        = ${mask(appId)}   (来自 ${feSource.VITE_WX_APP_ID || '默认值'})`)
line('·', `VITE_WX_SCOPE         = ${scope}`)
line('·', `VITE_WX_REDIRECT_URI  = ${redirect || '(留空 → 取当前站点根目录)'}`)

if (tier === 'A') {
  notes.push(
    'A 层不需要后端和微信：登录在浏览器内存里完成，clone 下来直接 npm run dev:h5 即可。' +
      '想验证数据真的落库，把 VITE_API_MODE=real 写进 .env.' +
      opt.mode +
      '.local（对应本脚本的 B 层）。',
  )
}

if (tier === 'C') {
  if (!redirect) {
    warns.push(
      'VITE_WX_REDIRECT_URI 为空：回调用当前站点根目录。用内网穿透域名访问时通常没问题，' +
        '但如果站点根路径不是登录页所在路径（例如部署在子目录），要显式填全地址。',
    )
  }
  if (beAppId && appId !== beAppId) {
    blocks.push(
      `前端 AppID(${mask(appId)}) 与后端 WX_APP_ID(${mask(beAppId)}) 不是同一个号。` +
        'code 是 A 号发的，拿 B 号的 secret 去换必然失败，微信只回 invalid code，看不出是号配错了。',
    )
  }
}

// 3. 后端
console.log('')
console.log('【后端环境变量】（必须在启动后端的那个进程里，脚本读的是自己的环境变量）')
if (tier !== 'A') {
  line(
    '·',
    '下面几项只有在本进程里设置过才读得到；更可靠的判断见后面【后端可达性】里的「自报能力」',
  )
}
if (tier === 'A') {
  line('·', '本层不连后端，以下几项可以全部忽略')
} else {
  line('·', `APP_SMS_DEMO_EXPOSE = ${beSmsExpose ? 'true（验证码会回给前端展示）' : 'false'}`)
  line('·', `APP_SMS_DEMO_CODE   = ${beSmsCode}`)
  if (tier === 'B' && !beSmsExpose) {
    blocks.push(
      'APP_SMS_DEMO_EXPOSE=false：B 层还没接真实短信服务商，验证码不会回给前端，' +
        '于是你会一直卡在「收不到验证码」。本地联调请保持默认 true（或显式设为 true）。',
    )
  }
  if (tier === 'C') {
    line(
      beEnabled ? '✔' : '✘',
      `APP_WECHAT_ENABLED = ${beEnabled ? 'true' : '(未设置 → 默认 false)'}`,
    )
    line(beAppId ? '✔' : '✘', `WX_APP_ID          = ${mask(beAppId)}`)
    line(beSecret ? '✔' : '✘', `WX_APP_SECRET      = ${beSecret ? mask(beSecret) : '(未设置)'}`)

    if (!beEnabled) {
      wxEnvBlocks.push(
        '后端 APP_WECHAT_ENABLED 未设为 true（application.yml 里默认 false）。' +
          '此时 /api/h5/auth/wechat-login 会直接返回「服务端未开启微信登录」，' +
          '前端表现为授权回来就失败。启动前设置：PowerShell 用 $env:APP_WECHAT_ENABLED="true"，' +
          'bash 用 export APP_WECHAT_ENABLED=true。',
      )
    }
    if (!beAppId || !beSecret) {
      wxEnvBlocks.push(
        '后端缺 WX_APP_ID / WX_APP_SECRET。code 换 openid 必须由后端用 AppSecret 完成，' +
          '缺任一都会被 WechatClient 的配置闸门拦下并返回明确错误。' +
          'AppSecret 在测试号页面能看到（若显示为空只能点「重置」生成新值）。',
      )
    }
    if (beSecret && !/^[0-9a-fA-F]{32}$/.test(beSecret)) {
      warns.push('WX_APP_SECRET 不是 32 位十六进制，微信 secret 一般是 32 位小写 hex，确认没抄错。')
    }
  }
}

// 4. 后端可达性（本地探测，不联网）
if (tier !== 'A') {
  console.log('')
  console.log('【后端可达性】')
  let ok = false
  let detail = ''
  try {
    const target = (fe.VITE_API_TARGET || 'http://localhost:8080').replace(/\/+$/, '')
    const resp = await fetch(target + '/api/health', { signal: AbortSignal.timeout(1500) })
    const body = await resp.json().catch(() => null)
    ok = resp.ok && body && body.code === 200
    detail = ok ? `db=${body.data?.db ?? '?'}` : `HTTP ${resp.status}`
  } catch (e) {
    detail = e.name === 'TimeoutError' ? '1.5s 内无响应' : e.message
  }
  line(ok ? '✔' : '✘', `${fe.VITE_API_TARGET || 'http://localhost:8080'}/api/health → ${detail}`)
  if (!ok) {
    warns.push(
      `后端探不通（${detail}）。B/C 层的登录会失败；A 层不受影响。` +
        '先按 docs/测试号快速跑通.md 把 MySQL 与后端拉起来（或 npm run wx-doctor -- --online 之外先看后端日志）。',
    )
  }

  // 后端自报能力，比读环境变量准：它读的是「运行中那份配置」，而本脚本只能读自己的环境。
  let capsResolved = false
  if (ok) {
    try {
      const base = (fe.VITE_API_TARGET || 'http://localhost:8080').replace(/\/+$/, '')
      const r = await fetch(base + '/api/h5/auth/capabilities', {
        signal: AbortSignal.timeout(1500),
      })
      const b = await r.json()
      if (b && b.code === 200 && b.data) {
        capsResolved = true
        const caps = b.data
        line('·', `后端自报能力: wechat=${caps.wechat}  smsDemo=${caps.smsDemo}`)
        if (caps.wechat) {
          wxEnvBlocks.length = 0
          line(
            '✔',
            '后端已具备微信登录能力 —— 上面「后端环境变量」那几行显示未设置可以忽略（脚本读的是自己的环境，不是后端进程的）',
          )
        } else {
          wxEnvBlocks.forEach((x) => blocks.push(x))
          blocks.push(
            '后端自报 wechat=false：APP_WECHAT_ENABLED 不是 true，或 WX_APP_ID / WX_APP_SECRET 没配齐。' +
              '改完环境变量必须重启后端才生效（Spring 启动时读一次配置）。',
          )
        }
      }
    } catch (e) {
      line('!', `能力探测失败（多半是后端还没重启加载新端点）：${e.message}`)
    }
  }
  if (!capsResolved) wxEnvBlocks.forEach((x) => blocks.push(x))
}

// 5. 微信侧（仅 C 层）
if (tier === 'C') {
  console.log('')
  console.log('【微信侧（只能在测试号后台确认，本脚本看不到）】')
  line('·', '测试号后台 →「网页服务 → 网页帐号 → 网页授权获取用户基本信息 → 修改」填「全域名」')
  line(
    '·',
    `  当前前端会用到的站点域名：${redirect || '(当前站点根目录，扫码访问时是什么域名就填什么)'}`,
  )
  line('·', '填的域名必须与实际访问的域名完全一致（不带 http://、不带端口、不带路径）')
  line('·', '测试号填完即时生效，不需要上传 MP_verify_*.txt（正式服务号才需要）')
  line('·', '内网穿透域名每次重启都会变，变了就要回后台重填 —— 这是临时隧道的固有麻烦')
}

/* ── 可选：联网验证凭证 ────────────────────────────────────────── */
if (opt.online) {
  console.log('')
  console.log('【凭证验证（联网）】')
  if (!beAppId || !beSecret) {
    line('✘', '前后端 AppID / AppSecret 不全，跳过验证')
  } else {
    try {
      const url =
        'https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential' +
        '&appid=' +
        encodeURIComponent(beAppId) +
        '&secret=' +
        encodeURIComponent(beSecret)
      const resp = await fetch(url, { signal: AbortSignal.timeout(15000) })
      const body = await resp.json()
      if (body.access_token) {
        line(
          '✔',
          `凭证有效（access_token 长度 ${String(body.access_token).length}，有效期 ${body.expires_in}s）`,
        )
      } else {
        const hint =
          body.errcode === 40125
            ? 'secret 与 appid 不是一对，或已被重置失效'
            : body.errcode === 40013
              ? 'appid 无效'
              : '见 errcode'
        blocks.push(`凭证验证失败：errcode=${body.errcode} ${body.errmsg} —— ${hint}`)
        line('✘', `errcode=${body.errcode} ${body.errmsg}`)
      }
    } catch (e) {
      line('!', `请求失败（网络/代理问题，不代表凭证错）：${e.message}`)
    }
  }
}

/* ── 结论 ──────────────────────────────────────────────────────── */
console.log('')
console.log('─'.repeat(64))
if (blocks.length === 0) {
  console.log(`✔ ${tier} 层没有阻塞项`)
  if (tier === 'A') {
    console.log('  下一步：npm run dev:h5 → 打开站点 → 点「立即预约」→ 模拟授权卡点「允许」')
  } else if (tier === 'B') {
    console.log('  下一步：起后端 → 打开站点 → 登录页直接用手机号 + 固定验证码（默认 123456）')
    console.log(`  本机演示验证码：${beSmsCode}（APP_SMS_DEMO_EXPOSE=true 时页面上会直接提示）`)
    console.log(
      '  验证落库：SELECT id, phone, nickname, created_at FROM users ORDER BY id DESC LIMIT 5;',
    )
    console.log(
      '  想升级到 C 层（真微信）：申请测试号 → 内网穿透 → 填网页授权域名，见 docs/测试号快速跑通.md',
    )
  } else {
    console.log(
      '  下一步：手机微信扫码访问站点 → 点「立即预约」→ 确认卡点允许 → 应回到原页且已登录',
    )
    console.log('  验证用 SQL：SELECT id, openid, nickname FROM users ORDER BY id DESC LIMIT 5;')
  }
} else {
  console.log(`✘ ${tier} 层有 ${blocks.length} 个阻塞项：`)
  blocks.forEach((b, i) => console.log(`  ${i + 1}. ${b}`))
}
if (warns.length) {
  console.log('')
  console.log(`! ${warns.length} 个提醒：`)
  warns.forEach((w, i) => console.log(`  ${i + 1}. ${w}`))
}
if (notes.length) {
  console.log('')
  notes.forEach((n) => console.log('· ' + n))
}
console.log('')

// 用 exitCode 而不是 process.exit()：Windows 上 process.exit 会在 fetch 的
// AbortSignal timer 还挂着时触发 libuv 断言（Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)），
// 把退出码污染成 127。让 Node 自己走完事件循环就不会有这个问题。
process.exitCode = blocks.length === 0 ? 0 : 1
