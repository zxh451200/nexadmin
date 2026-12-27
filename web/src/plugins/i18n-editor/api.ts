import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/framework/request/http'
import { refreshPublished } from './published.i18n-loader'

export interface Entry {
  id: string
  tenantId: string
  lang: string
  key: string
  value: string
  status: string
  version: number
  updatedAt: string
}
export interface Version { id: string; lang: string; version: number; entries: string; createdAt: string }

export interface BatchSaveItem { key: string; value: string; source?: string }
export interface BatchSaveResult { saved: number; skipped: number; rejected: number; version: number }

const BASE = '/plugins/i18n-editor'
const KEY = ['plugin_i18n_editor'] as const

export const useEntries = (lang?: string) =>
  useQuery({
    queryKey: [...KEY, 'entries', lang],
    queryFn: () => api.get<{ list: Entry[]; total: number }>(`${BASE}/entries`, lang ? { lang } : undefined),
    placeholderData: keepPreviousData,
  })

export const useVersions = (lang: string) =>
  useQuery({
    queryKey: [...KEY, 'versions', lang],
    queryFn: () => api.get<Version[]>(`${BASE}/versions`, { lang }),
    placeholderData: keepPreviousData,
    enabled: !!lang,
  })

export function useSaveEntry() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: Pick<Entry, 'lang' | 'key' | 'value'>) => api.put<Entry>(`${BASE}/entries`, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

/** 批量保存草稿（非 hook 形式，供多批串行落库循环直接调用）。 */
export function saveBatchEntries(payload: { lang: string; mode: 'fillMissing' | 'upsert'; autoPublish?: boolean; entries: BatchSaveItem[] }) {
  return api.put<BatchSaveResult>(`${BASE}/entries/batch`, payload)
}

/** 立即发布某语言全部草稿为新快照（含在线覆盖层与词条缓存刷新）。 */
export function publishLang(lang: string) {
  return api.post<{ lang: string; version: number; count: number }>(`${BASE}/publish?lang=${encodeURIComponent(lang)}`)
}

export function usePublish() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (lang: string) => api.post<{ lang: string; version: number; count: number }>(`${BASE}/publish?lang=${encodeURIComponent(lang)}`),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: KEY }), refreshPublished()]),
  })
}

export const useRollback = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ lang, version }: { lang: string; version: number }) =>
      api.post(`${BASE}/rollback?lang=${encodeURIComponent(lang)}&version=${version}`),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: KEY }), refreshPublished()]),
  })
}

/** 调用框架 AI 网关批量机翻（权限由后端 translatePerms 校验，i18n-editor:edit 已在白名单）。 */
export function translateTexts(payload: { texts: string[]; from: string; to: string; signal?: AbortSignal }) {
  return api.post<{ texts: string[] }>(
    '/ai/translate',
    { texts: payload.texts, from: payload.from, to: payload.to, format: 'text' },
    { signal: payload.signal, silent: true },
  )
}

/** 静默查询 AI 网关状态：AI 模块停用或未配置时静默返回 enabled=false，不弹全局报错。 */
export function useAiGatewayStatus() {
  const { data } = useQuery({
    queryKey: ['ai', 'status', 'i18n-editor'],
    queryFn: () => api.get<{ enabled: boolean; model: string }>('/ai/status', undefined, { silent: true }),
    staleTime: 30_000,
    retry: false,
  })
  return { enabled: data?.enabled === true, model: data?.model ?? '' }
}
