import { useTranslation } from 'react-i18next'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { useCustomerDuplicates } from './api'

/** 疑似重复巡检：手机号/证件号/信用代码同值多客户的分组，引导去合并。 */
export function DuplicatesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const { data: groups, isLoading } = useCustomerDuplicates(open)
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} size="lg" title={t('plugin_crm.duplicates.title')} description={t('plugin_crm.duplicates.hint')}>
      <div className="flex flex-col gap-3 p-4">
        {isLoading ? (
          <p className="text-xs text-muted-foreground">{t('common.loading')}</p>
        ) : !groups?.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('plugin_crm.duplicates.empty')}</p>
        ) : (
          groups.map((g) => (
            <div key={`${g.key}:${g.value}`} className="rounded-md border border-border">
              <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm">
                <Badge variant="warning">{t(`plugin_crm.duplicates.key.${g.key}`)}</Badge>
                <span className="num font-mono">{g.value}</span>
                <span className="text-xs text-muted-foreground">{t('plugin_crm.duplicates.count', { count: g.customers.length })}</span>
                <span className="ms-auto text-xs text-muted-foreground">{t('plugin_crm.duplicates.mergeHint')}</span>
              </div>
              <ul className="divide-y divide-border">
                {g.customers.map((cu) => (
                  <li key={cu.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-sm">
                    <span className="font-medium text-foreground">{cu.name}</span>
                    <span className="num text-xs text-muted-foreground">{cu.code || cu.id}</span>
                    <span className="text-xs text-muted-foreground">{t(`plugin_crm.type.${cu.type}`)}</span>
                    <span className="text-xs text-muted-foreground">{cu.owner ? t('plugin_crm.fields.owner') + ': ' + cu.owner : t('plugin_crm.pool.only')}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </div>
    </ResponsiveDialog>
  )
}
