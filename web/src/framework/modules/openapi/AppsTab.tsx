import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Info, KeyRound, Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { ExportCsvButton } from '@/framework/components/export/ExportCsvButton'
import { api } from '@/framework/request/http'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Switch } from '@/framework/ui/switch'
import { fmtDateTime } from '../oper-log/format'
import { CopyButton } from '@/framework/components/CopyButton'
import { AppFormDialog } from './AppFormDialog'
import { AppSecretDialog, type AppSecretTarget } from './AppSecretDialog'
import { useDeleteOpenApp, useDeleteOpenApps, useOpenApps, useResetOpenAppSecret, useSetOpenAppEnabled, fetchAllOpenApps, type OpenApp } from './api'

export function AppsTab() {
  const { t, i18n } = useTranslation()
  const confirm = useConfirm()
  const { has } = usePermission()
  const canEdit = has('openapi:edit')
  const { data, isLoading, isError, isFetching, refetch } = useOpenApps()
  const setEnabled = useSetOpenAppEnabled()
  const remove = useDeleteOpenApp()
  const removeBatch = useDeleteOpenApps()
  const reset = useResetOpenAppSecret()
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<OpenApp | null>(null)
  const [secret, setSecret] = useState<AppSecretTarget | null>(null)
  const [selected, setSelected] = useState<string[]>([])

  const { data: roles } = useQuery({
    queryKey: ['openapi', 'role-options'],
    queryFn: () => api.get<{ id: string; name: string }[]>('/roles/options', undefined, { silent: true }),
  })
  const roleName = useMemo(() => new Map((roles ?? []).map((r) => [r.id, r.name])), [roles])

  const openForm = (a: OpenApp | null) => {
    setEditing(a)
    setFormOpen(true)
  }

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const rows = data ?? []
  const selectedRows = rows.filter((a) => selected.includes(a.id))

  // 单条与批量共用：数组就走 ?ids= 的批量端点，后端 0 命中报 404、越权 id 不计入实删数
  const onDelete = async (target: OpenApp | OpenApp[]) => {
    const list = Array.isArray(target) ? target : [target]
    const description = Array.isArray(target)
      ? t('openapi.apps.deleteBatchConfirm', { count: list.length })
      : t('openapi.apps.deleteConfirm', { name: list[0].name })
    if (!(await confirm({ destructive: true, title: t('common.delete'), description }))) return
    try {
      if (Array.isArray(target)) await removeBatch.mutateAsync(list.map((a) => a.id))
      else await remove.mutateAsync(list[0].id)
      setSelected((ids) => ids.filter((id) => !list.some((a) => a.id === id)))
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const onReset = async (a: OpenApp) => {
    if (!(await confirm({ destructive: true, title: t('openapi.apps.resetSecret'), description: t('openapi.apps.resetConfirm', { name: a.name }) }))) return
    try {
      const res = await reset.mutateAsync(a.id)
      setSecret({ app: a, appSecret: res.appSecret })
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const columns: Column<OpenApp>[] = [
    {
      key: 'name',
      title: t('openapi.apps.fields.name'),
      mobile: 'title',
      render: (a) => <span className="font-medium text-foreground">{a.name}</span>,
    },
    {
      key: 'appKey',
      title: t('openapi.apps.fields.appKey'),
      mobile: 'sub',
      render: (a) => (
        <span className="inline-flex items-center gap-1">
          <code className="max-w-[12rem] truncate font-mono text-xs" title={a.appKey}>
            {a.appKey}
          </code>
          <CopyButton text={a.appKey} label={`${t('sso.copy')} ${t('openapi.apps.fields.appKey')}`} />
        </span>
      ),
    },
    {
      key: 'enabled',
      title: t('openapi.apps.fields.enabled'),
      render: (a) => (
        <span className="inline-flex min-h-9 items-center md:min-h-0">
          <Switch
            checked={a.enabled}
            disabled={!canEdit || setEnabled.isPending}
            aria-label={`${t('openapi.apps.fields.enabled')}: ${a.name}`}
            onCheckedChange={(on) => run(() => setEnabled.mutateAsync({ id: a.id, enabled: on }))}
          />
        </span>
      ),
    },
    {
      key: 'roles',
      title: t('openapi.apps.fields.roles'),
      render: (a) => {
        if (a.roleIds.length === 0) return <span className="text-muted-foreground">-</span>
        // 角色多时收进「+N」；角色被删时兜底是原始 id——截断显示，悬停看全量
        const names = a.roleIds.map((id) => roleName.get(id) ?? `${id.slice(0, 8)}…`)
        return (
          <div className="flex max-w-56 flex-wrap gap-1" title={names.join(t('common.listSeparator'))}>
            {names.slice(0, 2).map((n, i) => (
              <Badge key={a.roleIds[i]} variant="secondary">
                {n}
              </Badge>
            ))}
            {names.length > 2 ? <Badge variant="outline">+{names.length - 2}</Badge> : null}
          </div>
        )
      },
    },
    {
      key: 'ipAllow',
      title: t('openapi.apps.fields.ipAllow'),
      render: (a) =>
        a.ipAllow.length === 0 ? (
          <Badge variant="outline">{t('openapi.apps.ipUnlimited')}</Badge>
        ) : (
          <span className="num">{t('openapi.apps.ipCount', { count: a.ipAllow.length })}</span>
        ),
    },
    {
      key: 'rateLimit',
      title: t('openapi.apps.fields.rateLimit'),
      render: (a) =>
        a.rateLimit > 0 ? (
          <span className="num">{t('openapi.apps.rateQuota', { limit: a.rateLimit, window: a.rateWindowSec })}</span>
        ) : (
          <span className="text-muted-foreground">{t('openapi.apps.rateUnlimited')}</span>
        ),
    },
    {
      key: 'lastUsedAt',
      title: t('openapi.apps.fields.lastUsedAt'),
      render: (a) => (a.lastUsedAt ? <span className="num">{fmtDateTime(a.lastUsedAt, i18n.language)}</span> : <span className="text-muted-foreground">{t('openapi.neverUsed')}</span>),
    },
    {
      key: 'createdAt',
      title: t('openapi.apps.fields.createdAt'),
      render: (a) => <span className="num">{fmtDateTime(a.createdAt, i18n.language)}</span>,
    },
  ]

  return (
    <>
      <DataTable
        columns={columns}
        columnSettingsKey="openapiApps"
        data={data ?? []}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => refetch()}
        retrying={isFetching}
        total={rows.length}
        pagination={false}
        emptyText={t('openapi.apps.empty')}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <Can perm="openapi:edit">
              <Button onClick={() => openForm(null)}>
                <Plus aria-hidden="true" />
                {t('openapi.apps.create')}
              </Button>
            </Can>
            {/* 导出走列表同一个接口：AppSecret / 密钥密文不在列表返回里，这里也就无从带出 */}
            <ExportCsvButton
              perm="openapi:list"
              filename="openapi-apps"
              getRows={fetchAllOpenApps}
              columns={[
                { header: t('openapi.apps.fields.name'), value: (a) => a.name },
                { header: t('openapi.apps.fields.appKey'), value: (a) => a.appKey },
                { header: t('openapi.apps.fields.description'), value: (a) => a.description },
                { header: t('openapi.apps.fields.roles'), value: (a) => a.roleIds.map((id) => roleName.get(id) ?? id).join(' | ') },
                { header: t('openapi.apps.fields.enabled'), value: (a) => (a.enabled ? t('common.yes') : t('common.no')) },
                { header: t('openapi.apps.fields.ipAllow'), value: (a) => (a.ipAllow.length ? a.ipAllow.join(' | ') : t('openapi.apps.ipUnlimited')) },
                { header: t('openapi.apps.fields.rateLimit'), value: (a) => (a.rateLimit > 0 ? t('openapi.apps.rateQuota', { limit: a.rateLimit, window: a.rateWindowSec }) : t('openapi.apps.rateUnlimited')) },
                { header: t('openapi.apps.fields.lastUsedAt'), value: (a) => (a.lastUsedAt ? fmtDateTime(a.lastUsedAt, i18n.language) : t('openapi.neverUsed')) },
                { header: t('openapi.apps.fields.createdAt'), value: (a) => fmtDateTime(a.createdAt, i18n.language) },
              ]}
            />
          </div>
        }
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="openapi:edit">
            <Button variant="destructive" size="sm" onClick={() => void onDelete(selectedRows.filter((a) => ids.includes(a.id)))}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        rowActions={(a) => (
          <>
            <Button variant="ghost" size="icon" aria-label={t('openapi.apps.guide.action')} onClick={() => setSecret({ app: a })}>
              <Info aria-hidden="true" />
            </Button>
            <Can perm="openapi:edit">
              <Button variant="ghost" size="icon" aria-label={t('common.edit')} onClick={() => openForm(a)}>
                <Pencil aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="icon" aria-label={t('openapi.apps.resetSecret')} onClick={() => onReset(a)}>
                <KeyRound aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="icon" className="text-destructive" aria-label={t('common.delete')} onClick={() => onDelete(a)}>
                <Trash2 aria-hidden="true" />
              </Button>
            </Can>
          </>
        )}
      />
      <AppFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing}
        onCreated={(app) => setSecret({ app, appSecret: app.appSecret })}
      />
      <AppSecretDialog target={secret} onOpenChange={(o) => !o && setSecret(null)} />
    </>
  )
}
