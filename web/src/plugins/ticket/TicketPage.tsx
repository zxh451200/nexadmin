import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ListChecks,
  Plus,
  Settings2,
  SlidersHorizontal,
  Timer,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { BatchBar } from '@/framework/components/table/BatchBar'
import { useIsMobile } from '@/framework/hooks/use-mobile'
import { usePageActive } from '@/framework/hooks/use-page-active'
import { useAsyncJob } from '@/framework/hooks/use-async-job'
import { useWs } from '@/framework/hooks/useWs'
import { EmptyState } from '@/framework/components/EmptyState'
import { ListErrorBanner } from '@/framework/components/ListErrorBanner'
import { useInvalidateMenuBadges } from '@/framework/layout/menuBadge'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { LiveStatusBadge } from '@/framework/components/LiveStatusBadge'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Badge } from '@/framework/ui/badge'
import { Skeleton } from '@/framework/ui/skeleton'
import { Button } from '@/framework/ui/button'
import { Card } from '@/framework/ui/card'
import { Checkbox } from '@/framework/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/framework/ui/dropdown-menu'
import { Input } from '@/framework/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/framework/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import { cn } from '@/lib/utils'
import {
  createTicketExportJob,
  useAssignTicket,
  useBulkTickets,
  useCannedReplies,
  useDeleteAttachment,
  useDeleteTicket,
  useGroups,
  useRemoveLink,
  useReplies,
  useReplyTicket,
  useSetTicketStatus,
  useTicketFeed,
  useTicketFields,
  useTicketLinks,
  useTicketStream,
  useTicketTags,
  useTickets,
  useUploadAttachment,
  type Ticket,
  type TicketAttachment,
  type TicketQueryParams,
} from './api'
import { ALL, PAGE_SIZE, STATUSES, PRIORITIES, SORT_KEYS, type AssigneeFilter, groupLabel } from './shared'
import { AssignDialog } from './AssignDialog'
import { CannedRepliesDialog } from './CannedRepliesDialog'
import { CreateTicketDialog } from './CreateTicketDialog'
import { CustomValuesDialog } from './CustomValuesDialog'
import { FieldsDialog } from './FieldsDialog'
import { GroupsDialog } from './GroupsDialog'
import { LinkDialog } from './LinkDialog'
import { MergeDialog } from './MergeDialog'
import { MoveGroupDialog } from './MoveGroupDialog'
import { RulesDialog } from './RulesDialog'
import { SlaDialog } from './SlaDialog'
import { TagDialog } from './TagDialog'
import { TicketListItem } from './TicketListItem'
import { TicketSettingsDialog } from './TicketSettingsDialog'
import { TicketStatsPanel } from './TicketStatsPanel'
import { TicketThread } from './TicketThread'

export default function TicketPage() {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { start: startExportJob } = useAsyncJob()
  const [params, setParams] = useSearchParams()
  const isMobile = useIsMobile()
  // 视图页签用本地 state 做真源、URL 仅挂载时读一次作深链、之后尽力同步：
  // 之前完全从 URL 派生，但这页的 setParams 在某些环境下静默失效（详情开着而地址栏
  // 没有 ?ticket= 是同一症状），点「统计」就永远切不过去。深链 ?view=stats 仍生效。
  const [view, setViewState] = useState<'logs' | 'stats'>(() =>
    params.get('view') === 'stats' ? 'stats' : 'logs',
  )
  // WS hub 连接状态：决定列表/详情是帧直达还是轮询兜底，徽标照实说
  const { status: wsStatus } = useWs()
  const wsLive = wsStatus === 'open'

  const [statusFilter, setStatusFilter] = useState<string | undefined>()
  const [priorityFilter, setPriorityFilter] = useState<string | undefined>()
  const [assigneeFilter, setAssigneeFilter] = useState<AssigneeFilter>('all')
  const [groupFilter, setGroupFilter] = useState('0')
  const [tagFilter, setTagFilter] = useState('0')
  const [keyword, setKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [overdueOnly, setOverdueOnly] = useState(false)
  // 排序键与后端 listSortCols 白名单一致；未知键后端退回默认列，所以这里只给得出选的。
  const [sortKey, setSortKey] = useState('lastReply')
  const [sortAsc, setSortAsc] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [selectedNo, setSelectedNo] = useState<string | undefined>()
  const [checked, setChecked] = useState<string[]>([])

  // 各弹窗的表单状态跟着弹窗组件走（同目录的 *Dialog.tsx）；页面只记哪个弹窗开着、对哪张工单开。
  const [createOpen, setCreateOpen] = useState(false)
  const [cannedOpen, setCannedOpen] = useState(false)
  const [assignTarget, setAssignTarget] = useState<Ticket | null>(null)
  const [slaOpen, setSlaOpen] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const [moveTarget, setMoveTarget] = useState<Ticket | null>(null)
  const [ruleOpen, setRuleOpen] = useState(false)
  const [tagTarget, setTagTarget] = useState<Ticket | null>(null)
  const [exporting, setExporting] = useState(false)
  // 合并：只选未完结的主单；关联：可选任何状态的单。两个入口都在详情头部按钮组里。
  const [mergeOpen, setMergeOpen] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  // 自定义字段：定义管理 + 建单时填值 + 详情里改值。
  const [fieldsOpen, setFieldsOpen] = useState(false)
  const [valuesTarget, setValuesTarget] = useState<Ticket | null>(null)
  // 通知设置（客户邮件开关 / 门户地址）。
  const [settingsOpen, setSettingsOpen] = useState(false)

  // 搜索防抖：300ms 内连续输入只发一次请求
  useEffect(() => {
    const id = window.setTimeout(() => setAppliedKeyword(keyword.trim()), 300)
    return () => window.clearTimeout(id)
  }, [keyword])

  // 任一筛选变化都回到第一页
  useEffect(() => {
    setPage(1)
  }, [appliedKeyword, statusFilter, priorityFilter, assigneeFilter, overdueOnly, groupFilter, tagFilter, sortKey, sortAsc])

  const listFilters: Omit<TicketQueryParams, 'page' | 'pageSize'> = {
    status: statusFilter,
    priority: priorityFilter,
    keyword: appliedKeyword || undefined,
    overdue: overdueOnly ? '1' : undefined,
    unassigned: assigneeFilter === 'unassigned' ? '1' : undefined,
    mine: assigneeFilter === 'mine' ? '1' : undefined,
    groupId: groupFilter !== '0' ? groupFilter : undefined,
    tag: tagFilter !== '0' ? tagFilter : undefined,
    sort: sortKey,
    order: sortAsc ? 'asc' : 'desc',
  }

  const tickets = useTickets({ ...listFilters, page, pageSize: PAGE_SIZE })
  const list = tickets.data?.list ?? []
  const total = tickets.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  // 非首页删空后回退，避免停在空页
  useEffect(() => {
    if (!tickets.isLoading && !tickets.isError && page > pages) setPage(pages)
  }, [tickets.isLoading, tickets.isError, page, pages])

  // 导出复用列表当前的筛选对象：看到的和导出的必须同源。统一走异步任务：
  // 提交后由 useAsyncJob 提示「已提交到导出中心」，进度与下载都在导出中心看。
  const onExport = async () => {
    setExporting(true)
    try {
      await startExportJob(() => createTicketExportJob(listFilters))
    } catch {
      // 创建失败的具体原因（超出上限、筛选太宽等）由 http 拦截器统一弹出，这里不再叠加
    } finally {
      setExporting(false)
    }
  }

  // 站内信 / 分享链接直达某张工单
  const ticketParam = params.get('ticket') ?? ''
  const ticketParamRef = useRef<string | null>(null)
  const pageActive = usePageActive()
  const pageActiveRef = useRef(pageActive)
  useLayoutEffect(() => {
    const resumed = pageActive && !pageActiveRef.current
    pageActiveRef.current = pageActive
    if (!pageActive) return
    if (ticketParamRef.current === ticketParam) return
    ticketParamRef.current = ticketParam
    // 与 IM 一致：桌面标签切换会改写全局 URL，回到本标签时不把本地详情当成过期参数清掉。
    if (resumed && !ticketParam) return
    setSelectedNo(ticketParam || undefined)
  }, [ticketParam, pageActive])

  const replies = useReplies(selectedNo)
  const reply = useReplyTicket()
  const setStatusMut = useSetTicketStatus()
  const assign = useAssignTicket()
  const bulk = useBulkTickets()
  const canned = useCannedReplies()
  const groups = useGroups()
  const uploadAttachmentMut = useUploadAttachment()
  const deleteAttachmentMut = useDeleteAttachment()
  const allTags = useTicketTags()
  const fields = useTicketFields()
  const links = useTicketLinks(selectedNo)
  const removeLinkMut = useRemoveLink()
  const deleteTicketMut = useDeleteTicket()

  // 实时推送（WS）与菜单徽标：命中帧即刷对应查询，8s/3s 轮询保留作 WS 不可用时的兜底。
  const queryClient = useQueryClient()
  const invalidateBadges = useInvalidateMenuBadges()
  useTicketFeed(() => {
    void queryClient.invalidateQueries({ queryKey: ['plugin_ticket', 'tickets'] })
    invalidateBadges()
  })
  useTicketStream(selectedNo, () => {
    void queryClient.invalidateQueries({ queryKey: ['plugin_ticket', 'replies', selectedNo] })
    void queryClient.invalidateQueries({ queryKey: ['plugin_ticket', 'links', selectedNo] })
    void queryClient.invalidateQueries({ queryKey: ['plugin_ticket', 'badge'] })
  })

  const setView = (v: string) => {
    setViewState(v === 'stats' ? 'stats' : 'logs')
    const next = new URLSearchParams(params)
    if (v === 'stats') next.set('view', 'stats')
    else next.delete('view')
    setParams(next, { replace: true })
  }

  const selectTicket = (no: string) => {
    setSelectedNo(no)
    const next = new URLSearchParams(params)
    next.set('ticket', no)
    setParams(next, { replace: true })
  }

  const closeTicketDetail = () => {
    setSelectedNo(undefined)
    const next = new URLSearchParams(params)
    next.delete('ticket')
    setParams(next, { replace: true })
  }

  const toggleChecked = (no: string, on: boolean) => {
    setChecked((prev) => (on ? (prev.includes(no) ? prev : [...prev, no]) : prev.filter((x) => x !== no)))
  }

  // 全选作用域是当前页：批量条 / 列表勾选框只对着本页加载出来的工单，跨页凑一起容易误操作
  const pageNos = list.map((tk) => tk.ticketNo)
  const pageCheckedCount = pageNos.filter((no) => checked.includes(no)).length
  const pageAllChecked = list.length > 0 && pageCheckedCount === list.length
  const togglePageAll = (on: boolean) => {
    setChecked((prev) => (on ? [...new Set([...prev, ...pageNos])] : prev.filter((x) => !pageNos.includes(x))))
  }

  const onSend = async (content: string, internal: boolean) => {
    if (!selectedNo) return
    try {
      await reply.mutateAsync({ ticketNo: selectedNo, content, internal })
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
      throw new Error('reply failed')
    }
  }

  const onChangeStatus = async (ticketNo: string, to: string, confirmMsg?: string) => {
    // 关闭工单与 IM 关闭会话同一口径：红框确认（destructive），不是普通灰框
    if (confirmMsg && !(await confirm({ destructive: true, description: confirmMsg }))) return
    try {
      await setStatusMut.mutateAsync({ ticketNo, status: to })
      toast.success(t('common.operateSuccess'))
      invalidateBadges()
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const claim = async (ticketNo: string) => {
    try {
      await assign.mutateAsync({ ticketNo, assigneeId: '', assigneeName: '' })
      toast.success(t('common.operateSuccess'))
      invalidateBadges()
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const runBulk = async (input: { action: 'assign' | 'status' | 'priority'; status?: string; priority?: string }) => {
    if (!checked.length) return
    try {
      const res = await bulk.mutateAsync({ ticketNos: checked, ...input })
      toast.success(t('plugin_ticket.bulk.done', { updated: res.updated, skipped: res.skipped }))
      invalidateBadges()
      setChecked([])
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const bulkClose = async () => {
    if (!(await confirm({ description: t('plugin_ticket.bulk.closeConfirm', { count: checked.length }) }))) return
    await runBulk({ action: 'status', status: 'closed' })
  }

  const enabledFields = (fields.data ?? []).filter((f) => f.enabled)

  const filtered = Boolean(statusFilter || priorityFilter || appliedKeyword || overdueOnly || assigneeFilter !== 'all' || groupFilter !== '0' || tagFilter !== '0')

  const uploadAtt = async (file: File, internal: boolean) => {
    if (!selectedNo) return
    try {
      await uploadAttachmentMut.mutateAsync({ ticketNo: selectedNo, file, internal })
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('plugin_ticket.attachments.failed'))
    }
  }

  const removeAtt = async (att: TicketAttachment) => {
    if (!selectedNo) return
    if (!(await confirm({ description: t('plugin_ticket.attachments.deleteConfirm', { name: att.name }) }))) return
    try {
      await deleteAttachmentMut.mutateAsync({ ticketNo: selectedNo, token: att.token })
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      // 配额与删除失败都由后端按请求语言给句子（含「当前 N / 上限 M」），前端不重造措辞。
      toast.error(e instanceof Error && e.message ? e.message : t('plugin_ticket.attachments.deleteFailed'))
    }
  }

  const removeLink = async (otherNo: string) => {
    if (!selectedNo) return
    const ok = await confirm({ description: t('plugin_ticket.link.removeConfirm', { no: otherNo }), destructive: true })
    if (!ok) return
    try {
      await removeLinkMut.mutateAsync({ ticketNo: selectedNo, otherNo })
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('plugin_ticket.link.removeFailed'))
    }
  }

  // 删除工单：清掉回复/附件/关联/动态，不可恢复。删掉的正是当前详情那张时，收起会话回到队列。
  const removeTicket = async (tk: Ticket) => {
    const ok = await confirm({ destructive: true, description: t('plugin_ticket.delete.confirm', { no: tk.ticketNo }) })
    if (!ok) return
    try {
      await deleteTicketMut.mutateAsync(tk.ticketNo)
      if (selectedNo === tk.ticketNo) closeTicketDetail()
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  // 下拉收进弹出面板后，屏上要仍看得出「筛了什么、怎么取消」：生效条件一枚 chip，点一下就撤掉该条件。
  // 状态不列 chip：状态段选页签常驻可见，再挂一枚「状态 xx」是同一个信号说两遍。
  const activeFilters: { key: string; label: string; value?: string; clear: () => void }[] = []
  if (priorityFilter) {
    activeFilters.push({
      key: 'priority',
      label: t('plugin_ticket.fields.priority'),
      value: t(`plugin_ticket.priority.${priorityFilter}`),
      clear: () => setPriorityFilter(undefined),
    })
  }
  if (assigneeFilter !== 'all') {
    activeFilters.push({
      key: 'assignee',
      label: t('plugin_ticket.assignee'),
      value: t(assigneeFilter === 'mine' ? 'plugin_ticket.assigneeMine' : 'plugin_ticket.assigneeUnassigned'),
      clear: () => setAssigneeFilter('all'),
    })
  }
  if (groupFilter !== '0') {
    const g = (groups.data ?? []).find((x) => x.id === groupFilter)
    activeFilters.push({
      key: 'group',
      label: t('plugin_ticket.groups.label'),
      value: g ? groupLabel(g, t) : groupFilter,
      clear: () => setGroupFilter('0'),
    })
  }
  if (tagFilter !== '0') {
    activeFilters.push({
      key: 'tag',
      label: t('plugin_ticket.tags.title'),
      value: `#${tagFilter}`,
      clear: () => setTagFilter('0'),
    })
  }
  if (overdueOnly) {
    activeFilters.push({ key: 'overdue', label: t('plugin_ticket.overdue'), clear: () => setOverdueOnly(false) })
  }

  const resetFilters = () => {
    setStatusFilter(undefined)
    setPriorityFilter(undefined)
    setAssigneeFilter('all')
    setGroupFilter('0')
    setTagFilter('0')
    setOverdueOnly(false)
  }

  return (
    <PageContainer>
      <PageHeader
        title={t('plugin_ticket.title')}
        description={t('plugin_ticket.description')}
        actions={
          <>
            <Can perm="ticket:create">
              <Button onClick={() => setCreateOpen(true)}>
                <Plus aria-hidden="true" />
                {t('plugin_ticket.create.title')}
              </Button>
            </Can>
            <Button variant="outline" onClick={() => void onExport()} disabled={exporting}>
              <Download aria-hidden="true" />
              {t('plugin_ticket.export.action')}
            </Button>
            {/* 五个配置弹窗平铺成一行同权重按钮，页头就成了第二条工具条；入口一个不少，收进一枚「配置」。 */}
            <Can perm="ticket:edit">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline">
                    <Settings2 aria-hidden="true" />
                    {t('plugin_ticket.config.title')}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-40">
                  <DropdownMenuItem onSelect={() => setRuleOpen(true)}>
                    <Zap aria-hidden="true" />
                    {t('plugin_ticket.rules.title')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setGroupOpen(true)}>
                    <Users aria-hidden="true" />
                    {t('plugin_ticket.groups.title')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setFieldsOpen(true)}>
                    <ListChecks aria-hidden="true" />
                    {t('plugin_ticket.fields.title')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setSlaOpen(true)}>
                    <Timer aria-hidden="true" />
                    {t('plugin_ticket.sla.title')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setSettingsOpen(true)}>
                    <Settings2 aria-hidden="true" />
                    {t('plugin_ticket.settings.title')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </Can>
          </>
        }
      />
      {/* 列表与统计分屏：处理工单的人要先看到队列，做复盘的人也不该被双栏挤走 */}
      <Tabs value={view} onValueChange={setView}>
        <div className="flex items-center justify-between gap-2">
          <TabsList className="w-fit">
            <TabsTrigger value="logs">{t('plugin_ticket.view.logs')}</TabsTrigger>
            <TabsTrigger value="stats">{t('plugin_ticket.view.stats')}</TabsTrigger>
          </TabsList>
          {/* WS hub 已连接 = 帧直达（列表/详情收到即刷）；断线退回 8s/3s 轮询。
              与 IM 会话同一枚指示：两套坐席工作台用同一种说法讲「现在的消息是不是实时的」。 */}
          <LiveStatusBadge live={wsLive} />
        </div>
        <TabsContent value="logs">
          {/* 队列与会话是一体两面：选中哪张单就看哪段对话，整体算「列表」视图，不拆散。
              高度约束只给桌面双栏：移动端单列下 calc 高度会把队列和会话各压成半屏。
              17rem = 顶部栏+页签条+页头+「列表/统计」页签行+间距，与 ImPage 同步改。
              桌面再给一个下限：窗口矮到算出来的高度装不下「头部+次级面板+会话保底+回复框」时，
              让整页滚，而不是把会话挤成一条缝。
              整块工作台合成一张卡、栏间发丝线分隔（与在线客服同一「应用面板」骨架）：
              深色下两张圆角卡漂浮的仪表盘感会稀释对话流的沉浸感。 */}
          <Card className="grid h-auto min-h-96 grid-cols-1 overflow-hidden md:h-[calc(100vh-17rem)] md:min-h-144 md:grid-cols-[24rem_1fr]">
            {/* relative：批量条 anchored 锚定在左栏底边，不盖住右侧会话区 */}
            <div className={cn('relative flex max-h-128 min-h-0 flex-col gap-2 p-2 md:max-h-none', isMobile && selectedNo && 'hidden')}>
              {/* 状态是最高频的切换：学 IM 会话队列把段选页签常驻，筛选弹层不再重复状态维度。
                  6 个档位在 24rem 栏内排得下（触发器收紧内边距） */}
              <Tabs value={statusFilter ?? ALL} onValueChange={(v) => setStatusFilter(v === ALL ? undefined : v)}>
                <TabsList className="w-full">
                  <TabsTrigger value={ALL} className="flex-1 px-1">
                    {t('plugin_ticket.all')}
                  </TabsTrigger>
                  {STATUSES.map((s) => (
                    <TabsTrigger key={s} value={s} className="flex-1 px-1">
                      {t(`plugin_ticket.status.${s}`)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder={t('plugin_ticket.searchPlaceholder')}
                  aria-label={t('common.keyword')}
                  className="min-w-32 flex-1"
                />
                {/* 六个维度平铺在 24rem 窄栏里要占三四行，队列被顶出视口；收成一枚按钮 + 已选 chips，
                    列表高度与筛选是否生效都仍然一眼可见 */}
                <Popover open={filtersOpen} onOpenChange={setFiltersOpen}>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className="h-10 shrink-0 md:h-9">
                      <SlidersHorizontal aria-hidden="true" />
                      {t('plugin_ticket.filter.title')}
                      {activeFilters.length > 0 ? (
                        <>
                          <Badge variant="secondary" aria-hidden="true" className="ms-1 min-w-5 justify-center">
                            {activeFilters.length}
                          </Badge>
                          {/* 屏下只念「筛选 1」听不出 1 是什么，补一句可读的计数 */}
                          <span className="sr-only">
                            {t('plugin_ticket.filter.activeCount', { count: activeFilters.length })}
                          </span>
                        </>
                      ) : null}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-72 space-y-2">
                    {/* 排序和筛选同源：导出用的就是这份 listFilters，顺序也得跟着走。
                        max-w-none：SimpleSelect 默认的 max-w-56 是给工具栏防撑爆的，
                        在 w-72 弹层里会把下拉卡在 224px，比复选框行短一截（宽窄不齐的根源） */}
                    <div className="flex items-center gap-2">
                      <SimpleSelect
                        aria-label={t('plugin_ticket.sort.label')}
                        label={t('plugin_ticket.sort.label')}
                        className="min-w-0 flex-1 max-w-none"
                        value={sortKey}
                        onChange={setSortKey}
                        options={SORT_KEYS.map((k) => ({ value: k, label: t(`plugin_ticket.sort.${k}`) }))}
                      />
                      {/* 高度跟 SelectTrigger 的 h-10 md:h-8 对齐，别再各写各的 */}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-10 shrink-0 px-3 md:h-8"
                        onClick={() => setSortAsc((v) => !v)}
                      >
                        {sortAsc ? t('plugin_ticket.sort.asc') : t('plugin_ticket.sort.desc')}
                      </Button>
                    </div>
                    <SimpleSelect
                      aria-label={t('plugin_ticket.assigneeFilter')}
                      label={t('plugin_ticket.assignee')}
                      className="w-full max-w-none"
                      value={assigneeFilter}
                      onChange={(v) => setAssigneeFilter(v as AssigneeFilter)}
                      options={[
                        { value: 'all', label: t('plugin_ticket.all') },
                        { value: 'unassigned', label: t('plugin_ticket.assigneeUnassigned') },
                        { value: 'mine', label: t('plugin_ticket.assigneeMine') },
                      ]}
                    />
                    <SimpleSelect
                      aria-label={t('plugin_ticket.groups.label')}
                      label={t('plugin_ticket.groups.label')}
                      className="w-full max-w-none"
                      value={groupFilter}
                      onChange={setGroupFilter}
                      options={[
                        { value: '0', label: t('plugin_ticket.all') },
                        ...(groups.data ?? []).map((g) => ({ value: g.id, label: groupLabel(g, t) })),
                      ]}
                    />
                    <SimpleSelect
                      aria-label={t('plugin_ticket.tags.title')}
                      label={t('plugin_ticket.tags.title')}
                      className="w-full max-w-none"
                      value={tagFilter}
                      onChange={setTagFilter}
                      options={[
                        { value: '0', label: t('plugin_ticket.all') },
                        ...(allTags.data ?? []).map((tag) => ({ value: tag, label: tag })),
                      ]}
                    />
                    <SimpleSelect
                      aria-label={t('plugin_ticket.fields.priority')}
                      label={t('plugin_ticket.fields.priority')}
                      className="w-full max-w-none"
                      value={priorityFilter ?? ALL}
                      onChange={(v) => setPriorityFilter(v === ALL ? undefined : v)}
                      options={[
                        { value: ALL, label: t('plugin_ticket.all') },
                        ...PRIORITIES.map((p) => ({ value: p, label: t(`plugin_ticket.priority.${p}`) })),
                      ]}
                    />
                    <label className="flex h-10 cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-sm md:h-8">
                      <Checkbox
                        checked={overdueOnly}
                        onCheckedChange={(v) => setOverdueOnly(v === true)}
                        aria-label={t('plugin_ticket.overdue')}
                      />
                      {t('plugin_ticket.overdue')}
                    </label>
                    <div className="flex items-center justify-between border-t pt-2 text-sm">
                      <span className="text-muted-foreground">
                        {t('plugin_ticket.filter.activeCount', { count: activeFilters.length })}
                      </span>
                      <Button variant="ghost" size="sm" onClick={resetFilters} disabled={activeFilters.length === 0}>
                        {t('common.reset')}
                      </Button>
                    </div>
                  </PopoverContent>
                </Popover>
              </div>

              {activeFilters.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeFilters.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={f.clear}
                      aria-label={`${t('plugin_ticket.filter.remove')} ${f.label}${f.value ? ` ${f.value}` : ''}`}
                      className="flex h-7 max-w-full items-center gap-1 rounded-full border border-input bg-muted/60 px-2.5 text-xs hover:bg-muted"
                    >
                      <span className="shrink-0 text-muted-foreground">{f.label}</span>
                      {f.value ? <span className="truncate">{f.value}</span> : null}
                      <X aria-hidden="true" className="size-3 shrink-0" />
                    </button>
                  ))}
                </div>
              ) : null}

              {checked.length > 0 ? (
                // 批量条走全站统一的浮动 BatchBar（portal 到视口底边），不再在列表上方
                // 插入一块把内容下推的 bg-muted 区块——工单工作台是左右双栏工作面，
                // 中间被插一行会同时挤压列表与详情。
                <BatchBar count={checked.length} onClear={() => setChecked([])} mode="absolute">
                  <Can perm="ticket:edit">
                    <>
                      <Button size="sm" variant="outline" onClick={() => void runBulk({ action: 'assign' })}>
                        {t('plugin_ticket.actions.assignToMe')}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => void runBulk({ action: 'status', status: 'resolved' })}>
                        {t('plugin_ticket.bulk.resolve')}
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="sm" variant="outline">
                            {t('plugin_ticket.actions.setPriority')}
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          {PRIORITIES.map((p) => (
                            <DropdownMenuItem key={p} onSelect={() => void runBulk({ action: 'priority', priority: p })}>
                              {t(`plugin_ticket.priority.${p}`)}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <Button size="sm" variant="outline" className="text-destructive" onClick={() => void bulkClose()}>
                        {t('plugin_ticket.bulk.close')}
                      </Button>
                    </>
                  </Can>
                </BatchBar>
              ) : null}

              <div className="min-h-0 flex-1 overflow-y-auto">
                {list.map((tk) => (
                    <TicketListItem
                    key={tk.id}
                    ticket={tk}
                    active={tk.ticketNo === selectedNo}
                    checked={checked.includes(tk.ticketNo)}
                    onToggle={(on) => toggleChecked(tk.ticketNo, on)}
                    onSelect={() => selectTicket(tk.ticketNo)}
                    onOpenTarget={(no) => selectTicket(no)}
                  />
                ))}
                {tickets.isError && list.length === 0 ? (
                  <EmptyState
                    title={t('common.loadFailed')}
                    className="py-8"
                    action={
                      <Button variant="outline" size="sm" disabled={tickets.isFetching} onClick={() => void tickets.refetch()}>
                        {t('common.retry')}
                      </Button>
                    }
                  />
                ) : null}
                {tickets.isError && list.length > 0 ? (
                  <div className="px-2 pt-2">
                    <ListErrorBanner onRetry={() => void tickets.refetch()} retrying={tickets.isFetching} />
                  </div>
                ) : null}
                {!tickets.isLoading && !tickets.isError && list.length === 0 ? (
                  <EmptyState
                    title={filtered ? t('common.emptyFiltered') : t('plugin_ticket.empty')}
                    description={filtered ? t('common.emptyFilteredHint') : undefined}
                    className="py-8"
                  />
                ) : null}
                {tickets.isLoading && list.length === 0 ? (
                  /* 加载骨架与 DataTable 同一语言：几行灰条代替一句「加载中」文本 */
                  <div className="flex flex-col gap-2 py-4">
                    {Array.from({ length: 5 }, (_, k) => (
                      <Skeleton key={k} className="h-12 w-full" />
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-2 border-t pt-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-3">
                  {/* 全选做成可悬停的整块热区，与左侧列表行的勾选列同一观感，不再是一枚裸勾选框 */}
                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-accent/40">
                    <Checkbox
                      checked={pageAllChecked ? true : pageCheckedCount > 0 ? 'indeterminate' : false}
                      onCheckedChange={(v) => togglePageAll(v === true)}
                      aria-label={t('common.selectAll')}
                      disabled={list.length === 0}
                    />
                    <span className="whitespace-nowrap">{t('common.selectAll')}</span>
                  </label>
                  {!tickets.isError || list.length > 0 ? <span className="whitespace-nowrap">{t('dataTable.totalCount', { count: total })}</span> : null}
                </div>
                <div className="flex items-center gap-1">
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
            </div>

            <TicketThread
              ticket={replies.data?.ticket}
              replies={replies.data?.replies ?? []}
              loading={replies.isLoading}
              error={replies.isError}
              onRetry={() => void replies.refetch()}
              selectionActive={!!selectedNo}
              sending={reply.isPending}
              onSend={onSend}
              onSetStatus={onChangeStatus}
              onClaim={claim}
              onOpenAssign={(tk) => setAssignTarget(tk)}
              onOpenMove={(tk) => setMoveTarget(tk)}
              onEditTags={(tk) => setTagTarget(tk)}
              fields={enabledFields}
              onEditValues={(tk) => setValuesTarget(tk)}
              canned={canned.data ?? []}
              onManageCanned={() => setCannedOpen(true)}
              attachments={replies.data?.attachments ?? []}
              activities={replies.data?.activities ?? []}
              quota={replies.data?.quota}
              onUpload={uploadAtt}
              onDeleteAttachment={removeAtt}
              uploading={uploadAttachmentMut.isPending}
              links={links.data}
              onOpenMerge={() => setMergeOpen(true)}
              onOpenLink={() => setLinkOpen(true)}
              onUnlink={(otherNo) => void removeLink(otherNo)}
              onOpenTicket={(no) => selectTicket(no)}
              onDelete={(tk) => removeTicket(tk)}
              onBack={closeTicketDetail}
            />
          </Card>
        </TabsContent>
        <TabsContent value="stats">
          <TicketStatsPanel />
        </TabsContent>
      </Tabs>

      <AssignDialog ticket={assignTarget} onClose={() => setAssignTarget(null)} />

      <CreateTicketDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={selectTicket} />

      {/* 通知设置：客户邮件开关 + 客服门户地址（邮件里「查看工单」的链接前缀）。 */}
      {settingsOpen ? <TicketSettingsDialog onOpenChange={setSettingsOpen} /> : null}

      <FieldsDialog open={fieldsOpen} onOpenChange={setFieldsOpen} />

      <CustomValuesDialog ticket={valuesTarget} onClose={() => setValuesTarget(null)} />

      <CannedRepliesDialog open={cannedOpen} onOpenChange={setCannedOpen} />

      <SlaDialog open={slaOpen} onOpenChange={setSlaOpen} />

      <GroupsDialog open={groupOpen} onOpenChange={setGroupOpen} />

      <MoveGroupDialog ticket={moveTarget} onClose={() => setMoveTarget(null)} />

      <RulesDialog open={ruleOpen} onOpenChange={setRuleOpen} />

      <MergeDialog open={mergeOpen} onOpenChange={setMergeOpen} ticketNo={selectedNo} onMerged={selectTicket} />

      <LinkDialog open={linkOpen} onOpenChange={setLinkOpen} ticketNo={selectedNo} />

      <TagDialog ticket={tagTarget} onClose={() => setTagTarget(null)} />
    </PageContainer>
  )
}

