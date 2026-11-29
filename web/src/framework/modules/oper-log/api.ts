import type { ExportFormat } from '@/framework/components/export/ExportFormatButton'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/framework/request/http'
import type { Page } from '@/framework/request/types'

export interface OperLog {
  id: string
  module: string
  type: string
  operator: string
  ip: string
  location?: string
  status: 'success' | 'failed'
  costMs: number
  method: string
  url: string
  params?: unknown
  response?: unknown
  errorStack?: string
  createdAt: string
}

export interface OperLogQuery {
  page: number
  pageSize: number
  keyword?: string
  /** 逗号分隔多值：?status=1,0 */
  status?: string
  /** 逗号分隔多值：?type=create,update */
  type?: string
  startDate?: string
  endDate?: string
  /** 表头排序字段（后端白名单：created_at / operator / module / status / cost_ms） */
  sort?: string
  /** true = 倒序 */
  desc?: boolean
}

export function useOperLogList(query: OperLogQuery) {
  return useQuery({
    queryKey: ['operLog', 'list', query],
    queryFn: () => api.get<Page<OperLog>>('/oper-logs', { ...query }),
    placeholderData: keepPreviousData,
  })
}

/** 创建异步导出任务（筛选参数同列表），立即返回任务 ID；进度与下载见导出中心。format：xlsx（默认）/ csv */
export function createOperLogExportJob(query: Omit<OperLogQuery, 'page' | 'pageSize'>, format: ExportFormat = 'xlsx') {
  return api.post<{ id: string }>('/oper-logs/export-async', null, { params: { ...query, format } })
}

export function useDeleteOperLogs() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) => api.del<null>('/oper-logs', { ids: ids.join(',') }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['operLog'] }),
  })
}

/** 清理 N 天前的日志；days=0 表示全部清空 */
export function useCleanOperLogs() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (days: number) => api.post<{ removed: number }>('/oper-logs/clean', { days }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['operLog'] }),
  })
}

/** 日志统计（后端 /stats 接口的响应；分桶与分位都在服务端算好，前端只做呈现） */
export interface NameValue { name: string; value: number }
export interface StatsDay { date: string; total: number; failures: number }
export interface StatsHour { hour: number; value: number }
export interface StatsLatency { avg: number; p50: number; p95: number; p99: number; max: number }
export interface StatsUrl { url: string; method: string; avgMs: number; count: number }

export interface OperStats {
  from: string
  to: string
  total: number
  failures: number
  sampled: boolean
  days: StatsDay[]
  hours: StatsHour[]
  topModules: NameValue[]
  topTypes: NameValue[]
  methods: NameValue[]
  topOperators: NameValue[]
  latency: StatsLatency
  slowest: StatsUrl[]
}

/** 统计与列表共用筛选条件，保证「统计卡上的数」与「列表里看到的数」同源 */
export type StatsFilter = Pick<OperLogQuery, 'keyword' | 'status' | 'type' | 'startDate' | 'endDate'>

export function useOperStats(filter: StatsFilter) {
  return useQuery({
    queryKey: ['operLog', 'stats', filter],
    queryFn: () => api.get<OperStats>('/oper-logs/stats', { ...filter }),
    placeholderData: keepPreviousData,
  })
}
