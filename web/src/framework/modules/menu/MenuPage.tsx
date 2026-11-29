import { useMemo, useState } from 'react'
import { icons } from 'lucide-react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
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
import { collectSubtreeIds, countDescendants, useDeleteMenu, useDeleteMenus, useMenuTree, useMoveMenu, useSortMenus, type SysMenu } from './api'
import { MenuFormDialog } from './MenuFormDialog'

// 按钮是权限点，不是导航项：默认不混进菜单列表，类型筛选选「按钮」时才列出来维护
function withoutButtons(nodes: SysMenu[]): SysMenu[] {
  return nodes.filter((n) => n.type !== 'button').map((n) => (n.children?.length ? { ...n, children: withoutButtons(n.children) } : n))
}

export default function MenuPage() {
  const { t } = useTranslation()
  // 菜单是全局那一棵树（sys_menu 没有 tenant_id）：非平台调用方只能看，不能改；
  // 删除还会级联清掉别的租户角色上的菜单绑定，所以连拖拽排序一起收。
  const { has, isPlatform } = usePermission()
  const confirm = useConfirm()
  const { data = [], isLoading, isError, refetch, isFetching } = useMenuTree()
  const del = useDeleteMenu()
  const delBatch = useDeleteMenus()
  const sort = useSortMenus()
  const move = useMoveMenu()

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<SysMenu | null>(null)
  const [parentId, setParentId] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])

  const tr = (s: string) => t(s, { defaultValue: s })

  const filter = useClientFilter()
  const showingButtons = filter.applied.type.length === 1 && filter.applied.type[0] === 'button'
  const visible = useMemo(() => (showingButtons ? data : withoutButtons(data)), [data, showingButtons])
  const shown = useMemo(() => {
    if (!filter.active) return visible
    const f = filter.applied
    return filterTree(
      visible,
      (n) =>
        matchText(f.keyword, t(n.title, { defaultValue: n.title }), n.perm, n.path) && (!f.type.length || f.type.includes(n.type)) && (!f.status.length || f.status.includes(n.status)),
    )
  }, [visible, filter.active, filter.applied, t])

  const openCreate = (pid: string | null) => {
    setEditing(null)
    setParentId(pid)
    setDialogOpen(true)
  }
  const openEdit = (row: SysMenu) => {
    setEditing(row)
    setParentId(null)
    setDialogOpen(true)
  }

  const onDelete = async (row: SysMenu) => {
    const count = countDescendants(row)
    const name = tr(row.title)
    const ok = await confirm({
      destructive: true,
      description: count > 0 ? t('sysMenu.confirm.deleteCascade', { name, count }) : t('sysMenu.confirm.delete', { name }),
    })
    if (!ok) return
    try {
      await del.mutateAsync(row.id)
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  // 批量删除：TreeTable 勾父带子，但列表默认不显示按钮、筛选时还会剪掉分支，
  // 所以确认框的数字按完整树展开后的「真正会被删掉的行」来报（含未显示的按钮），与后端级联同口径。
  const onDeleteBatch = async (ids: string[]) => {
    const doomed = collectSubtreeIds(data, ids)
    const ok = await confirm({
      destructive: true,
      description: t('sysMenu.confirm.deleteBatchConfirm', { count: doomed.length }),
    })
    if (!ok) return
    try {
      await delBatch.mutateAsync(doomed)
      toast.success(t('common.operateSuccess'))
      setSelected([])
    } catch {
      // 具体理由（父节点不存在 / 按钮必须挂菜单等）由请求层 toast
    }
  }

  const canDrag = has('menu:update') && isPlatform && !filter.active
  const sortColumn: Column<SysMenu> = { key: 'sort', title: t('sysMenu.col.sort'), align: 'end', render: (r) => <span className="num">{r.sort}</span> }

  const columns: Column<SysMenu>[] = [
    {
      key: 'title',
      title: t('sysMenu.col.title'),
      mobile: 'title',
      render: (r) => {
        const Icon = r.icon ? (icons as Record<string, React.ComponentType<{ className?: string }>>)[r.icon] : undefined
        return (
          <span className="inline-flex items-center gap-2">
            {Icon ? <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
            <span className="truncate">{tr(r.title)}</span>
          </span>
        )
      },
    },
    {
      key: 'type',
      title: t('sysMenu.col.type'),
      mobile: 'sub',
      render: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <DictTag dict="menu_type" value={r.type} />
          <DictTag dict="sys_status" value={r.status} className="md:hidden" />
        </span>
      ),
    },
    {
      key: 'perm',
      title: t('sysMenu.col.perm'),
      mobile: 'sub',
      render: (r) => {
        const meta = [r.perm, r.path].filter(Boolean).join(' · ')
        return (
          <>
            <span className="hidden max-w-[14rem] truncate md:block" title={r.perm}>{r.perm}</span>
            <span className="block max-w-[14rem] truncate text-xs md:hidden" title={meta}>{meta || '—'}</span>
          </>
        )
      },
    },
    { key: 'path', title: t('sysMenu.col.path'), mobile: 'hidden', render: (r) => <span className="block max-w-[14rem] truncate" title={r.path}>{r.path}</span> },
    // 拖拽可用时排序由拖动承担，再摆一列数字等于两套机制；只在拖拽被筛选禁用时露出来
    ...(canDrag ? [] : [sortColumn]),
    { key: 'status', title: t('sysMenu.col.status'), mobile: 'hidden', render: (r) => <DictTag dict="sys_status" value={r.status} /> },
  ]

  return (
    <PageContainer>
      <PageHeader title={t('sysMenu.menu')} description={t('sysMenu.description')} />
        <PlatformNotice />
      <SimpleFilterBar filter={filter} placeholder={t('sysMenu.col.title')} typeDict="menu_type" typePlaceholder={t('sysMenu.col.type')} />
      <TreeTable<SysMenu>
        toolbar={
          <Can perm="menu:create">
            <Button type="button" disabled={!isPlatform} onClick={() => openCreate(null)}>
              <Plus aria-hidden="true" />
              {t('sysMenu.action.add')}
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
        reorderDisabledReason={has('menu:update') && isPlatform && filter.active ? t('common.reorderFilteredDisabled') : undefined}
        emptyText={t('common.empty')}
        columnSettingsKey="sysMenu"
        forceExpandAll={filter.active}
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="menu:delete">
            <Button type="button" variant="destructive" size="sm" disabled={!isPlatform} onClick={() => void onDeleteBatch(ids)}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        onReorder={canDrag ? (pid, ids) => sort.mutateAsync({ parentId: pid, ids }) : undefined}
        onMove={canDrag ? (id, parentId, afterId) => move.mutateAsync({ id, parentId, afterId }) : undefined}
        // 按钮是最末级，也不能脱离父菜单：拖到按钮行右侧或拖回顶级时当场拦下并说明原因，不等服务端报错
        blockNest={(active, target) => {
          if (target === null) return active.type === 'button' ? 'sysMenu.drag.buttonToRoot' : null
          return target.type === 'button' ? 'sysMenu.drag.underButton' : null
        }}
        rowActions={(row) => (
          <>
            {row.type !== 'button' && (
              <Can perm="menu:create">
                <Button type="button" variant="ghost" size="icon" aria-label={t('sysMenu.action.addChild')} disabled={!isPlatform} onClick={() => openCreate(row.id)}>
                  <Plus className="size-4" aria-hidden="true" />
                </Button>
              </Can>
            )}
            <Can perm="menu:update">
              <Button type="button" variant="ghost" size="icon" aria-label={t('common.edit')} disabled={!isPlatform} onClick={() => openEdit(row)}>
                <Pencil className="size-4" aria-hidden="true" />
              </Button>
            </Can>
            <Can perm="menu:delete">
              <Button type="button" variant="ghost" size="icon" aria-label={t('common.delete')} disabled={!isPlatform} onClick={() => onDelete(row)}>
                <Trash2 className="size-4 text-destructive" aria-hidden="true" />
              </Button>
            </Can>
          </>
        )}
        mobileRowMenu={(row) => {
          const canAdd = row.type !== 'button' && has('menu:create')
          const canEdit = has('menu:update')
          const canDelete = has('menu:delete')
          if (!canAdd && !canEdit && !canDelete) return undefined
          return (
            <>
              {canAdd ? (
                <DropdownMenuItem className="min-h-11 md:min-h-9" disabled={!isPlatform} onSelect={() => openCreate(row.id)}>
                  <Plus aria-hidden="true" />
                  {t('sysMenu.action.addChild')}
                </DropdownMenuItem>
              ) : null}
              {canEdit ? (
                <DropdownMenuItem className="min-h-11 md:min-h-9" disabled={!isPlatform} onSelect={() => openEdit(row)}>
                  <Pencil aria-hidden="true" />
                  {t('common.edit')}
                </DropdownMenuItem>
              ) : null}
              {canDelete ? (
                <DropdownMenuItem className="min-h-11 md:min-h-9 text-destructive focus:text-destructive" disabled={!isPlatform} onSelect={() => void onDelete(row)}>
                  <Trash2 aria-hidden="true" />
                  {t('common.delete')}
                </DropdownMenuItem>
              ) : null}
            </>
          )
        }}
      />
      <MenuFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        defaultParentId={parentId}
        tree={data}
      />
    </PageContainer>
  )
}
