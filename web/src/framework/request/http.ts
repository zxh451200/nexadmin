import axios, { type AxiosRequestConfig, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import i18n from 'i18next'
import { toast } from 'sonner'
import { MOCK_ENABLED } from '@/framework/env'
import { mockAdapter } from './mock'
import type { ApiResponse } from './types'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** 不弹错误 toast */
    silent?: boolean
    _retry?: boolean
    /** 密码复核的 401 由调用页面处理，不刷新、重放或清理当前会话。 */
    preserveSessionOnUnauthorized?: boolean
  }
}

export const ACCESS_KEY = 'nex-access-token'
const REFRESH_KEY = 'nex-refresh-token'

export const tokenStore = {
  get access(): string | null {
    return localStorage.getItem(ACCESS_KEY)
  },
  get refresh(): string | null {
    return localStorage.getItem(REFRESH_KEY)
  },
  set(access: string, refresh?: string) {
    localStorage.setItem(ACCESS_KEY, access)
    if (refresh) localStorage.setItem(REFRESH_KEY, refresh)
  },
  clear() {
    localStorage.removeItem(ACCESS_KEY)
    localStorage.removeItem(REFRESH_KEY)
  },
}

export class ApiError extends Error {
  code: number
  status?: number
  /** 服务端返回的机器可识别原因，如 CAPTCHA_REQUIRED */
  reason?: string
  /** 建议等待秒数（Retry-After 响应头 / data.retryAfter），锁定倒计时用 */
  retryAfter?: number
  constructor(code: number, message: string, status?: number, reason?: string, retryAfter?: number) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.reason = reason
    this.retryAfter = retryAfter
  }
}

type UnauthorizedHandler = () => void
let unauthorizedHandler: UnauthorizedHandler | null = null
/** auth store 注册：刷新失败或无 token 时清理登录态 */
export function setUnauthorizedHandler(fn: UnauthorizedHandler) {
  unauthorizedHandler = fn
}

/** 租户过期或停用时服务端返回的 reason（HTTP 403） */
export const TENANT_EXPIRED = 'TENANT_EXPIRED'

let expiredToastAt = 0
/** 租户过期/停用：已登录则清理会话回到登录页，并给出（3 秒内去重的）明确提示 */
function handleTenantExpired(err: ApiError, silent?: boolean): ApiError {
  if (tokenStore.access) {
    tokenStore.clear()
    unauthorizedHandler?.()
  }
  const now = Date.now()
  if (!silent && now - expiredToastAt > 3000) {
    expiredToastAt = now
    toast.error(i18n.t('tenant.expiredNotice'))
  }
  return err
}

export const useMock = MOCK_ENABLED

export const http = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || '/api/v1',
  timeout: 20000,
  ...(useMock ? { adapter: mockAdapter } : {}),
})

http.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = tokenStore.access
  if (token) config.headers.set('Authorization', `Bearer ${token}`)
  const lang = localStorage.getItem('nex-lang')
  if (lang) config.headers.set('Accept-Language', lang)
  return config
})

let refreshing: Promise<string> | null = null

/** 只有服务端明确拒绝 refresh 凭证时才拆会话：401 失效、400 非法参数、403 刷新被登录策略拒绝。
 *  网络错误、超时、429、5xx 属于临时故障，必须保留登录态，交给上层提示重试。 */
function refreshRejected(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false
  if (err.status === 401 || err.code === 401) return true
  if (err.status === 400 || err.code === 400) return true
  return err.status === 403 && err.reason === 'auth.login_denied'
}

const REFRESH_LOCK = 'nex-auth-refresh'

/** 多标签页共用一把锁：同一时刻只让一个标签页拿旧 refresh 换新令牌对，
 *  否则并发轮换会让后到的旧 refresh 命中后端复用检测，把整条会话链吊销。 */
function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(REFRESH_LOCK, () => fn()) as Promise<T>
  }
  return fn()
}

function doRefresh(): Promise<string> {
  if (!refreshing) {
    const usedRefresh = tokenStore.refresh
    const task = withRefreshLock(async () => {
      // 等锁期间别的标签页可能已经完成轮换（或已登出）：storage 里 refresh 变了就复用新 access，
      // 不再拿旧 refresh 重复提交触发复用吊销。
      const currentRefresh = tokenStore.refresh
      const currentAccess = tokenStore.access
      if (currentRefresh && currentRefresh !== usedRefresh && currentAccess) return currentAccess
      if (!currentRefresh) throw new ApiError(401, i18n.t('error.unauthorized'))
      const res = await http.post<{ accessToken: string; refreshToken?: string }>(
        '/auth/refresh',
        { refreshToken: currentRefresh },
        { silent: true, _retry: true },
      )
      tokenStore.set(res.data.accessToken, res.data.refreshToken)
      return res.data.accessToken
    })
    refreshing = task.finally(() => {
      refreshing = null
    })
  }
  return refreshing
}

function notify(message: string) {
  toast.error(message)
}

/** 等待秒数：优先 body.data.retryAfter（mock），其次 Retry-After 响应头（真后端） */
function retryAfterOf(res: AxiosResponse, body?: ApiResponse): number | undefined {
  const fromBody = (body?.data as { retryAfter?: unknown } | null | undefined)?.retryAfter
  const n = Math.ceil(Number(fromBody ?? res.headers?.['retry-after']))
  return Number.isFinite(n) && n > 0 ? n : undefined
}

async function handleUnauthorized(config: AxiosRequestConfig | undefined, err: ApiError): Promise<AxiosResponse> {
  if (config?.preserveSessionOnUnauthorized) throw err
  if (config && !config._retry && tokenStore.refresh) {
    try {
      const access = await doRefresh()
      const retry: AxiosRequestConfig = { ...config, _retry: true }
      retry.headers = { ...(config.headers as Record<string, unknown>), Authorization: `Bearer ${access}` } as never
      return http.request(retry)
    } catch (refreshErr) {
      // 临时故障（断网/超时/5xx/429）不拆会话，把错误交给调用方重试；
      // 只有服务端明确拒绝 refresh 凭证时才落到下面清理登录态。
      if (!refreshRejected(refreshErr)) throw refreshErr
    }
  }
  // 只在「确实有会话可拆」时拆：unauthorizedHandler 会连带 queryClient.clear()（换账号必须清缓存）。
  // 未登录时（登录页拉公开发现接口、SSO 入口）也照样拆，会把同一页在途的 ['auth','methods']
  // 从缓存里抹掉，表现是登录表单静默降级成「只有用户名/密码/登录」——不出错、也不刷新。
  if (tokenStore.access || tokenStore.refresh) {
    tokenStore.clear()
    unauthorizedHandler?.()
  }
  throw err
}

// 429 响应已带 Retry-After（当前窗口剩余秒数）：把具体等待时间写进提示，别只说「稍后再试」
function rateLimitMessage(status: number, message: string, retryAfter?: number): string {
  return status === 429 && retryAfter && retryAfter > 0
    ? i18n.t('error.rateLimitedRetry', { seconds: retryAfter })
    : message
}

http.interceptors.response.use(
  (res) => {
    const body = res.data as ApiResponse | undefined
    if (body && typeof body === 'object' && typeof body.code === 'number') {
      if (body.code === 0) {
        res.data = body.data
        return res
      }
      const retryAfter = retryAfterOf(res, body)
      const message = rateLimitMessage(res.status, body.message, retryAfter)
      const err = new ApiError(body.code, message, res.status, body.reason, retryAfter)
      if (body.code === 401) return handleUnauthorized(res.config, err)
      if (body.reason === TENANT_EXPIRED) return Promise.reject(handleTenantExpired(err, res.config.silent))
      // 423 账号锁定由调用方内联展示剩余时间，不弹 toast
      if (!res.config.silent && body.code !== 423) notify(message || i18n.t('error.unknown'))
      return Promise.reject(err)
    }
    return res
  },
  async (error) => {
    const res = error.response as AxiosResponse<ApiResponse> | undefined
    const config = error.config as AxiosRequestConfig | undefined
    // responseType=blob（文件导出）时，错误响应的 JSON 体也是 Blob：先解出来，才能拿到服务端的明确提示（如导出行数超限）
    if (res?.data instanceof Blob) {
      try {
        res.data = JSON.parse(await (res.data as Blob).text()) as ApiResponse
      } catch {
        // 不是 JSON：沿用 axios 的错误信息
      }
    }
    if (!res) {
      // 主动取消（react-query 卸载/失效时 abort 带 signal 的请求）不是网络异常：
      // 弹「网络异常」toast 纯属误报，也不该计入错误重试。
      if (axios.isCancel(error) || error?.code === 'ERR_CANCELED') {
        return Promise.reject(error)
      }
      if (!config?.silent) notify(i18n.t('error.network'))
      return Promise.reject(new ApiError(-1, i18n.t('error.network')))
    }
    const retryAfter = retryAfterOf(res, res.data)
    const message = rateLimitMessage(res.status, res.data?.message || error.message, retryAfter)
    const err = new ApiError(res.data?.code ?? res.status, message, res.status, res.data?.reason, retryAfter)
    if (res.status === 401) return handleUnauthorized(config, err)
    if (res.status === 403 && err.reason === TENANT_EXPIRED) return Promise.reject(handleTenantExpired(err, config?.silent))
    // 503 NOT_INITIALIZED 由 SetupGate 处理；423 账号锁定由调用方内联展示剩余时间：都不弹 toast
    if (res.status !== 503 && res.status !== 423 && !config?.silent) {
      notify(res.status >= 500 ? i18n.t('error.server') : message)
    }
    return Promise.reject(err)
  },
)

export const api = {
  get: <T>(url: string, params?: unknown, config?: AxiosRequestConfig) =>
    http.get<T>(url, { ...config, params }).then((r) => r.data),
  post: <T>(url: string, body?: unknown, config?: AxiosRequestConfig) =>
    http.post<T>(url, body, config).then((r) => r.data),
  put: <T>(url: string, body?: unknown, config?: AxiosRequestConfig) =>
    http.put<T>(url, body, config).then((r) => r.data),
  del: <T>(url: string, params?: unknown, config?: AxiosRequestConfig) =>
    http.delete<T>(url, { ...config, params }).then((r) => r.data),
}
