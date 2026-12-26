import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  CircleCheck,
  Copy,
  Ellipsis,
  GitMerge,
  Link2,
  ListChecks,
  Paperclip,
  RotateCcw,
  Send,
  Settings2,
  StickyNote,
  Tag,
  Trash2,
  Unlink,
  UserRoundCheck,
  Users,
  XCircle,
  Zap,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useIsMobile } from '@/framework/hooks/use-mobile'
import { EmptyState } from '@/framework/components/EmptyState'
import { ListErrorBanner } from '@/framework/components/ListErrorBanner'
import { ChatBubble, SystemPill } from '@/framework/components/chat/MessageBubble'
// 附件大小与 IM 会话同一份共享实现（framework/upload/precheck），不再各写一版
import { formatSize as sharedFormatSize } from '@/framework/upload/precheck'
import { Badge } from '@/framework/ui/badge'
import { Skeleton } from '@/framework/ui/skeleton'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/framework/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/framework/ui/popover'
import { Textarea } from '@/framework/ui/textarea'
import { cn } from '@/lib/utils'
import {
  downloadAttachment,
  useReporterHistory,
  type CannedReply,
  type LinksResult,
  type Ticket,
  type TicketActivity,
  type TicketAttachment,
  type TicketField,
  type TicketReply,
} from './api'
import { formatTime, statusVariant } from './format'
import { type ThreadItem, NEXT_STATUS, type StatusMove, fieldValueText } from './shared'

export function TicketThread({
  ticket,
  replies,
  loading,
  error,
  onRetry,
  selectionActive,
  sending,
  onSend,
  onSetStatus,
  onClaim,
  onOpenAssign,
  onOpenMove,
  onEditTags,
  fields,
  onEditValues,
  canned,
  onManageCanned,
  attachments,
  activities,
  quota,
  onUpload,
  onDeleteAttachment,
  uploading,
  links,
  onOpenMerge,
  onOpenLink,
  onUnlink,
  onOpenTicket,
  onDelete,
  onBack,
}: {
  ticket?: Ticket
  replies: TicketReply[]
  loading: boolean
  error: boolean
  onRetry: () => void
  selectionActive: boolean
  sending: boolean
  onSend: (content: string, internal: boolean) => Promise<void>
  onSetStatus: (ticketNo: string, to: string, confirmMsg?: string) => Promise<void>
  onClaim: (ticketNo: string) => Promise<void>
  onOpenAssign: (ticket: Ticket) => void
  onOpenMove: (ticket: Ticket) => void
  onEditTags: (ticket: Ticket) => void
  fields: TicketField[]
  onEditValues: (ticket: Ticket) => void
  canned: CannedReply[]
  onManageCanned: () => void
  attachments: TicketAttachment[]
  activities: TicketActivity[]
  quota?: { maxCount: number; maxBytes: number; accept: string }
  onUpload: (file: File, internal: boolean) => Promise<void>
  onDeleteAttachment: (att: TicketAttachment) => Promise<void>
  uploading: boolean
  links?: LinksResult
  onOpenMerge: () => void
  onOpenLink: () => void
  onUnlink: (otherNo: string) => void
  onOpenTicket: (ticketNo: string) => void
  onDelete: (ticket: Ticket) => Promise<void>
  onBack: () => void
}) {
  const { t, i18n } = useTranslation()
  const isMobile = useIsMobile()
  const [draft, setDraft] = useState('')
  const [internal, setInternal] = useState(false)
  // 快捷回复选择器：与 IM 的 QuickReplyPicker 同款（Popover 卡片式两行条目），不再是菜单
  const [pickOpen, setPickOpen] = useState(false)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const draftRef = useRef<HTMLTextAreaElement | null>(null)

  // 动态与回复按时间合并成一条流：坐席要看的是「这一单发生了什么」，不是两张表顺序拼接。
  const stream: ThreadItem[] = [
    ...replies.map((reply) => ({ kind: 'reply' as const, at: reply.createdAt, reply })),
    ...activities.map((act) => ({ kind: 'act' as const, at: act.createdAt, act })),
  ].sort((a, b) => a.at.localeCompare(b.at))

  // 滚到底只看这一段对话：scrollIntoView 会连带动外层滚动容器，
  // 切工单时整页跟着上下跳，看着就是「抖」。
  useEffect(() => {
    const el = scrollerRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [stream.length, ticket?.ticketNo])

  // 切工单时清空未发送的草稿，避免把上一张的回复发到下一张
  useEffect(() => {
    setDraft('')
    setInternal(false)
  }, [ticket?.ticketNo])

  if (!ticket) {
    return (
      // 合并卡后的会话栏自带分栏线：移动端纵向 border-t，桌面横向 border-s
      <div className="flex min-h-0 flex-col border-t md:border-t-0 md:border-s">
        {isMobile && selectionActive ? (
          <div className="flex items-center border-b px-2 py-1.5 md:hidden">
            <Button variant="ghost" size="sm" onClick={onBack}>
              <ArrowLeft aria-hidden="true" />
              {t('common.back')}
            </Button>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <EmptyState
            title={loading ? t('plugin_ticket.loading') : error ? t('common.loadFailed') : t(isMobile ? 'plugin_ticket.pickTicketMobile' : 'plugin_ticket.pickTicket')}
            action={error ? (
              <Button variant="outline" size="sm" disabled={loading} onClick={onRetry}>
                {t('common.retry')}
              </Button>
            ) : undefined}
            className="py-16"
          />
        </div>
      </div>
    )
  }

  const submit = () => {
    const content = draft.trim()
    if (!content) return
    void onSend(content, internal)
      .then(() => setDraft(''))
      .catch(() => undefined)
  }

  // 复制工单号：客户自助查询与关单确认都要念它，不该让人手抄 20 位。
  const copyTicketNo = async (no: string) => {
    try {
      await navigator.clipboard.writeText(no)
      toast.success(t('plugin_ticket.copied'))
    } catch {
      // 非安全上下文或用户没给权限时浏览器会拒，提示手动选择复制而不是假装成功
      toast.error(t('plugin_ticket.copyFailed'))
    }
  }

  const activityValue = (action: string, value: string) => {
    if (!value) return t('plugin_ticket.activity.empty')
    if (action === 'status_changed') return t(`plugin_ticket.status.${value}`, value)
    if (action === 'priority_changed') return t(`plugin_ticket.priority.${value}`, value)
    return value
  }

  const activityLabel = (a: TicketActivity) => {
    const from = activityValue(a.action, a.fromValue)
    const to = activityValue(a.action, a.toValue)
    switch (a.action) {
      case 'created':
        return t('plugin_ticket.activity.created')
      case 'status_changed':
        return t('plugin_ticket.activity.statusChanged', { from, to })
      case 'priority_changed':
        return t('plugin_ticket.activity.priorityChanged', { from, to })
      case 'assignee_changed':
        return t('plugin_ticket.activity.assigneeChanged', { from, to })
      case 'group_changed':
        return t('plugin_ticket.activity.groupChanged', { from, to })
      case 'tags_changed':
        return t('plugin_ticket.activity.tagsChanged', { from, to })
      case 'custom_fields_changed':
        return t('plugin_ticket.activity.fieldsChanged', { from, to })
      case 'attachment_added':
        return t('plugin_ticket.activity.attachmentAdded', { name: a.detail })
      case 'attachment_removed':
        return t('plugin_ticket.activity.attachmentRemoved', { name: a.detail })
      // 合并与关联：主单号/对侧单号在 detail 与 to/from 里，按 merge.go 的落法取
      case 'merged_into':
        return t('plugin_ticket.activity.mergedInto', { no: a.detail })
      case 'merged_tickets':
        // 变量名不用 count：i18next 会把数字 count 当复数索引去找 _one/_other 键
        return t('plugin_ticket.activity.mergedTickets', { total: to, no: a.detail })
      case 'linked':
        return t('plugin_ticket.activity.linked', { no: to })
      case 'unlinked':
        return t('plugin_ticket.activity.unlinked', { no: from })
      case 'rating_added':
        return t('plugin_ticket.activity.ratingAdded', { score: to })
      case 'rule_applied':
        return t('plugin_ticket.activity.ruleApplied', { rule: to })
      default:
        // 后端新增动作码时前端不该整条丢掉：至少把原值显示出来。
        return `${a.action}${to ? `: ${to}` : ''}`
    }
  }

  // 模板插到光标处，已输入的内容保留：整体覆盖会让坐席刚打的字当场消失。
  const insertCanned = (id: string) => {
    const row = canned.find((c) => c.id === id)
    if (!row) return
    // 从菜单选条目时焦点已经离开输入框，selectionStart 会退回 0；
    // 那种情况按「追加到末尾」处理，正在打字时才是插到光标处。
    const focused = document.activeElement === draftRef.current
    const at = focused ? (draftRef.current?.selectionStart ?? draft.length) : draft.length
    const before = draft.slice(0, at)
    // 前面是实字时补一个空格，避免「好的已收到」这种粘连
    const gap = before && !/\s$/.test(before) ? ' ' : ''
    const next = before + gap + row.content + draft.slice(at)
    setDraft(next)
    const caret = before.length + gap.length + row.content.length
    requestAnimationFrame(() => {
      draftRef.current?.focus()
      draftRef.current?.setSelectionRange(caret, caret)
    })
  }

  const uploadFiles = (files: File[]) => {
    files.forEach((file) => void onUpload(file, internal))
  }

  // 截图贴进回复框：坐席收到「你看这个界面」最常见动作是 Ctrl+V，不该逼人先存盘再点回形针。
  const onPasteFiles = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'))
    if (!imgs.length) return
    e.preventDefault()
    uploadFiles(imgs)
  }

  const onDropFiles = (e: DragEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.dataTransfer.files)
    if (!files.length) return
    e.preventDefault()
    uploadFiles(files)
  }

  // 单行 Input 时回车靠表单原生提交；换成多行框后要自己接管，且必须放过输入法选词的回车。
  const onDraftKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  const st = ticket.status
  const closeConfirmMsg = t('plugin_ticket.closeConfirm', { no: ticket.ticketNo })
  // 状态动作按当前状态给：主按钮只摆「下一步」，其余收进「更多」。
  // 五个同权重按钮铺开是头部最乱的来源，而坐席当下要点的从来只有一个。
  const statusMoves = (
    [
      st === 'open' && { to: 'processing', label: t('plugin_ticket.actions.processing') },
      st === 'pending' && { to: 'processing', label: t('plugin_ticket.actions.resume') },
      st === 'resolved' && {
        to: 'processing',
        label: t('plugin_ticket.actions.reopen'),
        icon: <RotateCcw aria-hidden="true" />,
      },
      st === 'processing' && { to: 'pending', label: t('plugin_ticket.actions.pending') },
      st !== 'resolved' && st !== 'closed' && {
        to: 'resolved',
        label: t('plugin_ticket.resolve'),
        icon: <CircleCheck aria-hidden="true" />,
      },
      st !== 'closed' && {
        to: 'closed',
        label: t('plugin_ticket.close'),
        icon: <XCircle aria-hidden="true" />,
        destructive: true,
        confirm: closeConfirmMsg,
      },
    ].filter(Boolean) as StatusMove[]
  )
  const primaryMove = statusMoves.find((m) => m.to === NEXT_STATUS[st])
  const otherMoves = statusMoves.filter((m) => m !== primaryMove)

  return (
    // 合并卡后的会话栏：自带分栏发丝线（移动端 border-t、桌面 border-s），不再是独立圆角卡
    <div className={cn('flex min-h-0 flex-col border-t md:border-t-0 md:border-s', isMobile && 'min-h-[32rem]')}>
      {isMobile ? (
        <div className="flex items-center border-b px-2 py-1.5 md:hidden">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            {t('common.back')}
          </Button>
        </div>
      ) : null}
      {/* 标题区在左、动作区在右：动作跟着这张单走，不该在标题下面再铺一行工具条。
          窄屏给标题整行，否则三个按钮能把标题挤成「工单…」 */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1 basis-full space-y-1.5 md:basis-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground" title={ticket.title}>
              {ticket.title}
            </span>
            <Badge variant={statusVariant(ticket.status)}>{t(`plugin_ticket.status.${ticket.status}`)}</Badge>
            {(ticket.tags ?? []).map((tag) => (
              <Badge key={tag} variant="secondary">
                #{tag}
              </Badge>
            ))}
            {ticket.rating ? (
              <Badge variant="success" title={ticket.ratingComment || undefined}>
                {t('plugin_ticket.rating.badge', { score: ticket.rating })}
              </Badge>
            ) : null}
          </div>
          {/* 工单号是客户自助查询和关单确认要念的东西，不能跟着标题一起被省略号吃掉 */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <span className="font-mono">{ticket.ticketNo}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-5 w-5 text-muted-foreground hover:text-foreground"
                aria-label={t('plugin_ticket.copyNo')}
                onClick={() => void copyTicketNo(ticket.ticketNo)}
              >
                <Copy aria-hidden="true" className="h-3 w-3" />
              </Button>
            </span>
            <span>
              {ticket.reporterName || t(`plugin_ticket.repliers.${ticket.reporterType}`)}
              {ticket.bizNo ? ` · ${ticket.bizType}/${ticket.bizNo}` : ''}
              {ticket.assigneeName || (ticket.assigneeId && ticket.assigneeId !== '0')
                ? ` · ${t('plugin_ticket.assignee')}: ${ticket.assigneeName || `#${ticket.assigneeId}`}`
                : ` · ${t('plugin_ticket.assignee')}: ${t('plugin_ticket.assigneeUnassigned')}`}
              {ticket.groupName ? ` · ${t('plugin_ticket.groups.label')}: ${ticket.groupName}` : ''}
              {ticket.creatorName ? ` · ${t('plugin_ticket.createdBy')}: ${ticket.creatorName}` : ''}
            </span>
          </div>
          {fields.length > 0 ? (
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {fields.map((f) => (
                <span key={f.code}>
                  {t('plugin_ticket.fields.valuePair', {
                    label: f.label,
                    value: fieldValueText(
                      f.type,
                      ticket.customValues?.[f.code],
                      t('plugin_ticket.fields.unset'),
                      t('plugin_ticket.fields.yes'),
                      t('plugin_ticket.fields.no'),
                    ),
                  })}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          <Can perm="ticket:edit">
            {ticket.assigneeId === '0' || ticket.assigneeId === '' ? (
              <Button variant="outline" size="sm" onClick={() => void onClaim(ticket.ticketNo)}>
                <UserRoundCheck aria-hidden="true" />
                {t('plugin_ticket.assign')}
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => onOpenAssign(ticket)}>
                <UserRoundCheck aria-hidden="true" />
                {t('plugin_ticket.actions.transfer')}
              </Button>
            )}
            {primaryMove ? (
              <Button
                variant={primaryMove.destructive ? 'outline' : 'default'}
                size="sm"
                className={cn(primaryMove.destructive && 'text-destructive')}
                onClick={() => void onSetStatus(ticket.ticketNo, primaryMove.to, primaryMove.confirm)}
              >
                {primaryMove.icon}
                {primaryMove.label}
              </Button>
            ) : null}
            {/* 管理类动作和其余状态流转一起收进「更多」：同权重按钮铺开会把头部压成一坨，窄屏还会把文字挤没。
                头部按钮学 IM 会话头部图标化，tooltip 由 Button 的 aria-label 自动带出 */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={t('common.more')}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                {otherMoves.map((m) => (
                  <DropdownMenuItem
                    key={`${m.to}-${m.label}`}
                    onClick={() => void onSetStatus(ticket.ticketNo, m.to, m.confirm)}
                  >
                    {m.icon}
                    <span className={cn(m.destructive && 'text-destructive')}>{m.label}</span>
                  </DropdownMenuItem>
                ))}
                {otherMoves.length > 0 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem onClick={() => onOpenMove(ticket)}>
                  <Users aria-hidden="true" />
                  {t('plugin_ticket.groups.move')}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onEditTags(ticket)}>
                  <Tag aria-hidden="true" />
                  {t('plugin_ticket.tags.edit')}
                </DropdownMenuItem>
                {fields.length > 0 ? (
                  <DropdownMenuItem onClick={() => onEditValues(ticket)}>
                    <ListChecks aria-hidden="true" />
                    {t('plugin_ticket.fields.editValues')}
                  </DropdownMenuItem>
                ) : null}
                {/* 已被合并过的单不再摆「合并」入口：那点下去只会拿到后端的拒绝 */}
                {!links?.merge.mergedInto ? (
                  <DropdownMenuItem onClick={onOpenMerge}>
                    <GitMerge aria-hidden="true" />
                    {t('plugin_ticket.merge.action')}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onClick={onOpenLink}>
                  <Link2 aria-hidden="true" />
                  {t('plugin_ticket.link.action')}
                </DropdownMenuItem>
                {/* 删除是清理性出口：独立权限点，确认文案明示不可恢复 */}
                <Can perm="ticket:delete">
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-destructive focus:text-destructive"
                    onClick={() => void onDelete(ticket)}
                  >
                    <Trash2 aria-hidden="true" />
                    {t('plugin_ticket.delete.action')}
                  </DropdownMenuItem>
                </Can>
              </DropdownMenuContent>
            </DropdownMenu>
          </Can>
        </div>
      </div>

      <LinkedTicketsPanel data={links} onOpenTicket={onOpenTicket} onUnlink={onUnlink} />

      <ReporterHistoryPanel ticketNo={ticket.ticketNo} onOpenTicket={onOpenTicket} />

      {attachments.length ? (
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
          {/* 配额是后端硬拦的（超了直接 400），提前把余量说清楚，别让人撞了才知道 */}
          {quota ? (
            <span className="me-1 text-[11px] text-muted-foreground">
              {t('plugin_ticket.attachments.quota', {
                count: attachments.length,
                max: quota.maxCount,
                used: Math.max(1, Math.round(attachments.reduce((sum, a) => sum + a.size, 0) / 1048576)),
                cap: Math.max(1, Math.round(quota.maxBytes / 1048576)),
              })}
            </span>
          ) : null}
          {attachments.map((a) => (
            <div key={a.id} className="inline-flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void downloadAttachment(ticket.ticketNo, a)}
              >
                <Paperclip aria-hidden="true" />
                {a.internal ? (
                  <Badge variant="warning" className="me-1">
                    {t('plugin_ticket.attachments.internal')}
                  </Badge>
                ) : null}
                <span className="max-w-48 truncate">{a.name}</span>
                <span className="ms-1 text-[11px] text-muted-foreground">{sharedFormatSize(a.size)}</span>
              </Button>
              {/* 删除会连带删掉存储对象，不可恢复，所以必须二次确认 */}
              <Can perm="ticket:reply">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('plugin_ticket.attachments.delete')}
                  onClick={() => void onDeleteAttachment(a)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </Can>
            </div>
          ))}
        </div>
      ) : null}

      {error ? (
        <div className="px-4 pt-2">
          <ListErrorBanner onRetry={onRetry} />
        </div>
      ) : null}

      <div ref={scrollerRef} className="min-h-32 flex-1 space-y-3 overflow-y-auto p-4">
        {loading && replies.length === 0 ? (
          /* 会话流加载骨架：按气泡形状占位（左右交错），与列表骨架同一语言 */
          <div className="flex flex-col gap-3">
            <Skeleton className="h-10 w-3/5 rounded-2xl" />
            <Skeleton className="ms-auto h-14 w-2/5 rounded-2xl" />
            <Skeleton className="h-10 w-1/2 rounded-2xl" />
          </div>
        ) : null}
        {stream.map((item) => {
          if (item.kind === 'act') {
            const a = item.act
            return (
              <SystemPill key={`act-${a.id}`}>
                <span className="font-medium text-foreground/80">{a.actorName || t(`plugin_ticket.repliers.${a.actorType}`)}</span>
                {' · '}
                {activityLabel(a)}
                {' · '}
                {formatTime(a.createdAt, i18n.language)}
              </SystemPill>
            )
          }
          const r = item.reply
          return (
            <ChatBubble
              key={r.id}
              side={r.replierType === 'agent' && !r.internal ? 'end' : 'start'}
              tone={r.internal ? 'warning' : r.replierType === 'agent' ? 'primary' : r.replierType === 'system' ? 'system' : 'default'}
              badge={
                r.internal ? (
                  <Badge variant="warning" className="px-1 py-0 text-[10px]">
                    {t('plugin_ticket.internal.badge')}
                  </Badge>
                ) : undefined
              }
              meta={
                <span className="inline-flex flex-wrap items-baseline gap-x-1">
                  <span className="font-medium text-foreground/80">{r.replierName || t(`plugin_ticket.repliers.${r.replierType}`)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatTime(r.createdAt, i18n.language)}</span>
                </span>
              }
            >
              <div className="whitespace-pre-wrap wrap-break-word">{r.content}</div>
            </ChatBubble>
          )
        })}
      </div>

      {ticket.status !== 'closed' ? (
        <Can perm="ticket:reply">
          <form
            className="border-t p-3"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            {/* 输入卡学 IM 会话的 composer：无边框输入区铺满卡片，内部备注开关与工具沉到底部
                工具行，发送键收成圆形主按钮；勾了内部备注时提交键切备注形态 */}
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              accept={quota?.accept}
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void onUpload(file, internal)
                e.target.value = ''
              }}
            />
            <div className="flex flex-col gap-1 rounded-xl border border-input bg-background px-2.5 py-2 transition-colors focus-within:border-ring dark:border-input dark:bg-input/30">
              <Textarea
                ref={draftRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onDraftKeyDown}
                onPaste={onPasteFiles}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('Files')) e.preventDefault()
                }}
                onDrop={onDropFiles}
                placeholder={
                  internal
                    ? t('plugin_ticket.internal.label')
                    : t('plugin_ticket.replyPlaceholder')
                }
                aria-label={t('plugin_ticket.replyPlaceholder')}
                rows={2}
                className="max-h-32 min-h-10 resize-none border-0 bg-transparent p-1 shadow-none focus-visible:ring-0"
              />
              <div className="flex items-center gap-0.5">
                <label className="flex items-center gap-1.5 pe-1 text-xs text-muted-foreground">
                  <Checkbox
                    checked={internal}
                    onCheckedChange={(v) => setInternal(v === true)}
                    aria-label={t('plugin_ticket.internal.label')}
                  />
                  {t('plugin_ticket.internal.label')}
                </label>
                <span className="hidden text-[11px] text-muted-foreground lg:inline">{t('plugin_ticket.internal.hint')}</span>
                <div className="ms-auto flex items-center gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('plugin_ticket.attachments.add')}
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                  >
                    <Paperclip aria-hidden="true" />
                  </Button>
                  {/* 空列表不再禁用按钮：一个灰掉的闪电只会被读成「坏了」，而真正的门槛是还没有话术。
                      与 IM 的 QuickReplyPicker 同款：Popover 卡片列出「标题 + 内容预览」两行条目。 */}
                  <Popover open={pickOpen} onOpenChange={setPickOpen}>
                    <PopoverTrigger asChild>
                      <Button type="button" variant="ghost" size="icon" aria-label={t('plugin_ticket.canned.label')}>
                        <Zap aria-hidden="true" />
                      </Button>
                    </PopoverTrigger>
                  <PopoverContent align="end" className="w-72 p-1">
                    <div className="max-h-64 overflow-y-auto">
                      {canned.map((row) => (
                        <button
                          key={row.id}
                          type="button"
                          className="block w-full rounded-sm px-2 py-1.5 text-start text-sm hover:bg-accent"
                          onClick={() => {
                            insertCanned(row.id)
                            setPickOpen(false)
                          }}
                        >
                          <div className="font-medium text-foreground">{row.title}</div>
                          <div className="truncate text-xs text-muted-foreground">{row.content}</div>
                        </button>
                      ))}
                      {!canned.length ? (
                        <div className="px-2 py-3 text-center text-xs text-muted-foreground">{t('plugin_ticket.canned.empty')}</div>
                      ) : null}
                    </div>
                    <Can perm="ticket:edit">
                      <button
                        type="button"
                        className="mt-1 flex w-full items-center gap-1.5 border-t border-border px-2 py-1.5 text-start text-sm text-muted-foreground hover:bg-accent"
                        onClick={() => {
                          setPickOpen(false)
                          onManageCanned()
                        }}
                      >
                        <Settings2 aria-hidden="true" />
                        {t('plugin_ticket.canned.manage')}
                      </button>
                    </Can>
                  </PopoverContent>
                </Popover>
                <Button
                  type="submit"
                  size="icon"
                  className="rounded-full"
                  variant={internal ? 'outline' : 'default'}
                  disabled={sending || !draft.trim()}
                  aria-label={internal ? t('plugin_ticket.internal.label') : t('plugin_ticket.send')}
                >
                  {internal ? <StickyNote aria-hidden="true" /> : <Send aria-hidden="true" />}
                </Button>
                </div>
              </div>
            </div>
          </form>
        </Can>
      ) : (
        <div className="border-t p-3 text-center text-xs text-muted-foreground">
          {t('plugin_ticket.closedNotice')}
        </div>
      )}
    </div>
  )
}

/**
 * 关联与合并面板：按 kind 分组（双向关联 / 本单被并入 / 并入本单的重复单）。
 * 只有双向关联给解除按钮——合并不可撤销，界面不该摆一个点下去必然失败的按钮。
 * 浅底 + divide-y 分组，不再在详情卡片里套一圈边框。
 */
function LinkedTicketsPanel({
  data,
  onOpenTicket,
  onUnlink,
}: {
  data?: LinksResult
  onOpenTicket: (ticketNo: string) => void
  onUnlink: (otherNo: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const merge = data?.merge
  const sections = [
    { key: 'link', label: t('plugin_ticket.link.groupLink'), rows: data?.links ?? [] },
    { key: 'merged_into', label: t('plugin_ticket.link.groupMergedInto'), rows: merge?.mergedInto ? [merge.mergedInto] : [] },
    { key: 'merged_from', label: t('plugin_ticket.link.groupMergedFrom'), rows: merge?.mergedFrom ?? [] },
  ].filter((g) => g.rows.length > 0)
  if (!data || sections.length === 0) return null
  const total = sections.reduce((n, s) => n + s.rows.length, 0)
  return (
    <div className="border-b bg-muted/40 px-4 py-2">
      {/* 折叠面板：关联是次要上下文，默认收起把会话让出来，和报告人历史一个形态 */}
      <button
        type="button"
        className="flex flex-wrap items-center gap-2 text-xs"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight aria-hidden="true" className={cn('h-3 w-3 shrink-0 transition-transform', open && 'rotate-90')} />
        <span className="font-medium text-foreground">{t('plugin_ticket.link.title')}</span>
        <Badge variant="secondary">{total}</Badge>
        {data.merge.mergedCount > 0 ? (
          <Badge variant="secondary">{t('plugin_ticket.link.mergedCount', { count: data.merge.mergedCount })}</Badge>
        ) : null}
      </button>
      {open ? (
        <div className="mt-1.5 space-y-1.5">
      {sections.map((section) => (
        <div key={section.key} className="min-w-0">
          <p className="text-[11px] font-medium text-foreground/80">{section.label}</p>
          <div className="divide-y divide-border/60">
            {section.rows.map((row) => (
              <div key={`${row.kind}-${row.ticketNo}`} className="flex min-w-0 flex-wrap items-center gap-2 py-1 text-xs">
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-5 shrink-0 justify-start px-0 font-mono text-xs"
                  onClick={() => onOpenTicket(row.ticketNo)}
                >
                  {row.ticketNo}
                  <ArrowUpRight aria-hidden="true" className="h-3 w-3" />
                </Button>
                <span className="min-w-24 flex-1 truncate" title={row.title}>
                  {row.title}
                </span>
                <Badge variant={statusVariant(row.status)}>{t(`plugin_ticket.status.${row.status}`, row.status)}</Badge>
                {row.kind === 'link' ? (
                  <Can perm="ticket:edit">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 shrink-0 gap-1 px-1.5 text-[11px] text-destructive"
                      onClick={() => onUnlink(row.ticketNo)}
                    >
                      <Unlink aria-hidden="true" className="h-3 w-3" />
                      {t('plugin_ticket.link.remove')}
                    </Button>
                  </Can>
                ) : (
                  <span className="shrink-0 text-[11px] text-muted-foreground">{t('plugin_ticket.link.locked')}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
        </div>
      ) : null}
    </div>
  )
}

/**
 * 报告人历史工单（requester history）：该报告人最近提过的其他单。
 * 折叠面板：没历史就不渲染，避免给每张单都添一行无意义的「没有历史」。
 */
function ReporterHistoryPanel({ ticketNo, onOpenTicket }: { ticketNo: string; onOpenTicket: (no: string) => void }) {
  const { t, i18n } = useTranslation()
  const { data, isLoading } = useReporterHistory(ticketNo)
  const [open, setOpen] = useState(false)
  const rows = data ?? []
  if (isLoading || rows.length === 0) return null
  return (
    <div className="border-b px-4 py-2">
      <button
        type="button"
        className="flex items-center gap-1 text-xs font-medium text-foreground"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronRight aria-hidden="true" className={cn('h-3 w-3 transition-transform', open && 'rotate-90')} />
        {t('plugin_ticket.history.title')}
        <Badge variant="secondary" className="ms-1">
          {rows.length}
        </Badge>
      </button>
      {open ? (
        <ul className="mt-1.5 space-y-1">
          {rows.map((r) => (
            <li key={r.ticketNo}>
              <button
                type="button"
                className="flex w-full items-center gap-2 text-xs text-foreground hover:text-foreground"
                onClick={() => onOpenTicket(r.ticketNo)}
              >
                <span className="shrink-0 font-mono font-medium">{r.ticketNo}</span>
                <Badge variant={statusVariant(r.status)}>{t(`plugin_ticket.status.${r.status}`)}</Badge>
                <span className="truncate text-muted-foreground">{r.title}</span>
                <span className="ms-auto shrink-0 text-muted-foreground">{formatTime(r.createdAt, i18n.language)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
