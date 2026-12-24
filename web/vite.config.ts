import { createLogger, defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

const here = import.meta.dirname

const logger = createLogger()
const postcssFromWarning = 'A PostCSS plugin did not pass the `from` option to `postcss.parse`'
const warn = logger.warn.bind(logger)
const warnOnce = logger.warnOnce.bind(logger)
logger.warn = (msg, options) => {
  if (!msg.includes(postcssFromWarning)) warn(msg, options)
}
logger.warnOnce = (msg, options) => {
  if (!msg.includes(postcssFromWarning)) warnOnce(msg, options)
}

export default defineConfig({
  customLogger: logger,
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? 'dev') },
  resolve: {
    alias: { '@': path.resolve(here, 'src') },
  },
  server: {
    port: 5173,
    proxy: {
      // WebAuthn 从 Host 推导 RP/origin，代理必须保留浏览器访问的主机名。
      '/api': { target: 'http://127.0.0.1:8080', changeOrigin: false },
      // WebSocket hub（实时通知/IM）：不转发的话 dev 下 WS 握手永远失败，IM 等实时页全靠 SSE 兜底。
      '/ws': { target: 'http://127.0.0.1:8080', ws: true, changeOrigin: true },
      // 官网插件资源（上传媒体 /website-assets/media/<id>、主题静态资源）注册在后端根路径，
      // 不带 /api 前缀；不转发的话管理端里 <img> 在 dev 下全部裂图（生产单二进制同域无此问题）。
      '/website-assets': { target: 'http://127.0.0.1:8080', changeOrigin: true },
    },
  },
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          // 不给 recharts 单独分组：分出来后 rolldown 会把框架 vendor 并进图表组，
          // 入口静态依赖它 → index.html 预加载 435KB 图表库到每一页（含登录页）。
          // 现在图表库跟着用到它的懒加载页面走（ChartBox 共享 chunk），首屏不加载。
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|i18next|react-i18next)[\\/]/.test(id)) {
            return 'framework-vendor'
          }
          if (/[\\/]node_modules[\\/](xlsx|exceljs)[\\/]/.test(id)) return 'data-vendor'
          // DynamicIcon 走 dynamicIconImports 懒加载图标；不能把它们并进被入口静态预加载的 ui-vendor。
          if (/[\\/]node_modules[\\/]lucide-react[\\/].*[\\/]icons[\\/]/.test(id)) return undefined
          if (/[\\/]node_modules[\\/](@radix-ui|lucide-react|sonner|cmdk|tailwind-merge|class-variance-authority)[\\/]/.test(id)) {
            return 'ui-vendor'
          }
          return undefined
        },
      },
    },
  },
})
