import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRightLeft, Ban, ChevronUp, Ellipsis, ExternalLink, FileText, Globe, Lock, Merge, MessagesSquare, Paperclip, Send, Star, StickyNote, Tag, Trash2, Undo2, UserMinus, UserPlus, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Can } from '@/framework/auth/Can'
import { useAuth } from '@/framework/auth/useAuth'
import { useIsMobile } from '@/framework/hooks/use-mobile'
import { usePermission } from '@/framework/auth/usePermission'
import { EmptyState } from '@/framework/components/EmptyState'
import { ListErrorBanner } from '@/framework/components/ListErrorBanner'
import { QueueAvatar } from '@/framework/components/QueueRow'
import { ChatBubble, SystemPill } from '@/framework/components/chat/MessageBubble'
import { Spinner } from '@/framework/ui/spinner'
import { Kbd } from '@/framework/ui/kbd'
import { Lightbox, type LightboxSlide } from '@/framework/upload/Lightbox'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Avatar, AvatarFallback } from '@/framework/ui/avatar'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/framework/ui/dropdown-menu'
import { Input } from '@/framework/ui/input'
import { Textarea } from '@/framework/ui/textarea'
import { cn } from '@/lib/utils'
import { imAttachmentUrl, messageAttachment, useAttachmentLimits, type ImAgent, type ImAttachment, type ImConversation, type ImMessage } from './api'
import { formatSize } from '@/framework/upload/precheck'
import { daySeparator, formatClock, formatTime, initials } from './format'
import { RECALL_WINDOW_MS, dayOf } from './shared'
import { SourceDialog, MergeDialog, TransferDialog } from './ChatDialogs'
import { QuickReplyPicker } from './QuickReplies'

function SystemLabel({ message }: { message: ImMessage }) {
  const { t } = useTranslation()
  if (message.meta) {
    try {
      const code = (JSON.parse(message.meta) as { code?: string }).code
      if (code) return t(`plugin_im.system.${code}`)
    } catch {
      // meta 不是 JSON 时回落到 content
    }
  }
  return message.content
}

/** 消息流的日期分隔：细线夹日期，与系统事件胶囊区分开。 */
function DayDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 py-2 text-[11px] text-muted-foreground">
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
      <span>{label}</span>
      <span className="h-px flex-1 bg-border" aria-hidden="true" />
    </div>
  )
}

function RatingStars({ value, className }: { value: number; className?: string }) {  return (
    <span className={cn('inline-flex items-center gap-0.5', className)} aria-label={`${value}/5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          aria-hidden="true"
          className={cn('size-3.5', n <= value ? 'fill-warning text-warning' : 'text-muted-foreground/40')}
        />
      ))}
    </span>
  )
}

function FileAttachment({ att, url }: { att: ImAttachment; url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="flex max-w-full items-center gap-2 underline underline-offset-2"
    >
      <FileText aria-hidden="true" className="size-4 shrink-0" />
      <span className="truncate">{att.name}</span>
      <span className="shrink-0 text-[11px] opacity-70">{formatSize(att.size)}</span>
    </a>
  )
}

// 图片取不到时退回文件名链接，气泡里不会剩一块空白。
function ImageAttachment({ att, url, onZoom }: { att: ImAttachment; url: string; onZoom: () => void }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <FileAttachment att={att} url={url} />
  return (
    <button
      type="button"
      onClick={onZoom}
      aria-label={att.name}
      title={att.name}
      className="block max-w-full cursor-zoom-in rounded-md focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <img
        src={url}
        alt={att.name}
        loading="lazy"
        onError={() => setFailed(true)}
        className="max-h-60 max-w-full min-w-20 rounded-md object-contain"
      />
    </button>
  )
}

/** 我方（坐席/bot）最后一条消息的下标：已读/未读回执只挂它身上——访客按序阅读，
 *  只有最新一条的回执有信息量，逐条盖章等于把同一个状态刷满整列。 */
function lastMineIndex(messages: ImMessage[]): number {
  for (let j = messages.length - 1; j >= 0; j--) {
    const m = messages[j]
    if (m.kind !== 'system' && (m.senderType === 'agent' || m.senderType === 'bot')) return j
  }
  return -1
}

export interface ChatStructuredCard {
  /** 方括号里的标记原文（咨询商品 / 收货地址 / Shipping address…），随访客语言走 */
  marker: string
  /** 标记行的剩余部分：商品卡是商品名；地址卡没有 */
  title: string
  /** 键值行（key 可空——商品卡的「USD78000」这类裸行） */
  rows: Array<{ key: string; value: string }>
  /** 消息里的首个 http(s) 链接（商品卡的商品页） */
  url?: string
  /** 空行之后的留言正文 */
  note?: string
}

/** 访客端名片/商品卡的文本协议解析：chat-enhance.js 把结构化动作拼成
 *  「[标记] 标题\n键: 值\n…\n\n用户留言」发进来，坐席端把它还原成卡片，
 *  而不是一坨大字块。协议极简（方括号标记 + 冒号键值），解析失败一律退回普通文本。
 *  - 商品卡：[咨询商品] 商品名 + 价格/起订量/数量 裸行 + 商品链接
 *  - 地址卡：[收货地址] + 收件人/电话/国家/省份/城市/邮编/详细地址 键值行
 *  - 空行之后是访客自己的留言正文，单独一段渲染。 */
function parseChatStructured(content: string): ChatStructuredCard | null {
  const lines = String(content ?? '').split('\n')
  const head = (lines[0] ?? '').match(/^\[(.{1,24})\]\s*(.*)$/) // [标记] 可选标题
  if (!head) return null
  const card: ChatStructuredCard = { marker: head[1].trim(), title: head[2].trim(), rows: [] }
  let blank = false
  const note: string[] = []
  for (const raw of lines.slice(1)) {
    const line = raw.replace(/\r$/, '')
    if (!blank && line.trim() === '') {
      blank = true // 空行之后全是访客自己的话
      continue
    }
    if (!blank) {
      const t = line.trim()
      if (!t) continue
      if (/^https?:\/\//i.test(t)) {
        card.url = card.url ?? t
        continue
      }
      const kv = t.match(/^([^:：]{1,20})[:：]\s*(.+)$/)
      if (kv) {
        card.rows.push({ key: kv[1].trim(), value: kv[2].trim() })
        continue
      }
      card.rows.push({ key: '', value: t }) // 价格这类裸行
      continue
    }
    note.push(line)
  }
  card.note = note.join('\n').trim() || undefined
  // 至少有点内容才当卡片：防止访客手打的「[笑] 今天天气不错」被误判
  return card.rows.length || card.url || card.title ? card : null
}

/** 结构化消息卡片：嵌在气泡内的一小块面板——标记徽章 + 标题 + 键值行 + 链接 + 留言。
 *  底/框走半透明黑白而非语义色：卡片在紫色（我方）与灰（对方）两种气泡里都要成立。 */
function StructuredMessageCard({ card }: { card: ChatStructuredCard }) {
  return (
    <div className="min-w-56 rounded-lg border border-black/10 bg-black/[0.04] p-2.5 dark:border-white/25 dark:bg-white/10">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="rounded border border-current/30 px-1.5 py-0 text-[10px] font-semibold">{card.marker}</span>
        {card.title ? <span className="text-sm font-semibold">{card.title}</span> : null}
      </div>
      {card.rows.length ? (
        <dl className="mt-1.5 space-y-0.5">
          {card.rows.map((r, i) => (
            <div key={i} className="flex gap-2 text-[13px] leading-5">
              {r.key ? <dt className="shrink-0 opacity-75">{r.key}</dt> : null}
              <dd className={cn('min-w-0 break-all', !r.key && 'font-medium')}>{r.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {card.url ? (
        <a
          href={card.url}
          target="_blank"
          rel="noreferrer"
          className="mt-1.5 inline-flex max-w-full items-center gap-1 text-xs underline underline-offset-2 opacity-90 transition-opacity hover:opacity-100"
        >
          <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
          <span className="truncate">{card.url}</span>
        </a>
      ) : null}
      {card.note ? (
        <div className="mt-1.5 whitespace-pre-wrap border-t border-current/20 pt-1.5">{card.note}</div>
      ) : null}
    </div>
  )
}

export function ChatPane({
  conv,
  messages,
  loading,
  error,
  onRetry,
  selectionActive,
  hasMore,
  typing,
  onLoadOlder,
  onSend,
  onTyping,
  onUploadFile,
  uploading,
  sending,
  onClose,
  onClaim,
  onTransfer,
  onSaveTags,
  onSaveNote,
  onDelete,
  onRecall,
  onMerge,
  canDelete,
  onBack,
}: {
  conv?: ImConversation
  messages: ImMessage[]
  loading: boolean
  error: boolean
  onRetry: () => void
  selectionActive: boolean
  hasMore: boolean
  typing: boolean
  onLoadOlder: () => void
  onSend: (content: string) => void
  onTyping: () => void
  onUploadFile: (file: File) => void
  uploading: boolean
  sending: boolean
  onClose: (conv: ImConversation) => void
  onClaim: (conv: ImConversation, release: boolean) => void
  onTransfer: (conv: ImConversation, agent: ImAgent) => void
  onSaveTags: (conv: ImConversation, tags: string) => Promise<boolean>
  onSaveNote: (conv: ImConversation, note: string) => Promise<boolean>
  onDelete: (conv: ImConversation) => void
  onRecall: (conv: ImConversation, msg: ImMessage) => void
  onMerge: (conv: ImConversation, target: string) => Promise<boolean>
  /** 只有超管能删除会话（已结束的） */
  canDelete: boolean
  onBack: () => void
}) {
  const { t, i18n } = useTranslation()
  const isMobile = useIsMobile()
  const userId = useAuth((s) => s.user?.id)
  const myName = useAuth((s) => s.user?.nickname || s.user?.username)
  const { has } = usePermission()
  // 撤回窗口靠渲染时的 Date.now() 判断；长时间停在会话里不刷新时按钮会过期不掉，
  // 定时重渲染让按钮自己消失，别等用户点了才吃后端的 409。
  const [, setRecallClock] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setRecallClock((v) => v + 1), 15_000)
    return () => window.clearInterval(timer)
  }, [])
  // 访客来源是只读信息，能看会话的人都能看
  const hasSource = !!(conv?.visitorIp || conv?.visitorUa || conv?.visitorRef)
  // 「更多」只在真有可收项时出现，别给没权限的坐席摆一个空菜单
  const showMoreMenu = has('im:edit') || (canDelete && conv?.status === 'closed') || hasSource
  const [draft, setDraft] = useState('')
  const [tagDraft, setTagDraft] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<string | null>(null)
  const [mergeOpen, setMergeOpen] = useState(false)
  const [transferOpen, setTransferOpen] = useState(false)
  const [sourceOpen, setSourceOpen] = useState(false)
  const [zoomImageId, setZoomImageId] = useState<string | null>(null)
  // 会话里已加载的图片消息：点开任意一张，左右就能翻到其余的
  const imageSlides = useMemo<(LightboxSlide & { id: string })[]>(() => {
    const out: (LightboxSlide & { id: string })[] = []
    for (const m of messages) {
      if (m.kind === 'system') continue
      const att = messageAttachment(m)
      if (att?.mime.startsWith('image/')) out.push({ id: m.id, src: imAttachmentUrl(att.token), alt: att.name })
    }
    return out
  }, [messages])
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  // 可传的类型与大小由后端下发：服务端白名单改了，这里的文件选择器跟着变
  const { data: attLimits } = useAttachmentLimits()
  const lastTyping = useRef(0)

  useEffect(() => {
    setTagDraft(null)
    setNoteDraft(null)
    setDraft('')
    setTransferOpen(false)
    setMergeOpen(false)
    setSourceOpen(false)
  }, [conv?.convNo])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages.length, conv?.convNo])

  if (!conv) {
    // 移动端会话列表在上方，空态文案不提「左侧」。
    // 合并卡后聊天栏自带分栏线：移动端纵向 border-t，桌面横向 border-s
    return (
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
            icon={<MessagesSquare aria-hidden="true" className="size-6" />}
            title={loading ? t('plugin_im.loading') : error ? t('common.loadFailed') : t('plugin_im.pickConversationTitle')}
            description={!loading && !error ? t(isMobile ? 'plugin_im.pickConversationMobile' : 'plugin_im.pickConversation') : undefined}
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
    onSend(content)
    setDraft('')
  }

  const onChangeDraft = (value: string) => {
    setDraft(value)
    const now = Date.now()
    if (value && now - lastTyping.current > 2000) {
      lastTyping.current = now
      onTyping()
    }
  }

  const lastMineIdx = lastMineIndex(messages)

  return (
    // 合并卡后的聊天栏：自带分栏发丝线（移动端 border-t、桌面 border-s），不再是独立圆角卡
    <div className={cn('flex min-h-0 flex-col border-t md:border-t-0 md:border-s', isMobile && 'min-h-[32rem]')}>
      {isMobile ? (
        <div className="flex items-center border-b px-2 py-1.5 md:hidden">
          <Button variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            {t('common.back')}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        {/* 与左侧列表同一颗渐变头像（同 seed 同色）：点进会话时头像颜色不变，两栏是同一个访客 */}
        <QueueAvatar seed={conv.convNo} className="size-9 rounded-lg">
          <UserRound aria-hidden="true" className="size-4" />
        </QueueAvatar>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 truncate text-sm font-medium text-foreground">
            {conv.visitorName || conv.visitorToken}
            {conv.subject ? <span className="truncate text-muted-foreground"> · {conv.subject}</span> : null}
            {conv.rating > 0 ? <RatingStars value={conv.rating} /> : null}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {conv.convNo}
            {conv.assigneeName ? ` · ${t('plugin_im.assignee.ownedBy', { name: conv.assigneeName })}` : ''}
            {conv.visitorIp ? ` · ${conv.visitorIp}` : ''}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
          <Can perm="im:reply">
            {conv.assigneeId ? (
              <Button variant="outline" size="sm" onClick={() => onClaim(conv, true)}>
                <UserMinus aria-hidden="true" />
                {t('plugin_im.release')}
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => onClaim(conv, false)}>
                <UserPlus aria-hidden="true" />
                {t('plugin_im.claim')}
              </Button>
            )}
          </Can>
          {/* 管理类动作收进「更多」：铺开成六七个纯图标按钮既没人看得懂，也把会话信息挤没了。
              头部按钮学 Studio Chat 全部图标化（tooltip 由 Button 的 aria-label 自动带出），
              只有「认领/释放」保留文字——它是坐席最常用的主动作，图标语义太弱 */}
          {showMoreMenu ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label={t('common.more')}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-44">
                <Can perm="im:edit">
                  <DropdownMenuItem onClick={() => setTransferOpen(true)}>
                    <ArrowRightLeft aria-hidden="true" />
                    {t('plugin_im.transfer')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setTagDraft(conv.tags || '')}>
                    <Tag aria-hidden="true" />
                    {t('plugin_im.tags.action')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setNoteDraft(conv.note || '')}>
                    <StickyNote aria-hidden="true" />
                    {t('plugin_im.note.action')}
                  </DropdownMenuItem>
                  {conv.status === 'open' ? (
                    <DropdownMenuItem onClick={() => setMergeOpen(true)}>
                      <Merge aria-hidden="true" />
                      {t('plugin_im.merge.action')}
                    </DropdownMenuItem>
                  ) : null}
                </Can>
                {hasSource ? (
                  <DropdownMenuItem onClick={() => setSourceOpen(true)}>
                    <Globe aria-hidden="true" />
                    {t('plugin_im.source.action')}
                  </DropdownMenuItem>
                ) : null}
                {canDelete && conv.status === 'closed' ? (
                  <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => onDelete(conv)}>
                    <Trash2 aria-hidden="true" />
                    {t('plugin_im.delete.action')}
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {conv.status === 'open' ? (
            <Can perm="im:edit">
              {/* 关闭会话是不可逆的收尾动作：悬停染红，提示语义与批量条上的删除一致 */}
              <Button
                variant="ghost"
                size="icon"
                className="hover:text-destructive"
                aria-label={t('plugin_im.close')}
                onClick={() => onClose(conv)}
              >
                <Ban aria-hidden="true" />
              </Button>
            </Can>
          ) : (
            <Badge variant="secondary">{t('plugin_im.status.closed')}</Badge>
          )}
        </div>
      </div>

      {(conv.tags || tagDraft !== null) && tagDraft === null ? (
        <div className="flex flex-wrap gap-1 border-b px-4 py-1.5">
          {(conv.tags || '')
            .split(',')
            .filter(Boolean)
            .map((tag) => (
              <Badge key={tag} variant="outline" className="text-[11px] font-normal">
                {tag}
              </Badge>
            ))}
        </div>
      ) : null}

      {conv.note && noteDraft === null ? (
        <div className="border-b px-4 py-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{t('plugin_im.note.label')}</span>：{conv.note}
        </div>
      ) : null}

      {noteDraft !== null ? (
        <div className="flex items-center gap-2 border-b px-4 py-2">
          <Input
            value={noteDraft}
            maxLength={500}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder={t('plugin_im.note.placeholder')}
            aria-label={t('plugin_im.note.placeholder')}
            autoFocus
          />
          <Button
            size="sm"
            onClick={() => {
              void onSaveNote(conv, noteDraft).then((ok) => ok && setNoteDraft(null))
            }}
          >
            {t('common.save')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setNoteDraft(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      ) : null}

      {tagDraft !== null ? (
        <div className="flex items-center gap-2 border-b px-4 py-2">
          <Input
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            placeholder={t('plugin_im.tags.placeholder')}
            aria-label={t('plugin_im.tags.placeholder')}
            autoFocus
          />
          <Button
            size="sm"
            onClick={() => {
              void onSaveTags(conv, tagDraft).then((ok) => ok && setTagDraft(null))
            }}
          >
            {t('common.save')}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setTagDraft(null)}>
            {t('common.cancel')}
          </Button>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {error && messages.length > 0 ? <ListErrorBanner onRetry={onRetry} /> : null}
        {hasMore ? (
          <div className="text-center">
            <Button variant="ghost" size="sm" onClick={onLoadOlder}>
              <ChevronUp aria-hidden="true" />
              {t('plugin_im.loadOlder')}
            </Button>
          </div>
        ) : null}
        {loading && messages.length === 0 ? (
          <div className="text-center text-sm text-muted-foreground">{t('plugin_im.loading')}</div>
        ) : null}
        {messages.map((m, i) => {
          const prev = i > 0 ? messages[i - 1] : undefined
          const next = i < messages.length - 1 ? messages[i + 1] : undefined
          const newDay = !prev || dayOf(prev.createdAt) !== dayOf(m.createdAt)
          const day = newDay ? daySeparator(m.createdAt, i18n.language) : null
          const separator = day ? (
            <DayDivider
              label={day.kind === 'today' ? t('plugin_im.today') : day.kind === 'yesterday' ? t('plugin_im.yesterday') : day.text}
            />
          ) : null
          // 同一天里组与组隔了 5 分钟以上，补一条居中时间：学 Studio Chat 用节奏替代逐条时间戳
          const gapClock =
            !newDay &&
            !!prev &&
            prev.kind !== 'system' &&
            new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() > 300_000
          if (m.kind === 'system') {
            return (
              <Fragment key={m.id}>
                {separator}
                <SystemPill>
                  <SystemLabel message={m} /> · {formatTime(m.createdAt, i18n.language)}
                </SystemPill>
              </Fragment>
            )
          }
          // bot 消息排在坐席一侧（同向气泡），meta 行带 AI 徽标；不可撤回（senderId 为空天然不满足）。
          const mine = m.senderType === 'agent' || m.senderType === 'bot'
          const att = messageAttachment(m)
          const attUrl = att ? imAttachmentUrl(att.token) : ''
          // 访客端名片/商品卡消息 → 卡片渲染；附件消息与系统事件不参与解析
          const card = !att && m.content ? parseChatStructured(m.content) : null
          const recallable =
            mine && !m.recalledAt && m.senderId && m.senderId === userId &&
            Date.now() - new Date(m.createdAt).getTime() < RECALL_WINDOW_MS
          // 同一人连发只在一组的第一条露头像，否则气泡上方全是重复信息
          const groupStart =
            newDay || !prev || prev.kind === 'system' || prev.senderType !== m.senderType || prev.senderId !== m.senderId
          // 组尾（下一条换了人/换天/是系统事件）：时间只落在连发组的最后一条上，
          // 组中间的气泡不再逐条盖时分——分组内的时间密度靠「隔 5 分钟补一条居中时间」兜底
          const groupEnd =
            !next || next.kind === 'system' || next.senderType !== m.senderType || next.senderId !== m.senderId ||
            dayOf(next.createdAt) !== dayOf(m.createdAt)
          // 姓名不再上牌：1 对 1 会话靠左右对齐 + 组首头像 + AI 徽标已能分辨身份
          const showMeta = groupEnd || recallable || (m.senderType === 'bot' && groupStart)
          const who =
            m.senderType === 'bot'
              ? m.senderName || t('plugin_im.senders.bot')
              : mine
                ? myName || t('plugin_im.senders.agent')
                : conv.visitorName || conv.visitorToken
          return (
            <Fragment key={m.id}>
              {separator}
              {gapClock ? (
                <div className="py-0.5 text-center text-[11px] text-muted-foreground" title={formatTime(m.createdAt, i18n.language)}>
                  {formatClock(m.createdAt, i18n.language)}
                </div>
              ) : null}
              <div className={cn('flex items-start gap-2', mine ? 'flex-row-reverse' : 'flex-row')}>
                {groupStart ? (
                  <Avatar className="mb-0.5 size-7 shrink-0" aria-hidden="true">
                    <AvatarFallback className="text-[10px]">{initials(who)}</AvatarFallback>
                  </Avatar>
                ) : (
                  <span className="size-7 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1">
                  <ChatBubble
                    side={mine ? 'end' : 'start'}
                    tone={mine ? 'primary' : 'default'}
                    // 结构化卡片即气泡：去掉外层灰盒与内边距，只留卡片自己的边框，不再双层盒子
                    className={card ? 'bg-transparent p-0' : undefined}
                    // meta 行做减法：姓名不再上牌（左右对齐+头像已表明身份），时间只落在组尾，
                    // 回执只挂我方最后一条；三个条件都不沾的组中气泡干脆不出 meta 行
                    meta={
                      showMeta ? (
                        <>
                          {m.senderType === 'bot' && groupStart ? (
                            <Badge variant="secondary" className="px-1 py-0 text-[10px]">
                              AI
                            </Badge>
                          ) : null}
                          {groupEnd ? (
                            <span title={formatTime(m.createdAt, i18n.language)}>{formatClock(m.createdAt, i18n.language)}</span>
                          ) : null}
                          {mine && i === lastMineIdx ? (
                            <span>{conv.visitorReadSeq >= m.seq ? t('plugin_im.read') : t('plugin_im.unread')}</span>
                          ) : null}
                          {/* 撤回放进 meta 行：单独一行会把两行的气泡撑成三行 */}
                          {recallable ? (
                            <button
                              type="button"
                              onClick={() => onRecall(conv, m)}
                              className="inline-flex items-center gap-0.5 hover:text-primary hover:underline underline-offset-2"
                            >
                              <Undo2 aria-hidden="true" className="size-3" />
                              {t('plugin_im.recall.action')}
                            </button>
                          ) : null}
                        </>
                      ) : undefined
                    }
                  >
                    {att ? (
                      att.mime.startsWith('image/') ? (
                        <ImageAttachment att={att} url={attUrl} onZoom={() => setZoomImageId(m.id)} />
                      ) : (
                        <FileAttachment att={att} url={attUrl} />
                      )
                    ) : null}
                    {m.content ? (
                      card
                        ? <StructuredMessageCard card={card} />
                        : <div className="whitespace-pre-wrap wrap-break-word">{m.content}</div>
                    ) : null}
                  </ChatBubble>
                </div>
              </div>
            </Fragment>
          )
        })}
        <div ref={bottomRef} />
      </div>

      {zoomImageId !== null && imageSlides.some((s) => s.id === zoomImageId) ? (
        <Lightbox
          open
          onOpenChange={(open) => {
            if (!open) setZoomImageId(null)
          }}
          slides={imageSlides}
          index={imageSlides.findIndex((s) => s.id === zoomImageId)}
        />
      ) : null}

      {typing ? (
        <div className="flex items-center gap-1.5 px-4 pb-1 text-xs text-muted-foreground">
          {t('plugin_im.visitorTyping')}
          {/* 三枚跳动圆点：输入中的「动」一眼可辨，不依赖文字本身 */}
          <span className="inline-flex items-center gap-0.5" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="size-1 animate-bounce rounded-full bg-current"
                style={{ animationDelay: `${i * 150}ms` }}
              />
            ))}
          </span>
        </div>
      ) : null}

      {conv.status === 'open' ? (
        <Can perm="im:reply">
          <form
            className="border-t p-3"
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              accept={attLimits?.accept}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) onUploadFile(file)
              }}
            />
            {/* 输入卡学 Studio Chat 的 composer：无边框输入区铺满卡片，工具行沉到底部，
                发送键收成圆形主按钮；focus-within 时整卡描边亮起，替代 textarea 自己的 ring */}
            <div className="flex flex-col gap-1 rounded-xl border border-input bg-background px-2.5 py-2 transition-colors focus-within:border-ring dark:border-input dark:bg-input/30">
              <Textarea
                ref={inputRef}
                value={draft}
                onChange={(e) => onChangeDraft(e.target.value)}
                placeholder={t('plugin_im.replyPlaceholder')}
                aria-label={t('plugin_im.replyPlaceholder')}
                rows={2}
                className="max-h-32 min-h-10 resize-none border-0 bg-transparent p-1 shadow-none focus-visible:ring-0"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    submit()
                  }
                }}
              />
              <div className="flex items-center gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  aria-label={t('plugin_im.attach')}
                >
                  <Paperclip aria-hidden="true" />
                </Button>
                <QuickReplyPicker
                  onPick={(content) => {
                    setDraft((prev) => (prev ? `${prev}\n${content}` : content))
                    inputRef.current?.focus()
                  }}
                />
                {/* 快捷键提示用 Kbd 徽标而不是口头文案：桌面端一眼看懂，移动端隐藏（触屏没有回车键） */}
                <span className="ms-auto hidden items-center gap-1 text-[11px] text-muted-foreground md:inline-flex">
                  <Kbd>Enter</Kbd>
                  {t('plugin_im.kbd.send')}
                  <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd>
                  {t('plugin_im.kbd.newline')}
                </span>
                <Button
                  type="submit"
                  size="icon"
                  className="ms-auto rounded-full md:ms-2"
                  disabled={sending || !draft.trim()}
                  aria-label={t('plugin_im.send')}
                >
                  {sending ? <Spinner /> : <Send aria-hidden="true" />}
                </Button>
              </div>
            </div>
          </form>
        </Can>
      ) : (
        <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-3 text-sm">
          <Lock aria-hidden="true" className="size-4 text-muted-foreground" />
          <span className="text-muted-foreground">
            {conv.closedBy === 'auto' ? t('plugin_im.closedByAuto') : t('plugin_im.closedByAgent')}
          </span>
          {conv.rating > 0 ? (
            <span className="flex items-center gap-1 text-muted-foreground">
              <RatingStars value={conv.rating} />
              {conv.ratingComment ? <span className="truncate">“{conv.ratingComment}”</span> : null}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{t('plugin_im.ratingPending')}</span>
          )}
        </div>
      )}

      <TransferDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        conv={conv}
        onPick={(agent) => {
          setTransferOpen(false)
          onTransfer(conv, agent)
        }}
      />
      <MergeDialog open={mergeOpen} onOpenChange={setMergeOpen} conv={conv} onConfirm={onMerge} />
      <SourceDialog open={sourceOpen} onOpenChange={setSourceOpen} conv={conv} />
    </div>
  )
}
