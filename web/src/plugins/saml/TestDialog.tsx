import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { type TestResult } from './api'

export function TestDialog({ result, onClose }: { result: TestResult | null; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <ResponsiveDialog
      open={!!result}
      onOpenChange={(o) => !o && onClose()}
      title={t('plugin_saml.test.title')}
      footer={
        <Button type="button" variant="outline" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {result ? (
        <div className="space-y-3">
          <div>
            {result.ok ? (
              <Badge variant="success">{t('plugin_saml.test.passed')}</Badge>
            ) : (
              <Badge variant="destructive">{t('plugin_saml.test.failed')}</Badge>
            )}
          </div>
          <ul className="space-y-3">
            {result.checks.map((check) => (
              <li key={check.key} className="flex items-start gap-2 text-sm">
                {check.ok ? (
                  check.warning ? (
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                  )
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <div className="font-medium">{t(`plugin_saml.test.check.${check.key}`)}</div>
                  {check.detail ? <div className="break-all text-xs text-muted-foreground">{check.detail}</div> : null}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </ResponsiveDialog>
  )
}
