import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/framework/ui/card'
import { DataTable } from '@/framework/components/DataTable'
import { usePermission } from '@/framework/auth/usePermission'
import { useCreateToken, useRevokeToken, useTokens } from './api'

const SCIM_BASE_PATH = '/api/v1/plugins/scim/v2'

export default function ScimPage() {
  const { t } = useTranslation()
  // 建发/撤销走 scim:token（与 list 分开授权）：没授权就收掉按钮，而不是点了吃 403
  const { has } = usePermission()
  const confirm = useConfirm()
  const canManage = has('scim:token')
  const q = useTokens()
  const create = useCreateToken()
  const revoke = useRevokeToken()
  const [name, setName] = useState('')
  const [newToken, setNewToken] = useState('')
  const [copied, setCopied] = useState(false)
  const rows = q.data?.list ?? []
  const baseUrl = `${window.location.origin}${SCIM_BASE_PATH}`

  const copyBase = async () => {
    try {
      await navigator.clipboard.writeText(baseUrl)
      setCopied(true)
      toast.success(t('plugin_scim.connection.copied'))
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  // 撤销是危险操作（现有集成立刻失效）：与全站危险操作同一套 useConfirm 确认
  const revokeToken = async (id: string, tokenName: string) => {
    if (
      !(await confirm({
        destructive: true,
        description: t('plugin_scim.revokeConfirm', { name: tokenName }),
      }))
    ) {
      return
    }
    await revoke.mutateAsync(id)
    toast.success(t('common.operateSuccess'))
  }

  const fmt = (v: string | undefined | null) => (v ? new Date(v).toLocaleString() : t('plugin_scim.never'))

  return (
    <PageContainer>
      <PageHeader title={t('plugin_scim.title')} description={t('plugin_scim.description')} />
      {/* 接入信息：IdP（Entra ID / Okta 等）供应配置要填的 Base URL 与鉴权方式，
          没这块管理员拿到 Token 也不知道往哪贴 */}
      <Card>
        <CardHeader>
          <CardTitle>{t('plugin_scim.connection.title')}</CardTitle>
          <CardDescription>{t('plugin_scim.connection.description')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground">{t('plugin_scim.connection.baseUrl')}</span>
            <div className="flex items-center gap-1">
              <code className="min-w-0 flex-1 wrap-break-word rounded bg-muted px-2 py-1">{baseUrl}</code>
              <Button type="button" variant="ghost" size="icon" className="size-9 md:size-8" aria-label={t('plugin_scim.connection.copy')} onClick={() => void copyBase()}>
                {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <span className="text-muted-foreground">{t('plugin_scim.connection.auth')}</span>
              <code className="rounded bg-muted px-2 py-1">{t('plugin_scim.connection.authValue')}</code>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-muted-foreground">{t('plugin_scim.connection.probe')}</span>
              <code className="wrap-break-word rounded bg-muted px-2 py-1">GET {SCIM_BASE_PATH}/ServiceProviderConfig</code>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t('plugin_scim.connection.hint')}</p>
        </CardContent>
      </Card>
      {canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('plugin_scim.tokenName')} className="max-w-xs" />
          <Button
            disabled={!name.trim() || create.isPending}
            onClick={() =>
              create.mutate(name.trim(), {
                onSuccess: (v) => {
                  setNewToken(v.token)
                  setName('')
                  toast.success(t('common.operateSuccess'))
                },
              })
            }
          >
            {create.isPending ? t('common.loading') : t('plugin_scim.createToken')}
          </Button>
          {newToken && <code className="max-w-full break-all rounded bg-muted px-2 py-1 text-sm">{newToken}</code>}
        </div>
      ) : null}
      <DataTable
        data={rows}
        loading={q.isLoading}
        isError={q.isError}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
        total={q.data?.total}
        columnSettingsKey="plugin-scim-tokens"
        emptyText={t('plugin_scim.empty')}
        rowKey="id"
        columns={[
          { key: 'name', title: t('plugin_scim.columns.name') },
          { key: 'createdAt', title: t('plugin_scim.columns.createdAt'), render: (row) => fmt(row.createdAt) },
          { key: 'lastUsed', title: t('plugin_scim.columns.lastUsed'), render: (row) => fmt(row.lastUsed) },
          { key: 'revoked', title: t('plugin_scim.columns.revoked'), render: (row) => (
            <Badge variant={row.revoked ? 'destructive' : 'success'}>
              {row.revoked ? t('plugin_scim.columns.revoked') : t('plugin_scim.active')}
            </Badge>
          ) },
          { key: 'actions', title: t('plugin_scim.columns.actions'), render: (row) => (
            canManage ? (
              <Button
                variant="outline"
                size="sm"
                disabled={row.revoked || revoke.isPending}
                onClick={() => void revokeToken(row.id, row.name)}
              >
                {t('plugin_scim.revoke')}
              </Button>
            ) : null
          ) },
        ]}
      />
    </PageContainer>
  )
}
