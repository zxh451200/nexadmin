import { useId } from 'react'
import { ArrowUpRight, GitMerge, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { QueueRow, QueueStatus } from '@/framework/components/QueueRow'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import type { Ticket } from './api'
import { formatTime, priorityTone, statusTone } from './format'

export function TicketListItem({
  ticket,
  active,
  checked,
  onToggle,
  onSelect,
  onOpenTarget,
}: {
  ticket: Ticket
  active: boolean
  checked: boolean
  onToggle: (on: boolean) => void
  onSelect: () => void
  onOpenTarget: (ticketNo: string) => void
}) {
  const { t, i18n } = useTranslation()
  const cbId = useId()
  const meta = [
    // bizNo 可达 64 位不可断：截断 + 悬停看全量，别把 24rem 队列卡撑爆、把负责人挤出卡片
    ticket.bizNo ? { key: 'biz', node: <span className="max-w-40 truncate font-mono" title={ticket.bizNo}>{ticket.bizNo}</span> } : null,
    ticket.assigneeName ? { key: 'assignee', node: <><UserRound aria-hidden="true" className="size-3 shrink-0" /><span className="max-w-24 truncate">{ticket.assigneeName}</span></> } : null,
  ].filter(Boolean) as { key: string; node: React.ReactNode }[]
  const row = (
    <>
      <span className="flex w-full items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{ticket.title}</span>
        {/* 超时是红字不是药丸：三枚药丸挤在同一行会把右边缘啃得参差不齐 */}
        {ticket.overdue ? <span className="shrink-0 text-[11px] font-medium text-destructive">{t('plugin_ticket.overdue')}</span> : null}
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
          {formatTime(ticket.lastReplyAt ?? ticket.createdAt, i18n.language)}
        </span>
      </span>
      <span className="mt-0.5 flex w-full items-center gap-2 text-xs text-muted-foreground">
        <QueueStatus tone={priorityTone(ticket.priority)}>{t(`plugin_ticket.priority.${ticket.priority}`)}</QueueStatus>
        {/* 队列里只留尾号：工单号是 18 位数字串，整串铺开一眼扫不出区别（区分度全在尾号），
            悬停补全、点开右侧面板也是全号 */}
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]" title={ticket.ticketNo}>
          {ticket.ticketNo.length > 8 ? `#${ticket.ticketNo.slice(-6)}` : ticket.ticketNo}
        </span>
        <QueueStatus tone={statusTone(ticket.status)}>{t(`plugin_ticket.status.${ticket.status}`)}</QueueStatus>
      </span>
      {meta.length > 0 ? (
        <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
          {meta.map((m) => (
            <span key={m.key} className="inline-flex min-w-0 items-center gap-1">
              {m.node}
            </span>
          ))}
        </span>
      ) : null}
    </>
  )
  return (
    <QueueRow
      selected={active}
      onSelect={onSelect}
      checkbox={
        // 勾选列等高热区：label 纵向撑满整行（QueueRow 的勾选列已 items-stretch），
        // 横向再各留 6px——不重叠相邻行，也不压住行按钮（点 label 转发成勾选框自身的点击）。
        <label htmlFor={cbId} className="flex cursor-pointer items-center px-1.5" title={t('dataTable.selectRow')}>
          <Checkbox
            id={cbId}
            checked={checked}
            onCheckedChange={(v) => onToggle(v === true)}
            aria-label={t('dataTable.selectRow')}
          />
        </label>
      }
      footer={
        // 被合并的单在队列里要一眼认出来，并且一点就到主单；独立成行，避免按钮里套按钮
        ticket.mergedIntoNo ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 max-w-full justify-start gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
            onClick={() => onOpenTarget(ticket.mergedIntoNo as string)}
          >
            <GitMerge aria-hidden="true" className="h-3 w-3 shrink-0" />
            <span className="truncate">
              {t('plugin_ticket.merge.mergedBadge', { no: ticket.mergedIntoNo })}
              <ArrowUpRight aria-hidden="true" className="ms-1 inline h-3 w-3" />
            </span>
          </Button>
        ) : null
      }
    >
      {row}
    </QueueRow>
  )
}
