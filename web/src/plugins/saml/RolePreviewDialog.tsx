import { useEffect, useState } from 'react'
import { Loader2, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Textarea } from '@/framework/ui/textarea'
import { previewRoles, type SamlSource, type RolePreview } from './api'

export function RolePreviewDialog({ source, onClose }: { source: SamlSource | null; onClose: () => void }) {
  const { t } = useTranslation()
  const [groups, setGroups] = useState('')
  const [userId, setUserId] = useState('')
  const [result, setResult] = useState<RolePreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!source) return
    setGroups('')
    setUserId('')
    setResult(null)
    setError('')
  }, [source])

  const run = async () => {
    if (!source) return
    setBusy(true)
    setError('')
    try {
      setResult(
        await previewRoles(source.id, {
          groups: groups.split('\n').filter((group) => group !== ''),
          userId: userId.trim() || undefined,
        }),
      )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const row = (key: string, values: string[]) => (
    <div className="grid gap-1 sm:grid-cols-[7rem_1fr] sm:items-start sm:gap-3">
      <span className="text-sm text-muted-foreground">{t(`plugin_saml.rolePreview.${key}`)}</span>
      <code className="min-w-0 break-all rounded bg-muted px-2 py-1 text-xs">
        {values.length > 0 ? values.join(', ') : '—'}
      </code>
    </div>
  )

  return (
    <ResponsiveDialog
      open={!!source}
      onOpenChange={(open) => !open && onClose()}
      title={t('plugin_saml.rolePreview.title')}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
          <Button type="button" onClick={() => void run()} disabled={busy || groups.split('\n').length > 1000}>
            {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Users aria-hidden="true" />}
            {t('plugin_saml.rolePreview.run')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">{t('plugin_saml.rolePreview.hint')}</p>
        <div className="space-y-2">
          <label htmlFor="saml-preview-groups" className="text-sm font-medium">
            {t('plugin_saml.rolePreview.groups')}
          </label>
          <Textarea
            id="saml-preview-groups"
            rows={5}
            value={groups}
            onChange={(e) => setGroups(e.target.value)}
            placeholder={t('plugin_saml.rolePreview.groupsPlaceholder')}
            className="font-mono text-xs"
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="saml-preview-user" className="text-sm font-medium">
            {t('plugin_saml.rolePreview.userId')}
          </label>
          <Input
            id="saml-preview-user"
            value={userId}
            inputMode="numeric"
            onChange={(e) => setUserId(e.target.value)}
            placeholder={t('plugin_saml.rolePreview.userIdHint')}
          />
        </div>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {result ? (
          <div className="space-y-3 rounded-md border border-border p-3">
            <Badge variant={result.allowed ? 'success' : 'destructive'}>
              {t(result.allowed ? 'plugin_saml.rolePreview.allowed' : 'plugin_saml.rolePreview.denied')}
            </Badge>
            {result.reason ? <p className="break-all text-xs text-destructive">{result.reason}</p> : null}
            {row('matchedGroups', result.matchedGroups)}
            {row('desiredRoles', result.desiredRoles)}
            {row('previousRoles', result.previousRoles)}
            {row('wouldAdd', result.wouldAdd)}
            {row('wouldRemove', result.wouldRemove)}
            {row('unavailableRoles', result.unavailableRoles)}
            {!result.userScoped ? <p className="text-xs text-muted-foreground">{t('plugin_saml.rolePreview.noUser')}</p> : null}
            {!result.syncRolesOnLogin ? <p className="text-xs text-muted-foreground">{t('plugin_saml.rolePreview.syncOff')}</p> : null}
          </div>
        ) : null}
      </div>
    </ResponsiveDialog>
  )
}
