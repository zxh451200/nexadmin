import { useMemo, useState } from 'react'
import { Copy, Download, ExternalLink, Eye, Pencil, Plus, Trash2, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { OptionPicker } from '@/framework/components/OptionPicker'
import { useAsyncJob } from '@/framework/hooks/use-async-job'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { useHeaderSort } from '@/framework/hooks/use-header-sort'
import { FilterBar } from '@/framework/components/FilterBar'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { Lightbox } from '@/framework/upload/Lightbox'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import TranslationStatus from './TranslationStatus'
import { fetchProductPreview, createProductExportJob, useCopyProduct, useDeleteProduct, useDeleteProducts, useI18nSchema, useLanguages, useProductCategories, useProducts, useSetProductStatus, toContentQuery, type ContentDraft, type ContentQuery, type ProductStatus, type SiteProduct } from './api'
import { ALL, buildCatTree, flattenCatTree } from './shared'
import { CategoryPicker } from './CategoryPicker'
import { ProductImportDialog } from './ProductImportDialog'
import { ProductFormDialog } from './ProductFormDialog'

function statusBadge(status: ProductStatus, t: (k: string) => string) {
  switch (status) {
    case 'online':
      return <Badge variant="success">{t('plugin_website.product.statusOnline')}</Badge>
    case 'offline':
      return <Badge variant="warning">{t('plugin_website.product.statusOffline')}</Badge>
    default:
      return <Badge variant="outline">{t('plugin_website.product.statusDraft')}</Badge>
  }
}

/** 价格区间的展示形态：未定价显示「询盘」，区间相同只显示一个数。 */
function priceText(r: SiteProduct): string {
  if (!r.priceMin) return ''
  const min = r.priceMin.toFixed(2)
  const max = r.priceMax > r.priceMin ? ` - ${r.priceMax.toFixed(2)}` : ''
  return `${min}${max} ${r.currency}${r.priceUnit ? ` / ${r.priceUnit}` : ''}`
}

export default function ProductPage() {
  const { t } = useTranslation()
  const confirm = useConfirm()
  // 预取字段 schema：点「新建/编辑」时直接命中缓存，不再先闪一个加载弹窗。
  useI18nSchema('product')
  const { data: languages = [] } = useLanguages()
  const { data: categories = [] } = useProductCategories()
  const flatCats = useMemo(() => flattenCatTree(buildCatTree(categories)), [categories])
  const [draft, setDraft] = useState<ContentDraft>({})
  const [filters, setFilters] = useState<ContentQuery>({})
  // 状态页签（全部/上架/下架/草稿）与关键词筛选分开：页签是快筛，FilterBar 管关键词与类目。
  const [statusTab, setStatusTab] = useState<string>(ALL)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  // 表头排序：与筛选分开存；默认「最近更新在前」（与后端回退一致）
  const { sort, desc, sortProp } = useHeaderSort('updated_at', true, () => setPage(1))
  const [selected, setSelected] = useState<string[]>([])
  const effectiveStatus = statusTab === ALL ? filters.status : statusTab
  const { data, isLoading, isError, refetch, isFetching } = useProducts({ ...filters, status: effectiveStatus, page, pageSize, sort, desc })
  const extraLocales = languages.filter((l) => !l.default)
  const remove = useDeleteProduct()
  const removeBatch = useDeleteProducts()
  const setStatus = useSetProductStatus()
  const copy = useCopyProduct()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SiteProduct | null>(null)
  const [focus, setFocus] = useState<{ code: string; nonce: number } | null>(null)
  // 列表缩略图点开看大图：记整行，弹窗同时用 coverUrl 和标题。
  const [preview, setPreview] = useState<SiteProduct | null>(null)

  const openAt = (row: SiteProduct | null, code?: string) => {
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
          ? t('plugin_website.product.deleteConfirm', { name })
          : t('plugin_website.product.deleteBatchConfirm', { count: ids.length }),
      })
    ) {
      try {
        if (ids.length === 1) await remove.mutateAsync(ids[0])
        else await removeBatch.mutateAsync(ids)
        setSelected((s) => s.filter((id) => !ids.includes(id)))
        toast.success(t('common.operateSuccess'))
      } catch {
        // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
      }
    }
  }

  // 批量上架/下线后要清选择：列表一刷新，选中的行可能已经不在了。
  const applyStatus = async (ids: string[], status: 'online' | 'offline') => {
    try {
      await setStatus.mutateAsync({ ids, status })
      setSelected([])
      toast.success(t('common.operateSuccess'))
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  const onPreview = async (row: SiteProduct) => {
    try {
      const url = await fetchProductPreview(row.id)
      window.open(url, '_blank', 'noopener')
    } catch (err) {
      // fetchProductPreview 是 silent 请求，不走全局拦截器：这里不弹的话点预览就是毫无反应
      const msg = err instanceof Error ? err.message : ''
      toast.error(msg || t('common.operateFailed'))
    }
  }

  const onCopy = async (row: SiteProduct) => {
    try {
      const fresh = await copy.mutateAsync(row.id)
      toast.success(t('plugin_website.product.copied', { slug: fresh.slug }))
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    }
  }

  const [exporting, setExporting] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const { start: startExportJob } = useAsyncJob()
  // 导出沿用当前筛选（不是当前页）；勾选了行就只导勾选的（ids 传后端，筛选条件忽略）。
  // 统一走异步任务：提交后由 useAsyncJob 提示「已提交到导出中心」，进度与下载都在导出中心看。
  const onExport = async () => {
    setExporting(true)
    try {
      const query = selected.length
        ? { ids: selected }
        : { keyword: filters.keyword, status: effectiveStatus, categoryIds: filters.categoryIds }
      await startExportJob(() => createProductExportJob(query))
    } catch {
      // 服务端原因由 http 拦截器统一弹出，这里再补一条「操作失败」就是同一件事说两遍
    } finally {
      setExporting(false)
    }
  }

  const columns: Column<SiteProduct>[] = [
    {
      key: 'title',
      title: t('plugin_website.product.titleColumn'),
      sortKey: 'title',
      mobile: 'title',
      render: (r) => (
        <span className="flex min-w-0 items-center gap-2">
          {r.coverUrl ? (
            <button
              type="button"
              className="flex-none rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => setPreview(r)}
              aria-label={t('common.preview')}
              title={t('common.preview')}
            >
              <img src={r.coverUrl} alt="" className="h-10 w-10 rounded-md border border-border object-cover" />
            </button>
          ) : (
            <span className="flex h-10 w-10 flex-none items-center justify-center rounded-md border border-border text-sm text-muted-foreground">
              {r.title.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className="min-w-0">
            {/* 点名称直接进编辑：列表页最高频的动作，不用再去行尾找铅笔。 */}
            <button
              type="button"
              className="block w-full max-w-full truncate text-start font-medium text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => openAt(r)}
              title={t('common.edit')}
            >
              {r.title}
            </button>
          </span>
        </span>
      ),
    },
    {
      key: 'slug',
      title: t('plugin_website.fields.slug'),
      mobile: 'sub',
      render: (r) => (
        <span className="block max-w-48 truncate font-mono text-xs" title={`/products/${r.slug}`}>
          /products/{r.slug}
        </span>
      ),
    },
    {
      key: 'categories',
      title: t('plugin_website.product.categoryColumn'),
      render: (r) => {
        const list = r.categories ?? []
        if (!list.length) return <span className="text-muted-foreground">—</span>
        // 类目多时只露前两枚、其余收进「+N」：列表行高不随类目数乱涨，全量名单悬停可看
        const shown = list.slice(0, 2)
        const rest = list.length - shown.length
        return (
          <div
            className="flex max-w-56 flex-wrap gap-1"
            title={list.map((c) => c.title).join(t('common.listSeparator'))}
          >
            {shown.map((c) => (
              <Badge key={c.id} variant="outline">{c.title}</Badge>
            ))}
            {rest > 0 ? <Badge variant="secondary">+{rest}</Badge> : null}
          </div>
        )
      },
    },
    {
      key: 'price',
      title: t('plugin_website.product.priceColumn'),
      align: 'end',
      sortKey: 'price',
      mobile: 'hidden',
      render: (r) => {
        const text = priceText(r)
        return text ? <span className="num text-foreground">{text}</span> : <span className="text-xs text-muted-foreground">{t('plugin_website.product.noPrice')}</span>
      },
    },
    {
      key: 'i18n',
      title: t('plugin_website.i18n.status'),
      mobile: 'hidden',
      render: (r) => (
        <TranslationStatus
          value={r.i18nJson}
          fields={['title', 'keywords', 'summary', 'seoTitle', 'seoDesc', 'content']}
          onFocus={(code) => openAt(r, code)}
        />
      ),
    },
    {
      key: 'status',
      title: t('plugin_website.product.statusColumn'),
      // 状态只有上架/下架/草稿几个固定值，排序没意义；而且排序按钮的箭头会把窄列的表头挤成「状」
      render: (r) => statusBadge(r.status, t),
    },
  ]

  const tabs: { value: string; label: string }[] = [
    { value: ALL, label: t('plugin_website.product.tabAll') },
    { value: 'online', label: t('plugin_website.product.statusOnline') },
    { value: 'offline', label: t('plugin_website.product.statusOffline') },
    { value: 'draft', label: t('plugin_website.product.statusDraft') },
  ]

  return (
    // 满高布局（模板 products 页）：整页撑满主区，表格内部滚动、分页钉底
    <PageContainer className="h-full min-h-0">
      <PageHeader
        title={t('plugin_website.product.title')}
        description={t('plugin_website.product.desc')}
      />
      <FilterBar
        onSearch={() => { setFilters(toContentQuery(draft)); setPage(1); setSelected([]) }}
        onReset={() => { setDraft({}); setFilters({}); setStatusTab(ALL); setPage(1); setSelected([]) }}
      >
        <Input
          className="md:w-56"
          value={draft.keyword ?? ''}
          onChange={(e) => setDraft((d) => ({ ...d, keyword: e.target.value }))}
          placeholder={t('plugin_website.searchPlaceholder')}
          aria-label={t('common.keyword')}
        />
        {categories.length ? (
          <CategoryPicker
            value={draft.categoryIds ?? []}
            onChange={(ids) => setDraft((d) => ({ ...d, categoryIds: ids.length ? ids : undefined }))}
            categories={flatCats}
            className="md:w-44"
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
      <Tabs value={statusTab} onValueChange={(v) => { setStatusTab(v); setPage(1); setSelected([]) }}>
        <TabsList>
          {tabs.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>{tab.label}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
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
        hasFilters={hasActiveFilterValues({ ...filters, status: effectiveStatus })}
        sort={sortProp}
        columnSettingsKey="plugin-website-products"
        pagination={{
          page,
          pageSize,
          total: data?.total ?? 0,
          onChange: (p, s) => { setPage(p); setPageSize(s) },
        }}
        emptyText={t('plugin_website.empty')}
        toolbar={
          <Can perm="website:product">
            {/* 新建落在默认（源）语言：开在英文页签会把 slug/价格/图片等共用字段全部置灰，
                第一眼就是一张点不动的表单；英文母本由上架时的必填校验兜底（会自动跳到英文页签）。 */}
            <Button onClick={() => openAt(null)}>
              <Plus aria-hidden="true" />
              {t('plugin_website.product.create')}
            </Button>
            <Button variant="outline" onClick={() => void onExport()} disabled={exporting}>
              <Download aria-hidden="true" />
              {t('common.export')}
            </Button>
            {/* 导入在页内弹窗完成（模板下载/上传/失败清单）；台账与更多来源在导入中心。 */}
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload aria-hidden="true" />
              {t('plugin_website.product.importEntry')}
            </Button>
          </Can>
        }
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="website:product">
            <Button variant="outline" size="sm" onClick={() => void applyStatus(ids, 'online')}>
              {t('plugin_website.product.onlineBatch')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void applyStatus(ids, 'offline')}>
              {t('plugin_website.product.offlineBatch')}
            </Button>
            <Button variant="destructive" size="sm" onClick={() => void onDelete(ids)}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        rowActions={(row) => (
          <Can perm="website:product">
            {row.status === 'online' ? (
              <Button asChild variant="ghost" size="icon" aria-label={t('plugin_website.viewSite')}>
                <a href={`/products/${row.slug}`} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden="true" />
                </a>
              </Button>
            ) : null}
            <Button variant="ghost" size="icon" aria-label={t('plugin_website.post.preview')} onClick={() => void onPreview(row)}>
              <Eye aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" className="size-10 md:size-8" aria-label={t('plugin_website.product.copy')} onClick={() => void onCopy(row)}>
              <Copy aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" aria-label={t('common.edit')} onClick={() => openAt(row)}>
              <Pencil aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" className="text-destructive" aria-label={t('common.delete')} onClick={() => void onDelete([row.id])}>
              <Trash2 aria-hidden="true" />
            </Button>
          </Can>
        )}
      />
      {formOpen && (
        <ProductFormDialog
          key={`${editing?.id ?? 'new'}-${focus?.code ?? ''}-${focus?.nonce ?? 0}`}
          onOpenChange={setFormOpen}
          editing={editing}
          initialLocale={focus?.code}
        />
      )}
      {importOpen && <ProductImportDialog onOpenChange={setImportOpen} />}
      <Lightbox
        open={!!preview}
        onOpenChange={(o) => !o && setPreview(null)}
        slides={preview ? [{ src: preview.coverUrl, alt: preview.title }] : []}
      />
    </PageContainer>
  )
}
