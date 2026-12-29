import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/framework/request/http'
import { clearActivePluginsCache } from './active'

export type PluginEdition = 'free' | 'pro'
export type PluginStatus = 'active' | 'unlicensed' | 'expired' | 'invalid' | 'revoked' | 'disabled'

export const PLUGIN_EDITIONS: PluginEdition[] = ['free', 'pro']
export const PLUGIN_STATUSES: PluginStatus[] = ['active', 'unlicensed', 'expired', 'invalid', 'revoked', 'disabled']

/** 到期前多少天提示 */
export const EXPIRING_DAYS = 30

export interface PluginInfo {
  id: string
  name: string
  version: string
  edition: PluginEdition
  description?: string
  status: PluginStatus
  /** 市场目录里的分类；目录未登记该插件时为空 */
  category?: string
  /** 随二进制编译进来、不是本机安装的插件；false 表示本机通过市场/CLI 装过 */
  bundled?: boolean
  customer?: string
  /** 授权序列号；旧授权没有，无序列号的授权不能被吊销清单单独吊销 */
  serial?: string
  /** ISO 时间；免费插件或未授权时为空 */
  expiresAt?: string | null
  reason?: string
  needRestart?: boolean
  pendingHost?: boolean
  stopping?: boolean
  /** 被配置 disabled_plugins 停用：运行期开关打不开它，要改配置并重启 */
  configDisabled?: boolean
}

const KEY = ['plugins', 'list'] as const

export function usePlugins(enabled = true) {
  return useQuery({ queryKey: KEY, queryFn: () => api.get<PluginInfo[]>('/plugins'), enabled })
}

export function useImportLicense() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) =>
      api.post<{ needRestart: boolean }>(`/plugins/${encodeURIComponent(id)}/license`, { content }),
    onSuccess: () => {
      clearActivePluginsCache()
      return qc.invalidateQueries({ queryKey: ['plugins'] })
    },
  })
}

/**
 * 运行期启停开关。返回切换后的插件状态（含 needRestart / configDisabled）。
 * 切换后同时失效列表与 active 缓存，侧栏入口立刻收/放。
 */
export function useTogglePluginEnabled() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.post<PluginInfo>(`/plugins/${encodeURIComponent(id)}/enabled`, { enabled }),
    onSuccess: () => {
      clearActivePluginsCache()
      return qc.invalidateQueries({ queryKey: ['plugins'] })
    },
  })
}

/** 距离到期的天数（向上取整）；无到期时间返回 null */
export function daysUntil(expiresAt?: string | null, now = Date.now()): number | null {
  if (!expiresAt) return null
  const ts = new Date(expiresAt).getTime()
  if (Number.isNaN(ts)) return null
  return Math.ceil((ts - now) / 86_400_000)
}

/** 授权有效且 30 天内到期 */
export function isExpiringSoon(p: PluginInfo, now = Date.now()): boolean {
  if (p.status !== 'active') return false
  const d = daysUntil(p.expiresAt, now)
  return d !== null && d >= 0 && d <= EXPIRING_DAYS
}

/* ---- 插件市场 ---- */

export interface MarketEntry {
  id: string
  name: string
  description?: string
  category?: string
  edition: PluginEdition
  version?: string
  /** GitHub owner/name（monorepo 也填它） */
  repo: string
  ref?: string
  /** monorepo 里本插件所在子目录；单插件仓库留空 */
  subdir?: string
  /** zip 直链（OSS/自建镜像）；设置后安装器优先于 GitHub */
  url?: string
  homepage?: string
  /** 展示用价格："待定"、"¥299"、"免费" */
  price?: string
  author?: string
  installed: boolean
  /** 随二进制编译进来的内置插件（不在安装台账里）：市场页只展示，不给覆盖/卸载 */
  bundled: boolean
  installedVersion?: string
  sourceVersion?: string
  needRestart?: boolean
  /** 运行期授权状态；未注册为空 */
  status?: string | null
}

export type MarketJobState = 'running' | 'restarting' | 'done' | 'failed'

export interface MarketJob {
  id: string
  kind: 'install' | 'remove' | 'rebuild'
  state: MarketJobState
  log: string[]
}

export const MARKET_KEY = ['plugins', 'market'] as const

export function useMarket(enabled = true) {
  return useQuery({ queryKey: MARKET_KEY, queryFn: () => api.get<MarketEntry[]>('/plugins/market'), enabled })
}

/** 轮询任务进度；running/restarting 时每 1.5s 拉一次。404（自重启后任务消失）不重试，由调用方按重启分支处理。 */
export function useMarketJob(id: string | null) {
  return useQuery({
    queryKey: ['plugins', 'market', 'job', id],
    enabled: !!id,
    retry: false,
    refetchInterval: (q) => {
      const s = q.state.data?.state
      return s === 'running' || s === 'restarting' ? 1500 : false
    },
    queryFn: () => api.get<MarketJob>(`/plugins/market/jobs/${encodeURIComponent(id ?? '')}`),
  })
}

export function useInstallPlugin() {
  return useMutation({
    mutationFn: ({ id, force, allowModified }: { id: string; force?: boolean; allowModified?: boolean }) =>
      api.post<{ jobId: string }>('/plugins/market/install', { id, force, allowModified }),
  })
}

export interface MarketEnvironment {
  ready: boolean
  canRestart: boolean
  issues: string[]
}

export interface PluginUpdateStatus {
  exists: boolean
  modified: boolean
  baselineKnown: boolean
}

export function useMarketEnvironment(enabled = true) {
  return useQuery({ queryKey: ['plugins', 'environment'], queryFn: () => api.get<MarketEnvironment>('/plugins/market/environment'), enabled })
}

export function useCheckPluginUpdates() {
  return useMutation({ mutationFn: (ids: string[]) => api.post<Record<string, PluginUpdateStatus>>('/plugins/market/check', { ids }) })
}

export function useInstallPluginBatch() {
  return useMutation({
    mutationFn: ({ ids, allowModified }: { ids: string[]; allowModified: boolean }) =>
      api.post<{ jobId: string }>('/plugins/market/install-batch', { ids, allowModified }),
  })
}

export function useRemovePlugin() {
  return useMutation({
    mutationFn: ({ id, purge }: { id: string; purge?: boolean }) =>
      api.post<{ jobId: string }>('/plugins/market/remove', { id, purge }),
  })
}

export function useRebuildServer() {
  return useMutation({
    mutationFn: () => api.post<{ jobId: string }>('/plugins/market/rebuild', {}),
  })
}

export interface SystemStatus {
  initialized: boolean
  /** 每次进程启动不同；旧后端没有该字段 */
  instanceId?: string
}

/** 服务状态；任何错误都视为未恢复。 */
export async function serverState(): Promise<{ alive: boolean; instanceId?: string }> {
  try {
    const s = await api.get<SystemStatus>('/system/status', undefined, { silent: true })
    return { alive: true, instanceId: s.instanceId }
  } catch {
    return { alive: false }
  }
}

// 打开页面即记录，而不是等到重启后才取：否则可能把新进程误当成基线。
const pageInstance = serverState().then((s) => (s.alive ? (s.instanceId ?? null) : null))

/** 页面打开时所在进程的实例标识；重启后只有标识变化才算新进程就绪。 */
export function pageInstanceId(): Promise<string | null> {
  return pageInstance
}
