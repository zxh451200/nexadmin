import { useQuery } from '@tanstack/react-query'
import { api } from '@/framework/request/http'

export interface ApiStat {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string
  qps: number
  /** 平均耗时（毫秒） */
  avgMs: number
  /** 错误率（百分比 0-100） */
  errorRate: number
}

export interface ApiSnapshot {
  ts: number
  qps: number
  avgMs: number
  errorRate: number
  apis: ApiStat[]
}

export const TOP_OPTIONS = ['5', '10'] as const
export const SORT_KEYS = ['qps', 'avgMs', 'errorRate'] as const
export type SortKey = (typeof SORT_KEYS)[number]

export interface SlowSQL {
  /** 执行开始时间（毫秒时间戳） */
  ts: number
  /** 带占位符的语句模板，不含参数值 */
  sql: string
  ms: number
  rows: number
  table: string
  /** 业务代码里发起这条语句的位置 file:line */
  caller: string
}

export interface SlowSQLSnapshot {
  thresholdMs: number
  /** 进程启动以来的慢 SQL 总数（含已被挤出列表的） */
  total: number
  items: SlowSQL[]
}

export function useSlowSQL(interval: number) {
  return useQuery({
    queryKey: ['monitor', 'sql'],
    queryFn: () => api.get<SlowSQLSnapshot>('/monitor/sql'),
    refetchInterval: interval > 0 ? interval : false,
  })
}
