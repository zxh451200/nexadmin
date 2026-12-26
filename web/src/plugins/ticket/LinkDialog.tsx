import { useEffect, useState } from 'react'
import { Link2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { cn } from '@/lib/utils'
import { useAddLink, useLinkCandidates } from './api'
import { statusVariant } from './format'

export function LinkDialog({
  open,
  onOpenChange,
  ticketNo,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  ticketNo: string | undefined
}) {
  const { t } = useTranslation()

  const [linkKeyword, setLinkKeyword] = useState('')
  const [linkChoice, setLinkChoice] = useState('')

  // 打开弹窗时清空搜索和已选
  useEffect(() => {
    if (!open) return
    setLinkKeyword('')
    setLinkChoice('')
  }, [open])

  const addLinkMut = useAddLink()
  const linkCandidates = useLinkCandidates(linkKeyword.trim(), open)

  const submitLink = async () => {
    if (!ticketNo || !linkChoice) return
    try {
      await addLinkMut.mutateAsync({ ticketNo: ticketNo, otherNo: linkChoice })
      toast.success(t('plugin_ticket.link.done', { no: linkChoice }))
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('plugin_ticket.link.failed'))
    }
  }

  return (
    // 关联工单：双向、可解除，任何状态都能关联（终态单正是最需要留痕的场景）
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_ticket.link.dialogTitle')}
      description={t('plugin_ticket.link.description')}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!linkChoice || addLinkMut.isPending} onClick={() => void submitLink()}>
            <Link2 aria-hidden="true" />
            {t('plugin_ticket.link.confirmButton')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input
          value={linkKeyword}
          onChange={(e) => setLinkKeyword(e.target.value)}
          placeholder={t('plugin_ticket.link.searchPlaceholder')}
          aria-label={t('plugin_ticket.link.searchPlaceholder')}
        />
        <p className="text-xs font-medium text-muted-foreground">{t('plugin_ticket.link.results')}</p>
        <div className="max-h-72 divide-y divide-border/60 overflow-y-auto">
          {(linkCandidates.data?.list ?? [])
            .filter((tk) => tk.ticketNo !== ticketNo)
            .map((tk) => (
              <button
                key={tk.id}
                type="button"
                onClick={() => setLinkChoice(tk.ticketNo)}
                className={cn(
                  'flex w-full min-w-0 flex-wrap items-center gap-2 px-2 py-2 text-start text-xs hover:bg-accent',
                  linkChoice === tk.ticketNo && 'bg-accent',
                )}
              >
                <span className="font-mono">{tk.ticketNo}</span>
                <span className="min-w-24 max-w-full flex-1 truncate">{tk.title}</span>
                <Badge variant={statusVariant(tk.status)}>{t(`plugin_ticket.status.${tk.status}`)}</Badge>
              </button>
            ))}
          {!linkCandidates.isLoading && (linkCandidates.data?.list?.length ?? 0) === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground">{t('plugin_ticket.link.none')}</p>
          ) : null}
        </div>
        {linkChoice ? <p className="text-xs text-muted-foreground">{t('plugin_ticket.link.picked', { no: linkChoice })}</p> : null}
      </div>
    </ResponsiveDialog>
  )
}
