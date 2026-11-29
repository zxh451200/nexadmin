import { useState } from 'react'
import { BarChart3, Pencil, Plus, Send, Trash2, Undo2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { usePermission } from '@/framework/auth/usePermission'
import { AiFilterBox } from '@/framework/components/AiFilterBox'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { pageAfterDelete } from '@/framework/hooks/page-fallback'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { DictSelect } from '@/framework/components/DictSelect'
import { DictTag } from '@/framework/components/DictTag'
import { FilterBar } from '@/framework/components/FilterBar'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { RowActions } from '@/framework/components/RowActions'
import { useHeaderSort } from '@/framework/hooks/use-header-sort'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Progress } from '@/framework/ui/progress'
import {
  useDeleteNotices,
  useNoticeList,
  usePublishNotice,
  useRevokeNotice,
  type Notice,
  type NoticeQuery,
} from './api'
import { NoticeFormDialog } from './NoticeFormDialog'
import { ReadStatsDialog } from './ReadStatsDialog'

const PAGE_SIZE = 10

function fmt(iso: string | null | undefined, lang: string) {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : new Intl.DateTimeFormat(lang, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d)
}

/** 筛选草稿：枚举字段是多选数组，搜索时序列化成 CSV 传给接口 */
interface NoticeDraft {
  keyword?: string
  type?: string[]
  level?: string[]
  status?: string[]
}

const toNoticeQuery = (d: NoticeDraft): NoticeQuery => ({
  keyword: d.keyword,
  type: d.type?.length ? d.type.join(',') : undefined,
  level: d.level?.length ? d.level.join(',') : undefined,
  status: d.status?.length ? d.status.join(',') : undefined,
})

export default function NoticePage() {
  const { t, i18n } = useTranslation()
  const { has } = usePermission()
  const confirm = useConfirm()
  const [draft, setDraft] = useState<NoticeDraft>({})
  const [filters, setFilters] = useState<NoticeQuery>({})
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  // 表头排序：默认发布时间倒序（后端置顶列始终在前），改排序回第一页
  const { sort, desc, sortProp } = useHeaderSort('published_at', true, () => setPage(1))
  const [selected, setSelected] = useState<string[]>([])
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Notice | null>(null)
  const [statsFor, setStatsFor] = useState<Notice | null>(null)

  const { data, isLoading, isError, isFetching, refetch } = useNoticeList({ ...filters, page, pageSize, sort, desc })
  const publish = usePublishNotice()
  const revoke = useRevokeNotice()
  const remove = useDeleteNotices()

  const openForm = (n: Notice | null) => {
    setEditing(n)
    setFormOpen(true)
  }

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const onPublish = async (n: Notice) => {
    if (await confirm({ title: t('notice.publish'), description: t('notice.publishConfirm', { title: n.title }) })) {
      await run(() => publish.mutateAsync(n.id))
    }
  }
  const onRevoke = async (n: Notice) => {
    if (await confirm({ title: t('notice.revoke'), description: t('notice.revokeConfirm', { title: n.title }), destructive: true })) {
      await run(() => revoke.mutateAsync(n.id))
    }
  }
  const onDelete = async (ids: string[]) => {
    if (await confirm({ destructive: true, description: t('common.deleteConfirm') })) {
      await run(async () => {
        const rows = data?.list ?? []
        const removed = rows.filter((r) => ids.includes(r.id)).length
        await remove.mutateAsync(ids)
        setPage(pageAfterDelete(page, rows.length, removed))
        setSelected((s) => s.filter((x) => !ids.includes(x)))
      })
    }
  }

  const columns: Column<Notice>[] = [
    {
      key: 'title',
      title: t('notice.fields.title'),
      sortKey: 'title',
      mobile: 'title',
      render: (n) => (
        <div className="flex min-w-0 items-center gap-2">
          {n.pinned ? <Badge variant="outline">{t('notice.pinnedTag')}</Badge> : null}
          {n.platform ? <Badge variant="info">{t('notice.platformTag')}</Badge> : null}
          {/* 手机卡片没有独立的「类型」列位置：并进这一排徽章，别让它在标题下单独占一行 */}
          <span className="md:hidden">
            <DictTag dict="notice_type" value={n.type} />
          </span>
          <span className="min-w-0 max-w-[18rem] truncate font-medium text-foreground">{n.title}</span>
        </div>
      ),
    },
    { key: 'type', title: t('notice.fields.type'), sortKey: 'type', mobile: 'hidden', render: (n) => <DictTag dict="notice_type" value={n.type} /> },
    {
      key: 'level',
      title: t('notice.fields.level'),
      sortKey: 'level',
      mobile: 'sub',
      render: (n) => (
        <>
          <span className="me-1 text-muted-foreground md:hidden">{t('notice.fields.level')}</span>
          <DictTag dict="notice_level" value={n.level} />
        </>
      ),
    },
    {
      key: 'status',
      title: t('notice.fields.status'),
      sortKey: 'status',
      mobile: 'sub',
      render: (n) => (
        <>
          <span className="me-1 text-muted-foreground md:hidden">{t('notice.fields.status')}</span>
          <DictTag dict="notice_status" value={n.status} />
        </>
      ),
    },
    {
      key: 'scope',
      title: t('notice.fields.scope'),
      mobile: 'sub',
      render: (n) => (
        <>
          <span className="me-1 text-muted-foreground md:hidden">{t('notice.fields.scope')}</span>
          {t(`notice.scope.${n.scope}`)}
        </>
      ),
    },
    {
      key: 'readStats',
      title: t('notice.fields.readStats'),
      mobile: 'sub',
      render: (n) =>
        n.status === 'draft' || !n.totalCount ? (
          <span className="text-muted-foreground">-</span>
        ) : (
          <div className="flex min-w-32 items-center gap-2">
            <span className="shrink-0 text-muted-foreground md:hidden">{t('notice.fields.readStats')}</span>
            <Progress className="w-16 sm:w-20" value={Math.round((n.readCount / n.totalCount) * 100)} aria-label={t('notice.stats.readRate')} />
            <span className="num text-xs text-muted-foreground">
              {n.readCount}/{n.totalCount}
            </span>
          </div>
        ),
    },
    {
      key: 'publishedAt',
      title: t('notice.fields.publishedAt'),
      sortKey: 'published_at',
      mobile: 'hidden',
      render: (n) => {
        const v = n.publishedAt ?? n.publishAt
        return v ? <span className="num">{fmt(v, i18n.language)}</span> : <span className="text-muted-foreground">-</span>
      },
    },
  ]

  return (
    <PageContainer>
      <PageHeader title={t('notice.title')} description={t('notice.description')} />

      <AiFilterBox
        scope="notice"
        onApply={(f) => {
          // AI 筛选产出单值，多选字段统一收进数组
          const next: NoticeQuery = { keyword: f.keyword, type: f.type, level: f.level, status: f.status }
          setDraft({ keyword: f.keyword, type: f.type ? [f.type] : undefined, level: f.level ? [f.level] : undefined, status: f.status ? [f.status] : undefined })
          setFilters(next)
          setPage(1)
          setSelected([])
        }}
      />

      <FilterBar
        onSearch={() => {
          setFilters(toNoticeQuery(draft))
          setPage(1)
        }}
        onReset={() => {
          setDraft({})
          setFilters({})
          setPage(1)
        }}
      >
        <Input
          className="md:w-56"
          value={draft.keyword ?? ''}
          onChange={(e) => setDraft((d) => ({ ...d, keyword: e.target.value }))}
          placeholder={t('notice.searchPlaceholder')}
          aria-label={t('common.keyword')}
        />
        <DictSelect className="md:w-40" dict="notice_type" multiple placeholder={t('notice.fields.type')} value={draft.type ?? []} onChange={(v) => setDraft((d) => ({ ...d, type: v.length ? v : undefined }))} />
        <DictSelect className="md:w-40" dict="notice_level" multiple placeholder={t('notice.fields.level')} value={draft.level ?? []} onChange={(v) => setDraft((d) => ({ ...d, level: v.length ? v : undefined }))} />
        <DictSelect className="md:w-40" dict="notice_status" multiple placeholder={t('notice.fields.status')} value={draft.status ?? []} onChange={(v) => setDraft((d) => ({ ...d, status: v.length ? v : undefined }))} />
      </FilterBar>

      <DataTable
        toolbar={
          <Can perm="notice:create">
            <Button onClick={() => openForm(null)}>
              <Plus aria-hidden="true" />
              {t('notice.create')}
            </Button>
          </Can>
        }
        columns={columns}
        data={data?.list ?? []}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => refetch()}
        retrying={isFetching}
        hasFilters={hasActiveFilterValues({ ...filters })}
        sort={sortProp}
        columnSettingsKey="notice-list"
        mobileDense
        pagination={{
          page,
          pageSize,
          total: data?.total ?? 0,
          onChange: (p, s) => {
            setPage(p)
            setPageSize(s)
          },
        }}
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="notice:delete">
            <Button variant="destructive" size="sm" onClick={() => onDelete(ids)}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        emptyText={t('notice.empty')}
        rowActions={(n) => (
          <RowActions
            primaryKey="edit"
            actions={[
              {
                key: 'stats',
                label: t('notice.stats.action'),
                icon: <BarChart3 aria-hidden="true" />,
                disabled: n.status === 'draft',
                onSelect: () => setStatsFor(n),
              },
              ...(has('notice:update') ? [{
                key: 'edit',
                label: t('common.edit'),
                icon: <Pencil aria-hidden="true" />,
                onSelect: () => openForm(n),
              }] : []),
              ...(has('notice:publish') ? [{
                key: 'publish',
                label: n.status === 'published' ? t('notice.revoke') : t('notice.publish'),
                icon: n.status === 'published' ? <Undo2 aria-hidden="true" /> : <Send aria-hidden="true" />,
                onSelect: () => n.status === 'published' ? onRevoke(n) : onPublish(n),
              }] : []),
              ...(has('notice:delete') ? [{
                key: 'delete',
                label: t('common.delete'),
                icon: <Trash2 aria-hidden="true" />,
                destructive: true,
                onSelect: () => onDelete([n.id]),
              }] : []),
            ]}
          />
        )}
      />

      <NoticeFormDialog open={formOpen} onOpenChange={setFormOpen} editing={editing} />
      <ReadStatsDialog notice={statsFor} onOpenChange={(o) => !o && setStatsFor(null)} />
    </PageContainer>
  )
}
