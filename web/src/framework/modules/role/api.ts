import type { ExportFormat } from '@/framework/components/export/ExportFormatButton'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/framework/request/http'
import type { Page } from '@/framework/request/types'

export interface Role {
  id: string
  name: string
  code: string
  sort: number
  /** sys_status: '1' 启用 / '0' 停用 */
  status: string
  /** data_scope: all / custom / dept / deptAndChild / self */
  dataScope: string
  scopeRule?: string
  deptIds: string[]
  remark: string
  /** 内置角色不可删除 */
  builtin?: boolean
  /** 是否允许被下级管理员分配给用户；内置超管角色恒为 false */
  assignable: boolean
  createdAt: string
  updatedAt: string
}

export type RoleInput = Pick<Role, 'name' | 'code' | 'sort' | 'status' | 'dataScope' | 'scopeRule' | 'deptIds' | 'remark' | 'assignable'>

export interface PermissionTreeNode {
  id: string
  title: string
  type: 'dir' | 'menu' | 'button'
  perm?: string
  icon?: string
  path?: string
  children?: PermissionTreeNode[]
}

export const roleKeys = {
  all: ['roles'] as const,
  list: ['roles', 'list'] as const,
  menus: (id: string) => ['roles', 'menus', id] as const,
}

export function useRoleList() {
  return useQuery({
    queryKey: roleKeys.list,
    queryFn: () => api.get<Page<Role>>('/roles', { page: 1, pageSize: 1000 }),
  })
}

/** 创建异步导出任务（keyword / status 筛选同列表），立即返回任务 ID；进度与下载见导出中心。format：xlsx（默认）/ csv */
export function createRoleExportJob(query: { keyword?: string; status?: string } = {}, format: ExportFormat = 'xlsx') {
  return api.post<{ id: string }>('/roles/export-async', null, { params: { ...query, format } })
}

function useInvalidate() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: roleKeys.all }),
      qc.invalidateQueries({ queryKey: ['remote-select'] }),
    ])
}

export function useCreateRole() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (input: RoleInput) => api.post<Role>('/roles', input),
    onSuccess: invalidate,
  })
}

export function useUpdateRole() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: RoleInput }) => api.put<Role>(`/roles/${id}`, input),
    onSuccess: invalidate,
  })
}

export function useDeleteRole() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (id: string) => api.del<null>(`/roles/${id}`),
    onSuccess: invalidate,
  })
}

/** 批量删除：后端逐条走与单条删除相同的护栏，任一条不合格整批回滚，返回实际删除条数。 */
export function useDeleteRoles() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (ids: string[]) => api.del<{ deleted: number }>('/roles', { ids: ids.join(',') }),
    onSuccess: invalidate,
  })
}

export function useSortRoles() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: (ids: string[]) => api.put<null>('/roles/sort', { ids }),
    onSuccess: invalidate,
  })
}

export function useMenuTree(enabled = true) {
  return useQuery({
    queryKey: ['menus', 'tree'],
    queryFn: () => api.get<PermissionTreeNode[]>('/menus/tree'),
    enabled,
    staleTime: 60 * 1000,
  })
}

export function useRoleMenus(id: string | undefined) {
  return useQuery({
    queryKey: roleKeys.menus(id ?? ''),
    queryFn: () => api.get<string[]>(`/roles/${id}/menus`),
    enabled: !!id,
    gcTime: 0,
  })
}

export function useAssignRoleMenus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, menuIds }: { id: string; menuIds: string[] }) => api.put<null>(`/roles/${id}/menus`, { menuIds }),
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: roleKeys.menus(v.id) }),
  })
}
