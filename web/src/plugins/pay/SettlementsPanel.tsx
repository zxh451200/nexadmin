import { useState } from 'react'
import { CheckCircle2, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { parseISO } from 'date-fns'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { DatePicker } from '@/framework/components/DatePicker'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { useConfirmSettlement, useGenerateSettlements, useSettlements, type PaySettlement, type SettlementStatus } from './api'
import { formatMoney, formatTime } from './format'
import { ALL } from './shared'

const settlementVariant = (s: SettlementStatus): 'secondary' | 'info' | 'success' =>
  s === 'paid' ? 'success' : s === 'confirmed' ? 'info' : 'secondary'

export function SettlementsPanel() {
  const { t, i18n } = useTranslation()
  const confirm = useConfirm()
  const [status, setStatus] = useState<string | undefined>(undefined)
  const [generateOpen, setGenerateOpen] = useState(false)
  const { data = [], isLoading, isFetching, isError, refetch } = useSettlements({ status })
  const confirmSettlement = useConfirmSettlement()

  const onConfirm = async (s: PaySettlement) => {
    if (!(await confirm({ destructive: true, description: t('plugin_pay.settle.confirmHint', { period: `${s.periodStart} ~ ${s.periodEnd}` }) }))) return
    try {
      await confirmSettlement.mutateAsync(s.id)
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const columns: Column<PaySettlement>[] = [
    {
      key: 'period',
      title: t('plugin_pay.settle.period'),
      mobile: 'title',
      render: (s) => (
        <div>
          <span className="num font-medium text-foreground">
            {s.periodStart} ~ {s.periodEnd}
          </span>
          <div className="text-xs text-muted-foreground">{s.subjectId || t('plugin_pay.settle.defaultSubject')}</div>
        </div>
      ),
    },
    { key: 'gross', title: t('plugin_pay.stats.gmv'), align: 'end', render: (s) => <span className="num">{formatMoney(s.grossMinor, s.currency)}</span> },
    { key: 'commission', title: t('plugin_pay.settle.commission'), align: 'end', render: (s) => <span className="num">{formatMoney(s.commissionMinor, s.currency)}</span> },
    { key: 'refund', title: t('plugin_pay.stats.refunded'), align: 'end', render: (s) => <span className="num">{formatMoney(s.refundMinor, s.currency)}</span> },
    { key: 'fee', title: t('plugin_pay.stats.fee'), align: 'end', render: (s) => <span className="num">{formatMoney(s.feeMinor, s.currency)}</span> },
    { key: 'net', title: t('plugin_pay.stats.net'), align: 'end', render: (s) => <span className="num font-medium">{formatMoney(s.netMinor, s.currency)}</span> },
    { key: 'orders', title: t('plugin_pay.stats.orders'), align: 'end', render: (s) => <span className="num">{s.orderCount}</span> },
    { key: 'status', title: t('plugin_pay.fields.status'), mobile: 'sub', render: (s) => <Badge variant={settlementVariant(s.status)}>{t(`plugin_pay.settlementStatus.${s.status}`)}</Badge> },
    {
      key: 'createdAt',
      title: t('plugin_pay.fields.createdAt'),
      render: (s) => <span className="num text-xs text-muted-foreground">{formatTime(s.createdAt, i18n.language)}</span>,
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={status ?? ALL} onValueChange={(v) => setStatus(v === ALL ? undefined : v)}>
          <SelectTrigger className="w-40" aria-label={t('plugin_pay.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('plugin_pay.filter.allStatuses')}</SelectItem>
            {(['draft', 'confirmed', 'paid'] as const).map((s) => (
              <SelectItem key={s} value={s}>
                {t(`plugin_pay.settlementStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <DataTable
        columns={columns}
        data={data}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => void refetch()}
        retrying={isFetching}
        hasFilters={!!status}
        columnSettingsKey="plugin-pay-settlements"
        emptyText={t('plugin_pay.empty')}
        toolbar={
          <Can perm="pay:settle">
            <Button onClick={() => setGenerateOpen(true)}>
              <Plus aria-hidden="true" />
              {t('plugin_pay.settle.generate')}
            </Button>
          </Can>
        }
        rowActions={(s) =>
          s.status === 'draft' ? (
            <Can perm="pay:settle">
              <Button variant="ghost" size="icon" aria-label={t('plugin_pay.settle.confirm')} onClick={() => void onConfirm(s)}>
                <CheckCircle2 aria-hidden="true" />
              </Button>
            </Can>
          ) : null
        }
      />
      {generateOpen ? <GenerateDialog onClose={() => setGenerateOpen(false)} /> : null}
    </div>
  )
}

function GenerateDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const generate = useGenerateSettlements()
  const [subjectId, setSubjectId] = useState('')
  const [periodStart, setPeriodStart] = useState(() => ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1)))
  const [periodEnd, setPeriodEnd] = useState(() => ymd(new Date()))
  // 行内校验提示：提交未过时点亮（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const periodInvalid = !periodStart || !periodEnd || periodEnd < periodStart

  const submit = async () => {
    if (!periodStart || !periodEnd || periodEnd < periodStart) {
      setShowErrors(true)
      toast.error(t('plugin_pay.settle.invalidPeriod'))
      return
    }
    setShowErrors(false)
    try {
      await generate.mutateAsync({ subjectId: subjectId.trim(), periodStart, periodEnd })
      toast.success(t('common.operateSuccess'))
      onClose()
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={t('plugin_pay.settle.generate')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()}>{t('common.confirm')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <label className="flex flex-col gap-1">
          {t('plugin_pay.fields.subject')}
          <Input value={subjectId} onChange={(e) => setSubjectId(e.target.value)} placeholder={t('plugin_pay.settle.defaultSubject')} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span>
              {t('plugin_pay.settle.periodStart')}
              <RequiredMark />
            </span>
            <DatePicker value={periodStart} onChange={setPeriodStart} allowClear={false} toDate={periodEnd ? parseISO(periodEnd) : undefined} />
          </label>
          <label className="flex flex-col gap-1">
            <span>
              {t('plugin_pay.settle.periodEnd')}
              <RequiredMark />
            </span>
            <DatePicker value={periodEnd} onChange={setPeriodEnd} allowClear={false} fromDate={periodStart ? parseISO(periodStart) : undefined} />
          </label>
        </div>
        {showErrors && periodInvalid ? <p className="text-xs text-destructive">{t('plugin_pay.settle.invalidPeriod')}</p> : null}
      </div>
    </ResponsiveDialog>
  )
}

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
