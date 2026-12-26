import { useEffect, useState } from 'react'
import { Download, Loader2, RefreshCw, ShieldCheck, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Textarea } from '@/framework/ui/textarea'
import { getSPCert, importSPKey, promoteSPCert, rotateSPCert, type SamlSource, type SPCert, type CertDetails } from './api'
import { CopyButton, ValueRow } from './shared'

function CertDetailsPanel({ details }: { details: CertDetails }) {
  const { t } = useTranslation()
  const formatDate = (value: string) => new Date(value).toLocaleString()
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <div className="text-sm font-medium">{t('plugin_saml.cert.details')}</div>
      <ValueRow label={t('plugin_saml.cert.subject')} value={details.subject || '—'} />
      <ValueRow label={t('plugin_saml.cert.issuer')} value={details.issuer || '—'} />
      <ValueRow label={t('plugin_saml.cert.serial')} value={details.serialNumber} />
      <ValueRow label={t('plugin_saml.cert.validity')} value={`${formatDate(details.notBefore)} — ${formatDate(details.notAfter)}`} />
      <ValueRow label={t('plugin_saml.cert.algorithms')} value={`${details.publicKeyAlgorithm} / ${details.signatureAlgorithm}`} />
      <ValueRow label={t('plugin_saml.cert.sha256')} value={details.sha256Fingerprint}>
        <CopyButton text={details.sha256Fingerprint} label={t('plugin_saml.btn.copy')} />
      </ValueRow>
      <ValueRow label={t('plugin_saml.cert.sha1')} value={details.sha1Thumbprint}>
        <CopyButton text={details.sha1Thumbprint} label={t('plugin_saml.btn.copy')} />
      </ValueRow>
      <p className="text-xs text-muted-foreground">{t('plugin_saml.cert.thumbprintHint')}</p>
    </div>
  )
}

export function CertDialog({ source, onClose }: { source: SamlSource | null; onClose: () => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const qc = useQueryClient()
  const [data, setData] = useState<SPCert | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [rotating, setRotating] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importingBusy, setImportingBusy] = useState(false)
  const [importCert, setImportCert] = useState('')
  const [importKey, setImportKey] = useState('')
  const [promoting, setPromoting] = useState(false)

  useEffect(() => {
    if (!source) return
    setData(null)
    setErr(null)
    setLoading(true)
    getSPCert(source.id)
      .then(setData)
      .catch((e: Error) => setErr(e.message))
      .finally(() => setLoading(false))
  }, [source])

  const rotate = async () => {
    if (!source) return
    if (!(await confirm({ description: t('plugin_saml.cert.rotateConfirm', { name: source.name }) }))) return
    setRotating(true)
    try {
      setData(await rotateSPCert(source.id))
      toast.success(t('plugin_saml.cert.published'))
      void qc.invalidateQueries({ queryKey: ['plugin_saml'] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setRotating(false)
    }
  }

  // 两段式轮换第二步：确认 IdP 已导入新证书后再切换签名证书，旧证书自动保留 7 天做解密兜底。
  const promote = async () => {
    if (!source) return
    if (!(await confirm({ description: t('plugin_saml.cert.promoteConfirm', { name: source.name }) }))) return
    setPromoting(true)
    try {
      setData(await promoteSPCert(source.id))
      toast.success(t('plugin_saml.cert.promoted'))
      void qc.invalidateQueries({ queryKey: ['plugin_saml'] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setPromoting(false)
    }
  }

  const onImport = async () => {
    if (!source) return
    if (!(await confirm({ destructive: true, description: t('plugin_saml.cert.importConfirm', { name: source.name }) }))) return
    setImportingBusy(true)
    try {
      setData(await importSPKey(source.id, { cert: importCert, key: importKey }))
      setImporting(false)
      setImportCert('')
      setImportKey('')
      toast.success(t('plugin_saml.cert.imported'))
      void qc.invalidateQueries({ queryKey: ['plugin_saml'] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setImportingBusy(false)
    }
  }

  const download = () => {
    if (!data || !source) return
    const url = URL.createObjectURL(new Blob([data.cert], { type: 'application/x-pem-file' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${source.name}.crt`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <ResponsiveDialog
      open={!!source}
      onOpenChange={(o) => !o && onClose()}
      title={t('plugin_saml.cert.title')}
      size="lg"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Can perm="saml:edit">
            <Button type="button" variant="outline" onClick={() => void rotate()} disabled={rotating || !data || !!data.nextCert}>
              {rotating ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
              {t('plugin_saml.cert.publish')}
            </Button>
            {data?.nextCert ? (
              <Button type="button" onClick={() => void promote()} disabled={promoting}>
                {promoting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}
                {t('plugin_saml.cert.promote')}
              </Button>
            ) : null}
          </Can>
          <Button type="button" onClick={download} disabled={!data}>
            <Download aria-hidden="true" />
            {t('plugin_saml.cert.download')}
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="animate-spin" aria-hidden="true" />
          {t('common.loading')}
        </div>
      ) : err ? (
        <p className="text-sm text-destructive">{err}</p>
      ) : data ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">
              {t('plugin_saml.cert.expires', { date: new Date(data.notAfter).toLocaleString() })}
            </span>
            <CopyButton text={data.cert} label={t('plugin_saml.btn.copy')} />
          </div>
          <p className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs text-muted-foreground">
            {t('plugin_saml.cert.rotateHint')}
          </p>
          <CertDetailsPanel details={data.details} />
          {data.nextCert ? (
            <div className="space-y-2 rounded-md border border-info/40 bg-info/10 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium">{t('plugin_saml.cert.nextTitle')}</span>
                <CopyButton text={data.nextCert} label={t('plugin_saml.btn.copy')} />
              </div>
              <p className="text-xs text-muted-foreground">
                {t('plugin_saml.cert.nextHint', {
                  date: data.nextNotAfter ? new Date(data.nextNotAfter).toLocaleString() : '—',
                })}
              </p>
              {data.nextDetails ? (
                <ValueRow label={t('plugin_saml.cert.sha256')} value={data.nextDetails.sha256Fingerprint}>
                  <CopyButton text={data.nextDetails.sha256Fingerprint} label={t('plugin_saml.btn.copy')} />
                </ValueRow>
              ) : null}
            </div>
          ) : null}
          <pre className="max-h-80 overflow-auto rounded-md bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap break-all">
            {data.cert}
          </pre>
          {data.prevCert ? (
            <div className="space-y-2">
              <p className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                {t('plugin_saml.cert.prevHint', {
                  date: data.prevUntil ? new Date(data.prevUntil).toLocaleString() : '—',
                })}
              </p>
              {data.prevDetails ? (
                <ValueRow label={t('plugin_saml.cert.sha256')} value={data.prevDetails.sha256Fingerprint}>
                  <CopyButton text={data.prevDetails.sha256Fingerprint} label={t('plugin_saml.btn.copy')} />
                </ValueRow>
              ) : null}
            </div>
          ) : null}
          <div className="space-y-2 rounded-md border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">{t('plugin_saml.cert.importTitle')}</span>
              <Can perm="saml:edit">
                <Button type="button" variant="outline" size="sm" onClick={() => setImporting((v) => !v)}>
                  {importing ? t('common.cancel') : t('plugin_saml.cert.importToggle')}
                </Button>
              </Can>
            </div>
            {importing ? (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{t('plugin_saml.cert.importHint')}</p>
                <Textarea
                  rows={4}
                  spellCheck={false}
                  className="font-mono text-xs"
                  placeholder="-----BEGIN CERTIFICATE-----"
                  aria-label={t('plugin_saml.cert.importCert')}
                  value={importCert}
                  onChange={(e) => setImportCert(e.target.value)}
                />
                <Textarea
                  rows={4}
                  spellCheck={false}
                  className="font-mono text-xs"
                  placeholder="-----BEGIN PRIVATE KEY-----"
                  aria-label={t('plugin_saml.cert.importKey')}
                  value={importKey}
                  onChange={(e) => setImportKey(e.target.value)}
                />
                <Button
                  type="button"
                  onClick={() => void onImport()}
                  disabled={importingBusy || !importCert.trim() || !importKey.trim()}
                >
                  {importingBusy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Upload aria-hidden="true" />}
                  {t('plugin_saml.cert.importBtn')}
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </ResponsiveDialog>
  )
}
