import { useMemo, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { ExportFormatButton } from '@/framework/components/export/ExportFormatButton'
import type { ExportFormat } from '@/framework/components/export/ExportFormatButton'

import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { usePermission } from '@/framework/auth/usePermission'
import { DataTable } from '@/framework/components/DataTable'
import { RowActions, type RowActionItem } from '@/framework/components/RowActions'
import { DictTag } from '@/framework/components/DictTag'
import { useAsyncJob } from '@/framework/hooks/use-async-job'
import { SimpleFilterBar } from '@/framework/components/SimpleFilterBar'
import { matchText, useClientFilter } from '@/framework/components/table/use-client-filter'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import type { Column } from '@/framework/components/table/types'
import { Button } from '@/framework/ui/button'
import { createPostExportJob, useDeletePost, useDeletePosts, useDeptNodes, usePostList, useSortPosts, type DeptNode, type SysPost } from './api'
import { PostFormDialog } from './PostFormDialog'

function flatten(nodes: DeptNode[], map = new Map<string, string>()) {
  nodes.forEach((n) => {
    map.set(n.id, n.name)
    if (n.children) flatten(n.children, map)
  })
  return map
}

export function PostSection() {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { data = [], isLoading, isError, refetch, isFetching } = usePostList()
  const { has } = usePermission()
  // 没有 dept:list 时不请求部门树（否则岗位页一进来就吃 403），所属部门列退化为「-」
  const canDept = has('dept:list')
  const { data: depts = [] } = useDeptNodes(canDept)
  const del = useDeletePost()
  const delBatch = useDeletePosts()
  const sort = useSortPosts()
  const { start: startExportJob } = useAsyncJob()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<SysPost | null>(null)
  const [selected, setSelected] = useState<string[]>([])

  const deptNames = useMemo(() => flatten(depts), [depts])

  const filter = useClientFilter()
  const shown = useMemo(
    () => data.filter((p) => matchText(filter.applied.keyword, p.name, p.code) && (!filter.applied.status.length || filter.applied.status.includes(p.status))),
    [data, filter.applied],
  )

  const openEdit = (row: SysPost | null) => {
    setEditing(row)
    setDialogOpen(true)
  }

  const onDelete = async (row: SysPost) => {
    if (!(await confirm({ destructive: true, description: t('post.confirm.delete', { name: row.name }) }))) return
    try {
      await del.mutateAsync(row.id)
      setSelected((s) => s.filter((id) => id !== row.id))
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  // 批量删除：后端逐条走与单条相同的护栏（有人在用的岗位不让删），任一条不合格整批回滚。
  const onDeleteBatch = async (ids: string[]) => {
    if (!(await confirm({ destructive: true, description: t('post.deleteBatchConfirm', { count: ids.length }) }))) return
    try {
      await delBatch.mutateAsync(ids)
      setSelected((s) => s.filter((id) => !ids.includes(id)))
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const columns: Column<SysPost>[] = [
    { key: 'name', title: t('post.col.name'), mobile: 'title' },
    {
      key: 'code',
      title: t('post.col.code'),
      mobile: 'sub',
      render: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <span className="num hidden md:inline">{r.code}</span>
          <span className="num max-w-[12rem] truncate md:hidden" title={[r.code, r.deptId ? deptNames.get(r.deptId) : ''].filter(Boolean).join(' · ')}>
            {[r.code, r.deptId ? deptNames.get(r.deptId) : ''].filter(Boolean).join(' · ') || '—'}
          </span>
          <DictTag dict="sys_status" value={r.status} className="md:hidden" />
        </span>
      ),
    },
    { key: 'deptId', title: t('post.col.dept'), mobile: 'hidden', render: (r) => (r.deptId ? deptNames.get(r.deptId) ?? '-' : '-') },
    { key: 'status', title: t('post.col.status'), mobile: 'hidden', render: (r) => <DictTag dict="sys_status" value={r.status} /> },
    {
      key: 'remark',
      title: t('post.col.remark'),
      mobile: 'hidden',
      render: (r) =>
        r.remark ? (
          <span className="block max-w-xs truncate" title={r.remark}>
            {r.remark}
          </span>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
    },
  ]

  // 统一异步导出：提交 core/job 任务进导出中心，提交/完成提示由 useAsyncJob 统一给出
  const onExport = async (format: ExportFormat) => {
    try {
      await startExportJob(() => createPostExportJob({ keyword: filter.applied.keyword || undefined }, format))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t('post.description')}</p>
      <SimpleFilterBar filter={filter} placeholder={t('post.col.name')} />
      <DataTable<SysPost>
        toolbar={
          <>
            <Can perm="post:create">
              <Button type="button" onClick={() => openEdit(null)}>
                <Plus aria-hidden="true" />
                {t('post.action.add')}
              </Button>
            </Can>
            <Can perm="post:list">
              <ExportFormatButton onPick={(format) => void onExport(format)} />
            </Can>
          </>
        }
        columns={columns}
        data={shown}
        mobileDense
        rowKey="id"
        loading={isLoading}
        pagination={false}
        total={shown.length}
        hasFilters={filter.active}
        isError={isError}
        onRetry={() => void refetch()}
        retrying={isFetching}
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="post:delete">
            <Button type="button" variant="destructive" size="sm" onClick={() => void onDeleteBatch(ids)}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        columnSettingsKey="post"
        sortable={
          has('post:update')
            ? {
                onReorder: (ids) => sort.mutateAsync(ids),
                disabled: filter.active,
                disabledReason: filter.active ? t('common.reorderFilteredDisabled') : undefined,
              }
            : undefined
        }
        rowActions={(row) => {
          const actions: RowActionItem[] = []
          if (has('post:update')) actions.push({ key: 'edit', label: t('common.edit'), icon: <Pencil className="size-4" aria-hidden="true" />, onSelect: () => openEdit(row) })
          if (has('post:delete')) actions.push({ key: 'delete', label: t('common.delete'), icon: <Trash2 className="size-4" aria-hidden="true" />, onSelect: () => void onDelete(row), destructive: true })
          return <RowActions actions={actions} primaryKey="edit" />
        }}
      />
      <PostFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} count={data.length} />
    </div>
  )
}
