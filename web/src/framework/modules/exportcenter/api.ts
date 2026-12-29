import { keepPreviousData, useMutation, useQuery, useQueryClient, type Query } from '@tanstack/react-query'
import { api, http } from '@/framework/request/http'
import type { Page } from '@/framework/request/types'

export const JOB_STATUSES = ['queued', 'running', 'success', 'failed', 'canceled'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]

/** 已知任务类型；新增类型时需同步补 JOB_TYPES 与 jobs.type.<type> 中英文文案。 */
export const JOB_TYPES = [
  'user.export',
  'website.product-export',
  'website.post-export',
  'website.message-export',
  'website.order-export',
  'website.faq-export',
  'formbuilder.export',
  'operlog.export',
  'loginlog.export',
  'cron.log-export',
  'im.conversation-export',
  'ticket.export',
  'pay.order-export',
  'post.export',
  'role.export',
  'identity.directory-sync',
] as const

export interface Job {
  id: string
  type: string
  status: JobStatus
  /** 0-100 */
  progress: number
  message: string
  error: string
  ownerId: string
  ownerName: string
  fileName: string
  fileSize: number
  downloadable: boolean
  createdAt: string
  startedAt: string | null
  finishedAt: string | null
  /** 结果文件保留截止时间（终态任务才有；到期后端清理，届时需重新导出） */
  expiresAt: string | null
}

export interface JobQuery {
  page: number
  pageSize: number
  /** 逗号分隔多值任务类型 */
  type?: string
  /** 逗号分隔多值；active 展开为排队+执行 */
  status?: string
  /** 管理员（job:all）查看全部任务 */
  all?: boolean
  /** 表头排序字段（后端按白名单翻译成 ORDER BY） */
  sort?: string
  /** true = 倒序；后端 ParseSort 兼容 true/false 与 1/0 */
  desc?: boolean
}

export const isActive = (s: JobStatus) => s === 'queued' || s === 'running'

export const jobKeys = {
  all: ['jobs'] as const,
  list: (q: JobQuery) => ['jobs', 'list', q] as const,
  active: ['jobs', 'active'] as const,
  one: (id: string) => ['jobs', 'one', id] as const,
}

/** 列表；refetchInterval 由页面按「有进行中任务且页面可见」决定 */
export function useJobList(query: JobQuery, refetchInterval: number | false | ((q: Query<Page<Job>>) => number | false) = false) {
  return useQuery({
    queryKey: jobKeys.list(query),
    queryFn: () => api.get<Page<Job>>('/jobs', { ...query, all: query.all ? 1 : undefined }),
    placeholderData: keepPreviousData,
    refetchInterval,
  })
}

/** 进行中（排队 + 执行）任务数，顶栏徽标用；静默请求（导出中心模块未启用时不弹错） */
export function useActiveJobCount(refetchInterval: number | false | ((q: Query<number>) => number | false)) {
  return useQuery({
    queryKey: jobKeys.active,
    queryFn: () =>
      api.get<Page<Job>>('/jobs', { status: 'active', page: 1, pageSize: 1 }, { silent: true }).then((p) => p.total),
    refetchInterval,
    retry: false,
  })
}

export function fetchJob(id: string, silent = false, signal?: AbortSignal) {
  return api.get<Job>(`/jobs/${id}`, undefined, { silent, signal })
}

function useInvalidate() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: jobKeys.all })
}

export function useCancelJob() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: (id: string) => api.post<null>(`/jobs/${id}/cancel`), onSuccess: invalidate })
}

export function useRetryJob() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: (id: string) => api.post<null>(`/jobs/${id}/retry`), onSuccess: invalidate })
}

export function useDeleteJob() {
  const invalidate = useInvalidate()
  return useMutation({ mutationFn: (id: string) => api.del<null>(`/jobs/${id}`), onSuccess: invalidate })
}

/**
 * 批量删除任务：DELETE /jobs?ids=1,2,3，作用域与判据同单条（结果文件连带删）。
 * 返回体与后端一致：{ deleted: n }——看不见（非本人且无 job:all）或已删除的 id 不计入 n；
 * 其中有未结束的任务时后端整批 409 拒绝，不会只删「能删的那几条」。
 */
export function useDeleteJobs() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (ids: string[]) => api.del<{ deleted: number }>('/jobs', { ids: ids.join(',') }),
    onSuccess: invalidate,
  })
}

/** 下载结果文件（后端校验所有者；Content-Disposition 带文件名，这里优先用列表里的名字） */
export async function downloadJobFile(job: Pick<Job, 'id' | 'fileName'>): Promise<void> {
  const res = await http.get<unknown>(`/jobs/${job.id}/download`, { responseType: 'blob' })
  const blob = res.data instanceof Blob ? res.data : new Blob([String(res.data)], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = job.fileName || 'download'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/**
 * 批量下载：POST /jobs/download-batch 把可下载的结果文件打进一个 zip 返回。
 * 后端逐条校验所有者与可下载状态（越权 / 无结果文件的任务跳过，一条都没有报 404）。
 */
export async function downloadJobFiles(ids: string[]): Promise<void> {
  const res = await http.post<unknown>(`/jobs/download-batch`, { ids }, { responseType: 'blob' })
  const blob = res.data instanceof Blob ? res.data : new Blob([String(res.data)], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'export-jobs.zip'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
