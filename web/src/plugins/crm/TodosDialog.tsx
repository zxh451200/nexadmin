import { useTranslation } from 'react-i18next'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Skeleton } from '@/framework/ui/skeleton'
import { useCustomerTodos } from './api'

/**
 * 我的待跟进：到期未完成的跟进记录（可见性继承客户归属，后端按 owner 裁）。
 * 行动只有一个——去处理：点「查看客户」拉完整资料开详情面板。
 */
export function TodosDialog({
  open,
  onOpenChange,
  onOpenCustomer,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  onOpenCustomer: (id: string) => void
}) {
  const { t } = useTranslation()
  const { data, isLoading } = useCustomerTodos(open)
  const items = data?.items ?? []
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} size="lg" title={t('plugin_crm.todos.title')} description={t('plugin_crm.todos.hint')}>
      <div className="flex flex-col gap-3 p-4">
        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : !items.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('plugin_crm.todos.empty')}</p>
        ) : (
          <>
            {data && data.total > items.length ? (
              <p className="text-xs text-muted-foreground">{t('plugin_crm.todos.total', { total: data.total })}</p>
            ) : null}
            <ul className="divide-y divide-border">
              {items.map((td) => (
                <li key={td.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 py-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium text-foreground">{td.customerName}</span>
                      <Badge variant="outline">{t(`plugin_crm.activity.kind.${td.kind}`)}</Badge>
                      {td.overdue ? <Badge variant="destructive">{t('plugin_crm.todos.overdue')}</Badge> : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{td.content}</p>
                  </div>
                  <span className="num text-xs text-muted-foreground">{td.nextAt}</span>
                  <Button variant="outline" size="sm" onClick={() => onOpenCustomer(td.customerId)}>
                    {t('plugin_crm.todos.open')}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </ResponsiveDialog>
  )
}
