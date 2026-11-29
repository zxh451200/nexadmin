import { useMemo, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { usePermission } from '@/framework/auth/usePermission'
import { DictTag } from '@/framework/components/DictTag'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { SimpleFilterBar } from '@/framework/components/SimpleFilterBar'
import { filterTree, matchText, useClientFilter } from '@/framework/components/table/use-client-filter'
import { TreeTable } from '@/framework/components/TreeTable'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import type { Column } from '@/framework/components/table/types'
import { Button } from '@/framework/ui/button'
import { DropdownMenuItem } from '@/framework/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import { PostSection } from '@/framework/modules/post/PostPage'
import { collectSubtreeIds, countDescendants, isTrimmed, useDeleteDept, useDeleteDepts, useMoveDept, useSortDepts, useDeptTree, type SysDept } from './api'
import { DeptFormDialog } from './DeptFormDialog'

export default function DeptPage() {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { has } = usePermission()
  const [params, setParams] = useSearchParams()
  // 只有 post:list 的角色也进得来（旧地址 /system/post 重定向到此）：此时不请求部门树，只落到岗位标签
  const canDept = has('dept:list')
  const wanted = params.get('tab') === 'post' ? 'post' : 'dept'
  const tab = wanted === 'dept' && !canDept ? 'post' : wanted
  const setTab = (v: string) => setParams(v === 'post' ? { tab: 'post' } : {}, { replace: true })
  const { data = [], isLoading, isError, refetch, isFetching } = useDeptTree(canDept)
  // 被数据范围裁剪的树只含部分同级，整体排序会得到 409，裁剪时不提供拖动（排序与移动都不给）
  const trimmed = useMemo(() => isTrimmed(data), [data])
  const del = useDeleteDept()
  const delBatch = useDeleteDepts()
  const sort = useSortDepts()
  const move = useMoveDept()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<SysDept | null>(null)
  const [parentId, setParentId] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])

  const filter = useClientFilter()
  const shown = useMemo(() => {
    if (!filter.active) return data
    const f = filter.applied
    return filterTree(data, (n) => matchText(f.keyword, n.name, n.leaderName, n.phone) && (!f.status.length || f.status.includes(n.status)))
  }, [data, filter.active, filter.applied])

  const openCreate = (pid: string | null) => {
    setEditing(null)
    setParentId(pid)
    setDialogOpen(true)
  }
  const openEdit = (row: SysDept) => {
    setEditing(row)
    setParentId(null)
    setDialogOpen(true)
  }

  const onDelete = async (row: SysDept) => {
    const count = countDescendants(row)
    const ok = await confirm({
      destructive: true,
      description:
        count > 0
          ? t('dept.confirm.deleteCascade', { name: row.name, count })
          : t('dept.confirm.delete', { name: row.name }),
    })
    if (!ok) return
    try {
      await del.mutateAsync(row.id)
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  // 批量删除：TreeTable 勾父带子，但筛选/数据范围裁剪时可见子树是折叠的，
  // 所以确认框的数字按完整树展开后的「真正会被删掉的行」来报，与后端级联同口径，不许骗人。
  const onDeleteBatch = async (ids: string[]) => {
    const doomed = collectSubtreeIds(data, ids)
    const ok = await confirm({
      destructive: true,
      description: t('dept.confirm.deleteBatchConfirm', { count: doomed.length }),
    })
    if (!ok) return
    try {
      await delBatch.mutateAsync(doomed)
      toast.success(t('common.operateSuccess'))
      setSelected([])
    } catch {
      // 具体理由（子树里还有在职用户 / 超出数据范围）由请求层 toast
    }
  }

  // 拖动会写排序 / 移动部门，没有 dept:update 就不摆手柄（后端按同一权限码拦）
  const canDrag = has('dept:update') && !filter.active && !trimmed
  const sortColumn: Column<SysDept> = { key: 'sort', title: t('dept.col.sort'), align: 'end', mobile: 'hidden', render: (r) => <span className="num">{r.sort}</span> }

  const columns: Column<SysDept>[] = [
    {
      key: 'name',
      title: t('dept.col.name'),
      mobile: 'title',
      render: (r) => (r.readonly ? <span className="text-muted-foreground" title={t('dept.readonlyHint')}>{r.name}</span> : r.name),
    },
    {
      key: 'leaderName',
      title: t('dept.col.leader'),
      mobile: 'sub',
      render: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <span className="hidden md:block">{r.leaderName}</span>
          <span className="block max-w-[14rem] truncate md:hidden" title={[r.leaderName, r.phone].filter(Boolean).join(' · ')}>
            {[r.leaderName, r.phone].filter(Boolean).join(' · ') || '—'}
          </span>
          <DictTag dict="sys_status" value={r.status} className="md:hidden" />
        </span>
      ),
    },
    { key: 'phone', title: t('dept.col.phone'), mobile: 'hidden' },
    { key: 'email', title: t('dept.col.email'), mobile: 'hidden' },
    // 拖拽可用时排序由拖动承担，再摆一列数字等于两套机制；只在拖拽被筛选禁用时露出来
    ...(canDrag ? [] : [sortColumn]),
    { key: 'status', title: t('dept.col.status'), mobile: 'hidden', render: (r) => <DictTag dict="sys_status" value={r.status} /> },
  ]

  return (
    <PageContainer>
      <PageHeader title={t('dept.menu')} description={t('dept.description')} />
      <Tabs value={tab} onValueChange={setTab}>
        {/* 岗位是三五条的查找表，和部门同属组织架构：并成一个页面，少一个一级菜单 */}
        <TabsList className="w-fit">
          {canDept ? <TabsTrigger value="dept">{t('dept.tabs.tree')}</TabsTrigger> : null}
          {has('post:list') ? <TabsTrigger value="post">{t('dept.tabs.post')}</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="dept" className="flex flex-col gap-3 md:gap-5">
      <SimpleFilterBar filter={filter} placeholder={t('dept.col.name')} />
      <TreeTable<SysDept>
        toolbar={
          <Can perm="dept:create">
            <Button type="button" onClick={() => openCreate(null)}>
              <Plus aria-hidden="true" />
              {t('dept.action.add')}
            </Button>
          </Can>
        }
        columns={columns}
        data={shown}
        mobileDense
        loading={isLoading}
        hasFilters={filter.active}
        isError={isError}
        onRetry={() => void refetch()}
        retrying={isFetching}
        reorderDisabledReason={has('dept:update') && filter.active ? t('common.reorderFilteredDisabled') : undefined}
        defaultExpandAll
        forceExpandAll={filter.active}
        emptyText={t('common.empty')}
        columnSettingsKey="dept"
        onReorder={canDrag ? (pid, ids) => sort.mutateAsync({ parentId: pid, ids }) : undefined}
        onMove={canDrag ? (id, parentId, afterId) => move.mutateAsync({ id, parentId, afterId }) : undefined}
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="dept:delete">
            <Button type="button" variant="destructive" size="sm" onClick={() => void onDeleteBatch(ids)}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        rowActions={(row) =>
          row.readonly ? null : (
            <>
              <Can perm="dept:create">
                <Button type="button" variant="ghost" size="icon" aria-label={t('dept.action.addChild')} onClick={() => openCreate(row.id)}>
                  <Plus className="size-4" aria-hidden="true" />
                </Button>
              </Can>
              <Can perm="dept:update">
                <Button type="button" variant="ghost" size="icon" aria-label={t('common.edit')} onClick={() => openEdit(row)}>
                  <Pencil className="size-4" aria-hidden="true" />
                </Button>
              </Can>
              <Can perm="dept:delete">
                <Button type="button" variant="ghost" size="icon" aria-label={t('common.delete')} onClick={() => onDelete(row)}>
                  <Trash2 className="size-4 text-destructive" aria-hidden="true" />
                </Button>
              </Can>
            </>
          )
        }
        mobileRowMenu={(row) => {
          if (row.readonly) return undefined
          const canAdd = has('dept:create')
          const canEdit = has('dept:update')
          const canDelete = has('dept:delete')
          if (!canAdd && !canEdit && !canDelete) return undefined
          return (
            <>
              {canAdd ? (
                <DropdownMenuItem className="min-h-11 md:min-h-9" onSelect={() => openCreate(row.id)}>
                  <Plus aria-hidden="true" />
                  {t('dept.action.addChild')}
                </DropdownMenuItem>
              ) : null}
              {canEdit ? (
                <DropdownMenuItem className="min-h-11 md:min-h-9" onSelect={() => openEdit(row)}>
                  <Pencil aria-hidden="true" />
                  {t('common.edit')}
                </DropdownMenuItem>
              ) : null}
              {canDelete ? (
                <DropdownMenuItem className="min-h-11 md:min-h-9 text-destructive focus:text-destructive" onSelect={() => void onDelete(row)}>
                  <Trash2 aria-hidden="true" />
                  {t('common.delete')}
                </DropdownMenuItem>
              ) : null}
            </>
          )
        }}
      />
      <DeptFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        defaultParentId={parentId}
        tree={data}
      />
        </TabsContent>
        <TabsContent value="post">
          <PostSection />
        </TabsContent>
      </Tabs>
    </PageContainer>
  )
}
