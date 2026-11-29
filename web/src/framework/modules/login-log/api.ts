import type { ExportFormat } from '@/framework/components/export/ExportFormatButton'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/framework/request/http'
import type { Page } from '@/framework/request/types'

/** 已知的登录方式：内置两种 + 各登录插件写进 login_type 的门名（ldap / saml / 2fa / cas） */
export const LOGIN_TYPES = ['password', 'phone', 'wecom', 'dingtalk', 'feishu', 'google', 'github', 'oidc', 'ldap', 'saml', 'cas', '2fa'] as const
export type LoginType = (typeof LOGIN_TYPES)[number]
/** 登录方式是开放集合：任何插件的 authenticator 名都会落到 login_type，没词条时按原值显示 */
export type LoginTypeValue = LoginType | (string & {})

/** 失败原因只给分类，不暴露细节（防账号枚举） */
export type FailReason = 'credentials' | 'captcha' | 'locked' | 'disabled' | 'blocked' | 'other'

export interface LoginLog {
  id: string
  username: string
  loginType: LoginTypeValue
  ip: string
  location?: string
  browser?: string
  os?: string
  status: 'success' | 'failed'
  failReason?: FailReason
  createdAt: string
}

export interface LoginLogQuery {
  page: number
  pageSize: number
  keyword?: string
  /** 逗号分隔多值：?status=success,failed */
  status?: string
  /** 逗号分隔多值登录方式 */
  loginType?: string
  startDate?: string
  endDate?: string
  /** 表头排序字段（后端白名单：created_at / username / ip / status） */
  sort?: string
  /** true = 倒序 */
  desc?: boolean
}

export function useLoginLogList(query: LoginLogQuery) {
  return useQuery({
    queryKey: ['loginLog', 'list', query],
    queryFn: () => api.get<Page<LoginLog>>('/login-logs', { ...query }),
    placeholderData: keepPreviousData,
  })
}

/** 创建异步导出任务（筛选参数同列表，需要 loginLog:export 权限），立即返回任务 ID；进度与下载见导出中心。format：xlsx（默认）/ csv */
export function createLoginLogExportJob(query: Omit<LoginLogQuery, 'page' | 'pageSize'>, format: ExportFormat = 'xlsx') {
  return api.post<{ id: string }>('/login-logs/export-async', null, { params: { ...query, format } })
}

export function useDeleteLoginLogs() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) => api.del<null>('/login-logs', { ids: ids.join(',') }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['loginLog'] }),
  })
}

/** 清理 days 天前的登录日志（days=0 清空），与操作日志 clean 同口径。 */
export function useCleanLoginLogs() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (days: number) => api.post<{ removed: number }>('/login-logs/clean', { days }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['loginLog'] }),
  })
}

/** 登录日志统计（与后端 /login-logs/stats 一一对应） */
export interface NameValue { name: string; value: number }
export interface StatsDay { date: string; total: number; failures: number }
export interface StatsHour { hour: number; value: number }

export interface LoginStats {
  from: string
  to: string
  total: number
  failures: number
  sampled: boolean
  days: StatsDay[]
  hours: StatsHour[]
  failReasons: NameValue[]
  types: NameValue[]
  browsers: NameValue[]
  os: NameValue[]
}

export type LoginStatsFilter = Pick<LoginLogQuery, 'keyword' | 'status' | 'loginType' | 'startDate' | 'endDate'>

export function useLoginStats(filter: LoginStatsFilter) {
  return useQuery({
    queryKey: ['loginLog', 'stats', filter],
    queryFn: () => api.get<LoginStats>('/login-logs/stats', { ...filter }),
    placeholderData: keepPreviousData,
  })
}
