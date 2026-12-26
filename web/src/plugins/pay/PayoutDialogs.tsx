import { useState } from 'react'
import { Banknote } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { useCreatePayout, useMarkPayoutPaid, usePayPayoutViaChannel, usePayoutItems, useSettlements, type PayChannel, type PayPayoutBatch } from './api'
import { CapabilityNote } from './CapabilityControls'
import { formatMoney } from './format'
import { ListErrorBanner } from '@/framework/components/ListErrorBanner'

/** 逐笔代付结论（契约第 10 条）：批次 partial/failed 时下钻到具体是哪几笔、为什么失败。 */
export function PayoutItemsDialog({ batch, onClose }: { batch: PayPayoutBatch; onClose: () => void }) {
  const { t } = useTranslation()
  const { data = [], isLoading, isFetching, isError, refetch } = usePayoutItems(batch.id)

  const variant = (s: string): 'success' | 'destructive' | 'info' | 'warning' =>
    s === 'success' ? 'success' : s === 'failed' ? 'destructive' : s === 'initiated' ? 'warning' : 'info'

  return (
    <ResponsiveDialog
      open
      onOpenChange={(v) => !v && onClose()}
      title={`${t('plugin_pay.settle.payoutItemsTitle')} · ${batch.batchNo}`}
      size="lg"
      footer={
        <Button variant="outline" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-2">
        <p className="text-xs text-muted-foreground">{t('plugin_pay.settle.payoutItemsHint')}</p>
        {isError ? <ListErrorBanner onRetry={() => void refetch()} retrying={isFetching} /> : null}
        {isLoading ? <p className="text-xs text-muted-foreground">{t('common.loading')}</p> : null}
        {!isLoading && !isError && data.length === 0 ? <p className="text-xs text-muted-foreground">{t('plugin_pay.empty')}</p> : null}
        <ul className="flex flex-col gap-2">
          {data.map((it) => (
            <li key={it.id} className="flex flex-col gap-1 rounded-lg border border-border p-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={variant(it.status)}>{t(`plugin_pay.payoutItemStatus.${it.status}`)}</Badge>
                <span className="num">{formatMoney(it.netMinor, batch.currency)}</span>
                <span className="break-all text-muted-foreground">{it.receiverId || '-'}</span>
              </div>
              {it.channelNo ? (
                <div className="num break-all text-muted-foreground">
                  {t('plugin_pay.settle.channelNo')}: {it.channelNo}
                </div>
              ) : null}
              {it.failReason ? <div className="wrap-break-word text-destructive">{it.failReason}</div> : null}
            </li>
          ))}
        </ul>
      </div>
    </ResponsiveDialog>
  )
}

/** 走渠道代付（契约第 9 条）：只列能力矩阵里支持代付的渠道实例，确认后真实出款。 */
export function ChannelPayDialog({
  batch,
  channels,
  onClose,
}: {
  batch: PayPayoutBatch;
  channels: PayChannel[];
  onClose: () => void
}) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const pay = usePayPayoutViaChannel()
  const [channelCode, setChannelCode] = useState('')
  // 行内校验提示：提交未过时点亮（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const channelMissing = !channelCode

  const submit = async () => {
    if (!channelCode) {
      setShowErrors(true)
      toast.error(t('plugin_pay.settle.pickPayoutChannelFirst'))
      return
    }
    setShowErrors(false)
    if (!(await confirm({ destructive: true, description: t('plugin_pay.settle.channelPayConfirm', { no: batch.batchNo, code: channelCode }) }))) {
      return
    }
    try {
      await pay.mutateAsync({ id: batch.id, channelCode })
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
      title={`${t('plugin_pay.settle.payViaChannel')} · ${batch.batchNo}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={pay.isPending}>
            <Banknote aria-hidden="true" />
            {t('plugin_pay.settle.payViaChannel')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-xs text-muted-foreground">{t('plugin_pay.settle.payoutPathChannelHint')}</p>
        <p className="num text-xs text-muted-foreground">
          {formatMoney(batch.totalMinor, batch.currency)} · {t('plugin_pay.settle.settlementCount')}: {batch.settlementCount}
        </p>
        {channels.length === 0 ? (
          <CapabilityNote tone="warn">{t('plugin_pay.settle.noPayoutChannel')}</CapabilityNote>
        ) : (
          <label className="flex flex-col gap-1">
            <span>
              {t('plugin_pay.settle.pickPayoutChannel')}
              <RequiredMark />
            </span>
            <Select value={channelCode} onValueChange={setChannelCode}>
              <SelectTrigger aria-label={t('plugin_pay.settle.pickPayoutChannel')} aria-invalid={showErrors && channelMissing}>
                <SelectValue placeholder={t('plugin_pay.auth.pickChannel')} />
              </SelectTrigger>
              <SelectContent>
                {channels.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {showErrors && channelMissing ? (
              <span className="text-xs text-destructive">{t('plugin_pay.settle.pickPayoutChannelFirst')}</span>
            ) : null}
          </label>
        )}
      </div>
    </ResponsiveDialog>
  )
}

export function CreatePayoutDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const { data = [], isLoading, isFetching, isError, refetch } = useSettlements({ status: 'confirmed' })
  const create = useCreatePayout()
  const [selected, setSelected] = useState<string[]>([])
  const [method, setMethod] = useState('')
  const [note, setNote] = useState('')
  // 行内校验提示：提交未过时点亮（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const noneSelected = selected.length === 0

  const toggle = (id: string) =>
    setSelected((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]))

  const submit = async () => {
    if (selected.length === 0) {
      setShowErrors(true)
      toast.error(t('plugin_pay.settle.pickSettlement'))
      return
    }
    setShowErrors(false)
    try {
      await create.mutateAsync({ settlementIds: selected, method: method.trim(), note: note.trim() })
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
      title={t('plugin_pay.settle.payoutCreate')}
      size="lg"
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
        {/* 结算单是「至少选一个」的组必填：星号标在组提示前 */}
        <p className="text-xs text-muted-foreground">
          <RequiredMark /> {t('plugin_pay.settle.pickSettlementHint')}
        </p>
        {isError ? <ListErrorBanner onRetry={() => void refetch()} retrying={isFetching} /> : null}
        {isLoading ? <p className="text-muted-foreground">{t('common.loading')}</p> : null}
        {!isLoading && !isError && data.length === 0 ? <p className="text-muted-foreground">{t('plugin_pay.settle.noConfirmed')}</p> : null}
        <div className="flex max-h-64 flex-col gap-2 overflow-y-auto">
          {data.map((s) => (
            <label key={s.id} className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
              <Checkbox checked={selected.includes(s.id)} onCheckedChange={() => toggle(s.id)} aria-label={`${s.periodStart} ~ ${s.periodEnd}`} />
              <span className="num flex-1">
                {s.periodStart} ~ {s.periodEnd} · {s.subjectId || t('plugin_pay.settle.defaultSubject')}
              </span>
              <span className="num">{formatMoney(s.netMinor, s.currency)}</span>
            </label>
          ))}
        </div>
        {showErrors && noneSelected ? <p className="text-xs text-destructive">{t('plugin_pay.settle.pickSettlement')}</p> : null}
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            {t('plugin_pay.settle.payoutMethod')}
            <Input value={method} maxLength={32} onChange={(e) => setMethod(e.target.value)} placeholder="bank" />
          </label>
          <label className="flex flex-col gap-1">
            {t('common.remark')}
            <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
      </div>
    </ResponsiveDialog>
  )
}

export function MarkPaidDialog({ batch, onClose }: { batch: PayPayoutBatch; onClose: () => void }) {
  const { t } = useTranslation()
  const mark = useMarkPayoutPaid()
  const [receiptNo, setReceiptNo] = useState('')
  // 行内校验提示：提交未过时点亮（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const receiptMissing = !receiptNo.trim()

  const submit = async () => {
    if (!receiptNo.trim()) {
      setShowErrors(true)
      toast.error(t('plugin_pay.settle.receiptRequired'))
      return
    }
    setShowErrors(false)
    try {
      await mark.mutateAsync({ id: batch.id, receiptNo: receiptNo.trim() })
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
      title={`${t('plugin_pay.settle.markPaid')} · ${batch.batchNo}`}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()}>{t('common.confirm')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-2 text-sm">
        <p className="text-xs text-muted-foreground">{t('plugin_pay.settle.payoutPathManualHint')}</p>
        <label className="flex flex-col gap-1">
          <span>
            {t('plugin_pay.settle.receiptNo')}
            <RequiredMark />
          </span>
          <Input
            value={receiptNo}
            maxLength={64}
            aria-invalid={showErrors && receiptMissing}
            onChange={(e) => setReceiptNo(e.target.value)}
          />
          {showErrors && receiptMissing ? <span className="text-xs text-destructive">{t('plugin_pay.settle.receiptRequired')}</span> : null}
        </label>
      </div>
    </ResponsiveDialog>
  )
}
