import { useState } from 'react'
import { Copy, Download, ExternalLink, Eye, History, Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { usePermission } from '@/framework/auth/usePermission'
import { useAsyncJob } from '@/framework/hooks/use-async-job'
import { OptionPicker } from '@/framework/components/OptionPicker'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { useHeaderSort } from '@/framework/hooks/use-header-sort'
import { FilterBar } from '@/framework/components/FilterBar'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { RowActions } from '@/framework/components/RowActions'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import TranslationStatus from './TranslationStatus'
import { createPostExportJob, fetchPostPreview, useCategories, useCopyPost, useDeletePost, useDeletePosts, useI18nSchema, useLanguages, usePosts, useSetPostStatus, toContentQuery, type ContentDraft, type ContentQuery, type SitePost } from './api'
import { PostFormDialog } from './PostFormDialog'
import { TaxonomyManager } from './TaxonomyManager'
import { PostVersionsDialog } from './PostVersionsDialog'

/** 定时发布：整篇已置发布、但发布时间还在未来——到点前官网不展示，列表里要标出来。 */
function isScheduled(r: SitePost): boolean {
  return r.published && !!r.publishedAt && new Date(r.publishedAt).getTime() > Date.now()
}

function statusBadge(r: SitePost, t: (k: string) => string) {
  if (isScheduled(r)) return <Badge variant="info">{t('plugin_website.post.scheduled')}</Badge>
  return r.published
    ? <Badge variant="success">{t('plugin_website.publishedOn')}</Badge>
    : <Badge variant="outline">{t('plugin_website.publishedOff')}</Badge>
}

export default function PostPage() {
  const { t } = useTranslation()
  const { has } = usePermission()
  const confirm = useConfirm()
  const { start: startExportJob } = useAsyncJob()
  // 预取字段 schema：点「新建/编辑」时直接命中缓存，不再先闪一个加载弹窗。
  useI18nSchema('post')
  const { data: languages = [] } = useLanguages()
  const { data: categories = [] } = useCategories()
  const [draft, setDraft] = useState<ContentDraft>({})
  const [filters, setFilters] = useState<ContentQuery>({})
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  // 表头排序：与筛选分开存；默认「最近更新在前」（与后端回退一致）
  const { sort, desc, sortProp } = useHeaderSort('updated_at', true, () => setPage(1))
  const [selected, setSelected] = useState<string[]>([])
  const { data, isLoading, isError, refetch, isFetching } = usePosts({ ...filters, page, pageSize, sort, desc })
  const extraLocales = languages.filter((l) => !l.default)
  const remove = useDeletePost()
  const removeBatch = useDeletePosts()
  const setStatus = useSetPostStatus()
  const copy = useCopyPost()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SitePost | null>(null)
  const [catOpen, setCatOpen] = useState(false)
  // 版本历史弹窗挂在被点的那一行上；null = 关闭。
  const [versionsOf, setVersionsOf] = useState<SitePost | null>(null)
  const [exporting, setExporting] = useState(false)
  // 点译文徽标直接定位到那门语言；nonce 让「重复点同一个语言」也能重新触发定位。
  const [focus, setFocus] = useState<{ code: string; nonce: number } | null>(null)

  const openAt = (row: SitePost | null, code?: string) => {
    setEditing(row)
    setFocus(code ? { code, nonce: Date.now() } : null)
    setFormOpen(true)
  }

  // 按 id 删：勾选可以跨页，用当前页的行反查只会删掉本页那几条。
  const onDelete = async (ids: string[]) => {
    const name = ids.length === 1 ? (data?.list.find((r) => r.id === ids[0])?.title ?? '') : ''
    if (
      await confirm({
        destructive: true,
        description: name
          ? t('plugin_website.post.deleteConfirm', { name })
          : t('plugin_website.post.deleteBatchConfirm', { count: ids.length }),
      })
    ) {
      try {
        if (ids.length === 1) await remove.mutateAsync(ids[0])
        else await removeBatch.mutateAsync(ids)
        setSelected((s) => s.filter((id) => !ids.includes(id)))
        toast.success(t('common.operateSuccess'))
      } catch {
        // 同上：拦截器已经把服务端原因说过了
      }
    }
  }

  // 批量发布/下线后要清选择：列表一刷新，选中的行可能已经不在了。
  const applyStatus = async (ids: string[], status: 'published' | 'draft') => {
    try {
      await setStatus.mutateAsync({ ids, status })
      setSelected([])
      toast.success(t('common.operateSuccess'))
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  const onPreview = async (row: SitePost) => {
    try {
      const url = await fetchPostPreview(row.id)
      window.open(url, '_blank', 'noopener')
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  const onCopy = async (row: SitePost) => {
    try {
      const fresh = await copy.mutateAsync(row.id)
      toast.success(t('plugin_website.post.copied', { slug: fresh.slug }))
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  // 导出沿用当前筛选（不是当前页）：统一走异步任务，提交后由 useAsyncJob
  // 提示「已提交到导出中心」，进度与下载都在导出中心看。
  const onExport = async () => {
    setExporting(true)
    try {
      await startExportJob(() =>
        createPostExportJob({ keyword: filters.keyword, status: filters.status, categoryIds: filters.categoryIds }),
      )
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    } finally {
      setExporting(false)
    }
  }

  const columns: Column<SitePost>[] = [
    {
      key: 'title',
      title: t('plugin_website.fields.postTitle'),
      sortKey: 'title',
      mobile: 'title',
      render: (r) => (
        <span className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
          {r.pinned ? <Badge variant="info">{t('plugin_website.post.pinnedTag')}</Badge> : null}
          <span className="min-w-0 max-w-[18rem] truncate" title={r.title}>
            {r.title}
          </span>
        </span>
      ),
    },
    {
      key: 'slug',
      title: t('plugin_website.fields.slug'),
      mobile: 'sub',
      render: (r) => (
        <span className="block max-w-48 truncate font-mono text-xs" title={`/news/${r.slug}`}>
          /news/{r.slug}
        </span>
      ),
    },
    {
      key: 'categories',
      title: t('plugin_website.post.categoryColumn'),
      // 分类多时只露前两枚、其余收进「+N」：行高不随分类数乱涨，全量名单悬停可看
      render: (r) => {
        const list = r.categories ?? []
        if (!list.length) return <span className="text-muted-foreground">—</span>
        return (
          <div className="flex max-w-56 flex-wrap gap-1" title={list.map((c) => c.title).join(t('common.listSeparator'))}>
            {list.slice(0, 2).map((c) => (
              <Badge key={c.id} variant="outline">{c.title}</Badge>
            ))}
            {list.length > 2 ? <Badge variant="secondary">+{list.length - 2}</Badge> : null}
          </div>
        )
      },
    },
    {
      key: 'tags',
      title: t('plugin_website.post.tags'),
      // 标签自由生长（上限 20 个），手机卡片里两列徽标会把主标题挤没，只在桌面给出
      mobile: 'hidden',
      render: (r) => {
        const list = r.tags ?? []
        if (!list.length) return <span className="text-muted-foreground">—</span>
        return (
          <div className="flex max-w-56 flex-wrap gap-1" title={list.map((x) => `#${x.name}`).join(t('common.listSeparator'))}>
            {list.slice(0, 2).map((x) => (
              <Badge key={x.id} variant="outline">{x.name}</Badge>
            ))}
            {list.length > 2 ? <Badge variant="secondary">+{list.length - 2}</Badge> : null}
          </div>
        )
      },
    },
    {
      key: 'i18n',
      title: t('plugin_website.i18n.status'),
      render: (r) => <TranslationStatus value={r.i18nJson} fields={['title', 'summary', 'seoTitle', 'seoDesc', 'content']} onFocus={(code) => openAt(r, code)} />,
    },
    {
      key: 'views',
      title: t('plugin_website.fields.views'),
      align: 'end',
      width: 96,
      sortKey: 'views',
      render: (r) => <span className="num text-muted-foreground">{r.views}</span>,
    },
    {
      key: 'published',
      title: t('plugin_website.fields.published'),
      render: (r) => (
        <div className="flex flex-col items-start gap-1">
          {statusBadge(r, t)}
          {isScheduled(r) ? <span className="text-xs text-muted-foreground">{t('plugin_website.post.scheduledHint')}</span> : null}
        </div>
      ),
    },
  ]

  return (
    // 满高布局（模板 products 页）：整页撑满主区，表格内部滚动、分页钉底
    <PageContainer className="h-full min-h-0">
      <PageHeader title={t('plugin_website.post.title')} description={t('plugin_website.post.desc')} />
      <FilterBar
        onSearch={() => { setFilters(toContentQuery(draft)); setPage(1); setSelected([]) }}
        onReset={() => { setDraft({}); setFilters({}); setPage(1); setSelected([]) }}
      >
        <Input
          className="md:w-56"
          value={draft.keyword ?? ''}
          onChange={(e) => setDraft((d) => ({ ...d, keyword: e.target.value }))}
          placeholder={t('plugin_website.searchPlaceholder')}
          aria-label={t('common.keyword')}
        />
        <OptionPicker
          title={t('plugin_website.fields.published')}
          value={draft.status ?? []}
          onChange={(v) => setDraft((d) => ({ ...d, status: v.length ? v : undefined }))}
          options={[
            { value: 'published', label: t('plugin_website.publishedOn') },
            { value: 'scheduled', label: t('plugin_website.post.scheduled') },
            { value: 'draft', label: t('plugin_website.publishedOff') },
          ]}
          className="md:w-44"
          placeholder={t('plugin_website.fields.published')}
        />
        {categories.length ? (
          <OptionPicker
            title={t('plugin_website.post.categoryFilter')}
            value={draft.categoryIds ?? []}
            onChange={(v) => setDraft((d) => ({ ...d, categoryIds: v.length ? v : undefined }))}
            options={categories.map((c) => ({ value: c.id, label: c.title }))}
            className="md:w-44"
            placeholder={t('plugin_website.post.categoryFilter')}
            searchable
          />
        ) : null}
        {extraLocales.length ? (
          <OptionPicker
            title={t('plugin_website.i18n.filterLabel')}
            value={draft.missing ?? []}
            onChange={(v) => setDraft((d) => ({ ...d, missing: v.length ? v : undefined }))}
            options={extraLocales.map((l) => ({
              value: l.code,
              // 触发器标题「缺译」已说明语义，选项只留语言名——「English：无译文」是状态短语，当选项标签读着别扭
              label: l.label,
            }))}
            className="md:w-52"
            placeholder={t('plugin_website.i18n.filterLabel')}
          />
        ) : null}
      </FilterBar>
      <DataTable
        fill
        className="min-h-0 flex-1"
        columns={columns}
        data={data?.list ?? []}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => void refetch()}
        retrying={isFetching}
        hasFilters={hasActiveFilterValues(filters)}
        sort={sortProp}
        columnSettingsKey="plugin-website-posts"
        pagination={{
          page,
          pageSize,
          total: data?.total ?? 0,
          onChange: (p, s) => { setPage(p); setPageSize(s) },
        }}
        emptyText={t('plugin_website.empty')}
        toolbar={
          <Can perm="website:post">
            <Button onClick={() => openAt(null)}>
              <Plus aria-hidden="true" />
              {t('plugin_website.post.create')}
            </Button>
            <Button variant="outline" onClick={() => setCatOpen(true)}>{t('plugin_website.post.manageCategories')}</Button>
            <Button variant="outline" onClick={() => void onExport()} disabled={exporting}>
              <Download aria-hidden="true" />
              {t('common.export')}
            </Button>
          </Can>
        }
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="website:post">
            <Button variant="outline" size="sm" onClick={() => void applyStatus(ids, 'published')}>
              {t('plugin_website.post.publishBatch')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void applyStatus(ids, 'draft')}>
              {t('plugin_website.post.offlineBatch')}
            </Button>
            <Button variant="destructive" size="sm" onClick={() => void onDelete(ids)}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        rowActions={(row) => has('website:post') ? (
          <RowActions
            primaryKey="edit"
            actions={[
              ...(row.published && !isScheduled(row) ? [{
                key: 'view-site',
                label: t('plugin_website.viewSite'),
                icon: <ExternalLink aria-hidden="true" />,
                href: `/news/${row.slug}`,
                external: true,
              }] : []),
              {
                key: 'preview',
                label: t('plugin_website.post.preview'),
                icon: <Eye aria-hidden="true" />,
                onSelect: () => void onPreview(row),
              },
              {
                key: 'copy',
                label: t('plugin_website.post.copy'),
                icon: <Copy aria-hidden="true" />,
                onSelect: () => void onCopy(row),
              },
              {
                key: 'edit',
                label: t('common.edit'),
                icon: <Pencil aria-hidden="true" />,
                onSelect: () => openAt(row),
              },
              {
                key: 'versions',
                label: t('plugin_website.post.versions'),
                icon: <History aria-hidden="true" />,
                onSelect: () => setVersionsOf(row),
              },
              {
                key: 'delete',
                label: t('common.delete'),
                icon: <Trash2 aria-hidden="true" />,
                destructive: true,
                onSelect: () => void onDelete([row.id]),
              },
            ]}
          />
        ) : null}
      />
      {formOpen && (
        <PostFormDialog
          key={`${editing?.id ?? 'new'}-${focus?.code ?? ''}-${focus?.nonce ?? 0}`}
          onOpenChange={setFormOpen}
          editing={editing}
          initialLocale={focus?.code}
          onManageCategories={() => setCatOpen(true)}
        />
      )}
      {catOpen && <TaxonomyManager onOpenChange={setCatOpen} />}
      {/* 条件挂载：每次打开都是新状态，上一篇的正文预览不会串到下一篇 */}
      {versionsOf && <PostVersionsDialog post={versionsOf} onClose={() => setVersionsOf(null)} />}
    </PageContainer>
  )
}
