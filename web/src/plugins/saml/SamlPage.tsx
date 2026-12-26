import { useState } from 'react'
import { Download, KeyRound, Loader2, Pencil, Plug, Plus, RefreshCw, Settings2, ShieldCheck, Trash2, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { EmptyState } from '@/framework/components/EmptyState'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Card } from '@/framework/ui/card'
import { Switch } from '@/framework/ui/switch'
import { refreshMetadata, useDeleteSource, useSetEnabled, useSources, useTestSource, type SamlSource, type TestResult } from './api'
import SourceFormDialog from './SourceFormDialog'
import GovernanceDialog from './GovernanceDialog'
import { CopyButton, ValueRow } from './shared'
import { TestDialog } from './TestDialog'
import { CertDialog } from './CertDialog'
import { RolePreviewDialog } from './RolePreviewDialog'

function CertStatus({ idp }: { idp: SamlSource['idp'] }) {
  const { t } = useTranslation()
  if (!idp?.certNotAfter || idp.certCount === 0) return null
  const date = new Date(idp.certNotAfter).toLocaleDateString()
  if (idp.certExpired) return <Badge variant="destructive">{t('plugin_saml.cert.expired', { date })}</Badge>
  if (idp.certExpiringSoon) return <Badge variant="warning">{t('plugin_saml.cert.expiring', { date })}</Badge>
  return <Badge variant="success">{t('plugin_saml.cert.ok', { date })}</Badge>
}

function MetadataStatus({ idp }: { idp: SamlSource['idp'] }) {
  const { t } = useTranslation()
  if (idp?.metadataExpired) return <Badge variant="destructive">{t('plugin_saml.metadata.expired')}</Badge>
  if (idp?.metadataStale) return <Badge variant="warning">{t('plugin_saml.metadata.stale')}</Badge>
  return null
}

export default function SamlPage() {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const qc = useQueryClient()
  const { data = [], isLoading, error: loadError, refetch: reloadSources } = useSources()
  const setEnabled = useSetEnabled()
  const remove = useDeleteSource()
  const test = useTestSource()
  const [editing, setEditing] = useState<SamlSource | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [testResult, setTestResult] = useState<TestResult | null>(null)
  const [certSource, setCertSource] = useState<SamlSource | null>(null)
  const [previewSource, setPreviewSource] = useState<SamlSource | null>(null)
  const [governanceSource, setGovernanceSource] = useState<SamlSource | null>(null)
  const [refreshing, setRefreshing] = useState<string | null>(null)

  const openForm = (s: SamlSource | null) => {
    setEditing(s)
    setFormOpen(true)
  }
  const onDelete = async (s: SamlSource) => {
    if (!(await confirm({ destructive: true, description: t('plugin_saml.deleteConfirm', { name: s.name }) }))) return
    try {
      await remove.mutateAsync(s.id)
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const onToggle = async (s: SamlSource, enabled: boolean) => {
    try {
      await setEnabled.mutateAsync({ id: s.id, enabled })
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  const onRefresh = async (s: SamlSource) => {
    setRefreshing(s.id)
    try {
      const r = await refreshMetadata(s.id)
      toast.success(r.changed ? t('plugin_saml.refresh.changed') : t('plugin_saml.refresh.unchanged'))
      void qc.invalidateQueries({ queryKey: ['plugin_saml'] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setRefreshing(null)
    }
  }
  const onTest = async (s: SamlSource) => {
    try {
      setTestResult(await test.mutateAsync(s.id))
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const newButton = (
    <Can perm="saml:edit">
      <Button onClick={() => openForm(null)}>
        <Plus aria-hidden="true" />
        {t('plugin_saml.add')}
      </Button>
    </Can>
  )

  return (
    <PageContainer>
      {/* 新建入口放列表工具行左侧（与全站列表页同一口径），不悬浮在标题右侧 */}
      <PageHeader title={t('plugin_saml.title')} description={t('plugin_saml.description')} />

      {loadError ? (
        <div className="space-y-3 rounded-md border border-destructive/40 bg-destructive/5 p-4">
          <p className="text-sm text-destructive">{loadError.message}</p>
          <Button type="button" variant="outline" onClick={() => void reloadSources()}>
            <RefreshCw aria-hidden="true" />
            {t('plugin_saml.btn.retry')}
          </Button>
        </div>
      ) : isLoading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="animate-spin" aria-hidden="true" />
          {t('common.loading')}
        </div>
      ) : data.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="size-6" aria-hidden="true" />}
          title={t('plugin_saml.empty')}
          action={newButton}
          description={
            <div className="space-y-2">
              <p>{t('plugin_saml.emptyHint')}</p>
              <ol className="mx-auto max-w-sm list-decimal space-y-1 ps-5 text-start text-xs">
                <li>{t('plugin_saml.emptySteps.get')}</li>
                <li>{t('plugin_saml.emptySteps.create')}</li>
                <li>{t('plugin_saml.emptySteps.enable')}</li>
              </ol>
            </div>
          }
        />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">{newButton}</div>
          {data.map((s) => (
            <Card key={s.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="font-medium">{s.name}</span>
                <Badge variant={s.enabled ? 'success' : 'secondary'}>
                  {s.enabled ? t('plugin_saml.on') : t('plugin_saml.off')}
                </Badge>
                <CertStatus idp={s.idp} />
                <MetadataStatus idp={s.idp} />
                <div className="ms-auto flex flex-wrap items-center gap-1">
                  <Can
                    perm="saml:edit"
                    fallback={
                      <span className="px-2 text-xs text-muted-foreground">
                        {s.enabled ? t('plugin_saml.on') : t('plugin_saml.off')}
                      </span>
                    }
                  >
                    <Switch
                      checked={s.enabled}
                      disabled={setEnabled.isPending && setEnabled.variables?.id === s.id}
                      aria-label={t('plugin_saml.fields.enabled')}
                      onCheckedChange={(v) => void onToggle(s, v)}
                    />
                  </Can>
                  <Can perm="saml:edit">
                    <Button variant="outline" size="sm" disabled={test.isPending} onClick={() => void onTest(s)}>
                      <Plug className="size-4" aria-hidden="true" />
                      {t('plugin_saml.btn.test')}
                    </Button>
                  </Can>
                  <Can perm="saml:edit">
                    <Button variant="ghost" size="icon" aria-label={t('common.edit')} title={t('common.edit')} onClick={() => openForm(s)}>
                      <Pencil aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive"
                      aria-label={t('common.delete')}
                      title={t('common.delete')}
                      onClick={() => void onDelete(s)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </Can>
                </div>
              </div>

              {s.idp?.error ? (
                <p className="text-sm text-destructive">{s.idp.error}</p>
              ) : (
                <div className="grid gap-1.5 md:grid-cols-2">
                  <ValueRow label={t('plugin_saml.fields.idpEntityId')} value={s.idp?.entityId} />
                  <ValueRow
                    label={t('plugin_saml.fields.idpSso')}
                    value={
                      s.idp?.ssoUrl
                        ? `${s.idp.ssoUrl}${s.idp.ssoBinding ? ` (${t(`plugin_saml.binding.${s.idp.ssoBinding}`)})` : ''}`
                        : ''
                    }
                  />
                  <ValueRow
                    label={t('plugin_saml.fields.idpSlo')}
                    value={
                      s.idp?.sloUrl
                        ? `${s.idp.sloUrl}${s.idp.sloBinding ? ` (${t(`plugin_saml.binding.${s.idp.sloBinding}`)})` : ''}`
                        : ''
                    }
                  />
                  <ValueRow label={t('plugin_saml.fields.metadataSource')} value={s.idpMetadataUrl || t('plugin_saml.source.pasted')} />
                  {s.metadataRefreshedAt ? (
                    <ValueRow
                      label={t('plugin_saml.fields.lastSync')}
                      value={new Date(s.metadataRefreshedAt).toLocaleString()}
                    />
                  ) : null}
                </div>
              )}

              <div className="space-y-1.5 border-t border-border pt-3">
                {s.externalBaseUrl ? <ValueRow label={t('plugin_saml.fields.externalBaseUrl')} value={s.externalBaseUrl} /> : null}
                <ValueRow label={t('plugin_saml.fields.spEntityId')} value={s.sp?.entityId}>
                  <CopyButton text={s.sp?.entityId ?? ''} label={t('plugin_saml.btn.copy')} />
                </ValueRow>
                <ValueRow label={t('plugin_saml.fields.acs')} value={s.sp?.acsUrl}>
                  <CopyButton text={s.sp?.acsUrl ?? ''} label={t('plugin_saml.btn.copy')} />
                </ValueRow>
                <ValueRow label={t('plugin_saml.fields.metadata')} value={s.sp?.metadataUrl}>
                  <CopyButton text={s.sp?.metadataUrl ?? ''} label={t('plugin_saml.btn.copy')} />
                  <Button
                    variant="ghost"
                    size="icon"
                    asChild
                    aria-label={t('plugin_saml.btn.downloadMetadata')}
                    title={t('plugin_saml.btn.downloadMetadata')}
                  >
                    <a href={`${s.sp?.metadataUrl ?? ''}?download=1`} target="_blank" rel="noreferrer">
                      <Download aria-hidden="true" />
                    </a>
                  </Button>
                </ValueRow>
                <ValueRow label={t('plugin_saml.fields.loginUrl')} value={s.sp?.loginUrl}>
                  <CopyButton text={s.sp?.loginUrl ?? ''} label={t('plugin_saml.btn.copyLogin')} />
                </ValueRow>
                <ValueRow label={t('plugin_saml.fields.slo')} value={s.sp?.sloUrl}>
                  <CopyButton text={s.sp?.sloUrl ?? ''} label={t('plugin_saml.btn.copy')} />
                </ValueRow>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Can perm="saml:edit">
                    <Button variant="outline" size="sm" onClick={() => setPreviewSource(s)}>
                      <Users aria-hidden="true" />
                      {t('plugin_saml.btn.previewRoles')}
                    </Button>
                  </Can>
                  <Button variant="outline" size="sm" onClick={() => setCertSource(s)}>
                    <ShieldCheck aria-hidden="true" />
                    {t('plugin_saml.btn.viewCert')}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setGovernanceSource(s)}>
                    <Settings2 aria-hidden="true" />
                    {t('plugin_saml.governance.open')}
                  </Button>
                  {s.idpMetadataUrl ? (
                    <Can perm="saml:edit">
                      <Button variant="outline" size="sm" disabled={refreshing === s.id} onClick={() => void onRefresh(s)}>
                        {refreshing === s.id ? (
                          <Loader2 className="animate-spin" aria-hidden="true" />
                        ) : (
                          <RefreshCw aria-hidden="true" />
                        )}
                        {t('plugin_saml.btn.refreshMetadata')}
                      </Button>
                    </Can>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="min-w-0 max-w-full [overflow-wrap:anywhere]">
                  {t('plugin_saml.summary.attrs')}: {[s.attrUsername, s.attrEmail, s.attrNickname, s.attrPhone, s.attrExternalId, s.attrGroups].filter(Boolean).join(' / ')}
                </span>
                <span className="min-w-0 max-w-full [overflow-wrap:anywhere]">
                  {t('plugin_saml.summary.policy')}:{' '}
                  {[
                    s.autoCreate ? t('plugin_saml.summary.autoCreate') : null,
                    s.matchExisting ? t('plugin_saml.summary.matchExisting') : null,
                    s.matchProvisionedExternalId ? t('plugin_saml.summary.matchExternalId') : null,
                    s.defaultRole ? t('plugin_saml.summary.defaultRole', { role: s.defaultRole }) : null,
                    s.requireMappedGroup ? t('plugin_saml.summary.requireGroup') : null,
                    s.syncRolesOnLogin ? t('plugin_saml.summary.roleSync') : null,
                    s.revokeRolesOnEmptyGroups ? t('plugin_saml.summary.revokeEmptyRoles') : null,
                    s.forceAuthn ? t('plugin_saml.summary.forceAuthn') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {s.allowIdpInitiated ? <span className="min-w-0 max-w-full [overflow-wrap:anywhere]">{t('plugin_saml.summary.idpInitiated')}</span> : null}
                {s.requireAuthnContext && s.authnContextClassRef ? (
                  <span className="min-w-0 max-w-full [overflow-wrap:anywhere]">{t('plugin_saml.summary.authnContext', { value: s.authnContextClassRef })}</span>
                ) : null}
                {s.requireSignedResponseForCBC || s.rejectUnknownConditions ? (
                  <span className="min-w-0 max-w-full [overflow-wrap:anywhere]">
                    {t('plugin_saml.summary.hardening')}:{' '}
                    {[
                      s.requireSignedResponseForCBC ? t('plugin_saml.summary.signedCBC') : null,
                      s.rejectUnknownConditions ? t('plugin_saml.summary.unknownConditions') : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                ) : null}
              </div>
            </Card>
          ))}
        </div>
      )}

      <SourceFormDialog open={formOpen} onOpenChange={setFormOpen} editing={editing} />
      <TestDialog result={testResult} onClose={() => setTestResult(null)} />
      <CertDialog source={certSource} onClose={() => setCertSource(null)} />
      <RolePreviewDialog source={previewSource} onClose={() => setPreviewSource(null)} />
      <GovernanceDialog source={governanceSource} onClose={() => setGovernanceSource(null)} />
    </PageContainer>
  )
}
