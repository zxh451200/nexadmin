import type { ExportFormat } from '@/framework/components/export/ExportFormatButton'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/framework/request/http'

export interface SysPost {
  id: string
  name: string
  code: string
  deptId?: string
  sort: number
  status: '1' | '0'
  remark?: string
  createdAt?: string
  updatedAt?: string
}

export type SysPostInput = Omit<SysPost, 'id' | 'createdAt' | 'updatedAt'>

export function usePostList() {
  return useQuery({ queryKey: ['post', 'list'], queryFn: () => api.get<SysPost[]>('/posts') })
}

/** 创建异步导出任务（keyword 筛选同列表），立即返回任务 ID；进度与下载见导出中心。format：xlsx（默认）/ csv */
export function createPostExportJob(query: { keyword?: string } = {}, format: ExportFormat = 'xlsx') {
  return api.post<{ id: string }>('/posts/export-async', null, { params: { ...query, format } })
}

export interface DeptNode {
  id: string
  name: string
  children?: DeptNode[]
}

/** 仅用于把部门 ID 显示为名称；没有 dept:list 时不请求（否则 403 弹一脸），列退化为「-」 */
export function useDeptNodes(enabled = true) {
  return useQuery({ queryKey: ['post', 'deptTree'], queryFn: () => api.get<DeptNode[]>('/depts/tree'), enabled })
}

export function useCreatePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: SysPostInput) => api.post<SysPost>('/posts', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['post'] }),
  })
}

export function useUpdatePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: SysPostInput & { id: string }) => api.put<SysPost>(`/posts/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['post'] }),
  })
}

export function useDeletePost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.del<null>(`/posts/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['post'] }),
  })
}

/** 批量删除：后端逐条走与单条删除相同的护栏，任一条不合格整批回滚，返回实际删除条数。 */
export function useDeletePosts() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) => api.del<{ deleted: number }>('/posts', { ids: ids.join(',') }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['post'] }),
  })
}

export function useSortPosts() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) => api.put<null>('/posts/sort', { parentId: null, ids }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['post'] }),
  })
}
