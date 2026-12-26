import { useId } from 'react'
import { UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { QueueAvatar, QueueRow, QueueStatus } from '@/framework/components/QueueRow'
import { Checkbox } from '@/framework/ui/checkbox'
import { cn } from '@/lib/utils'
import { type ImConversation } from './api'
import { relativeStamp, uaSummary } from './format'

export const CONV_GROUPS = ['today', 'yesterday', 'earlier'] as const

/** 列表按最后消息时间分节（学 Studio Chat 的 Pinned/Today 组头节奏）；没有消息的归入「更早」。 */
export function convGroupOf(c: ImConversation): (typeof CONV_GROUPS)[number] {
  if (!c.lastMsgAt) return 'earlier'
  const d = new Date(c.lastMsgAt)
  if (Number.isNaN(d.getTime())) return 'earlier'
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((start(new Date()) - start(d)) / 86_400_000)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : 'earlier'
}

export function ConvListItem({
  conv,
  active,
  selectable,
  canBatch,
  picked,
  onTogglePick,
  onSelect,
}: {
  conv: ImConversation
  active: boolean
  /** 这一行能否勾选：进行中（im:edit 可批量关闭）或已结束（超管可批量删除） */
  selectable: boolean
  /** 用户是否有任何批量能力（决定勾选列是否存在） */
  canBatch: boolean
  picked: boolean
  onTogglePick: (on: boolean) => void
  onSelect: () => void
}) {
  const { t, i18n } = useTranslation()
  const cbId = useId()
  const visitor = conv.visitorName || conv.visitorToken
  const stamp = relativeStamp(conv.lastMsgAt, i18n.language)
  // 摘要行不再标归属人：筛选器里已有「我的/未分配」，列表里重复标一遍只是噪音；
  // 归属在会话头部与详情里全量可见。

  const row = (
    <>
      <span className="flex w-full items-center gap-2">
        {/* 访客全部叫「访客 xxxx」，首字母没有信息量：统一用访客图标，配色仍按会话区分 */}
        <QueueAvatar seed={conv.convNo}>
          <UserRound aria-hidden="true" className="size-3.5" />
        </QueueAvatar>
        <span className={cn('min-w-0 flex-1 truncate text-sm text-foreground', conv.unread > 0 ? 'font-semibold' : 'font-medium')}>
          {visitor}
        </span>
        {conv.unread > 0 ? (
          <span className="shrink-0 rounded-full bg-destructive px-1.5 text-[10px] font-medium leading-4 text-destructive-foreground tabular-nums">
            {conv.unread}
          </span>
        ) : null}
        {/* 今天行给时分、更早行给日期；「昨天」行不再盖章——分组节头已经说了「昨天」，
            行内再写一遍是同一个信号说两遍 */}
        {stamp?.text ? (
          <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{stamp.text}</span>
        ) : null}
      </span>
      <span className="mt-0.5 flex w-full items-center gap-2">
        {/* 没有消息摘要时退到访客设备信息（Windows · Chrome），一排「暂无消息」既重复又没信息量 */}
        <span className="min-w-0 flex-1 truncate text-xs leading-4 text-muted-foreground">
          {conv.lastPreview || uaSummary(conv.visitorUa) || t('plugin_im.noMessages')}
        </span>
        {/* 状态与摘要之间一道发丝线：两堆灰字不再连成一串 */}
        <span className="flex shrink-0 items-center border-s border-border/60 ps-2">
          <QueueStatus tone={conv.status === 'open' ? 'success' : 'neutral'}>{t(`plugin_im.status.${conv.status}`)}</QueueStatus>
        </span>
      </span>
    </>
  )
  const checkbox = canBatch ? (
    // 勾选列等高热区：label 纵向撑满整行（QueueRow 的勾选列已 items-stretch），
    // 横向再各留 6px——不重叠相邻行，也不压住行按钮。
    // 不可操作的行渲染禁用勾选框保持列对齐，不给「只有已结束的会话可删除」这类
    // 误导提示——勾选的语义是批量操作（关闭/删除），禁用只出现在权限够不上的组合里
    <label
      htmlFor={selectable ? cbId : undefined}
      className={cn(
        'flex items-center px-1.5 transition-opacity',
        selectable ? 'cursor-pointer' : 'cursor-not-allowed opacity-40',
        // 勾选框按需出现：平时隐身，hover 行 / 已勾选 / 键盘聚焦才亮出来——
        // 50 行常驻勾选列是整屏视觉噪音；用透明度而非 display，列宽不变、相邻行不跳。
        // 触屏没有 hover，pointer-coarse 下保持常显，不牺牲移动端逐条勾选
        !picked &&
        selectable &&
        'opacity-0 group-hover/row:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100',
      )}
    >
      <Checkbox
        id={selectable ? cbId : undefined}
        checked={picked}
        disabled={!selectable}
        aria-label={visitor}
        onCheckedChange={(v) => onTogglePick(v === true)}
      />
    </label>
  ) : null
  return <QueueRow selected={active} onSelect={onSelect} checkbox={checkbox} accent={conv.unread > 0}>{row}</QueueRow>
}
