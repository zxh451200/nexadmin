import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import './index.css'
import { initMocks } from '@/framework/request/mock-loader'
import { initI18n } from '@/framework/i18n/init'
import { installClientErrorReporter } from '@/framework/request/client-error'
import { installLabelCopy } from '@/framework/lib/label-copy'
import { watchBuildFreshness } from '@/framework/pwa/freshness'
import { registerServiceWorker } from '@/framework/pwa/register'
import App from './App'

installClientErrorReporter()
installLabelCopy()
registerServiceWorker()
watchBuildFreshness()

// 先就绪 mock（仅 VITE_MOCK=true 有开销）再拉首屏语言包，保证语言等首批请求走 mock 路由时 handler 已注册。
void initMocks().then(() => initI18n()).then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
