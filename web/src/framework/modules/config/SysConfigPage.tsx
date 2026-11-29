import { useEffect, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { z } from 'zod'
import { Can } from '@/framework/auth/Can'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { pageAfterDelete } from '@/framework/hooks/page-fallback'
import { useHeaderSort } from '@/framework/hooks/use-header-sort'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { DictTag } from '@/framework/components/DictTag'
import { FilterBar } from '@/framework/components/FilterBar'
import { FormGrid, FormGridFull, FormLayout } from '@/framework/components/FormLayout'
import { JsonInput } from '@/framework/components/JsonInput'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { RowActions, type RowActionItem } from '@/framework/components/RowActions'
import { SwitchField } from '@/framework/components/SwitchField'
import { OptionPicker } from '@/framework/components/OptionPicker'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { Button } from '@/framework/ui/button'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/framework/ui/form'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { Textarea } from '@/framework/ui/textarea'
import {
  CONFIG_VALUE_TYPES,
  useConfigs,
  useDeleteConfigs,
  useRefreshConfigCache,
  useSaveConfig,
  type ConfigRow,
} from './api'

const schema = z.object({
  name: z.string().trim().min(1).max(50),
  key: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[a-z][a-z0-9_.]*$/),
  value: z.string().max(2000),
  type: z.enum(['string', 'number', 'boolean', 'json']),
  isPublic: z.boolean(),
  remark: z.string().max(200).optional(),
})
type FormValues = z.infer<typeof schema>
const empty: FormValues = { name: '', key: '', value: '', type: 'string', isPublic: false, remark: '' }

export function ParamsSection() {
  const { t } = useTranslation()
  // 这一页写的都是没有 tenant_id 的全局行：非平台调用方只读（后端 core.RequirePlatform() 挡）。
  const { has, isPlatform } = usePermission()
  const confirm = useConfirm()
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  // 表头排序：与筛选分开存，改排序不重置筛选条件；默认创建时间升序（与后端回退一致）
  const { sort, desc, sortProp } = useHeaderSort('created_at', false, () => setPage(1))
  // 类型是多选数组，搜索时 join 成 CSV（后端 config_type IN）
  const [draft, setDraft] = useState<{ keyword: string; type: string[] }>({ keyword: '', type: [] })
  const [filters, setFilters] = useState<{ keyword?: string; type?: string }>({})
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState<ConfigRow | null>(null)
  const [open, setOpen] = useState(false)

  const { data, isLoading, isError, isFetching, refetch } = useConfigs({
    page,
    pageSize,
    keyword: filters.keyword || undefined,
    type: filters.type,
    sort,
    desc,
  })
  const save = useSaveConfig()
  const del = useDeleteConfigs()
  const refresh = useRefreshConfigCache()

  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: empty })
  const type = form.watch('type')
  useEffect(() => {
    if (!open) return
    form.reset(
      editing
        ? {
            name: editing.name,
            key: editing.key,
            value: editing.value,
            type: editing.type,
            isPublic: editing.isPublic,
            remark: editing.remark ?? '',
          }
        : empty,
    )
  }, [open, editing, form])

  const openForm = (row: ConfigRow | null) => {
    setEditing(row)
    setOpen(true)
  }

  const submit = form.handleSubmit(async (values) => {
    try {
      await save.mutateAsync({ id: editing?.id, body: values })
      toast.success(t('common.operateSuccess'))
      setOpen(false)
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  })

  const remove = async (ids: string[]) => {
    if (!(await confirm({ destructive: true, description: t('sysConfig.deleteConfirm', { count: ids.length }) }))) return
    try {
      const rows = data?.list ?? []
      const removed = rows.filter((r) => ids.includes(r.id)).length
      await del.mutateAsync(ids)
      setPage(pageAfterDelete(page, rows.length, removed))
      toast.success(t('common.operateSuccess'))
      setSelected((s) => s.filter((id) => !ids.includes(id)))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const refreshCache = async () => {
    try {
      await refresh.mutateAsync()
      toast.success(t('sysConfig.refreshed'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  // 出厂参数目录的名称/说明按参数键取词条（双语）；管理员新建或改过文案的行回落到库里文本。
  const cfgText = (key: string, field: 'name' | 'remark', fallback?: string | null) =>
    t(`sysConfig.item.${key.replaceAll('.', '_')}.${field}`, { defaultValue: fallback ?? '' })

  const columns: Column<ConfigRow>[] = [
    { key: 'name', title: t('sysConfig.name'), sortKey: 'name', mobile: 'title', render: (r) => cfgText(r.key, 'name', r.name) },
    {
      key: 'key',
      title: t('sysConfig.key'),
      sortKey: 'key',
      mobile: 'sub',
      // break-all 在 nowrap 单元格里是死代码：改 truncate + title，列宽有界
      render: (r) => (
        <span className="num block max-w-[16rem] truncate" title={r.key}>
          {r.key}
        </span>
      ),
    },
    {
      key: 'value',
      title: t('sysConfig.value'),
      mobile: 'sub',
      // 值可能很长（JSON / 白名单），列表里截两行，悬停看全文
      render: (r) => (
        <>
          <span className="num line-clamp-2 hidden max-w-full break-normal [overflow-wrap:anywhere] md:block md:max-w-64" title={r.value}>
            {r.value}
          </span>
          <span className="num block max-w-[16rem] truncate text-xs md:hidden" title={r.value}>
            {r.value}
          </span>
        </>
      ),
    },
    { key: 'type', title: t('sysConfig.type'), sortKey: 'type', mobile: 'hidden', render: (r) => t(`sysConfig.types.${r.type}`) },
    {
      key: 'isPublic',
      title: t('sysConfig.isPublic'),
      mobile: 'hidden',
      render: (r) => <DictTag dict="yes_no" value={r.isPublic ? '1' : '0'} />,
    },
    {
      key: 'remark',
      title: t('common.remark'),
      mobile: 'hidden',
      render: (r) => {
        const text = cfgText(r.key, 'remark', r.remark)
        return text ? (
          <span className="block max-w-xs truncate" title={text}>
            {text}
          </span>
        ) : (
          <span className="text-muted-foreground">-</span>
        )
      },
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t('sysConfig.description')}</p>
        <PlatformNotice />

      <FilterBar
        onSearch={() => {
          setPage(1)
          setFilters({ keyword: draft.keyword || undefined, type: draft.type.length ? draft.type.join(',') : undefined })
        }}
        onReset={() => {
          setDraft({ keyword: '', type: [] })
          setFilters({})
          setPage(1)
        }}
      >
        <Input
          className="md:w-64"
          value={draft.keyword}
          onChange={(e) => setDraft((d) => ({ ...d, keyword: e.target.value }))}
          placeholder={t('sysConfig.searchPlaceholder')}
          aria-label={t('common.keyword')}
        />
        <OptionPicker
          title={t('sysConfig.type')}
          value={draft.type}
          onChange={(v) => setDraft((d) => ({ ...d, type: v }))}
          options={CONFIG_VALUE_TYPES.map((v) => ({ value: v, label: t(`sysConfig.types.${v}`) }))}
          className="md:w-44"
          placeholder={t('sysConfig.type')}
        />
      </FilterBar>

      <DataTable<ConfigRow>
        toolbar={
          <>
            <Can perm="config:create">
              <Button type="button" disabled={!isPlatform} onClick={() => openForm(null)}>
                <Plus aria-hidden="true" />
                {t('common.add')}
              </Button>
            </Can>
            <Can perm="config:update">
              <Button type="button" variant="outline" onClick={refreshCache} disabled={!isPlatform || refresh.isPending}>
                <RefreshCw aria-hidden="true" />
                {t('sysConfig.refreshCache')}
              </Button>
            </Can>
          </>
        }
        columns={columns}
        data={data?.list ?? []}
        mobileDense
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => refetch()}
        retrying={isFetching}
        hasFilters={hasActiveFilterValues(filters)}
        sort={sortProp}
        columnSettingsKey="sysConfig"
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
          <Can perm="config:delete">
            <Button type="button" variant="destructive" size="sm" disabled={!isPlatform} onClick={() => remove(ids)}>
              <Trash2 className="me-1 h-4 w-4" aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        rowActions={(row) => {
          const actions: RowActionItem[] = []
          if (has('config:update')) actions.push({ key: 'edit', label: t('common.edit'), icon: <Pencil className="size-4" aria-hidden="true" />, disabled: !isPlatform, onSelect: () => openForm(row) })
          if (has('config:delete')) actions.push({ key: 'delete', label: t('common.delete'), icon: <Trash2 className="size-4" aria-hidden="true" />, disabled: !isPlatform, onSelect: () => void remove([row.id]), destructive: true })
          return <RowActions actions={actions} primaryKey="edit" />
        }}
      />

      <ResponsiveDialog side="right"
        open={open}
        onOpenChange={setOpen}
        title={editing ? t('sysConfig.edit') : t('sysConfig.create')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="sys-config-form" disabled={!isPlatform || save.isPending}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <Form {...form}>
          <FormLayout id="sys-config-form" onSubmit={submit}>
            <FormGrid>
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('sysConfig.name')}</FormLabel>
                    <FormControl>
                      <Input {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="key"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('sysConfig.key')}</FormLabel>
                    <FormControl>
                      <Input {...field} disabled={!!editing} placeholder="site.name" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('sysConfig.type')}</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {CONFIG_VALUE_TYPES.map((v) => (
                          <SelectItem key={v} value={v}>
                            {t(`sysConfig.types.${v}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormGridFull>
                <SwitchField control={form.control} name="isPublic" label={t('sysConfig.isPublic')} />
              </FormGridFull>
              <FormGridFull>
                {type === 'boolean' ? (
                  /* 布尔值的存储形态是 'true'/'false' 字符串：用 SwitchField 的 valueOn/valueOff 指定 */
                  <SwitchField control={form.control} name="value" label={t('sysConfig.value')} valueOn="true" valueOff="false" />
                ) : (
                  <FormField
                    control={form.control}
                    name="value"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t('sysConfig.value')}</FormLabel>
                        <FormControl>
                          {type === 'json' ? <JsonInput {...field} objectOnly={false} rows={4} /> : <Input {...field} type={type === 'number' ? 'number' : 'text'} />}
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}
              </FormGridFull>
              <FormGridFull>
                <FormField
                  control={form.control}
                  name="remark"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('common.remark')}</FormLabel>
                      <FormControl>
                        <Textarea rows={2} {...field} value={field.value ?? ''} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </FormGridFull>
            </FormGrid>
          </FormLayout>
        </Form>
      </ResponsiveDialog>
    </div>
  )
}
