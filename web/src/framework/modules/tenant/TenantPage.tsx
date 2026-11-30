import { useEffect, useMemo, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { Ban, CalendarClock, CircleCheck, Pencil, Plus, Trash2 } from 'lucide-react'
import i18n from 'i18next'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'
import { Can } from '@/framework/auth/Can'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { pageAfterDelete } from '@/framework/hooks/page-fallback'
import { useHeaderSort } from '@/framework/hooks/use-header-sort'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { DatePicker } from '@/framework/components/DatePicker'
import { DictSelect } from '@/framework/components/DictSelect'
import { OptionPicker } from '@/framework/components/OptionPicker'
import { DictTag } from '@/framework/components/DictTag'
import { FilterBar } from '@/framework/components/FilterBar'
import { FormGrid, FormGridFull, FormLayout, FormSection } from '@/framework/components/FormLayout'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { RemoteSelect } from '@/framework/components/RemoteSelect'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { RowActions, type RowActionItem } from '@/framework/components/RowActions'
import { SwitchField } from '@/framework/components/SwitchField'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { api } from '@/framework/request/http'
import { Button } from '@/framework/ui/button'
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/framework/ui/form'
import { Input } from '@/framework/ui/input'
import {
  useDeleteTenants,
  useRenewTenant,
  useSaveTenant,
  useSetTenantStatus,
  useTenants,
  type TenantRow,
} from './api'
import { ExpireBadge, TenantUsageCell } from './TenantUsage'

const quota = z.number().int().min(0).nullable()
const schema = z
  .object({
    isNew: z.boolean(),
    name: z.string().trim().min(1).max(60),
    domain: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i),
    packageId: z.string().min(1),
    expireAt: z.string().min(1),
    status: z.string().min(1),
    maxUsers: quota,
    maxRoles: quota,
    maxStorageMb: quota,
    aiEnabled: z.boolean(),
    aiDailyQuota: quota,
    createAdmin: z.boolean(),
    adminUsername: z.string().trim().max(64),
    adminPassword: z.string().max(72).optional(),
    adminEmail: z.string().trim().max(100).optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.isNew || !v.createAdmin) return
    const bad = (path: string, key: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message: i18n.t(key) })
    if (!/^[A-Za-z0-9_.@-]{2,64}$/.test(v.adminUsername)) bad('adminUsername', 'tenant.err.username')
    if (!v.adminPassword) bad('adminPassword', 'tenant.err.password')
    if (v.adminEmail && !/^[^@\s]+@[^@\s]+$/.test(v.adminEmail)) bad('adminEmail', 'tenant.err.email')
  })
type FormValues = z.infer<typeof schema>

const dateOnly = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const yearsFromNow = (base: Date, years: number) => {
  const d = new Date(base)
  d.setFullYear(d.getFullYear() + years)
  return dateOnly(d)
}

const empty = (): FormValues => ({
  isNew: true,
  name: '',
  domain: '',
  packageId: '',
  expireAt: yearsFromNow(new Date(), 1),
  status: 'active',
  maxUsers: null,
  maxRoles: null,
  maxStorageMb: null,
  aiEnabled: true,
  aiDailyQuota: null,
  createAdmin: true,
  adminUsername: '',
  adminPassword: '',
  adminEmail: '',
})

export default function TenantPage() {
  const { t, i18n } = useTranslation()
  const { has } = usePermission()
  const confirm = useConfirm()
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  // 表头排序：与筛选分开存；默认最新在前（与后端回退一致）
  const { sort, desc, sortProp } = useHeaderSort('created_at', true, () => setPage(1))
  // 状态/套餐是多选数组，搜索时 join 成 CSV（后端按 IN 收窄）
  const [draft, setDraft] = useState<{ keyword: string; status: string[]; packageId: string[] }>({ keyword: '', status: [], packageId: [] })
  const [filters, setFilters] = useState<{ keyword?: string; status?: string; packageId?: string }>({})
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState<TenantRow | null>(null)
  const [open, setOpen] = useState(false)
  const [renewing, setRenewing] = useState<TenantRow | null>(null)
  const [renewDate, setRenewDate] = useState('')

  const { data, isLoading, isError, isFetching, refetch } = useTenants({
    page,
    pageSize,
    keyword: filters.keyword || undefined,
    status: filters.status,
    packageId: filters.packageId,
    sort,
    desc,
  })
  const save = useSaveTenant()
  const renew = useRenewTenant()
  const setStatus = useSetTenantStatus()
  const del = useDeleteTenants()

  const pkgs = useQuery({
    queryKey: ['tenant', 'pkg-options'],
    queryFn: () => api.get<{ id: string; name: string }[]>('/tenant-packages/options'),
    staleTime: 60 * 1000,
  })
  const pkgName = useMemo(() => new Map((pkgs.data ?? []).map((p) => [p.id, p.name])), [pkgs.data])

  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: empty() })
  useEffect(() => {
    if (!open) return
    form.reset(
      editing
        ? {
            isNew: false,
            name: editing.name,
            domain: editing.domain,
            packageId: editing.packageId,
            expireAt: editing.expireAt,
            status: editing.status,
            maxUsers: editing.maxUsers ?? null,
            maxRoles: editing.maxRoles ?? null,
            maxStorageMb: editing.maxStorageMb ?? null,
            aiEnabled: editing.aiEnabled ?? true,
            aiDailyQuota: editing.aiDailyQuota ?? null,
            createAdmin: false,
            adminUsername: editing.adminUsername,
            adminPassword: '',
            adminEmail: '',
          }
        : empty(),
    )
  }, [open, editing, form])

  const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : t('common.operateFailed'))
  const openForm = (row: TenantRow | null) => {
    setEditing(row)
    setOpen(true)
  }

  const submit = form.handleSubmit(async ({ isNew, ...body }) => {
    try {
      // 初始密码只在新建且勾选“同时创建管理员”时提交；编辑时不带管理员相关字段
      const payload =
        isNew && body.createAdmin
          ? body
          : { ...body, createAdmin: false, adminPassword: undefined, adminEmail: undefined, adminUsername: isNew ? '' : (editing?.adminUsername ?? '') }
      await save.mutateAsync({ id: editing?.id, body: payload })
      toast.success(t('common.operateSuccess'))
      setOpen(false)
    } catch (e) {
      fail(e)
    }
  })

  const openRenew = (row: TenantRow) => {
    const base = new Date(row.expireAt) > new Date() ? new Date(row.expireAt) : new Date()
    setRenewDate(yearsFromNow(base, 1))
    setRenewing(row)
  }
  const submitRenew = async () => {
    if (!renewing || !renewDate) return
    try {
      await renew.mutateAsync({ id: renewing.id, expireAt: renewDate })
      toast.success(t('common.operateSuccess'))
      setRenewing(null)
    } catch (e) {
      fail(e)
    }
  }

  const toggleStatus = async (row: TenantRow) => {
    const suspend = row.status === 'active'
    if (suspend && !(await confirm({ destructive: true, description: t('tenant.suspendConfirm', { name: row.name }) }))) return
    try {
      await setStatus.mutateAsync({ id: row.id, status: suspend ? 'suspended' : 'active' })
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      fail(e)
    }
  }

  const remove = async (ids: string[]) => {
    if (!(await confirm({ destructive: true, description: t('tenant.deleteConfirm', { count: ids.length }) }))) return
    try {
      const rows = data?.list ?? []
      const removed = rows.filter((r) => ids.includes(r.id)).length
      await del.mutateAsync(ids)
      setPage(pageAfterDelete(page, rows.length, removed))
      toast.success(t('common.operateSuccess'))
      setSelected((s) => s.filter((id) => !ids.includes(id)))
    } catch (e) {
      fail(e)
    }
  }

  const columns: Column<TenantRow>[] = [
    { key: 'name', title: t('tenant.name'), sortKey: 'name', mobile: 'title' },
    {
      key: 'domain',
      title: t('tenant.domain'),
      sortKey: 'domain',
      mobile: 'sub',
      // break-all 在 nowrap 单元格里是死代码：改 truncate + title
      render: (r) => {
        const packageName = pkgName.get(r.packageId) ?? r.packageId
        return r.domain ? (
          <>
            <span className="num hidden max-w-[14rem] truncate md:block" title={r.domain}>
              {r.domain}
            </span>
            <span className="num block truncate md:hidden" title={`${r.domain} · ${packageName}`}>
              {r.domain}
              <span className="mx-1.5 text-muted-foreground">·</span>
              {packageName}
            </span>
          </>
        ) : (
          <>
            <span className="hidden text-muted-foreground md:inline">-</span>
            <span className="block truncate text-muted-foreground md:hidden">- · {packageName}</span>
          </>
        )
      },
    },
    {
      key: 'packageId',
      title: t('tenant.package'),
      mobile: 'hidden',
      // 套餐被删/未加载时兜底显示原始 id：截断 + 悬停看全量
      render: (r) => {
        const name = pkgName.get(r.packageId)
        if (name) return name
        return (
          <span className="num block max-w-[10rem] truncate text-muted-foreground" title={r.packageId}>
            {r.packageId}
          </span>
        )
      },
    },
    {
      key: 'expireAt',
      title: t('tenant.expireAt'),
      sortKey: 'expire_at',
      mobile: 'sub',
      render: (r) => (
        <div className="flex items-center gap-1.5 md:flex-col md:items-start md:gap-1">
          {/* 到期是日期概念：本地化日期，不显示原始 ISO（也不会被时区偏移带偏一天） */}
          <span className="num whitespace-nowrap">{new Date(r.expireAt).toLocaleDateString(i18n.language)}</span>
          <ExpireBadge expireAt={r.expireAt} status={r.status} />
          <span className="shrink-0 md:hidden">
            <DictTag dict="tenant_status" value={r.status} />
          </span>
        </div>
      ),
    },
    { key: 'usage', title: t('tenant.usage.title'), mobile: 'hidden', render: (r) => <TenantUsageCell id={r.id} /> },
    { key: 'status', title: t('common.status'), mobile: 'hidden', render: (r) => <DictTag dict="tenant_status" value={r.status} /> },
    { key: 'adminUsername', title: t('tenant.adminUsername'), mobile: 'hidden' },
    { key: 'createdAt', title: t('common.createdAt'), sortKey: 'created_at', mobile: 'hidden', render: (r) => <span className="num">{new Date(r.createdAt).toLocaleString(i18n.language)}</span> },
  ]

  const isNew = !editing
  const createAdmin = form.watch('createAdmin')

  return (
    <PageContainer>
      <PageHeader title={t('tenant.title')} description={t('tenant.description')} />

      <FilterBar
        onSearch={() => {
          setPage(1)
          setFilters({
            keyword: draft.keyword || undefined,
            status: draft.status.length ? draft.status.join(',') : undefined,
            packageId: draft.packageId.length ? draft.packageId.join(',') : undefined,
          })
        }}
        onReset={() => {
          setDraft({ keyword: '', status: [], packageId: [] })
          setFilters({})
          setPage(1)
        }}
      >
        <Input
          className="md:w-64"
          value={draft.keyword}
          onChange={(e) => setDraft((d) => ({ ...d, keyword: e.target.value }))}
          placeholder={t('tenant.searchPlaceholder')}
          aria-label={t('common.keyword')}
        />
        <DictSelect
          className="md:w-44"
          dict="tenant_status"
          multiple
          value={draft.status}
          onChange={(v) => setDraft((d) => ({ ...d, status: v }))}
          placeholder={t('common.status')}
        />
        {/* 按套餐筛：后端 ListTenants 一直支持 packageId，界面上从来没有入口 */}
        <OptionPicker
          title={t('tenant.package')}
          value={draft.packageId}
          onChange={(v) => setDraft((d) => ({ ...d, packageId: v }))}
          options={(pkgs.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
          className="md:w-44"
          placeholder={t('tenant.package')}
        />
      </FilterBar>

      <DataTable<TenantRow>
        sort={sortProp}
        toolbar={
          <Can perm="tenant:create">
            <Button type="button" onClick={() => openForm(null)}>
              <Plus aria-hidden="true" />
              {t('common.add')}
            </Button>
          </Can>
        }
        columns={columns}
        mobileDense
        data={data?.list ?? []}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => refetch()}
        retrying={isFetching}
        hasFilters={hasActiveFilterValues(filters)}
        columnSettingsKey="tenant"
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
          <Can perm="tenant:delete">
            <Button type="button" variant="destructive" size="sm" onClick={() => remove(ids)}>
              <Trash2 className="me-1 h-4 w-4" aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        rowActions={(row) => {
          const actions: RowActionItem[] = []
          if (has('tenant:update')) {
            actions.push({ key: 'edit', label: t('common.edit'), icon: <Pencil className="h-4 w-4" aria-hidden="true" />, onSelect: () => openForm(row) })
            actions.push({ key: 'renew', label: t('tenant.renew'), icon: <CalendarClock className="h-4 w-4" aria-hidden="true" />, onSelect: () => openRenew(row) })
            if (row.status === 'active') {
              actions.push({ key: 'suspend', label: t('tenant.suspend'), icon: <Ban className="h-4 w-4 text-warning" aria-hidden="true" />, onSelect: () => void toggleStatus(row) })
            } else if (row.status === 'suspended') {
              actions.push({ key: 'resume', label: t('tenant.resume'), icon: <CircleCheck className="h-4 w-4 text-success" aria-hidden="true" />, onSelect: () => void toggleStatus(row) })
            }
          }
          if (has('tenant:delete')) {
            actions.push({ key: 'delete', label: t('common.delete'), icon: <Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" />, onSelect: () => void remove([row.id]), destructive: true })
          }
          return <RowActions actions={actions} primaryKey="edit" />
        }}
      />

      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        size="lg"
        side="right"
        title={editing ? t('tenant.edit') : t('tenant.create')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="tenant-form" disabled={save.isPending}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <Form {...form}>
          <FormLayout id="tenant-form" onSubmit={submit}>
            <FormSection title={t('tenant.basicInfo')}>
              <FormGrid cols={1}>
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('tenant.name')}</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="domain"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('tenant.domain')}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder="acme.example.com" inputMode="url" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="packageId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('tenant.package')}</FormLabel>
                      <FormControl>
                        <RemoteSelect url="/tenant-packages/options" value={field.value} onChange={field.onChange} allowClear={false} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="expireAt"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('tenant.expireAt')}</FormLabel>
                      <FormControl>
                        <DatePicker value={field.value} onChange={field.onChange} allowClear={false} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormGridFull>
                  <FormField
                    control={form.control}
                    name="status"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('common.status')}</FormLabel>
                        <FormControl>
                          <DictSelect dict="tenant_status" value={field.value} onChange={field.onChange} allowClear={false} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </FormGridFull>
              </FormGrid>
            </FormSection>
            <FormSection title={t('tenant.quotaInfo')} description={t('tenant.quotaHint')}>
              <FormGrid cols={1}>
                <FormField
                  control={form.control}
                  name="maxUsers"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('tenantPkg.maxUsers')}</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={field.value ?? ''}
                          placeholder={t('tenant.quotaInherit')}
                          onChange={(e) => field.onChange(e.target.value === '' || Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="maxRoles"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('tenantPkg.maxRoles')}</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={field.value ?? ''}
                          placeholder={t('tenant.quotaInherit')}
                          onChange={(e) => field.onChange(e.target.value === '' || Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="maxStorageMb"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('tenantPkg.maxStorageMb')}</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={field.value ?? ''}
                          placeholder={t('tenant.quotaInherit')}
                          onChange={(e) => field.onChange(e.target.value === '' || Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </FormGrid>
            </FormSection>
            <FormSection title={t('tenant.aiInfo')}>
              <SwitchField control={form.control} name="aiEnabled" label={t('tenant.aiEnabled')} description={t('tenant.aiEnabledHint')} />
              <FormField
                control={form.control}
                name="aiDailyQuota"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <FormLabel>{t('tenantPkg.aiDailyQuota')}</FormLabel>
                        <FormDescription>{t('tenant.quotaHint')}</FormDescription>
                      </div>
                      <FormControl>
                        <Input
                          className="w-40"
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={field.value ?? ''}
                          placeholder={t('tenant.quotaInherit')}
                          onChange={(e) => field.onChange(e.target.value === '' || Number.isNaN(e.target.valueAsNumber) ? null : e.target.valueAsNumber)}
                        />
                      </FormControl>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </FormSection>
            <FormSection title={t('tenant.adminInfo')}>
              {isNew ? (
                <>
                  <SwitchField control={form.control} name="createAdmin" label={t('tenant.createAdmin')} description={t('tenant.createAdminHint')} />
                  {createAdmin ? (
                    <FormGrid>
                      <FormGridFull>
                        <FormField
                          control={form.control}
                          name="adminUsername"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('tenant.adminUsername')}</FormLabel>
                              <FormControl>
                                <Input {...field} autoComplete="off" />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </FormGridFull>
                      <FormField
                        control={form.control}
                        name="adminPassword"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t('tenant.adminPassword')}</FormLabel>
                            <FormControl>
                              <Input {...field} type="password" autoComplete="new-password" />
                            </FormControl>
                            <FormDescription>{t('tenant.adminPasswordHint')}</FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="adminEmail"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t('tenant.adminEmail')}</FormLabel>
                            <FormControl>
                              <Input {...field} type="email" autoComplete="off" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </FormGrid>
                  ) : null}
                </>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium text-foreground">{t('tenant.adminUsername')}</span>
                  {editing?.adminUsername ? (
                    <div className="flex items-center rounded-md border border-border bg-muted/40 px-3 py-2">
                      <code className="font-mono text-sm text-foreground">{editing.adminUsername}</code>
                    </div>
                  ) : (
                    <div className="flex items-center rounded-md border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
                      {t('tenant.adminNone')}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">{t('tenant.adminLockedHint')}</p>
                </div>
              )}
            </FormSection>
          </FormLayout>
        </Form>
      </ResponsiveDialog>

      <ResponsiveDialog
        open={!!renewing}
        onOpenChange={(o) => !o && setRenewing(null)}
        size="sm"
        title={t('tenant.renew')}
        description={renewing?.name}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setRenewing(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" disabled={renew.isPending || !renewDate} onClick={submitRenew}>
              {t('common.confirm')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-foreground">{t('tenant.newExpireAt')}</span>
          <DatePicker value={renewDate} onChange={setRenewDate} allowClear={false} />
        </div>
      </ResponsiveDialog>
    </PageContainer>
  )
}
