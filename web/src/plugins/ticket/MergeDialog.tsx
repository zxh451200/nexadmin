import { useEffect, useState } from 'react'
import { GitMerge } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { cn } from '@/lib/utils'
import { useMergeCandidates, useMergeTicket } from './api'
import { statusVariant } from './format'

export function MergeDialog({
  open,
  onOpenChange,
  ticketNo,
  onMerged,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  ticketNo: string | undefined
  /** 合并完成后页面要做的事：切到主单 */
  onMerged: (targetNo: string) => void
}) {
  const { t } = useTranslation()
  const confirm = useConfirm()

  const [mergeKeyword, setMergeKeyword] = useState('')
  const [mergeChoice, setMergeChoice] = useState('')

  // 打开弹窗时清空搜索和已选
  useEffect(() => {
    if (!open) return
    setMergeKeyword('')
    setMergeChoice('')
  }, [open])

  const mergeMut = useMergeTicket()
  const mergeCandidates = useMergeCandidates(mergeKeyword.trim(), open)

  // 失败原因（自合并、已合并、目标已结束、成环、重复/超上限/不存在）后端已按请求语言给整句，
  // 这里只显示 e.message，不再拼一套自己的措辞。

  const submitMerge = async () => {
    if (!ticketNo || !mergeChoice) return
    const ok = await confirm({
      title: t('plugin_ticket.merge.confirmTitle'),
      description: t('plugin_ticket.merge.confirm', { source: ticketNo, target: mergeChoice }),
      confirmText: t('plugin_ticket.merge.confirmButton'),
      destructive: true,
    })
    if (!ok) return
    try {
      const res = await mergeMut.mutateAsync({ ticketNo: ticketNo, intoNo: mergeChoice })
      toast.success(t('plugin_ticket.merge.done', { no: res.target, count: res.mergedCount }))
      onOpenChange(false)
      // 合并痕迹要看的是主单：直接切过去，省得人去列表里找
      onMerged(res.target)
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('plugin_ticket.merge.failed'))
    }
  }

  return (
    // 合并重复工单：只列未完结的主单，提交前二次确认，且不可撤销
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_ticket.merge.dialogTitle')}
      description={t('plugin_ticket.merge.description', { no: ticketNo ?? '' })}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!mergeChoice || mergeMut.isPending} onClick={() => void submitMerge()}>
            <GitMerge aria-hidden="true" />
            {t('plugin_ticket.merge.confirmButton')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="rounded-md bg-muted px-2.5 py-2 text-xs text-muted-foreground">{t('plugin_ticket.merge.warning')}</p>
        <Input
          value={mergeKeyword}
          onChange={(e) => setMergeKeyword(e.target.value)}
          placeholder={t('plugin_ticket.merge.searchPlaceholder')}
          aria-label={t('plugin_ticket.merge.searchPlaceholder')}
        />
        <p className="text-xs font-medium text-muted-foreground">{t('plugin_ticket.merge.candidates')}</p>
        <div className="max-h-72 divide-y divide-border/60 overflow-y-auto">
          {mergeCandidates.list
            .filter((tk) => tk.ticketNo !== ticketNo && !tk.mergedIntoNo)
            .map((tk) => (
              <button
                key={tk.id}
                type="button"
                onClick={() => setMergeChoice(tk.ticketNo)}
                className={cn(
                  'flex w-full min-w-0 flex-wrap items-center gap-2 px-2 py-2 text-start text-xs hover:bg-accent',
                  mergeChoice === tk.ticketNo && 'bg-accent',
                )}
              >
                <span className="font-mono">{tk.ticketNo}</span>
                <span className="min-w-24 max-w-full flex-1 truncate">{tk.title}</span>
                <Badge variant={statusVariant(tk.status)}>{t(`plugin_ticket.status.${tk.status}`)}</Badge>
              </button>
            ))}
          {!mergeCandidates.isLoading && mergeCandidates.list.filter((tk) => tk.ticketNo !== ticketNo).length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">{t('plugin_ticket.merge.noCandidates')}</p>
          ) : null}
        </div>
        {mergeChoice ? (
          <p className="text-xs text-muted-foreground">{t('plugin_ticket.merge.picked', { no: mergeChoice })}</p>
        ) : null}
      </div>
    </ResponsiveDialog>
  )
}
