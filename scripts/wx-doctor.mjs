#!/usr/bin/env node
/**
 * 微信登录配置自检（H5 侧 + 后端环境变量）
 *
 * 为什么需要它：微信登录失败的原因几乎都不在代码里，而在「三处配置没对上」——
 * 前端 AppID、后端 AppID/AppSecret、测试号后台的网页授权域名。这三处任一不匹配，
 * 表现却都只是「跳过去又回来了」或「登录没反应」，排查成本很高。
 *
 * 用法：
 *   npm run wx-doctor                    # 检查 development 模式（默认）
 *   npm run wx-doctor -- --mode=production
 *   npm run wx-doctor -- --online        # 额外调微信接口验证 AppID/AppSecret 是否配对
 *
 * 默认不联网。--online 会把 secret 发给微信官方接口（这是验证凭证的唯一办法），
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

/* ── 收集问题 ──────────────────────────────────────────────────── */
const blocks = [] // 阻塞项：不解决就一定失败
const warns = [] // 提醒：能跑但容易误解
const notes = [] // 信息

const mode = fe.VITE_WX_AUTH_MODE || 'mock' // env.ts 的默认值也是 mock
const appId = fe.VITE_WX_APP_ID || ''
const redirect = fe.VITE_WX_REDIRECT_URI || ''
const scope = fe.VITE_WX_SCOPE || 'snsapi_base'

const beEnabled = (process.env.APP_WECHAT_ENABLED || '').toLowerCase() === 'true'
const beAppId = process.env.WX_APP_ID || ''
const beSecret = process.env.WX_APP_SECRET || ''

const line = (mark, text) => console.log(`  ${mark} ${text}`)

console.log('')
console.log('微信登录配置自检')
console.log('─'.repeat(64))
console.log(`模式: ${opt.mode}    阅读的文件: ${CHAIN.join(' → ')}`)
console.log('')

// 1. 前端
console.log('【前端 .env】')
line('·', `VITE_WX_AUTH_MODE = ${mode}   (来自 ${feSource.VITE_WX_AUTH_MODE || '默认值'})`)
line('·', `VITE_WX_APP_ID    = ${mask(appId)}   (来自 ${feSource.VITE_WX_APP_ID || '默认值'})`)
line('·', `VITE_WX_SCOPE     = ${scope}`)
line('·', `VITE_WX_REDIRECT_URI = ${redirect || '(留空 → 取当前站点根目录)'}`)

if (mode === 'mock') {
  notes.push(
    '当前是 mock 模式：登录流程在本地可完整走完，不需要公众号资质，也不会真的跳微信。' +
      '要验真实微信授权，把 VITE_WX_AUTH_MODE=real 与 VITE_WX_APP_ID=<你的号> 写进 .env.' +
      `${opt.mode}.local（注意不是 .env，见 .env.example 的说明）。`,
  )
} else {
  if (!appId) {
    blocks.push(
      'VITE_WX_AUTH_MODE=real 但 VITE_WX_APP_ID 为空。前端不会报错，而是**静默降级为 mock**' +
        '（services/auth.ts 的 loginMode()），于是你会看到一套模拟登录、以为配置生效了。' +
        '把 AppID 写进 .env.' +
        opt.mode +
        '.local。',
    )
  }
  if (appId && beAppId && appId !== beAppId) {
    blocks.push(
      `前端 AppID(${mask(appId)}) 与后端 WX_APP_ID(${mask(beAppId)}) 不是同一个号。` +
        'code 是 A 号发的，拿 B 号的 secret 去换必然失败，微信只回 invalid code，看不出是号配错了。',
    )
  }
  if (!redirect) {
    warns.push(
      'VITE_WX_REDIRECT_URI 为空：回调用当前站点根目录。用内网穿透域名访问时通常没问题，' +
        '但如果站点根路径不是登录页所在路径（例如部署在子目录），要显式填全地址。',
    )
  }
}

// 2. 后端
console.log('')
console.log('【后端环境变量】（在启动 mvn spring-boot:run 的那个进程里）')
line(beEnabled ? '✔' : '✘', `APP_WECHAT_ENABLED = ${beEnabled ? 'true' : '(未设置 → 默认 false)'}`)
line(beAppId ? '✔' : '✘', `WX_APP_ID          = ${mask(beAppId)}`)
line(beSecret ? '✔' : '✘', `WX_APP_SECRET      = ${beSecret ? mask(beSecret) : '(未设置)'}`)

if (mode === 'real') {
  if (!beEnabled) {
    blocks.push(
      '后端 APP_WECHAT_ENABLED 未设为 true（application.yml 里默认 false）。' +
        '此时 /api/h5/auth/wechat-login 会直接返回「服务端未开启微信登录」，' +
        '前端表现为授权回来就失败。启动前设置：Windows PowerShell 用 ' +
        '$env:APP_WECHAT_ENABLED="true"，bash 用 export APP_WECHAT_ENABLED=true。',
    )
  }
  if (!beAppId || !beSecret) {
    blocks.push(
      '后端缺 WX_APP_ID / WX_APP_SECRET。code 换 openid 必须由后端用 AppSecret 完成，' +
        '缺任一都会被 WechatClient 的配置闸门拦下并返回明确错误。' +
        'AppSecret 在测试号页面能看到（若显示为空只能点「重置」生成新值）。',
    )
  }
  if (beSecret && !/^[0-9a-fA-F]{32}$/.test(beSecret)) {
    warns.push('WX_APP_SECRET 不是 32 位十六进制，微信 secret 一般是 32 位小写 hex，确认没抄错。')
  }
}

// 3. 动手前的最后确认
console.log('')
console.log('【微信侧（只能在测试号后台确认，本脚本看不到）】')
line('·', '测试号后台 →「网页服务 → 网页帐号 → 网页授权获取用户基本信息 → 修改」填「全域名」')
line(
  '·',
  `  当前前端会用到的站点域名：${redirect || '(当前站点根目录，扫码访问时是什么域名就填什么)'}`,
)
line('·', '填的域名必须与实际访问的域名完全一致（不带 http://、不带端口、不带路径）')
line('·', '测试号填完即时生效，不需要上传 MP_verify_*.txt（正式服务号才需要）')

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
  console.log('✔ 没有阻塞项')
  if (mode === 'real') {
    console.log(
      '  下一步：手机微信扫码访问站点 → 点「立即预约」→ 确认卡点允许 → 应回到原页且已登录',
    )
    console.log('  验证用 SQL：SELECT id, openid, nickname FROM users ORDER BY id DESC LIMIT 5;')
  }
} else {
  console.log(`✘ 有 ${blocks.length} 个阻塞项：`)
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

process.exit(blocks.length === 0 ? 0 : 1)
