import { MOCK_ENABLED } from '@/framework/env'

// 非 eager glob：只在 initMocks() 被调用时才触发 import()。生产 VITE_MOCK=false 常量分支会被 tree-shake，
// 避免像 eager:true 那样生成静态 import 导致 *.mock.ts 副作用文件混进生产首屏包。
const loaders = import.meta.glob([
  '/src/framework/**/*.mock.ts',
  '/src/plugins/**/*.mock.ts',
  '/src/pages/**/*.mock.ts',
  '/src/mock/**/*.ts',
])

let mockPromise: Promise<unknown[]> | null = null

/** 初始化前端 mock（仅 VITE_MOCK=true 时真正加载 mock 模块；其余情况立即 resolve 空数组）。 */
export function initMocks(): Promise<unknown[]> {
  if (!MOCK_ENABLED) return Promise.resolve([])
  if (!mockPromise) {
    mockPromise = Promise.all(Object.values(loaders).map((load) => load()))
  }
  return mockPromise
}
