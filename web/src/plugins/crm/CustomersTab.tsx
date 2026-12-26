import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarClock, ChevronDown, Combine, CopyPlus, Download, Hand, Pencil, Plus, Settings2, SlidersHorizontal, Tag as TagIcon, Trash2, Upload, UserMinus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/framework/auth/useAuth'
import { Can } from '@/framework/auth/Can'
import { usePermission } from '@/framework/auth/usePermission'
import { useCountryNames } from '@/framework/components/CountrySelect'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { DatePicker } from '@/framework/components/DatePicker'
import { DetailAction } from '@/framework/components/DetailAction'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { FilterBar } from '@/framework/components/FilterBar'
import { useIsMobile } from '@/framework/hooks/use-mobile'
import { usePageActive } from '@/framework/hooks/use-page-active'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/framework/ui/dropdown-menu'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { OptionPicker } from '@/framework/components/OptionPicker'
import { fetchCustomer, fetchCustomersForExport, useBatchAddCustomerTags, useBatchUpdateCustomers, useClaimCustomer, useCustomerPool, useCustomerTags, useCustomers, useDeleteCustomer, useDeleteCustomers, useReleaseCustomer, useCustomerFields, type CrmCustomer, type CrmField, type CustomerQuery, type CustomerDraft, toCustomerQuery } from './api'
import { CustomerImportDialog } from './CustomerImportDialog'
import { formatTime } from './format'
import { downloadCsv } from '@/framework/components/export/csv'
import { ALL, MINE, POOL, SOURCES, STATUSES, LEVELS, SORT_KEYS, TYPES } from './shared'
import { TypeBadge } from './TypeBadge'
import { CustomerFormDialog } from './CustomerFormDialog'
import { MergeDialog } from './MergeDialog'
import { CustomerDetailDialog } from './CustomerDetailDialog'
import { DuplicatesDialog } from './DuplicatesDialog'
import { TodosDialog } from './TodosDialog'
import { CustomerTagDialog, BatchTagDialog } from './CustomerTags'
import { FieldsDialog } from './FieldsDialog'

export function CustomersTab() {
  const { t, i18n } = useTranslation()
  const nameOf = useCountryNames()
  const confirm = useConfirm()
  const isMobile = useIsMobile()
  // 页签 keep-alive 下本页可能处于隐藏态：隐藏时不写 URL（见下方同步 effect 的注释）
  const pageActive = usePageActive()
  // 字段定义是平台级表：写入口按平台调用方收口（与分组/规则/SLA 同一判据）。
  const { isPlatform } = usePermission()
  const [params, setParams] = useSearchParams()
  // URL 是筛选/排序/页码的真源初值：深链与刷新都从 ?keyword=…&mine=1&page=2 恢复同一份视图。
  // 之后状态变化写回 URL（replace，不压历史栈）。
  // 兼容旧链接：?sortKey=<字段>&sort=asc 是表头排序之前的旧参数形态，照旧解析。
  const initial = useMemo(() => {
    const d: CustomerDraft = {}
    for (const key of ['keyword', 'createdFrom', 'createdTo'] as const) {
      const v = params.get(key)
      if (v) d[key] = v
    }
    for (const key of ['type', 'status', 'source', 'level', 'tag'] as const) {
      const v = params.get(key)
      if (v) d[key] = v.split(',').filter(Boolean)
    }
    const newSort = params.get('sort')
    const legacyKey = params.get('sortKey')
    const sort = newSort && (SORT_KEYS as readonly string[]).includes(newSort) ? newSort : legacyKey || ''
    const desc = legacyKey ? params.get('sort') !== 'asc' : params.get('desc') !== 'false'
    const owner = params.get('pool') === '1' ? POOL : params.get('mine') === '1' ? MINE : ALL
    return { d, owner, page: Math.max(1, Number(params.get('page')) || 1), sort, desc }
    // 只在挂载时读一次：之后 URL 跟着状态走，不再反向驱动状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [draft, setDraft] = useState<CustomerDraft>(initial.d)
  const [filters, setFilters] = useState<CustomerQuery>(toCustomerQuery(initial.d))
  // 归属筛选：全部 / 只看我的 / 公海。公海走独立接口（不做数据范围），不与 mine 叠加。
  const [ownerFilter, setOwnerFilter] = useState<string>(initial.owner)
  // 低频筛选（来源/等级/标签/建档时间/排序）收在「更多筛选」里：首屏只留四个主条件，
  // 否则 9 个控件会在 1240px 宽度里折成三行，把动作按钮和表格挤成一片。
  const [moreOpen, setMoreOpen] = useState(false)
  const [page, setPage] = useState(initial.page)
  const [pageSize, setPageSize] = useState(10)
  // 表头排序：与筛选分开存（改排序不重置筛选条件）；空 = 默认 id DESC（新建在前）
  const [sort, setSort] = useState(initial.sort)
  const [desc, setDesc] = useState(initial.desc)
  const [formOpen, setFormOpen] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editing, setEditing] = useState<CrmCustomer | null>(null)
  const [detail, setDetail] = useState<CrmCustomer | null>(null)
  // 多选状态叫 picked：detail 已经是「当前详情面板选中的行」，别再占一个 selected。
  const [picked, setPicked] = useState<string[]>([])
  // 打标签：单客户整份替换（tagTarget）与批量追加（batchTags， picked 里全选 id）共用一套输入形态。
  const [tagTarget, setTagTarget] = useState<CrmCustomer | null>(null)
  const [batchTagOpen, setBatchTagOpen] = useState(false)
  const [fieldsOpen, setFieldsOpen] = useState(false)
  const me = useAuth((s) => s.user?.username ?? '')
  const batchUpdate = useBatchUpdateCustomers()
  const batchAddTags = useBatchAddCustomerTags()
  const queryClient = useQueryClient()
  // 待跟进清单「查看客户」：先拉完整资料再开详情面板（清单行只有 id 和名字）。
  const onOpenTodoCustomer = async (id: string) => {
    try {
      const cu = await queryClient.fetchQuery({
        queryKey: ['plugin_crm', 'customer', id],
        queryFn: () => fetchCustomer(id),
      })
      setDetail(cu)
      setTodosOpen(false)
    } catch {
      // 错误提示由请求层统一 toast，这里只负责不往下走
    }
  }

  const owned = useCustomers({
    ...filters,
    mine: ownerFilter === MINE,
    page,
    pageSize,
    sort: sort || undefined,
    desc,
  })
  // 公海列表的筛选口径与客户列表一致（后端 ListPool 复用 applyCustomerFilter + orderOf）：
  // 这里少传一个条件，用户就会看到「更多筛选」角标亮着、结果却按未筛选返回。
  const poolQuery = useCustomerPool({
    ...filters,
    page,
    pageSize,
    sort: sort || undefined,
    desc,
  })
  const inPool = ownerFilter === POOL
  // 「更多筛选」上的数字：收起时也能看出低频条件里还有生效项，避免以为筛选被重置了。
  const moreActive = [draft.source, draft.level, draft.tag, draft.createdFrom, draft.createdTo].filter((v) => (Array.isArray(v) ? v.length : v)).length
  const activeQuery = inPool ? poolQuery : owned
  const data = activeQuery.data
  const isLoading = activeQuery.isLoading
  const remove = useDeleteCustomer()
  const removeBatch = useDeleteCustomers()
  const claim = useClaimCustomer()
  const release = useReleaseCustomer()
  const [exporting, setExporting] = useState(false)
  const { data: tagOptions } = useCustomerTags()
  // 导出要带自定义字段：表头用字段定义里的 label，值按 code 从客户身上取。
  const { data: customFields = [] } = useCustomerFields()
  const [duplicatesOpen, setDuplicatesOpen] = useState(false)
  // 待跟进弹窗：站内信的深链是 /crm/customers?todo=1，落地即弹（之后 URL 清掉、状态接管）。
  const [todosOpen, setTodosOpen] = useState(() => params.get('todo') === '1')

  // 状态 → URL（replace 不压历史栈）：分享/刷新/切页回来都是同一份视图。
  // 依赖里的 setParams 引用随每次导航变化——本页处于 keep-alive 隐藏态时，别的页面的
  // 导航也会让本 effect 重触发，把这里的筛选写回 URL、覆盖对方刚写的参数（工单中心的
  // ?view=stats 被吃掉实见过）。所以隐藏态（!pageActive）不写；激活回来自动补一次同步。
  useEffect(() => {
    if (!pageActive) return
    const p = new URLSearchParams()
    for (const key of ['keyword', 'type', 'status', 'source', 'level', 'tag', 'createdFrom', 'createdTo'] as const) {
      const v = filters[key]
      if (typeof v === 'string' && v) p.set(key, v)
    }
    if (sort) p.set('sort', sort)
    if (sort) p.set('desc', String(desc))
    if (ownerFilter === MINE) p.set('mine', '1')
    if (ownerFilter === POOL) p.set('pool', '1')
    if (page > 1) p.set('page', String(page))
    setParams(p, { replace: true })
  }, [filters, ownerFilter, page, sort, desc, setParams, pageActive])

  // 批量改动作共用一个提交壳：成功提示实改数（范围外的 id 后端静默跳过，不是全成功）。
  const runBatch = async (run: () => Promise<{ updated: number }>) => {
    try {
      const { updated } = await run()
      setPicked([])
      toast.success(t('plugin_crm.batch.updated', { updated }))
    } catch {
      // 失败原因已由请求层统一提示。
    }
  }

  const onBatchUpdate = (ids: string[], patch: { owner?: string; status?: 'active' | 'inactive'; level?: string }) =>
    runBatch(() => batchUpdate.mutateAsync({ ids, ...patch }))

  const onBatchAddTags = (ids: string[], tags: string[]) => runBatch(() => batchAddTags.mutateAsync({ ids, tags }))

  const onClaim = async (cu: CrmCustomer) => {
    try {
      await claim.mutateAsync(cu.id)
      toast.success(t('plugin_crm.pool.claimed', { name: cu.name }))
    } catch {
      // 失败原因已由请求层统一提示（如刚被别人领走）。
    }
  }

  const onRelease = async (cu: CrmCustomer) => {
    if (!(await confirm({ description: t('plugin_crm.pool.releaseConfirm', { name: cu.name }) }))) return
    try {
      await release.mutateAsync(cu.id)
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因已由请求层统一提示。
    }
  }

  const onExport = async () => {
    setExporting(true)
    try {
      const rows = await fetchCustomersForExport({ ...filters, sort: sort || undefined, desc })
      const stamp = new Date().toISOString().slice(0, 10)
      // 自定义字段按定义顺序追加在固定列之后；国家/国籍导出 ISO 代码而非译名，
      // 导出的文件才能按同一张导入模板原样回灌（导入只认两字母代码）。
      const extraFields = customFields.filter((f) => f.enabled)
      const customValue = (cu: CrmCustomer, f: CrmField) => {
        const v = cu.customValues?.[f.code]
        if (v === undefined || v === null) return ''
        return typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v)
      }
      downloadCsv(`crm-customers-${stamp}.csv`, [
        [
          t('plugin_crm.fields.name'), t('plugin_crm.fields.type'), t('plugin_crm.fields.code'),
          t('plugin_crm.fields.level'), t('plugin_crm.fields.identity'), t('plugin_crm.fields.phone'),
          t('plugin_crm.fields.email'), t('plugin_crm.fields.country'), t('plugin_crm.fields.nationality'),
          t('plugin_crm.fields.tags'), t('plugin_crm.fields.owner'), t('plugin_crm.fields.status'),
          t('plugin_crm.fields.externalAnchor'), ...extraFields.map((f) => f.label),
          t('plugin_crm.fields.createdAt'),
        ],
        ...rows.map((cu) => [
          cu.name, t(`plugin_crm.type.${cu.type ?? 'person'}`), cu.code ?? '',
          cu.level ?? '', cu.type === 'company' ? (cu.taxNo ?? '') : (cu.idNo ?? ''), cu.phone ?? '',
          cu.email ?? '', cu.country ?? '', cu.nationality ?? '', (cu.tags ?? []).join(t('common.listSeparator')),
          cu.owner ?? '', t(`plugin_crm.status.${cu.status}`),
          cu.externalSource ? `${cu.externalSource}/${cu.externalNo ?? ''}` : '',
          ...extraFields.map((f) => customValue(cu, f)),
          formatTime(cu.createdAt, i18n.language),
        ]),
      ])
    } catch {
      toast.error(t('common.operateFailed'))
    } finally {
      setExporting(false)
    }
  }

  const onDelete = async (cu: CrmCustomer) => {
    if (await confirm({ destructive: true, description: t('plugin_crm.customer.deleteConfirm', { name: cu.name }) })) {
      try {
        await remove.mutateAsync(cu.id)
        // 行没了还留在勾选里会让批量按钮带着一个不存在的 id 再删一次。
        setPicked((ids) => ids.filter((id) => id !== cu.id))
        toast.success(t('common.operateSuccess'))
      } catch {
        // 失败原因已由请求层统一提示（如客户名下还有商机）。
      }
    }
  }

  // 批量删：一次点名 ids；名下仍挂商机的由后端计入 blocked、不删，所以部分删除不能报「操作成功」。
  const onDeleteBatch = async (ids: string[]) => {
    if (!(await confirm({ destructive: true, description: t('plugin_crm.customer.deleteBatchConfirm', { count: ids.length }) }))) return
    try {
      const { deleted } = await removeBatch.mutateAsync(ids)
      setPicked([])
      toast.success(deleted < ids.length ? t('plugin_crm.customer.deletedPartial', { deleted, total: ids.length }) : t('common.operateSuccess'))
    } catch {
      // 失败原因（整批不可见 / 全部仍挂商机）已由请求层统一提示。
    }
  }

  const columns: Column<CrmCustomer>[] = [
    {
      key: 'name',
      title: t('plugin_crm.fields.name'),
      sortKey: 'name',
      mobile: 'title',
      render: (cu) => (
        <div className="min-w-0">
          <span className="font-medium text-foreground">{cu.name}</span>
          <div className="max-w-[14rem] truncate text-xs text-muted-foreground" title={cu.code || cu.id}>
            {cu.code || cu.id}
          </div>
          {(cu.tags?.length ?? 0) > 0 ? (
            // 标签挂在名字副行而不是独立一列：标签数不定，一列会被撑得忽宽忽窄
            <div className="mt-0.5 flex flex-wrap gap-1" title={cu.tags!.join(t('common.listSeparator'))}>
              {cu.tags!.slice(0, 3).map((tag) => (
                <Badge key={tag} variant="secondary" className="px-1.5 py-0 text-[10px]">
                  {tag}
                </Badge>
              ))}
              {cu.tags!.length > 3 ? <span className="text-[10px] text-muted-foreground">+{cu.tags!.length - 3}</span> : null}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'type',
      title: t('plugin_crm.fields.type'),
      render: (cu) => <TypeBadge type={cu.type} />,
    },
    {
      key: 'level',
      title: t('plugin_crm.fields.level'),
      sortKey: 'level',
      render: (cu) =>
        cu.level ? (
          <Badge variant="outline">{t(`plugin_crm.level.${cu.level}`, { defaultValue: cu.level })}</Badge>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
    },
    {
      // 身份标识：企业看统一社会信用代码，个人看证件类型 + 号码——前台就是靠这两样认人。
      key: 'identity',
      title: t('plugin_crm.fields.identity'),
      // 手机卡片只露 4 个字段：15-18 位代码在窄屏上是纯噪声，让位给电话（见下）。
      mobile: 'hidden',
      render: (cu) => {
        const value =
          cu.type === 'company'
            ? cu.taxNo
            : cu.idNo
              ? `${t(`plugin_crm.idType.${cu.idType ?? ''}`, { defaultValue: cu.idType ?? '' })} ${cu.idNo}`
              : ''
        // 证件号是 15-64 位不可断数字：截断 + 悬停看全量
        return value ? (
          <span className="num block max-w-[14rem] truncate" title={value}>
            {value}
          </span>
        ) : (
          <span className="text-muted-foreground">-</span>
        )
      },
    },
    {
      // 电话是销售联系客户的第一入口：个人看手机，企业看总机。手机卡片里必须留着。
      key: 'phone',
      title: t('plugin_crm.fields.phone'),
      render: (cu) => (cu.phone ? <span className="num">{cu.phone}</span> : <span className="text-muted-foreground">-</span>),
    },
    {
      key: 'nationality',
      title: t('plugin_crm.fields.nationality'),
      render: (cu) =>
        cu.nationality ? nameOf(cu.nationality) : <span className="text-muted-foreground">-</span>,
    },
    {
      key: 'country',
      title: t('plugin_crm.fields.country'),
      render: (cu) =>
        cu.country ? nameOf(cu.country) : <span className="text-muted-foreground">-</span>,
    },
    {
      key: 'external',
      title: t('plugin_crm.fields.externalAnchor'),
      mobile: 'sub',
      render: (cu) => {
        if (!cu.externalSource) return <span className="text-muted-foreground">-</span>
        // externalNo 无长度上限：徽章限宽截断，悬停看全量
        const text = `${t(`plugin_crm.source.${cu.externalSource}`, { defaultValue: cu.externalSource })}/${cu.externalNo}`
        return (
          <Badge variant="outline" className="max-w-48" title={text}>
            <span className="min-w-0 truncate">{text}</span>
          </Badge>
        )
      },
    },
    {
      key: 'status',
      title: t('plugin_crm.fields.status'),
      render: (cu) =>
        cu.status === 'active' ? (
          <Badge variant="success">{t('plugin_crm.status.active')}</Badge>
        ) : (
          <Badge variant="outline">{t('plugin_crm.status.inactive')}</Badge>
        ),
    },
    {
      key: 'owner',
      title: t('plugin_crm.fields.owner'),
      sortKey: 'owner',
      render: (cu) => cu.owner || <span className="text-muted-foreground">-</span>,
    },
    {
      key: 'createdAt',
      title: t('plugin_crm.fields.createdAt'),
      sortKey: 'created_at',
      render: (cu) => <span className="num text-xs text-muted-foreground">{formatTime(cu.createdAt, i18n.language)}</span>,
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <FilterBar
        onSearch={() => {
          setFilters(toCustomerQuery(draft))
          setPage(1)
        }}
        onReset={() => {
          setDraft({})
          setFilters({})
          setOwnerFilter(ALL)
          setPage(1)
        }}
      >
        <Input
          className="md:w-80"
          value={draft.keyword ?? ''}
          onChange={(e) => setDraft((d) => ({ ...d, keyword: e.target.value }))}
          placeholder={t('plugin_crm.searchPlaceholder')}
          aria-label={t('common.keyword')}
        />
        <OptionPicker
          title={t('plugin_crm.fields.type')}
          value={draft.type ?? []}
          onChange={(v) => setDraft((d) => ({ ...d, type: v.length ? v : undefined }))}
          options={TYPES.map((tp) => ({ value: tp, label: t(`plugin_crm.type.${tp}`) }))}
          className="md:w-36"
          placeholder={t('plugin_crm.fields.type')}
        />
        <OptionPicker
          title={t('plugin_crm.fields.status')}
          value={draft.status ?? []}
          onChange={(v) => setDraft((d) => ({ ...d, status: v.length ? v : undefined }))}
          options={STATUSES.map((s) => ({ value: s, label: t(`plugin_crm.status.${s}`) }))}
          className="md:w-36"
          placeholder={t('plugin_crm.fields.status')}
        />
        {/* 归属：全部 / 只看我的 / 公海。公海走独立列表，对所有人开放。 */}
        {/* 切视图等于换数据集，必须回第一页：留在第 4 页会先拿到空表，再被 DataTable 逐页回退连打好几次接口。 */}
        <Select
          value={ownerFilter}
          onValueChange={(v) => {
            setOwnerFilter(v)
            setPage(1)
          }}
        >
          <SelectTrigger className="md:w-32" aria-label={t('plugin_crm.fields.owner')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('plugin_crm.filter.allOwners')}</SelectItem>
            <SelectItem value={MINE}>{t('plugin_crm.mineOnly')}</SelectItem>
            <SelectItem value={POOL}>{t('plugin_crm.pool.only')}</SelectItem>
          </SelectContent>
        </Select>
        {!isMobile ? (
          <Button
            type="button"
            variant={moreOpen ? 'secondary' : 'outline'}
            aria-expanded={moreOpen}
            aria-controls="crm-more-filters"
            onClick={() => setMoreOpen((v) => !v)}
          >
            <SlidersHorizontal aria-hidden="true" />
            {t(moreOpen ? 'plugin_crm.filter.less' : 'plugin_crm.filter.more')}
            {moreActive > 0 ? (
              <Badge variant="secondary" className="ms-1.5">
                {moreActive}
              </Badge>
            ) : null}
            <ChevronDown
              aria-hidden="true"
              className={moreOpen ? 'ms-1 size-4 rotate-180 transition-transform' : 'ms-1 size-4 transition-transform'}
            />
          </Button>
        ) : null}
        {moreOpen || isMobile ? (
          <div
            id="crm-more-filters"
            className="order-1 flex w-full basis-full flex-col gap-3 md:flex-row md:flex-wrap md:items-center md:rounded-lg md:border md:border-border md:bg-muted/30 md:p-3"
          >
            <OptionPicker
              title={t('plugin_crm.fields.externalSource')}
              value={draft.source ?? []}
              onChange={(v) => setDraft((d) => ({ ...d, source: v.length ? v : undefined }))}
              options={SOURCES.map((s) => ({ value: s, label: t(`plugin_crm.source.${s}`, { defaultValue: s }) }))}
              className="md:w-40"
              placeholder={t('plugin_crm.fields.externalSource')}
            />
            <OptionPicker
              title={t('plugin_crm.fields.level')}
              value={draft.level ?? []}
              onChange={(v) => setDraft((d) => ({ ...d, level: v.length ? v : undefined }))}
              options={LEVELS.map((lv) => ({ value: lv, label: t(`plugin_crm.level.${lv}`, { defaultValue: lv }) }))}
              className="md:w-36"
              placeholder={t('plugin_crm.fields.level')}
            />
            <OptionPicker
              title={t('plugin_crm.fields.tags')}
              value={draft.tag ?? []}
              onChange={(v) => setDraft((d) => ({ ...d, tag: v.length ? v : undefined }))}
              options={(tagOptions ?? []).map((tag) => ({ value: tag, label: tag }))}
              className="md:w-40"
              placeholder={t('plugin_crm.fields.tags')}
            />
            {/* 建档时间范围：含端点，后端按「to 当天结束前」收口 */}
            <div className="flex items-center gap-1.5">
              <DatePicker
                value={draft.createdFrom ?? null}
                onChange={(v) => setDraft((d) => ({ ...d, createdFrom: v || undefined }))}
                ariaLabel={t('plugin_crm.filter.createdFrom')}
                placeholder={t('plugin_crm.filter.createdFrom')}
                className="md:w-40"
              />
              <span className="text-xs text-muted-foreground">–</span>
              <DatePicker
                value={draft.createdTo ?? null}
                onChange={(v) => setDraft((d) => ({ ...d, createdTo: v || undefined }))}
                ariaLabel={t('plugin_crm.filter.createdTo')}
                placeholder={t('plugin_crm.filter.createdTo')}
                className="md:w-40"
              />
            </div>
          </div>
        ) : null}
      </FilterBar>
      <DataTable
        columns={columns}
        data={data?.list ?? []}
        rowKey="id"
        loading={isLoading}
        isError={activeQuery.isError}
        onRetry={() => void activeQuery.refetch()}
        retrying={activeQuery.isFetching}
        hasFilters={hasActiveFilterValues({ ...filters, owner: ownerFilter === ALL ? undefined : ownerFilter })}
        sort={
          // 公海走独立接口（不支持排序参数），切到公海时表头退回纯展示
          inPool
            ? undefined
            : {
                key: sort,
                desc,
                onChange: (key, d) => {
                  setSort(key)
                  setDesc(d)
                  setPage(1)
                },
              }
        }
        columnSettingsKey="plugin-crm-customers"
        pagination={{
          page,
          pageSize,
          total: data?.total ?? 0,
          onChange: (p, s) => {
            setPage(p)
            setPageSize(s)
          },
        }}
        emptyText={t('plugin_crm.empty')}
        selection={{ selected: picked, onChange: setPicked }}
        batchActions={(ids) => (
          <>
            <Can perm="crm:edit">
              {/* 批量条第二动作：派给我/状态/等级/追加标签。派给我 = owner 填当前账号，
                  公海客户也能用它一键认领整批。 */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm">
                    {t('plugin_crm.batch.title')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-40">
                  <DropdownMenuItem onSelect={() => void onBatchUpdate(ids, { owner: me })}>
                    {t('plugin_crm.batch.assignToMe')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void onBatchUpdate(ids, { status: 'active' })}>
                    {t('plugin_crm.status.active')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void onBatchUpdate(ids, { status: 'inactive' })}>
                    {t('plugin_crm.status.inactive')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {LEVELS.map((lv) => (
                    <DropdownMenuItem key={lv} onSelect={() => void onBatchUpdate(ids, { level: lv })}>
                      {t('plugin_crm.batch.setLevel', { level: t(`plugin_crm.level.${lv}`, { defaultValue: lv }) })}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setBatchTagOpen(true)}>
                    <TagIcon aria-hidden="true" />
                    {t('plugin_crm.batch.addTags')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button variant="destructive" size="sm" onClick={() => void onDeleteBatch(ids)}>
                <Trash2 aria-hidden="true" />
                {t('common.delete')}
              </Button>
            </Can>
          </>
        )}
        toolbar={
          <>
            <Can perm="crm:edit">
              <Button
                onClick={() => {
                  setEditing(null)
                  setFormOpen(true)
                }}
              >
                <Plus aria-hidden="true" />
                {t('plugin_crm.customer.create')}
              </Button>
            </Can>
            <Can perm="crm:edit">
              <Button variant="outline" disabled={inPool} onClick={() => setMergeOpen(true)}>
                <Combine aria-hidden="true" />
                {t('plugin_crm.customer.mergeTitle')}
              </Button>
            </Can>
            {/* 导入与导出入对出现；执行权限归导入中心（imports:run），没有它的人看不到入口。 */}
            <Can perm="imports:run">
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload aria-hidden="true" />
                {t('plugin_crm.import.action')}
              </Button>
            </Can>
            <Button variant="outline" onClick={() => void onExport()} disabled={exporting || inPool} title={inPool ? t('plugin_crm.pool.exportDisabled') : undefined}>
              <Download aria-hidden="true" />
              {t('common.export')}
            </Button>
            {/* 低频动作收进「更多」：疑似重复是巡检工具、待跟进是当日清单、自定义字段是平台设置，
                都不该和新客户/合并/导出抢同一排视觉重量。 */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  {t('common.more')}
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => setDuplicatesOpen(true)}>
                  <CopyPlus aria-hidden="true" />
                  {t('plugin_crm.duplicates.action')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setTodosOpen(true)}>
                  <CalendarClock aria-hidden="true" />
                  {t('plugin_crm.todos.action')}
                </DropdownMenuItem>
                <Can perm="crm:edit">
                  <DropdownMenuItem
                    disabled={!isPlatform}
                    title={!isPlatform ? t('plugin_crm.fields.platformOnly') : undefined}
                    onSelect={() => setFieldsOpen(true)}
                  >
                    <Settings2 aria-hidden="true" />
                    {t('plugin_crm.fields.manage')}
                  </DropdownMenuItem>
                </Can>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
        rowActions={(cu) => (
          <>
            <DetailAction onClick={() => setDetail(cu)} />
            {inPool ? (
              <Can perm="crm:pool">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('plugin_crm.pool.claim')}
                  title={t('plugin_crm.pool.claim')}
                  disabled={claim.isPending}
                  onClick={() => void onClaim(cu)}
                >
                  <Hand aria-hidden="true" />
                </Button>
              </Can>
            ) : (
              <>
                <Can perm="crm:edit">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('plugin_crm.fields.tags')}
                    title={t('plugin_crm.fields.tags')}
                    onClick={() => setTagTarget(cu)}
                  >
                    <TagIcon aria-hidden="true" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('common.edit')}
                    onClick={() => {
                      setEditing(cu)
                      setFormOpen(true)
                    }}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                </Can>
                <Can perm="crm:pool">
                  {cu.owner ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('plugin_crm.pool.release')}
                      title={t('plugin_crm.pool.release')}
                      disabled={release.isPending}
                      onClick={() => void onRelease(cu)}
                    >
                      <UserMinus aria-hidden="true" />
                    </Button>
                  ) : null}
                </Can>
                <Can perm="crm:edit">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-destructive"
                    aria-label={t('common.delete')}
                    onClick={() => void onDelete(cu)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </Can>
              </>
            )}
          </>
        )}
      />
      <CustomerFormDialog
        key={formOpen ? (editing?.id ?? 'new') : 'closed'}
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing}
      />
      {mergeOpen ? <MergeDialog open={mergeOpen} onOpenChange={setMergeOpen} /> : null}
      <CustomerImportDialog open={importOpen} onOpenChange={setImportOpen} />
      {detail ? <CustomerDetailDialog key={detail.id} customer={detail} onClose={() => setDetail(null)} /> : null}
      <CustomerTagDialog
        key={tagTarget?.id ?? 'tags-closed'}
        open={!!tagTarget}
        customer={tagTarget}
        suggestions={tagOptions ?? []}
        onOpenChange={(v) => !v && setTagTarget(null)}
      />
      <BatchTagDialog open={batchTagOpen} onOpenChange={setBatchTagOpen} count={picked.length} suggestions={tagOptions ?? []} onSave={(tags) => void onBatchAddTags(picked, tags)} />
      {fieldsOpen ? <FieldsDialog open={fieldsOpen} onOpenChange={setFieldsOpen} /> : null}
      <DuplicatesDialog open={duplicatesOpen} onOpenChange={setDuplicatesOpen} />
      {todosOpen ? (
        <TodosDialog
          open={todosOpen}
          onOpenChange={setTodosOpen}
          onOpenCustomer={(id) => void onOpenTodoCustomer(id)}
        />
      ) : null}
    </div>
  )
}
