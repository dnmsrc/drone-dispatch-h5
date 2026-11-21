import { defineConfig, loadEnv } from 'vite'
import type { ProxyOptions } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

// 端口 / 接口基地址等环境差异一律从 .env 分层读取（约定见 workspace AGENTS.md）。
// manifest.json 里的 h5.devServer.port 恒为 5174，改端口时两处一起改，否则 uni 的 H5 devServer 会各说各话。
export default defineConfig(({ mode }) => {
  // 用 '.'（工程根）而不是 process.cwd()：vite 以项目根解析 .env，顺带避免前端工程引入 Node 类型
  const env = loadEnv(mode, '.')
  const port = Number(env.VITE_DEV_PORT || 5174)
  // 静态页阶段不依赖后端；保留代理出口，后续接 drone-dispatch-server 时把 VITE_API_BASE 换掉即可。
  // preview（生产构建的验收环境）沿用同一份代理：它不读 server.proxy，得单独给一份，
  // 否则构建产物里 /api 的请求会 404，真机验证微信登录就卡在换 token 那一步。
  const stripOrigin: ProxyOptions['configure'] = (proxyServer) => {
    proxyServer.on('proxyReq', (proxyReq) => {
      proxyReq.removeHeader('origin')
    })
  }
  const proxy = env.VITE_API_TARGET
    ? {
        [env.VITE_API_BASE || '/api']: {
          target: env.VITE_API_TARGET,
          changeOrigin: true,
          // 代理转发时必须剥掉 Origin：浏览器→vite 是同源，但 fetch/XHR 发 POST 时仍会带 Origin
          // （同源也一样带），后端 CorsFilter 看到就按跨域校验，不在白名单里直接 403 "Invalid CORS request"。
          // 跨域语义只存在于「浏览器直连后端」的场景；经服务端代理转发时两端其实是同源的，
          // 保留 Origin 只会让后端的白名单随穿透域名 / 端口变化而失效。
          configure: stripOrigin,
        },
      }
    : undefined
  return {
    plugins: [uni()],
    server: {
      host: true,
      port,
      strictPort: false,
      proxy,
    },
    preview: {
      host: true,
      port,
      strictPort: false,
      proxy,
    },
  }
})
