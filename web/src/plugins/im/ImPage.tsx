import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Ban, Bell, BellOff, ChevronLeft, ChevronRight, Download, Settings2, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useIsMobile } from '@/framework/hooks/use-mobile'
import { usePageActive } from '@/framework/hooks/use-page-active'
import { useAsyncJob } from '@/framework/hooks/use-async-job'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { BatchBar } from '@/framework/components/table/BatchBar'
import { EmptyState } from '@/framework/components/EmptyState'
import { ListErrorBanner } from '@/framework/components/ListErrorBanner'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { useWs } from '@/framework/hooks/useWs'
import { useInvalidateMenuBadges } from '@/framework/layout/menuBadge'
import { LiveStatusBadge } from '@/framework/components/LiveStatusBadge'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Card } from '@/framework/ui/card'
import { Checkbox } from '@/framework/ui/checkbox'
import { Input } from '@/framework/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/framework/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import { cn } from '@/lib/utils'
import { createConversationExportJob, heartbeatPresence, openImStream, sendTyping, uploadAttachment, useChatSession, useMergeConv, useClaimConv, useCloseConv, useConversations, useDeleteConv, useDeleteConvsBatch, useRecallMessage, useSendReply, useSetNote, useSetTags, useTransferConv, type ImAgent, type ImConversation, type ImMessage } from './api'
import { ALL, CONV_PAGE_SIZE, NOTIFY_KEY, asStreamEvent, isMessage, playBeep, notifyDesktop } from './shared'
import { CONV_GROUPS, convGroupOf, ConvListItem } from './ConvListItem'
import { ChatPane } from './ChatPane'
import { SettingsDialog } from './SettingsDialog'
import { StatsPanel } from './StatsPanel'

export default function ImPage() {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { isSuper, has } = usePermission()
  const [params, setParams] = useSearchParams()
  const isMobile = useIsMobile()
  // 站内信深链：/im/conversations?conv=IMxxx 直接打开对应会话。
  const linkedConv = params.get('conv') || undefined
  // 列表与统计分屏：与工单中心同款——处理会话的人先看到队列，做复盘的人不被双栏挤走。
  // 视图页签用本地 state 做真源（与 TicketPage 同一模式）：URL 仅挂载读一次作深链、
  // 之后尽力同步——完全从 URL 派生时点击会静默失效（keep-alive 隐藏页的参数竞争写入）。
  const [view, setViewState] = useState<'workbench' | 'stats'>(() =>
    params.get('view') === 'stats' ? 'stats' : 'workbench',
  )
  const setView = (v: string) => {
    setViewState(v === 'stats' ? 'stats' : 'workbench')
    const next = new URLSearchParams(params)
    if (v === 'stats') next.set('view', 'stats')
    else next.delete('view')
    setParams(next, { replace: true })
  }
  const [status, setStatus] = useState<string | undefined>()
  const [assignee, setAssignee] = useState<'all' | 'me' | 'unassigned'>('all')
  const [keyword, setKeyword] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  // 生效中的筛选 chips + 一键重置：与工单中心同一交互（点 chip 撤销对应维度）。
  // 关键词不算 chip——它本身就在搜索框里看得见，再列一枚等于同一件事说两遍；
  // 状态也不算——状态段选页签常驻可见，再挂一枚「状态 已关闭」chip 是同一个信号说两遍。
  const activeFilters: { key: string; label: string; value: string; clear: () => void }[] = [
    ...(assignee !== 'all'
      ? [{ key: 'assignee', label: t('plugin_im.fields.assignee'), value: t(`plugin_im.assignee.${assignee}`), clear: () => setAssignee('all') }]
      : []),
  ]
  const resetFilters = () => {
    setKeyword('')
    setStatus(undefined)
    setAssignee('all')
  }
  const [selected, setSelected] = useState<string | undefined>(linkedConv)
  const selectConversation = useCallback((no: string) => {
    setSelected(no)
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('conv', no)
      return next
    }, { replace: true })
  }, [setParams])
  const closeConversation = useCallback(() => {
    setSelected(undefined)
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('conv')
      return next
    }, { replace: true })
  }, [setParams])
  const [live, setLive] = useState(false)
  const [typing, setTyping] = useState(false)
  const [page, setPage] = useState(1)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [notifyOn, setNotifyOn] = useState(() => localStorage.getItem(NOTIFY_KEY) === '1')

  const convs = useConversations({
    status,
    keyword: keyword || undefined,
    assignee: assignee === 'all' ? undefined : assignee,
    page,
    pageSize: CONV_PAGE_SIZE,
  })
  // 筛选变了回第一页：旧页码在新筛选下经常越界，空列表会被读成「没有会话」
  useEffect(() => setPage(1), [status, assignee, keyword])
  const chat = useChatSession(selected, live ? 15000 : 2000)
  const send = useSendReply()
  const close = useCloseConv()
  const claim = useClaimConv()
  const setTags = useSetTags()
  const setNote = useSetNote()
  const deleteConv = useDeleteConv()
  const deleteConvs = useDeleteConvsBatch()
  const recall = useRecallMessage()
  const merge = useMergeConv()
  const transfer = useTransferConv()
  const [uploading, setUploading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const { start: startExportJob } = useAsyncJob()
  const refresh = chat.refresh

  const linkedConvRef = useRef<string | null>(null)
  const pageActive = usePageActive()
  const pageActiveRef = useRef(pageActive)
  useLayoutEffect(() => {
    const resumed = pageActive && !pageActiveRef.current
    pageActiveRef.current = pageActive
    if (!pageActive) return
    const next = linkedConv ?? ''
    if (linkedConvRef.current === next) return
    linkedConvRef.current = next
    // 桌面标签切换会改写全局 URL；回到本标签时保留本地详情，只有本页活跃期间的 URL 变化才同步选择。
    if (resumed && !next) return
    setSelected(linkedConv)
  }, [linkedConv, pageActive])

  // 坐席在线心跳：60 秒一次；开启自动分配时后端会顺手把最早的排队会话分给我。
  // refetch 放进 ref：心跳定时器不需要随列表对象每次渲染重建。
  const refetchRef = useRef(convs.refetch)
  refetchRef.current = convs.refetch
  useEffect(() => {
    let stopped = false
    const beat = () => {
      heartbeatPresence()
        .then((r) => {
          if (!stopped && r?.assigned) void refetchRef.current()
        })
        .catch(() => undefined)
    }
    beat()
    const timer = window.setInterval(beat, 60_000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [])

  // 实时推送双通道：优先 WebSocket（框架 hub，主题 im:<convNo>），
  // WS 不可用降级 SSE，都断时退回慢轮询。
  const { status: wsStatus, subscribe } = useWs()
  useEffect(() => {
    setLive(false)
    setTyping(false)
    if (!selected) return
    let typingTimer = 0
    const onEvent = (raw: unknown) => {
      const evt = asStreamEvent(raw)
      if (evt && evt.type === 'typing') {
        if (evt.senderType !== 'visitor') return
        setTyping(true)
        window.clearTimeout(typingTimer)
        typingTimer = window.setTimeout(() => setTyping(false), 4000)
        return
      }
      if (isMessage(raw) && raw.senderType === 'visitor' && notifyOn && (document.hidden || !document.hasFocus())) {
        playBeep()
        notifyDesktop(t('plugin_im.title'), raw.content || t('plugin_im.newVisitorMessage'))
      }
      void refresh()
    }
    if (wsStatus === 'open') {
      setLive(true)
      const unsub = subscribe('im:' + selected, onEvent)
      return () => {
        window.clearTimeout(typingTimer)
        unsub()
      }
    }
    let cancelled = false
    let closeStream: (() => void) | null = null
    void openImStream(
      selected,
      onEvent,
      () => !cancelled && setLive(false),
    ).then((closeFn) => {
      if (cancelled) closeFn?.()
      else {
        closeStream = closeFn
        setLive(true)
      }
    })
    return () => {
      cancelled = true
      window.clearTimeout(typingTimer)
      closeStream?.()
    }
  }, [selected, wsStatus, subscribe, refresh, notifyOn, t])

  const toggleNotify = async () => {
    if (!('Notification' in window)) {
      toast.error(t('plugin_im.notify.unsupported'))
      return
    }
    if (Notification.permission !== 'granted') {
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') {
        // 浏览器对「已被拒绝」的源不再弹任何窗、静默返回 denied——8 秒的长 toast
        // 是这条路径唯一的反馈，短了会被当成「点了没反应」。
        toast.error(t('plugin_im.notify.denied'), { duration: 8000 })
        return
      }
    }
    const next = !notifyOn
    localStorage.setItem(NOTIFY_KEY, next ? '1' : '0')
    setNotifyOn(next)
    if (next) {
      // 开启即发一条测试通知：权限刚拿到就给一次看得见的确认，也顺便让用户
      // 认识通知长什么样（系统勿扰开着时这条也会缺声，toast 同时兜底）。
      notifyDesktop(t('plugin_im.title'), t('plugin_im.notify.test'))
      toast.success(t('plugin_im.notify.on'))
    } else {
      toast(t('plugin_im.notify.off'))
    }
  }

  const onSend = async (content: string) => {
    if (!selected) return
    try {
      await send.mutateAsync({ convNo: selected, content })
      await refresh()
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const onUploadFile = async (file: File) => {
    if (!selected) return
    setUploading(true)
    try {
      const att = await uploadAttachment(selected, file)
      await send.mutateAsync({ convNo: selected, content: '', attachmentToken: att.token })
      await refresh()
    } catch {
      // 失败原因由 http 拦截器统一弹出
    } finally {
      setUploading(false)
    }
  }

  const onTransfer = async (c: ImConversation, agent: ImAgent) => {
    try {
      await transfer.mutateAsync({ convNo: c.convNo, assigneeId: agent.id, assigneeName: agent.nickname || agent.username })
      await refresh()
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const onClose = async (c: ImConversation) => {
    if (await confirm({ destructive: true, description: t('plugin_im.closeConfirm', { no: c.convNo }) })) {
      try {
        await close.mutateAsync(c.convNo)
        await refresh()
        toast.success(t('common.operateSuccess'))
      } catch {
        // 失败原因由 http 拦截器统一弹出
      }
    }
  }

  const onClaim = async (c: ImConversation, release = false) => {
    try {
      await claim.mutateAsync({ convNo: c.convNo, release })
      await refresh()
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const onSaveTags = async (c: ImConversation, tags: string) => {
    try {
      await setTags.mutateAsync({ convNo: c.convNo, tags })
      await refresh()
      toast.success(t('common.operateSuccess'))
      return true
    } catch {
      // 失败原因由 http 拦截器统一弹出
      return false
    }
  }

  const onSaveNote = async (c: ImConversation, note: string) => {
    try {
      await setNote.mutateAsync({ convNo: c.convNo, note })
      await refresh()
      toast.success(t('common.operateSuccess'))
      return true
    } catch {
      // 失败原因由 http 拦截器统一弹出
      return false
    }
  }

  // 删除是超管专属、且只对已结束的会话开放：消息与附件会一并删除，不可恢复。
  const onDeleteConv = async (c: ImConversation) => {
    if (!(await confirm({ destructive: true, title: t('plugin_im.delete.title'), description: t('plugin_im.delete.confirm', { no: c.convNo }) }))) return
    try {
      await deleteConv.mutateAsync(c.convNo)
      if (selected === c.convNo) closeConversation()
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const onExport = async () => {
    setExporting(true)
    try {
      // 统一走异步任务：提交后由 useAsyncJob 提示「已提交到导出中心」，
      // 进度与下载都在导出中心看；创建失败的原因由 http 拦截器统一弹出。
      await startExportJob(() =>
        createConversationExportJob({
          status,
          keyword: keyword || undefined,
          assignee: assignee === 'all' ? undefined : assignee,
          page: 1,
          pageSize: 0,
        }),
      )
    } catch {
      // 创建失败的原因由 http 拦截器统一弹出
    } finally {
      setExporting(false)
    }
  }

  const onRecall = async (c: ImConversation, m: ImMessage) => {
    try {
      await recall.mutateAsync({ convNo: c.convNo, seq: m.seq })
      await refresh()
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const onMerge = async (c: ImConversation, target: string) => {
    try {
      const res = await merge.mutateAsync({ convNo: c.convNo, target })
      await convs.refetch()
      selectConversation(res.target)
      toast.success(t('common.operateSuccess'))
      return true
    } catch {
      // 失败原因由 http 拦截器统一弹出
      return false
    }
  }

  // useMemo：勾选清理那个 effect 依赖 list，裸 `?? []` 会让它每次渲染都重跑。
  const list = useMemo(() => convs.data?.list ?? [], [convs.data])
  const total = convs.data?.total ?? 0
  // 与工单队列同一套页码分页（50/页）：会话队列也是要「知道自己一共管多少」的工作台，
  // 追加式加载更多让总数与位置永远不可见。
  const pages = Math.max(1, Math.ceil(total / CONV_PAGE_SIZE))
  const hasFilters = !!status || assignee !== 'all' || !!keyword.trim()
  useEffect(() => {
    if (!convs.isLoading && !convs.isError && page > pages) setPage(pages)
  }, [convs.isLoading, convs.isError, page, pages])

  // 勾选 = 批量操作的选择器，不是「删除」的附属品：
  // - 进行中的会话可批量关闭（im:edit）——进行中占绝大多数，勾选框不能对这些行是死的；
  // - 已结束的会话可批量删除（超管，消息与附件一并删，不可逆）。
  // 行的可操作性按状态分别判断；删除沿用单条删除的口径（后端对进行中的会话会跳过）。
  const canPick = isSuper
  const canCloseBatch = has('im:edit')
  const canBatch = canPick || canCloseBatch
  const deletable = list.filter((c) => c.status === 'closed').map((c) => c.convNo)
  const selectableNos = list
    .filter((c) => (c.status === 'open' ? canCloseBatch : canPick))
    .map((c) => c.convNo)
  const pickedOpen = picked.filter((no) => list.some((c) => c.convNo === no && c.status === 'open'))
  const pickedClosed = picked.filter((no) => deletable.includes(no))
  const allPicked = selectableNos.length > 0 && selectableNos.every((no) => picked.includes(no))

  // 会话被删掉或翻页移出视野时同步收掉勾选项，别让看不见的会话留在待删清单里。
  useEffect(() => {
    setPicked((p) => {
      const kept = p.filter((no) => list.some((c) => c.convNo === no))
      return kept.length === p.length ? p : kept
    })
  }, [list])

  // 新消息提醒：队列里任何会话涨了未读都提示一次。此前只有「当前打开的那个会话」走实时流会响，
  // 坐席盯着别的会话时红点涨了却毫无动静。首屏只登记基线——已有的未读不是新消息，不该进页面就刷一屏。
  const unreadSeen = useRef(new Map<string, number>())
  const invalidateBadges = useInvalidateMenuBadges()
  useEffect(() => {
    const seen = unreadSeen.current
    const fresh: ImConversation[] = []
    for (const c of list) {
      const prev = seen.get(c.convNo)
      seen.set(c.convNo, c.unread)
      if (prev === undefined || c.unread <= prev || c.convNo === selected) continue
      fresh.push(c)
    }
    if (fresh.length === 0) return
    // 队列 5 秒一轮，比徽标自己的 60 秒快得多：既然已经知道涨了，顺手把菜单徽标也刷新。
    invalidateBadges()
    const first = fresh[0]
    const body =
      fresh.length > 1
        ? t('plugin_im.notify.multi', { count: fresh.length })
        : t('plugin_im.notify.from', {
            name: first.visitorName || first.convNo,
            preview: first.lastPreview || t('plugin_im.newVisitorMessage'),
          })
    toast(body, { action: { label: t('plugin_im.notify.view'), onClick: () => selectConversation(first.convNo) } })
    if (notifyOn && (document.hidden || !document.hasFocus())) {
      playBeep()
      notifyDesktop(t('plugin_im.title'), body)
    }
  }, [list, selected, notifyOn, t, invalidateBadges, selectConversation])

  const togglePicked = (convNo: string, on: boolean) =>
    setPicked((p) => (on ? [...new Set([...p, convNo])] : p.filter((x) => x !== convNo)))

  // 批量关闭进行中的会话（im:edit）：确认一次，逐条调用单个关闭（后端幂等，
  // 状态已变化的行自然失败），结束后统一回报成功与跳过数。
  const [closingBatch, setClosingBatch] = useState(false)
  const onClosePicked = async () => {
    const nos = [...pickedOpen]
    if (nos.length === 0) return
    if (
      !(await confirm({
        destructive: true,
        title: t('plugin_im.batch.closeTitle'),
        description: t('plugin_im.batch.closeConfirm', { count: nos.length }),
      }))
    )
      return
    setClosingBatch(true)
    try {
      const results = await Promise.allSettled(nos.map((no) => close.mutateAsync(no)))
      const ok = results.filter((r) => r.status === 'fulfilled').length
      const skipped = nos.length - ok
      await convs.refetch()
      setPicked([])
      if (ok > 0) toast.success(t('plugin_im.batch.closed', { count: ok }))
      if (skipped > 0) toast.warning(t('plugin_im.batch.closeSkipped', { count: skipped }))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    } finally {
      setClosingBatch(false)
    }
  }

  const onDeletePicked = async () => {
    const nos = pickedClosed
    if (nos.length === 0) return
    if (
      !(await confirm({
        destructive: true,
        title: t('plugin_im.batch.deleteTitle'),
        description: t('plugin_im.batch.deleteConfirm', { count: nos.length }),
      }))
    )
      return
    try {
      const res = await deleteConvs.mutateAsync(nos)
      if (selected && nos.includes(selected)) closeConversation()
      setPicked([])
      toast.success(t('plugin_im.batch.deleted', { count: res.deleted }))
      if (res.skipped.length > 0) toast.warning(t('plugin_im.batch.skipped', { count: res.skipped.length }))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <PageContainer>
      <PageHeader
        title={t('plugin_im.title')}
        description={t('plugin_im.description')}
        actions={
          <>
            <Button variant="outline" onClick={() => void onExport()} disabled={exporting}>
              <Download aria-hidden="true" />
              {t('plugin_im.export')}
            </Button>
            {/* 打开弹窗读的是 GET /settings（im:list），按 im:edit 门控会让只读角色点开就转圈；
                能不能保存由弹窗内部按 im:edit 决定 */}
            <Can perm="im:list">
              <Button variant="outline" onClick={() => setSettingsOpen(true)}>
                <Settings2 aria-hidden="true" />
                {t('plugin_im.settings.action')}
              </Button>
            </Can>
          </>
        }
      />
      {/* 列表与统计分屏：处理会话的人先看到队列，做复盘的人不被双栏挤走（分屏结构对齐工单中心） */}
      <Tabs value={view} onValueChange={setView}>
        <div className="flex items-center justify-between gap-2">
          <TabsList className="w-fit">
            <TabsTrigger value="workbench">{t('plugin_im.view.workbench')}</TabsTrigger>
            <TabsTrigger value="stats">{t('plugin_im.view.stats')}</TabsTrigger>
          </TabsList>
          {/* WS hub 已连接 = 新消息帧直达；断线退回增量轮询。与工单中心同一枚指示，住页签行右端留白 */}
          <LiveStatusBadge live={wsStatus === 'open'} />
        </div>
        <TabsContent value="workbench">
      {/* 分栏几何与工单中心同款（24rem 列 + 桌面定高 + 移动端左栏限高）：两套坐席工作台并排打开不会互相打架。
          17rem = 顶部栏+页签条+页头+「会话/统计」页签行+间距；两处常量必须同步改。
          整块工作台合成一张卡、栏间用发丝线分隔（学 Studio Chat 的「应用面板」骨架）：
          深色下两张圆角卡漂浮的仪表盘感会稀释对话流的沉浸感 */}
      <Card className="grid h-auto min-h-96 grid-cols-1 overflow-hidden md:h-[calc(100vh-17rem)] md:min-h-144 md:grid-cols-[24rem_1fr]">
        {/* relative 是浮动 BatchBar（absolute）的定位锚：批量条贴左栏底边，不挤压内部滚动列表（与工单队列同款） */}
        <div className={cn('relative flex max-h-128 min-h-0 flex-col gap-2 p-2 md:max-h-none', isMobile && selected && 'hidden')}>
          {/* 状态是最高频的切换：学 Studio Chat 收件箱把 All/Open/Closed 做成段选页签常驻，
              筛选弹层只留低频的归属维度。状态 chips 仍生效——点 chip 撤销与点页签等价 */}
          <Tabs value={status ?? ALL} onValueChange={(v) => setStatus(v === ALL ? undefined : v)}>
            <TabsList className="w-full">
              <TabsTrigger value={ALL} className="flex-1">
                {t('plugin_im.all')}
              </TabsTrigger>
              <TabsTrigger value="open" className="flex-1">
                {t('plugin_im.status.open')}
              </TabsTrigger>
              <TabsTrigger value="closed" className="flex-1">
                {t('plugin_im.status.closed')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex items-center gap-2">
            <Input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={t('plugin_im.searchPlaceholder')}
              aria-label={t('common.keyword')}
              className="min-w-32 flex-1"
            />
            {/* 低频筛选收进弹层、选中的显示成 chips：与工单中心同一套（24rem 窄栏铺不下几个常驻控件） */}
            <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" className="h-10 shrink-0 md:h-9">
                  <SlidersHorizontal aria-hidden="true" />
                  {t('plugin_im.filter.title')}
                  {activeFilters.length > 0 ? (
                    <>
                      <Badge variant="secondary" aria-hidden="true" className="ms-1 min-w-5 justify-center">
                        {activeFilters.length}
                      </Badge>
                      {/* 屏下只念「筛选 1」听不出 1 是什么，补一句可读的计数 */}
                      <span className="sr-only">{t('plugin_im.filter.activeCount', { count: activeFilters.length })}</span>
                    </>
                  ) : null}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 space-y-2">
                <SimpleSelect
                  aria-label={t('plugin_im.fields.assignee')}
                  label={t('plugin_im.fields.assignee')}
                  className="w-full"
                  value={assignee}
                  onChange={(v) => setAssignee(v as 'all' | 'me' | 'unassigned')}
                  options={[
                    { value: 'all', label: t('plugin_im.assignee.all') },
                    { value: 'me', label: t('plugin_im.assignee.me') },
                    { value: 'unassigned', label: t('plugin_im.assignee.unassigned') },
                  ]}
                />
                <div className="flex items-center justify-end border-t pt-2">
                  <Button variant="ghost" size="sm" onClick={resetFilters} disabled={activeFilters.length === 0}>
                    {t('common.reset')}
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
            <Button
              type="button"
              variant={notifyOn ? 'secondary' : 'outline'}
              size="icon"
              className="shrink-0"
              onClick={() => void toggleNotify()}
              aria-pressed={notifyOn}
              aria-label={notifyOn ? t('plugin_im.notify.on') : t('plugin_im.notify.off')}
              title={notifyOn ? t('plugin_im.notify.on') : t('plugin_im.notify.off')}
            >
              {notifyOn ? <Bell aria-hidden="true" /> : <BellOff aria-hidden="true" />}
            </Button>
          </div>
          {activeFilters.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {activeFilters.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={f.clear}
                  aria-label={`${t('plugin_im.filter.remove')} ${f.label}${f.value ? ` ${f.value}` : ''}`}
                  className="flex h-7 max-w-full items-center gap-1 rounded-full border border-input bg-muted/60 px-2.5 text-xs hover:bg-muted"
                >
                  <span className="shrink-0 text-muted-foreground">{f.label}</span>
                  <span className="truncate">{f.value}</span>
                  <X aria-hidden="true" className="size-3 shrink-0" />
                </button>
              ))}
            </div>
          ) : null}
          {picked.length > 0 ? (
            <BatchBar count={picked.length} onClear={() => setPicked([])} mode="absolute">
              {canCloseBatch && pickedOpen.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={closingBatch}
                  onClick={() => void onClosePicked()}
                >
                  <Ban aria-hidden="true" />
                  {t('plugin_im.batch.close')}（{pickedOpen.length}）
                </Button>
              ) : null}
              {canPick && pickedClosed.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-destructive"
                  disabled={deleteConvs.isPending}
                  onClick={() => void onDeletePicked()}
                >
                  <Trash2 aria-hidden="true" />
                  {t('plugin_im.batch.delete')}（{pickedClosed.length}）
                </Button>
              ) : null}
            </BatchBar>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {CONV_GROUPS.map((g) => {
              const rows = list.filter((c) => convGroupOf(c) === g)
              if (rows.length === 0) return null
              return (
                <div key={g}>
                  {/* 粘性节头：滚动时分节名一直可见，和 Studio Chat 的 Today 组头同一行为 */}
                  <div className="sticky top-0 z-10 bg-card/95 px-2 py-1.5 text-[11px] font-medium text-muted-foreground backdrop-blur">
                    {g === 'today' ? t('plugin_im.today') : g === 'yesterday' ? t('plugin_im.yesterday') : t('plugin_im.earlier')}
                  </div>
                  {rows.map((c) => (
                    <ConvListItem
                      key={c.id}
                      conv={c}
                      active={c.convNo === selected}
                      selectable={c.status === 'open' ? canCloseBatch : canPick}
                      canBatch={canBatch}
                      picked={picked.includes(c.convNo)}
                      onTogglePick={(on) => togglePicked(c.convNo, on)}
                      onSelect={() => selectConversation(c.convNo)}
                    />
                  ))}
                </div>
              )
            })}
            {convs.isError && list.length === 0 ? (
              <EmptyState
                title={t('common.loadFailed')}
                className="py-8"
                action={
                  <Button variant="outline" size="sm" disabled={convs.isFetching} onClick={() => void convs.refetch()}>
                    {t('common.retry')}
                  </Button>
                }
              />
            ) : null}
            {convs.isError && list.length > 0 ? (
              <div className="px-2 pt-2">
                <ListErrorBanner onRetry={() => void convs.refetch()} retrying={convs.isFetching} />
              </div>
            ) : null}
            {!convs.isLoading && !convs.isError && list.length === 0 ? (
              <EmptyState
                title={hasFilters ? t('common.emptyFiltered') : t('plugin_im.empty')}
                description={hasFilters ? t('common.emptyFilteredHint') : undefined}
                className="py-8"
              />
            ) : null}
          </div>
          {/* 批量模式下分页让位给悬浮 BatchBar：勾选时翻页无意义，两者又共享卡片底边会互相压住。
              全选收在这里而不是列表上方：与工单中心同一套页脚（全选 + 总数 + 翻页），
              左栏上方只留「状态页签 + 搜索筛选」，不再堆四层。 */}
          {picked.length === 0 ? (
            <div className="flex items-center justify-between gap-2 border-t pt-2 text-xs text-muted-foreground">
              <div className="flex min-w-0 items-center gap-2">
                {canBatch && selectableNos.length > 0 ? (
                  <label
                    htmlFor="im-pick-all"
                    className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-accent/40"
                  >
                    <Checkbox
                      id="im-pick-all"
                      checked={allPicked ? true : picked.length > 0 ? 'indeterminate' : false}
                      onCheckedChange={(v) => setPicked(v === true ? selectableNos : [])}
                    />
                    <span className="truncate">{t('plugin_im.batch.selectAll', { count: selectableNos.length })}</span>
                  </label>
                ) : null}
                {!convs.isError || list.length > 0 ? <span className="shrink-0">{t('dataTable.totalCount', { count: total })}</span> : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('dataTable.prevPage')}
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <span className="whitespace-nowrap">{t('dataTable.pageInfo', { page, pages })}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('dataTable.nextPage')}
                  disabled={page >= pages}
                  onClick={() => setPage((p) => Math.min(pages, p + 1))}
                >
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        <ChatPane
          conv={chat.conv}
          messages={chat.messages}
          loading={chat.loading}
          error={chat.error}
          onRetry={chat.retry}
          selectionActive={!!selected}
          hasMore={chat.hasMore}
          typing={typing}
          onLoadOlder={() => void chat.loadOlder()}
          onSend={onSend}
          onTyping={() => selected && sendTyping(selected)}
          onUploadFile={(file) => void onUploadFile(file)}
          uploading={uploading}
          sending={send.isPending}
          onClose={(c) => void onClose(c)}
          onClaim={(c, release) => void onClaim(c, release)}
          onTransfer={(c, agent) => void onTransfer(c, agent)}
          onSaveTags={onSaveTags}
          onSaveNote={onSaveNote}
          onDelete={(c) => void onDeleteConv(c)}
          onRecall={onRecall}
          onMerge={onMerge}
          canDelete={isSuper}
          onBack={closeConversation}
        />
      </Card>
        </TabsContent>
        <TabsContent value="stats">
          <StatsPanel />
        </TabsContent>
      </Tabs>

      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </PageContainer>
  )
}
