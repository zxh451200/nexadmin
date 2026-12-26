import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  GitMerge,
  Link2,
  ListChecks,
  Plus,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Timer,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { BatchBar } from '@/framework/components/table/BatchBar'
import { useIsMobile } from '@/framework/hooks/use-mobile'
import { usePageActive } from '@/framework/hooks/use-page-active'
import { useAsyncJob } from '@/framework/hooks/use-async-job'
import { useWs } from '@/framework/hooks/useWs'
import { DatePicker } from '@/framework/components/DatePicker'
import { EmptyState } from '@/framework/components/EmptyState'
import { ListErrorBanner } from '@/framework/components/ListErrorBanner'
import { useInvalidateMenuBadges } from '@/framework/layout/menuBadge'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { BusinessHoursFields } from '@/framework/components/BusinessHoursFields'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { RemoteSelect } from '@/framework/components/RemoteSelect'
import { LiveStatusBadge } from '@/framework/components/LiveStatusBadge'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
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
import { Textarea } from '@/framework/ui/textarea'
import { cn } from '@/lib/utils'
import {
  createTicketExportJob,
  useAddLink,
  useAssignGroup,
  useAssignTicket,
  useBizTypes,
  useBulkTickets,
  useCannedReplies,
  useCreateCanned,
  useCreateGroup,
  useCreateRule,
  useCreateTicket,
  useDeleteAttachment,
  useDeleteCanned,
  useDeleteField,
  useDeleteGroup,
  useDeleteRule,
  useDeleteSLAPolicy,
  useDeleteTicket,
  useGroups,
  useLinkCandidates,
  useMergeCandidates,
  useMergeTicket,
  useRemoveLink,
  useReplies,
  useReplyTicket,
  useRules,
  useSLA,
  useSLAPolicies,
  useSaveField,
  useSaveSLA,
  useSaveSLAPolicy,
  useSetCustomValues,
  useSetGroupMembers,
  useSetTicketStatus,
  useSetTicketTags,
  useTicketFeed,
  useTicketFields,
  useTicketLinks,
  useTicketStream,
  useTicketTags,
  useTickets,
  useUpdateCanned,
  useUpdateGroup,
  useUpdateRule,
  useUploadAttachment,
  type CannedReply,
  type SLASetting,
  type Ticket,
  type TicketAttachment,
  type TicketField,
  type TicketFieldType,
  type TicketGroup,
  type TicketPriority,
  type TicketQueryParams,
  type TicketRule,
} from './api'
import { statusVariant } from './format'
import {
  ALL,
  PAGE_SIZE,
  STATUSES,
  PRIORITIES,
  SORT_KEYS,
  type AssigneeFilter,
  emptyCreateForm,
  defaultSLA,
  cloneSLA,
  minutesToHours,
  hoursToMinutes,
  emptyGroupForm,
  ANY,
  NONE,
  FIELD_TYPES,
  emptyFieldForm,
  emptyRuleForm,
} from './shared'
import { TagMultiSelect } from './TagMultiSelect'
import { FieldInputs, Field } from './TicketFormFields'
import { TicketListItem } from './TicketListItem'
import { TicketSettingsDialog } from './TicketSettingsDialog'
import { TicketStatsPanel } from './TicketStatsPanel'
import { TicketThread } from './TicketThread'

export default function TicketPage() {
  const { t } = useTranslation()
  // 字段/分组/规则/SLA/快捷回复这几张表没有 tenant_id，后端写入口只认平台调用方；
  // 这里把写按钮置灰并给一行说明，读与队列操作照常。
  const { isPlatform } = usePermission()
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

  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState(emptyCreateForm)
  const [cannedOpen, setCannedOpen] = useState(false)
  const [cannedForm, setCannedForm] = useState<{ id?: string; title: string; content: string }>({ title: '', content: '' })
  const [assignTarget, setAssignTarget] = useState<Ticket | null>(null)
  const [assignUserId, setAssignUserId] = useState('')
  const [slaOpen, setSlaOpen] = useState(false)
  const [slaForm, setSlaForm] = useState<SLASetting>(defaultSLA)
  const [groupOpen, setGroupOpen] = useState(false)
  const [groupForm, setGroupForm] = useState(emptyGroupForm)
  const [groupMemberOptions, setGroupMemberOptions] = useState<{ value: string; label: string }[]>([])
  const [moveTarget, setMoveTarget] = useState<Ticket | null>(null)
  const [moveGroupId, setMoveGroupId] = useState('0')
  const [ruleOpen, setRuleOpen] = useState(false)
  const [ruleForm, setRuleForm] = useState(emptyRuleForm)
  const [tagOpen, setTagOpen] = useState(false)
  const [tagTarget, setTagTarget] = useState<Ticket | null>(null)
  const [tagDraft, setTagDraft] = useState('')
  const [exporting, setExporting] = useState(false)
  // 合并：只选未完结的主单；关联：可选任何状态的单。两个入口都在详情头部按钮组里。
  const [mergeOpen, setMergeOpen] = useState(false)
  const [mergeKeyword, setMergeKeyword] = useState('')
  const [mergeChoice, setMergeChoice] = useState('')
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkKeyword, setLinkKeyword] = useState('')
  const [linkChoice, setLinkChoice] = useState('')
  // 自定义字段：定义管理 + 建单时填值 + 详情里改值。
  const [fieldsOpen, setFieldsOpen] = useState(false)
  const [fieldForm, setFieldForm] = useState(emptyFieldForm)
  const [createCustom, setCreateCustom] = useState<Record<string, unknown>>({})
  const [valuesTarget, setValuesTarget] = useState<Ticket | null>(null)
  const [valuesDraft, setValuesDraft] = useState<Record<string, unknown>>({})
  // SLA 对话框当前是在「新建一套策略」还是「改已有的一套」：编码只在新建时可填，
  // 改已有策略的编码等于另起一套、留下孤儿。
  const [policyNew, setPolicyNew] = useState(false)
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
  const createTicket = useCreateTicket()
  const bulk = useBulkTickets()
  const canned = useCannedReplies()
  const createCanned = useCreateCanned()
  const updateCanned = useUpdateCanned()
  const deleteCanned = useDeleteCanned()
  const slaQuery = useSLA()
  const saveSLA = useSaveSLA()
  const groups = useGroups()
  const createGroup = useCreateGroup()
  const updateGroup = useUpdateGroup()
  const deleteGroup = useDeleteGroup()
  const setGroupMembers = useSetGroupMembers()
  const assignGroupMut = useAssignGroup()
  const rules = useRules()
  const bizTypes = useBizTypes()
  const createRule = useCreateRule()
  const updateRule = useUpdateRule()
  const deleteRule = useDeleteRule()
  const uploadAttachmentMut = useUploadAttachment()
  const deleteAttachmentMut = useDeleteAttachment()
  const allTags = useTicketTags()
  const setTagsMut = useSetTicketTags()
  const fields = useTicketFields()
  const saveFieldMut = useSaveField()
  const deleteFieldMut = useDeleteField()
  const setValuesMut = useSetCustomValues()
  const slaPolicies = useSLAPolicies()
  const savePolicyMut = useSaveSLAPolicy()
  const deletePolicyMut = useDeleteSLAPolicy()
  const links = useTicketLinks(selectedNo)
  const mergeMut = useMergeTicket()
  const addLinkMut = useAddLink()
  const removeLinkMut = useRemoveLink()
  const deleteTicketMut = useDeleteTicket()
  const mergeCandidates = useMergeCandidates(mergeKeyword.trim(), mergeOpen)
  const linkCandidates = useLinkCandidates(linkKeyword.trim(), linkOpen)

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

  const openAssign = (ticket: Ticket) => {
    setAssignTarget(ticket)
    setAssignUserId('')
  }

  const submitAssign = async () => {
    if (!assignTarget || !assignUserId) return
    try {
      // assigneeId 保持字符串：雪花 ID 过 Number() 会丢精度（改派给错误的人）
      await assign.mutateAsync({ ticketNo: assignTarget.ticketNo, assigneeId: assignUserId, assigneeName: '' })
      toast.success(t('common.operateSuccess'))
      invalidateBadges()
      setAssignTarget(null)
      setAssignUserId('')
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

  const openCreate = () => {
    setCreateForm(emptyCreateForm)
    setCreateCustom({})
    setCreateOpen(true)
  }

  const submitCreate = async () => {
    if (!createForm.title.trim() || !createForm.content.trim()) {
      toast.error(t('plugin_ticket.create.required'))
      return
    }
    // 空着的字段不提交：后端把「没填」和「填了空串」当成两件事（必填项会因此报错）。
    const customValues = Object.fromEntries(
      Object.entries(createCustom).filter(([, v]) => v !== '' && v !== undefined && v !== null),
    )
    try {
      const created = await createTicket.mutateAsync({
        title: createForm.title.trim(),
        content: createForm.content.trim(),
        priority: createForm.priority,
        reporterName: createForm.reporterName.trim() || undefined,
        reporterId: createForm.reporterId.trim() || undefined,
        reporterEmail: createForm.reporterEmail.trim() || undefined,
        bizType: createForm.bizType.trim() || undefined,
        bizNo: createForm.bizNo.trim() || undefined,
        customValues: Object.keys(customValues).length ? customValues : undefined,
      })
      toast.success(t('common.operateSuccess'))
      invalidateBadges()
      setCreateOpen(false)
      selectTicket(created.ticketNo)
    } catch (e) {
      // 必填缺失、类型不符都由后端按请求语言给句子，前端不重造措辞。
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const enabledFields = (fields.data ?? []).filter((f) => f.enabled)

  const openFields = () => {
    setFieldForm(emptyFieldForm)
    setFieldsOpen(true)
  }

  const editField = (row: TicketField) => {
    setFieldForm({
      id: row.id,
      code: row.code,
      label: row.label,
      type: row.type,
      optionsText: row.options.join(', '),
      required: row.required,
      enabled: row.enabled,
      sort: row.sort,
    })
  }

  const submitField = async () => {
    if (!fieldForm.code.trim() || !fieldForm.label.trim()) {
      toast.error(t('plugin_ticket.fields.requiredError'))
      return
    }
    const options = [...new Set(fieldForm.optionsText.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean))]
    if (fieldForm.type === 'select' && options.length === 0) {
      toast.error(t('plugin_ticket.fields.optionsRequired'))
      return
    }
    try {
      await saveFieldMut.mutateAsync({
        id: fieldForm.id,
        code: fieldForm.code.trim(),
        label: fieldForm.label.trim(),
        type: fieldForm.type,
        options: fieldForm.type === 'select' ? options : [],
        required: fieldForm.required,
        enabled: fieldForm.enabled,
        sort: fieldForm.sort,
      })
      setFieldForm(emptyFieldForm)
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const removeField = async (row: TicketField) => {
    if (!row.id) return
    if (!(await confirm({ description: t('plugin_ticket.fields.deleteConfirm', { label: row.label }) }))) return
    try {
      await deleteFieldMut.mutateAsync(row.id)
      if (fieldForm.id === row.id) setFieldForm(emptyFieldForm)
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const openValues = (tk: Ticket) => {
    setValuesDraft({ ...(tk.customValues ?? {}) })
    setValuesTarget(tk)
  }

  const submitValues = async () => {
    if (!valuesTarget) return
    // 清空的项发 null：后端的合并语义里 null 才是「删掉这个字段」。
    const patch = Object.fromEntries(
      Object.entries(valuesDraft).map(([code, v]) => [code, v === '' || v === undefined ? null : v]),
    )
    try {
      await setValuesMut.mutateAsync({ ticketNo: valuesTarget.ticketNo, values: patch })
      setValuesTarget(null)
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const editCanned = (row: CannedReply) => {
    setCannedForm({ id: row.id, title: row.title, content: row.content })
  }

  const saveCanned = async () => {
    if (!cannedForm.title.trim() || !cannedForm.content.trim()) return
    try {
      if (cannedForm.id) {
        await updateCanned.mutateAsync({ id: cannedForm.id, title: cannedForm.title.trim(), content: cannedForm.content.trim() })
      } else {
        await createCanned.mutateAsync({ title: cannedForm.title.trim(), content: cannedForm.content.trim() })
      }
      setCannedForm({ title: '', content: '' })
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const removeCanned = async (row: CannedReply) => {
    if (!(await confirm({ description: t('plugin_ticket.canned.deleteConfirm', { title: row.title }) }))) return
    try {
      await deleteCanned.mutateAsync(row.id)
      if (cannedForm.id === row.id) setCannedForm({ title: '', content: '' })
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const filtered = Boolean(statusFilter || priorityFilter || appliedKeyword || overdueOnly || assigneeFilter !== 'all' || groupFilter !== '0' || tagFilter !== '0')

  const openTags = (tk: Ticket) => {
    setTagTarget(tk)
    setTagDraft((tk.tags ?? []).join(', '))
    setTagOpen(true)
  }

  const toggleTagSuggestion = (tag: string) => {
    const current = tagDraft.split(/[,，]/).map((x) => x.trim()).filter(Boolean)
    setTagDraft(
      current.includes(tag) ? current.filter((x) => x !== tag).join(', ') : [...current, tag].join(', '),
    )
  }

  const submitTags = async () => {
    if (!tagTarget) return
    const tags = [...new Set(tagDraft.split(/[,，]/).map((x) => x.trim()).filter(Boolean))]
    if (tags.length > 10 || tags.some((x) => [...x].length > 20)) {
      toast.error(t('plugin_ticket.tags.invalid'))
      return
    }
    try {
      await setTagsMut.mutateAsync({ ticketNo: tagTarget.ticketNo, tags })
      toast.success(t('common.operateSuccess'))
      setTagOpen(false)
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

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

  // ---- 合并与关联 ----
  // 失败原因（自合并、已合并、目标已结束、成环、重复/超上限/不存在）后端已按请求语言给整句，
  // 这里只显示 e.message，不再拼一套自己的措辞。
  const openMerge = () => {
    setMergeKeyword('')
    setMergeChoice('')
    setMergeOpen(true)
  }

  const submitMerge = async () => {
    if (!selectedNo || !mergeChoice) return
    const ok = await confirm({
      title: t('plugin_ticket.merge.confirmTitle'),
      description: t('plugin_ticket.merge.confirm', { source: selectedNo, target: mergeChoice }),
      confirmText: t('plugin_ticket.merge.confirmButton'),
      destructive: true,
    })
    if (!ok) return
    try {
      const res = await mergeMut.mutateAsync({ ticketNo: selectedNo, intoNo: mergeChoice })
      toast.success(t('plugin_ticket.merge.done', { no: res.target, count: res.mergedCount }))
      setMergeOpen(false)
      // 合并痕迹要看的是主单：直接切过去，省得人去列表里找
      selectTicket(res.target)
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('plugin_ticket.merge.failed'))
    }
  }

  const openLink = () => {
    setLinkKeyword('')
    setLinkChoice('')
    setLinkOpen(true)
  }

  const submitLink = async () => {
    if (!selectedNo || !linkChoice) return
    try {
      await addLinkMut.mutateAsync({ ticketNo: selectedNo, otherNo: linkChoice })
      toast.success(t('plugin_ticket.link.done', { no: linkChoice }))
      setLinkOpen(false)
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('plugin_ticket.link.failed'))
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

  const openSLA = () => {
    setSlaForm(cloneSLA(slaQuery.data ?? defaultSLA))
    setPolicyNew(false)
    setSlaOpen(true)
  }

  // 切到哪一套策略就把哪一套装进表单；列表里没有的那套（刚删掉）回落默认。
  const pickPolicy = (code: string) => {
    const row = (slaPolicies.data ?? []).find((p) => (p.code ?? '') === code)
    setSlaForm(cloneSLA(row ?? slaQuery.data ?? defaultSLA))
    setPolicyNew(false)
  }

  const newPolicy = () => {
    setSlaForm({ ...cloneSLA(slaQuery.data ?? defaultSLA), code: '', label: '', holidays: [] })
    setPolicyNew(true)
  }

  const removePolicy = async (code: string) => {
    if (!(await confirm({ description: t('plugin_ticket.sla.deletePolicyConfirm', { code }) }))) return
    try {
      await deletePolicyMut.mutateAsync(code)
      pickPolicy('')
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const addHoliday = () => setSlaForm((f) => ({ ...f, holidays: [...(f.holidays ?? []), ''] }))
  const setHoliday = (i: number, v: string) =>
    setSlaForm((f) => ({ ...f, holidays: (f.holidays ?? []).map((h, k) => (k === i ? v : h)) }))
  const removeHoliday = (i: number) =>
    setSlaForm((f) => ({ ...f, holidays: (f.holidays ?? []).filter((_, k) => k !== i) }))

  const setTarget = (p: TicketPriority, field: 'firstMinutes' | 'resolutionMinutes', minutes: number) => {
    setSlaForm((f) => ({
      ...f,
      targets: { ...f.targets, [p]: { ...(f.targets[p] ?? defaultSLA.targets[p]), [field]: minutes } },
    }))
  }

  const submitSLA = async () => {
    if (!slaForm.workdays.length || slaForm.endMinute <= slaForm.startMinute) {
      toast.error(t('plugin_ticket.sla.invalid'))
      return
    }
    const code = (slaForm.code ?? '').trim()
    if (code && !/^[a-z0-9_-]{1,32}$/.test(code)) {
      toast.error(t('plugin_ticket.sla.codeInvalid'))
      return
    }
    const days = (slaForm.holidays ?? []).map((h) => h.trim()).filter(Boolean)
    if (days.some((h) => !/^\d{4}-\d{2}-\d{2}$/.test(h))) {
      toast.error(t('plugin_ticket.sla.holidayInvalid'))
      return
    }
    const payload: SLASetting = { ...slaForm, code, label: (slaForm.label ?? '').trim(), holidays: [...new Set(days)].sort() }
    try {
      // 有编码就是命名策略（POST /sla/policy）；空编码仍是整份默认策略（PUT /sla）。
      if (payload.code) await savePolicyMut.mutateAsync(payload)
      else await saveSLA.mutateAsync(payload)
      toast.success(t('common.operateSuccess'))
      setSlaOpen(false)
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const openGroups = () => {
    setGroupForm(emptyGroupForm)
    setGroupMemberOptions([])
    setGroupOpen(true)
  }

  const editGroup = (g: TicketGroup) => {
    setGroupForm({
      id: g.id,
      name: g.name,
      description: g.description,
      autoAssign: g.autoAssign,
      enabled: g.enabled,
      sort: g.sort,
      slaCode: g.slaCode ?? '',
      userIds: (g.members ?? []).map((m) => m.userId),
    })
    // 组员回显用接口返回的姓名，避免不在用户列表首页的成员显示成数字 ID
    setGroupMemberOptions((g.members ?? []).map((m) => ({ value: m.userId, label: m.userName || m.userId })))
  }

  const submitGroup = async () => {
    if (!groupForm.name.trim()) {
      toast.error(t('plugin_ticket.groups.invalid'))
      return
    }
    try {
      const input = {
        name: groupForm.name.trim(),
        description: groupForm.description.trim(),
        autoAssign: groupForm.autoAssign,
        enabled: groupForm.enabled,
        sort: groupForm.sort,
        slaCode: groupForm.slaCode,
      }
      const saved = groupForm.id
        ? await updateGroup.mutateAsync({ id: groupForm.id, ...input })
        : await createGroup.mutateAsync(input)
      await setGroupMembers.mutateAsync({ id: saved.id, userIds: groupForm.userIds })
      setGroupForm(emptyGroupForm)
      setGroupMemberOptions([])
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const removeGroup = async (g: TicketGroup) => {
    if (!(await confirm({ description: t('plugin_ticket.groups.deleteConfirm', { name: g.name }) }))) return
    try {
      await deleteGroup.mutateAsync(g.id)
      if (groupForm.id === g.id) {
        setGroupForm(emptyGroupForm)
        setGroupMemberOptions([])
      }
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const openMove = (tk: Ticket) => {
    setMoveTarget(tk)
    setMoveGroupId(tk.groupId && tk.groupId !== '0' ? tk.groupId : '0')
  }

  const submitMove = async () => {
    if (!moveTarget) return
    // 没换组就直接关窗：所在组已停用时下拉会保留该组，避免提交后被后端拒绝
    if (moveGroupId === (moveTarget.groupId && moveTarget.groupId !== '0' ? moveTarget.groupId : '0')) {
      setMoveTarget(null)
      return
    }
    try {
      await assignGroupMut.mutateAsync({ ticketNo: moveTarget.ticketNo, groupId: moveGroupId })
      toast.success(t('common.operateSuccess'))
      setMoveTarget(null)
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const openRules = () => {
    setRuleForm(emptyRuleForm)
    setRuleOpen(true)
  }

  const editRule = (r: TicketRule) => {
    setRuleForm({
      id: r.id,
      name: r.name,
      enabled: r.enabled,
      sort: r.sort,
      matchPriority: r.matchPriority,
      matchBizType: r.matchBizType,
      matchKeyword: r.matchKeyword,
      matchTags: [...(r.matchTags ?? [])],
      setPriority: r.setPriority,
      setGroupId: r.setGroupId && r.setGroupId !== '0' ? r.setGroupId : '0',
      note: r.note,
      addTags: [...(r.addTags ?? [])],
    })
  }

  /** 与后端 normalizeTags 同一口径：不含逗号、每个 ≤20 字、总量 ≤10；不合规则当场拦住 */
  const tagsValid = (tags: string[]) =>
    tags.length <= 10 && tags.every((tag) => tag.trim() && !tag.includes(',') && [...tag.trim()].length <= 20)

  const submitRule = async () => {
    // addTags 也是动作：只打标的规则同样合法（与后端 normalize 一致）
    const hasAction =
      Boolean(ruleForm.setPriority || (ruleForm.setGroupId && ruleForm.setGroupId !== '0') || ruleForm.note.trim()) ||
      ruleForm.addTags.length > 0
    if (!ruleForm.name.trim() || !hasAction) {
      toast.error(t('plugin_ticket.rules.invalid'))
      return
    }
    if (!tagsValid(ruleForm.matchTags) || !tagsValid(ruleForm.addTags)) {
      toast.error(t('plugin_ticket.tags.invalid'))
      return
    }
    try {
      const input = {
        name: ruleForm.name.trim(),
        enabled: ruleForm.enabled,
        sort: ruleForm.sort,
        matchPriority: ruleForm.matchPriority,
        matchBizType: ruleForm.matchBizType.trim(),
        matchKeyword: ruleForm.matchKeyword.trim(),
        matchTags: ruleForm.matchTags,
        setPriority: ruleForm.setPriority,
        // 群组 ID 是雪花，保持字符串；空串 = 不改派分组
        setGroupId: ruleForm.setGroupId ? String(ruleForm.setGroupId) : '',
        note: ruleForm.note.trim(),
        addTags: ruleForm.addTags,
      }
      if (ruleForm.id) await updateRule.mutateAsync({ id: ruleForm.id, ...input })
      else await createRule.mutateAsync(input)
      setRuleForm(emptyRuleForm)
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const removeRule = async (r: TicketRule) => {
    if (!(await confirm({ description: t('plugin_ticket.rules.deleteConfirm', { name: r.name }) }))) return
    try {
      await deleteRule.mutateAsync(r.id)
      if (ruleForm.id === r.id) setRuleForm(emptyRuleForm)
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const ruleSummary = (r: TicketRule): string => {
    const condition = [
      r.matchPriority ? t(`plugin_ticket.priority.${r.matchPriority}`) : t('plugin_ticket.rules.any'),
      r.matchBizType || '-',
      r.matchKeyword || '-',
      // 标签条件是 AND，摘要里把「全部命中」写出来，别让人猜
      r.matchTags?.length ? `${t('plugin_ticket.rules.matchTags')}: ${r.matchTags.map((x) => `#${x}`).join(' + ')}` : '-',
    ].join(' · ')
    const action = [
      r.setPriority ? t(`plugin_ticket.priority.${r.setPriority}`) : '',
      r.setGroupId && r.setGroupId !== '0'
        ? (groups.data?.find((g) => g.id === r.setGroupId)?.name ?? `#${r.setGroupId}`)
        : '',
      r.note,
      r.addTags?.length ? `${t('plugin_ticket.rules.addTags')}: ${r.addTags.map((x) => `#${x}`).join(' ')}` : '',
    ]
      .filter(Boolean)
      .join(' / ')
    return `${condition} → ${action}`
  }

  // 停用组里可能还有存量工单：筛选保留并标注；转组只列启用的，当前所在的停用组除外。
  const groupLabel = (g: TicketGroup) =>
    g.enabled ? g.name : `${g.name} · ${t('plugin_ticket.groups.disabled')}`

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
      value: g ? groupLabel(g) : groupFilter,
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

  // 业务类型填错只会静默不命中，所以把已有值摆出来点选；仍允许输入新的类型
  const ruleBizTypeHints = (bizTypes.data ?? []).filter((v) => v && v !== ruleForm.matchBizType).slice(0, 6)
  const ruleBizTypePlaceholder = ruleBizTypeHints[0] ?? ''

  return (
    <PageContainer>
      <PageHeader
        title={t('plugin_ticket.title')}
        description={t('plugin_ticket.description')}
        actions={
          <>
            <Can perm="ticket:create">
              <Button onClick={openCreate}>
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
                  <DropdownMenuItem onSelect={openRules}>
                    <Zap aria-hidden="true" />
                    {t('plugin_ticket.rules.title')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={openGroups}>
                    <Users aria-hidden="true" />
                    {t('plugin_ticket.groups.title')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={openFields}>
                    <ListChecks aria-hidden="true" />
                    {t('plugin_ticket.fields.title')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={openSLA}>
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
                        ...(groups.data ?? []).map((g) => ({ value: g.id, label: groupLabel(g) })),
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
              onOpenAssign={openAssign}
              onOpenMove={openMove}
              onEditTags={openTags}
              fields={enabledFields}
              onEditValues={openValues}
              canned={canned.data ?? []}
              onManageCanned={() => setCannedOpen(true)}
              attachments={replies.data?.attachments ?? []}
              activities={replies.data?.activities ?? []}
              quota={replies.data?.quota}
              onUpload={uploadAtt}
              onDeleteAttachment={removeAtt}
              uploading={uploadAttachmentMut.isPending}
              links={links.data}
              onOpenMerge={openMerge}
              onOpenLink={openLink}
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

      {/* 转派：候选人来自用户列表接口（需要 user:list），负责人姓名由后端补全 */}
      <ResponsiveDialog
        open={Boolean(assignTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setAssignTarget(null)
            setAssignUserId('')
          }
        }}
        title={t('plugin_ticket.transfer.title')}
        description={t('plugin_ticket.transfer.description')}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setAssignTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={!assignUserId || assign.isPending} onClick={() => void submitAssign()}>
              {t('plugin_ticket.transfer.confirm')}
            </Button>
          </>
        }
      >
        <RemoteSelect
          url="/users"
          labelKey="nickname"
          value={assignUserId}
          onChange={(v) => setAssignUserId(Array.isArray(v) ? (v[0] ?? '') : v)}
          placeholder={t('plugin_ticket.transfer.placeholder')}
          initialOptions={
            assignTarget && assignTarget.assigneeName
              ? [{ value: assignTarget.assigneeId, label: assignTarget.assigneeName }]
              : undefined
          }
        />
      </ResponsiveDialog>

      {/* 代客建单 */}
      <ResponsiveDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title={t('plugin_ticket.create.title')}
        description={t('plugin_ticket.create.description')}
        size="md"
        side="right"
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={createTicket.isPending} onClick={() => void submitCreate()}>
              {t('plugin_ticket.create.submit')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('plugin_ticket.create.titleField')} required>
            <Input
              value={createForm.title}
              onChange={(e) => setCreateForm((f) => ({ ...f, title: e.target.value }))}
              maxLength={200}
            />
          </Field>
          <Field label={t('plugin_ticket.create.contentField')} required>
            <Textarea
              rows={4}
              value={createForm.content}
              onChange={(e) => setCreateForm((f) => ({ ...f, content: e.target.value }))}
              maxLength={2000}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3">
            <Field label={t('plugin_ticket.fields.priority')}>
              <SimpleSelect
                value={createForm.priority}
                onChange={(v) => setCreateForm((f) => ({ ...f, priority: v as TicketPriority }))}
                options={PRIORITIES.map((p) => ({ value: p, label: t(`plugin_ticket.priority.${p}`) }))}
                aria-label={t('plugin_ticket.fields.priority')}
              />
            </Field>
            <Field label={t('plugin_ticket.create.reporterName')}>
              <Input
                value={createForm.reporterName}
                placeholder={t('plugin_ticket.create.reporterNamePlaceholder')}
                onChange={(e) => setCreateForm((f) => ({ ...f, reporterName: e.target.value }))}
                maxLength={64}
              />
            </Field>
            <Field label={t('plugin_ticket.create.reporterId')}>
              <Input
                value={createForm.reporterId}
                placeholder={t('plugin_ticket.create.reporterIdPlaceholder')}
                onChange={(e) => setCreateForm((f) => ({ ...f, reporterId: e.target.value }))}
                maxLength={64}
              />
            </Field>
            <Field label={t('plugin_ticket.create.reporterEmail')}>
              <Input
                type="email"
                value={createForm.reporterEmail}
                placeholder="name@example.com"
                onChange={(e) => setCreateForm((f) => ({ ...f, reporterEmail: e.target.value }))}
                maxLength={128}
              />
            </Field>
            <Field label={t('plugin_ticket.create.bizType')}>
              <Input
                value={createForm.bizType}
                onChange={(e) => setCreateForm((f) => ({ ...f, bizType: e.target.value }))}
                maxLength={32}
              />
            </Field>
            <Field label={t('plugin_ticket.create.bizNo')}>
              <Input
                value={createForm.bizNo}
                onChange={(e) => setCreateForm((f) => ({ ...f, bizNo: e.target.value }))}
                maxLength={64}
              />
            </Field>
          </div>
          {/* 自定义字段：管理员定义的附加信息，建单时一并填；必填与类型由后端把关。 */}
          {enabledFields.length > 0 ? (
            <div className="grid grid-cols-1 gap-3">
              <FieldInputs
                defs={enabledFields}
                values={createCustom}
                onChange={(code, v) => setCreateCustom((c) => ({ ...c, [code]: v }))}
              />
            </div>
          ) : null}
        </div>
      </ResponsiveDialog>

      {/* 通知设置：客户邮件开关 + 客服门户地址（邮件里「查看工单」的链接前缀）。 */}
      {settingsOpen ? <TicketSettingsDialog onOpenChange={setSettingsOpen} /> : null}

      {/* 自定义字段定义：加字段不动表结构，值统一存在工单的 custom_values 里。 */}
      <ResponsiveDialog side="right"
        open={fieldsOpen}
        onOpenChange={setFieldsOpen}
        title={t('plugin_ticket.fields.title')}
        description={t('plugin_ticket.fields.description')}
        size="lg"
        footer={
          <Button variant="outline" onClick={() => setFieldsOpen(false)}>
            {t('common.close')}
          </Button>
        }
      >
        <div className="space-y-4">
          <PlatformNotice />
          {(fields.data ?? []).length === 0 ? (
            <EmptyState title={t('plugin_ticket.fields.empty')} className="py-6" />
          ) : (
            <div className="divide-y">
              {(fields.data ?? []).map((f) => (
                <div key={f.id ?? f.code} className="flex flex-wrap items-center gap-2 py-2">
                  <span className={cn('font-medium', !f.enabled && 'text-muted-foreground')}>{f.label}</span>
                  <span className="font-mono text-xs text-muted-foreground">{f.code}</span>
                  <Badge variant="secondary">{t(`plugin_ticket.fields.types.${f.type}`)}</Badge>
                  {f.required ? <Badge variant="outline">{t('plugin_ticket.fields.required')}</Badge> : null}
                  {!f.enabled ? <Badge variant="outline">{t('plugin_ticket.fields.disabled')}</Badge> : null}
                  {f.options.length > 0 ? (
                    <span className="text-xs text-muted-foreground">{f.options.join(' / ')}</span>
                  ) : null}
                  <span className="ms-auto flex items-center gap-1">
                    <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => editField(f)}>
                      {t('common.edit')}
                    </Button>
                    <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => void removeField(f)} aria-label={t('common.delete')}>
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3">
            <Field label={t('plugin_ticket.fields.code')} required>
              <Input
                value={fieldForm.code}
                onChange={(e) => setFieldForm((f) => ({ ...f, code: e.target.value }))}
                maxLength={32}
                disabled={!!fieldForm.id}
                placeholder="order_channel"
              />
            </Field>
            <Field label={t('plugin_ticket.fields.label')} required>
              <Input value={fieldForm.label} onChange={(e) => setFieldForm((f) => ({ ...f, label: e.target.value }))} maxLength={64} />
            </Field>
            <Field label={t('plugin_ticket.fields.type')}>
              <SimpleSelect
                aria-label={t('plugin_ticket.fields.type')}
                value={fieldForm.type}
                onChange={(v) => setFieldForm((f) => ({ ...f, type: v as TicketFieldType }))}
                options={FIELD_TYPES.map((tp) => ({ value: tp, label: t(`plugin_ticket.fields.types.${tp}`) }))}
              />
            </Field>
            <Field label={t('plugin_ticket.fields.sort')}>
              <Input
                type="number"
                min={0}
                value={String(fieldForm.sort)}
                onChange={(e) => setFieldForm((f) => ({ ...f, sort: Math.max(0, Number(e.target.value) || 0) }))}
              />
            </Field>
          </div>
          {fieldForm.type === 'select' ? (
            <Field label={t('plugin_ticket.fields.options')} required>
              <Input
                value={fieldForm.optionsText}
                onChange={(e) => setFieldForm((f) => ({ ...f, optionsText: e.target.value }))}
                placeholder={t('plugin_ticket.fields.optionsPlaceholder')}
              />
            </Field>
          ) : null}
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5 text-sm">
              <Checkbox
                checked={fieldForm.required}
                onCheckedChange={(v) => setFieldForm((f) => ({ ...f, required: v === true }))}
              />
              {t('plugin_ticket.fields.required')}
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <Checkbox
                checked={fieldForm.enabled}
                onCheckedChange={(v) => setFieldForm((f) => ({ ...f, enabled: v === true }))}
              />
              {t('plugin_ticket.fields.enabled')}
            </label>
            <Button size="sm" disabled={!isPlatform || saveFieldMut.isPending} onClick={() => void submitField()}>
              {fieldForm.id ? t('common.save') : t('plugin_ticket.fields.add')}
            </Button>
            {fieldForm.id ? (
              <Button size="sm" variant="ghost" onClick={() => setFieldForm(emptyFieldForm)}>
                {t('common.cancel')}
              </Button>
            ) : null}
          </div>
        </div>
      </ResponsiveDialog>

      {/* 改附加字段：清空某项再保存就是删掉它（后端的合并语义里 null 才是删除）。 */}
      <ResponsiveDialog side="right"
        open={!!valuesTarget}
        onOpenChange={(o) => {
          if (!o) setValuesTarget(null)
        }}
        title={t('plugin_ticket.fields.editValues')}
        description={t('plugin_ticket.fields.editValuesFor', { no: valuesTarget?.ticketNo ?? '' })}
        footer={
          <>
            <Button variant="outline" onClick={() => setValuesTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={setValuesMut.isPending} onClick={() => void submitValues()}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3">
          <FieldInputs
            defs={enabledFields}
            values={valuesDraft}
            onChange={(code, v) => setValuesDraft((d) => ({ ...d, [code]: v }))}
          />
        </div>
      </ResponsiveDialog>

      {/* 快捷回复管理 */}
      <ResponsiveDialog side="right"
        open={cannedOpen}
        onOpenChange={setCannedOpen}
        title={t('plugin_ticket.canned.manage')}
        size="lg"
        footer={
          <Button variant="outline" onClick={() => setCannedOpen(false)}>
            {t('common.close')}
          </Button>
        }
      >
        <div className="space-y-4">
          <PlatformNotice />
          <div className="space-y-2">
            {canned.data?.length ? (
              canned.data.map((row) => (
                <div key={row.id} className="flex items-start gap-2 rounded-md border p-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{row.title}</p>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{row.content}</p>
                  </div>
                  <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => editCanned(row)}>
                    {t('common.edit')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('common.delete')}
                    className="text-destructive"
                    disabled={!isPlatform}
                    onClick={() => void removeCanned(row)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">{t('plugin_ticket.canned.empty')}</p>
            )}
          </div>
          <div className="space-y-2 rounded-md bg-muted/50 p-3">
            <Field label={t('plugin_ticket.canned.title')} required>
              <Input
                value={cannedForm.title}
                placeholder={t('plugin_ticket.canned.titlePlaceholder')}
                onChange={(e) => setCannedForm((f) => ({ ...f, title: e.target.value }))}
                maxLength={100}
              />
            </Field>
            <Field label={t('plugin_ticket.canned.content')} required>
              <Textarea
                rows={3}
                value={cannedForm.content}
                placeholder={t('plugin_ticket.canned.contentPlaceholder')}
                onChange={(e) => setCannedForm((f) => ({ ...f, content: e.target.value }))}
                maxLength={2000}
              />
            </Field>
            <div className="flex justify-end gap-2">
              {cannedForm.id ? (
                <Button variant="ghost" onClick={() => setCannedForm({ title: '', content: '' })}>
                  {t('plugin_ticket.canned.cancelEdit')}
                </Button>
              ) : null}
              <Button
                disabled={!isPlatform || !cannedForm.title.trim() || !cannedForm.content.trim() || createCanned.isPending || updateCanned.isPending}
                onClick={() => void saveCanned()}
              >
                {cannedForm.id ? t('plugin_ticket.canned.save') : t('plugin_ticket.canned.add')}
              </Button>
            </div>
          </div>
        </div>
      </ResponsiveDialog>

      {/* SLA 策略：营业时间 + 按优先级的首响/解决时限 */}
      <ResponsiveDialog side="right"
        open={slaOpen}
        onOpenChange={setSlaOpen}
        title={t('plugin_ticket.sla.title')}
        description={t('plugin_ticket.sla.description')}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setSlaOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={!isPlatform || saveSLA.isPending} onClick={() => void submitSLA()}>
              {t('plugin_ticket.sla.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          <PlatformNotice />
          {/* 多套策略：默认策略就是原来那一份；命名策略绑给队列，各队列时限与节假日可以不同。 */}
          <div className="flex flex-wrap items-center gap-2">
            <SimpleSelect
              aria-label={t('plugin_ticket.sla.policy')}
              label={t('plugin_ticket.sla.policy')}
              value={slaForm.code ? slaForm.code : NONE}
              onChange={(v) => pickPolicy(v === NONE ? '' : v)}
              options={[
                { value: NONE, label: t('plugin_ticket.sla.policyDefault') },
                ...(slaPolicies.data ?? [])
                  .filter((p) => p.code)
                  .map((p) => ({ value: p.code ?? '', label: p.label || (p.code ?? '') })),
              ]}
            />
            <Button variant="outline" size="sm" disabled={!isPlatform} onClick={newPolicy}>
              <Plus aria-hidden="true" />
              {t('plugin_ticket.sla.newPolicy')}
            </Button>
            {slaForm.code ? (
              <Button
                variant="outline"
                size="sm"
                disabled={!isPlatform || deletePolicyMut.isPending}
                onClick={() => void removePolicy(slaForm.code ?? '')}
              >
                <Trash2 aria-hidden="true" />
                {t('plugin_ticket.sla.deletePolicy')}
              </Button>
            ) : null}
            {/* 新建态给显式反馈：否则「点了没反应」——表单本来就在默认策略上，唯一的可见变化只有编码框解锁 */}
            {policyNew ? <Badge variant="secondary">{t('plugin_ticket.sla.creating')}</Badge> : null}
          </div>
          <div className="grid grid-cols-1 gap-3">
            {policyNew ? (
              <Field label={t('plugin_ticket.sla.code')} required>
                <Input
                  autoFocus
                  value={slaForm.code ?? ''}
                  onChange={(e) => setSlaForm((f) => ({ ...f, code: e.target.value }))}
                  maxLength={32}
                  placeholder="vip-desk"
                />
              </Field>
            ) : slaForm.code ? (
              <Field label={t('plugin_ticket.sla.code')}>
                <Input value={slaForm.code ?? ''} disabled />
              </Field>
            ) : (
              <div className="flex items-end pb-2 text-xs text-muted-foreground">
                {t('plugin_ticket.sla.codeDefaultHint')}
              </div>
            )}
            <Field label={t('plugin_ticket.sla.label')}>
              <Input
                value={slaForm.label ?? ''}
                onChange={(e) => setSlaForm((f) => ({ ...f, label: e.target.value }))}
                maxLength={64}
              />
            </Field>
          </div>
          {policyNew || slaForm.code ? (
            <p className="-mt-3 text-xs text-muted-foreground">{t('plugin_ticket.sla.codeHint')}</p>
          ) : null}

          {/* 营业时间：与客服设置复用同一组工作日/时间控件，口径同为 1=周一…7=周日 */}
          <div className="space-y-3 border-t pt-4">
            <p className="text-xs font-medium text-foreground">{t('plugin_ticket.sla.sectionBusiness')}</p>
            <BusinessHoursFields
              required
              allowEndOfDay
              value={{
                workdays: slaForm.workdays,
                startMinute: slaForm.startMinute,
                endMinute: slaForm.endMinute,
              }}
              onChange={({ workdays, startMinute, endMinute }) =>
                setSlaForm((f) => ({ ...f, workdays, startMinute, endMinute }))
              }
            />
          </div>

          {/* 节假日：营业时间的例外清单 */}
          <div className="space-y-3 border-t pt-4">
            <p className="text-xs font-medium text-foreground">{t('plugin_ticket.sla.sectionHolidays')}</p>
            <div className="space-y-2">
              {(slaForm.holidays ?? []).map((h, i) => (
                <div key={`holiday-${i}`} className="flex items-center gap-2">
                  <DatePicker
                    value={h}
                    onChange={(v) => setHoliday(i, v)}
                    ariaLabel={`${t('plugin_ticket.sla.holidays')} ${i + 1}`}
                    className="w-44"
                  />
                  <Button variant="ghost" size="icon" onClick={() => removeHoliday(i)} aria-label={t('common.delete')}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={addHoliday}>
                <Plus aria-hidden="true" />
                {t('plugin_ticket.sla.addHoliday')}
              </Button>
              <p className="text-xs text-muted-foreground">{t('plugin_ticket.sla.holidaysHint')}</p>
            </div>
          </div>

          {/* 时限矩阵：输入框可直接打字，datalist 给常用值下拉，不用对着 spinner 一下下点 */}
          <div className="space-y-3 border-t pt-4">
            <p className="text-xs font-medium text-foreground">{t('plugin_ticket.sla.sectionHours')}</p>
            <div className="space-y-2">
              <div className="grid grid-cols-[5rem_1fr_1fr] gap-2 text-xs text-muted-foreground">
                <span />
                <span>{t('plugin_ticket.sla.first')}</span>
                <span>{t('plugin_ticket.sla.resolution')}</span>
              </div>
              {PRIORITIES.map((p) => {
                const target = slaForm.targets[p] ?? defaultSLA.targets[p]
                return (
                  <div key={p} className="grid grid-cols-[5rem_1fr_1fr] items-center gap-2">
                    <span className="text-sm">{t(`plugin_ticket.priority.${p}`)}</span>
                    <Input
                      type="number"
                      min={0.5}
                      step={0.5}
                      list="sla-hours"
                      value={minutesToHours(target.firstMinutes)}
                      aria-label={`${t(`plugin_ticket.priority.${p}`)} ${t('plugin_ticket.sla.first')}`}
                      onChange={(e) => setTarget(p, 'firstMinutes', hoursToMinutes(e.target.value))}
                    />
                    <Input
                      type="number"
                      min={0.5}
                      step={0.5}
                      list="sla-hours"
                      value={minutesToHours(target.resolutionMinutes)}
                      aria-label={`${t(`plugin_ticket.priority.${p}`)} ${t('plugin_ticket.sla.resolution')}`}
                      onChange={(e) => setTarget(p, 'resolutionMinutes', hoursToMinutes(e.target.value))}
                    />
                  </div>
                )
              })}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t('plugin_ticket.sla.hint')}</p>
          {/* datalist 挂在弹窗根部：时限输入框共用一组常用值 */}
          <datalist id="sla-hours">
            {[0.5, 1, 2, 4, 8, 12, 24, 48, 72, 168].map((h) => (
              <option key={h} value={h} />
            ))}
          </datalist>
        </div>
      </ResponsiveDialog>

      {/* 分组管理：组队列 + 组员 + 自动分派开关 */}
      <ResponsiveDialog side="right"
        open={groupOpen}
        onOpenChange={setGroupOpen}
        title={t('plugin_ticket.groups.manage')}
        size="lg"
        footer={
          <Button variant="outline" onClick={() => setGroupOpen(false)}>
            {t('common.close')}
          </Button>
        }
      >
        <div className="space-y-4">
          <PlatformNotice />
          <div className="space-y-2">
            {groups.data?.length ? (
              groups.data.map((g) => (
                <div key={g.id} className="flex items-start gap-2 rounded-md border p-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {g.name}
                      {g.autoAssign ? <Badge variant="info">{t('plugin_ticket.groups.autoShort')}</Badge> : null}
                      {!g.enabled ? <Badge variant="secondary">{t('plugin_ticket.groups.disabled')}</Badge> : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {g.description || '-'} · {t('plugin_ticket.groups.memberCount', { count: g.members?.length ?? 0 })}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => editGroup(g)}>
                    {t('common.edit')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('common.delete')}
                    className="text-destructive"
                    disabled={!isPlatform}
                    onClick={() => void removeGroup(g)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">{t('plugin_ticket.groups.empty')}</p>
            )}
          </div>
          <div className="space-y-2 rounded-md bg-muted/50 p-3">
            <p className="text-xs font-medium">
              {groupForm.id ? t('plugin_ticket.groups.edit') : t('plugin_ticket.groups.add')}
            </p>
            <Field label={t('plugin_ticket.groups.name')} required>
              <Input
                value={groupForm.name}
                maxLength={64}
                onChange={(e) => setGroupForm((f) => ({ ...f, name: e.target.value }))}
              />
            </Field>
            <Field label={t('plugin_ticket.groups.description')}>
              <Input
                value={groupForm.description}
                maxLength={200}
                onChange={(e) => setGroupForm((f) => ({ ...f, description: e.target.value }))}
              />
            </Field>
            <div className="grid grid-cols-1 gap-3">
              <Field label={t('plugin_ticket.groups.sort')}>
                <Input
                  type="number"
                  min={0}
                  value={String(groupForm.sort)}
                  onChange={(e) => setGroupForm((f) => ({ ...f, sort: Math.max(0, Number(e.target.value) || 0) }))}
                />
              </Field>
              <Field label={t('plugin_ticket.groups.members')}>
                <RemoteSelect
                  url="/users"
                  labelKey="nickname"
                  multiple
                  value={groupForm.userIds}
                  onChange={(v) => setGroupForm((f) => ({ ...f, userIds: Array.isArray(v) ? v : [] }))}
                  initialOptions={groupMemberOptions}
                  placeholder={t('plugin_ticket.groups.membersPlaceholder')}
                />
              </Field>
            </div>
            <Field label={t('plugin_ticket.groups.slaPolicy')}>
              <SimpleSelect
                aria-label={t('plugin_ticket.groups.slaPolicy')}
                value={groupForm.slaCode || NONE}
                onChange={(v) => setGroupForm((f) => ({ ...f, slaCode: v === NONE ? '' : v }))}
                options={[
                  { value: NONE, label: t('plugin_ticket.sla.policyDefault') },
                  ...(slaPolicies.data ?? [])
                    .filter((p) => p.code)
                    .map((p) => ({ value: p.code ?? '', label: p.label || (p.code ?? '') })),
                ]}
              />
              <p className="mt-1 text-xs text-muted-foreground">{t('plugin_ticket.groups.slaPolicyHint')}</p>
            </Field>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5 text-sm">
                <Checkbox
                  checked={groupForm.autoAssign}
                  onCheckedChange={(v) => setGroupForm((f) => ({ ...f, autoAssign: v === true }))}
                />
                {t('plugin_ticket.groups.autoAssign')}
              </label>
              <label className="flex items-center gap-1.5 text-sm">
                <Checkbox
                  checked={groupForm.enabled}
                  onCheckedChange={(v) => setGroupForm((f) => ({ ...f, enabled: v === true }))}
                />
                {t('plugin_ticket.groups.enabled')}
              </label>
            </div>
            <div className="flex justify-end gap-2">
              {groupForm.id ? (
                <Button variant="ghost" onClick={() => setGroupForm(emptyGroupForm)}>
                  {t('common.cancel')}
                </Button>
              ) : null}
              <Button
                disabled={
                  !isPlatform ||
                  !groupForm.name.trim() ||
                  createGroup.isPending ||
                  updateGroup.isPending ||
                  setGroupMembers.isPending
                }
                onClick={() => void submitGroup()}
              >
                {t('plugin_ticket.groups.save')}
              </Button>
            </div>
          </div>
        </div>
      </ResponsiveDialog>

      {/* 转组：工单移到另一个队列 */}
      <ResponsiveDialog
        open={Boolean(moveTarget)}
        onOpenChange={(open) => {
          if (!open) setMoveTarget(null)
        }}
        title={t('plugin_ticket.groups.move')}
        description={t('plugin_ticket.groups.moveDesc')}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setMoveTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={assignGroupMut.isPending} onClick={() => void submitMove()}>
              {t('plugin_ticket.groups.move')}
            </Button>
          </>
        }
      >
        <SimpleSelect
          aria-label={t('plugin_ticket.groups.label')}
          value={moveGroupId}
          onChange={setMoveGroupId}
          options={[
            { value: '0', label: t('plugin_ticket.groups.none') },
            ...(groups.data ?? [])
              .filter((g) => g.enabled || g.id === moveTarget?.groupId)
              .map((g) => ({ value: g.id, label: groupLabel(g) })),
          ]}
        />
      </ResponsiveDialog>

      {/* 自动化规则：新建工单时按条件改优先级/转组/加内部备注 */}
      <ResponsiveDialog side="right"
        open={ruleOpen}
        onOpenChange={setRuleOpen}
        title={t('plugin_ticket.rules.manage')}
        size="lg"
        footer={
          <Button variant="outline" onClick={() => setRuleOpen(false)}>
            {t('common.close')}
          </Button>
        }
      >
        <div className="space-y-4">
          <PlatformNotice />
          <div className="space-y-2">
            {rules.data?.length ? (
              rules.data.map((r) => (
                <div key={r.id} className="flex items-start gap-2 rounded-md border p-2">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {r.name}
                      {!r.enabled ? <Badge variant="secondary">{t('plugin_ticket.rules.disabled')}</Badge> : null}
                    </p>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{ruleSummary(r)}</p>
                  </div>
                  <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => editRule(r)}>
                    {t('common.edit')}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('common.delete')}
                    className="text-destructive"
                    disabled={!isPlatform}
                    onClick={() => void removeRule(r)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">{t('plugin_ticket.rules.empty')}</p>
            )}
          </div>
          <div className="space-y-3 rounded-md bg-muted/50 p-3">
            <p className="text-sm font-medium">
              {ruleForm.id ? t('plugin_ticket.rules.edit') : t('plugin_ticket.rules.add')}
            </p>
            <Field label={t('plugin_ticket.rules.name')} required>
              <Input
                value={ruleForm.name}
                maxLength={64}
                onChange={(e) => setRuleForm((f) => ({ ...f, name: e.target.value }))}
              />
            </Field>
            <p className="border-t pt-3 text-sm font-medium text-foreground">{t('plugin_ticket.rules.match')}</p>
            <div className="grid grid-cols-1 gap-3">
              <Field label={t('plugin_ticket.rules.matchPriority')}>
                <SimpleSelect
                  aria-label={t('plugin_ticket.rules.matchPriority')}
                  value={ruleForm.matchPriority || ANY}
                  onChange={(v) => setRuleForm((f) => ({ ...f, matchPriority: v === ANY ? '' : v }))}
                  options={[
                    { value: ANY, label: t('plugin_ticket.rules.any') },
                    ...PRIORITIES.map((p) => ({ value: p, label: t(`plugin_ticket.priority.${p}`) })),
                  ]}
                />
              </Field>
              <Field label={t('plugin_ticket.rules.matchBizType')}>
                <div className="space-y-1.5">
                  <Input
                    value={ruleForm.matchBizType}
                    maxLength={32}
                    placeholder={ruleBizTypePlaceholder}
                    onChange={(e) => setRuleForm((f) => ({ ...f, matchBizType: e.target.value }))}
                  />
                  {ruleBizTypeHints.length ? (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[11px] text-muted-foreground">{t('plugin_ticket.rules.bizTypesHint')}</span>
                      {ruleBizTypeHints.map((v) => (
                        <Button
                          key={v}
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={() => setRuleForm((f) => ({ ...f, matchBizType: v }))}
                        >
                          {v}
                        </Button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </Field>
              <Field label={t('plugin_ticket.rules.matchKeyword')}>
                <Input
                  value={ruleForm.matchKeyword}
                  maxLength={64}
                  onChange={(e) => setRuleForm((f) => ({ ...f, matchKeyword: e.target.value }))}
                />
              </Field>
            </div>
            {/* 标签条件：用 div 而不是 Field，避免 label 里套可点击控件 */}
            <div className="space-y-1">
              <span className="text-xs font-medium text-foreground">{t('plugin_ticket.rules.matchTags')}</span>
              <TagMultiSelect
                value={ruleForm.matchTags}
                onChange={(tags) => setRuleForm((f) => ({ ...f, matchTags: tags }))}
                options={allTags.data ?? []}
                hint={allTags.data?.length ? t('plugin_ticket.rules.matchTagsHint') : undefined}
              />
            </div>
            {/* 组必填：四个动作至少要配一个，提交前 hasAction 把关 */}
            <p className="flex items-center gap-1 border-t pt-3 text-sm font-medium text-foreground">
              {t('plugin_ticket.rules.action')}
              <RequiredMark />
            </p>
            <div className="grid grid-cols-1 gap-3">
              <Field label={t('plugin_ticket.rules.setPriority')}>
                <SimpleSelect
                  aria-label={t('plugin_ticket.rules.setPriority')}
                  value={ruleForm.setPriority || NONE}
                  onChange={(v) => setRuleForm((f) => ({ ...f, setPriority: v === NONE ? '' : v }))}
                  options={[
                    { value: NONE, label: t('plugin_ticket.rules.none') },
                    ...PRIORITIES.map((p) => ({ value: p, label: t(`plugin_ticket.priority.${p}`) })),
                  ]}
                />
              </Field>
              <Field label={t('plugin_ticket.rules.setGroup')}>
                <SimpleSelect
                  aria-label={t('plugin_ticket.rules.setGroup')}
                  value={ruleForm.setGroupId}
                  onChange={(v) => setRuleForm((f) => ({ ...f, setGroupId: v }))}
                  options={[
                    { value: '0', label: t('plugin_ticket.rules.none') },
                    // 后端已拒绝指向停用组，这里只列启用的（当前值例外，避免编辑时被迫改）
                    ...(groups.data ?? [])
                      .filter((g) => g.enabled || g.id === ruleForm.setGroupId)
                      .map((g) => ({ value: g.id, label: groupLabel(g) })),
                  ]}
                />
              </Field>
            </div>
            <Field label={t('plugin_ticket.rules.note')}>
              <Textarea
                rows={2}
                maxLength={500}
                value={ruleForm.note}
                onChange={(e) => setRuleForm((f) => ({ ...f, note: e.target.value }))}
              />
            </Field>
            <div className="space-y-1">
              <span className="text-xs font-medium text-foreground">{t('plugin_ticket.rules.addTags')}</span>
              <TagMultiSelect
                value={ruleForm.addTags}
                onChange={(tags) => setRuleForm((f) => ({ ...f, addTags: tags }))}
                options={allTags.data ?? []}
                allowCreate
                hint={allTags.data?.length ? t('plugin_ticket.rules.addTagsHint') : undefined}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-1.5 text-sm">
                  <Checkbox
                    checked={ruleForm.enabled}
                    onCheckedChange={(v) => setRuleForm((f) => ({ ...f, enabled: v === true }))}
                  />
                  {t('plugin_ticket.rules.enabled')}
                </label>
                <label className="flex items-center gap-1.5 text-sm">
                  {t('plugin_ticket.rules.sort')}
                  <Input
                    type="number"
                    min={0}
                    className="w-20"
                    value={String(ruleForm.sort)}
                    onChange={(e) => setRuleForm((f) => ({ ...f, sort: Math.max(0, Number(e.target.value) || 0) }))}
                  />
                </label>
              </div>
              <div className="flex justify-end gap-2">
                {ruleForm.id ? (
                  <Button variant="ghost" onClick={() => setRuleForm(emptyRuleForm)}>
                    {t('common.cancel')}
                  </Button>
                ) : null}
                <Button
                  disabled={!isPlatform || !ruleForm.name.trim() || createRule.isPending || updateRule.isPending}
                  onClick={() => void submitRule()}
                >
                  {t('plugin_ticket.rules.save')}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </ResponsiveDialog>

      {/* 合并重复工单：只列未完结的主单，提交前二次确认，且不可撤销 */}
      <ResponsiveDialog
        open={mergeOpen}
        onOpenChange={setMergeOpen}
        title={t('plugin_ticket.merge.dialogTitle')}
        description={t('plugin_ticket.merge.description', { no: selectedNo ?? '' })}
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setMergeOpen(false)}>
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
              .filter((tk) => tk.ticketNo !== selectedNo && !tk.mergedIntoNo)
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
            {!mergeCandidates.isLoading && mergeCandidates.list.filter((tk) => tk.ticketNo !== selectedNo).length === 0 ? (
              <p className="px-2 py-3 text-xs text-muted-foreground">{t('plugin_ticket.merge.noCandidates')}</p>
            ) : null}
          </div>
          {mergeChoice ? (
            <p className="text-xs text-muted-foreground">{t('plugin_ticket.merge.picked', { no: mergeChoice })}</p>
          ) : null}
        </div>
      </ResponsiveDialog>

      {/* 关联工单：双向、可解除，任何状态都能关联（终态单正是最需要留痕的场景） */}
      <ResponsiveDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        title={t('plugin_ticket.link.dialogTitle')}
        description={t('plugin_ticket.link.description')}
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={() => setLinkOpen(false)}>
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
              .filter((tk) => tk.ticketNo !== selectedNo)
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

      {/* 标签：逗号分隔，支持点选已有标签 */}
      <ResponsiveDialog side="right"
        open={tagOpen}
        onOpenChange={setTagOpen}
        title={t('plugin_ticket.tags.edit')}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setTagOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button disabled={setTagsMut.isPending} onClick={() => void submitTags()}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={t('plugin_ticket.tags.title')}>
            <Input
              value={tagDraft}
              placeholder={t('plugin_ticket.tags.placeholder')}
              onChange={(e) => setTagDraft(e.target.value)}
              maxLength={220}
            />
          </Field>
          {allTags.data?.length ? (
            <div>
              <p className="mb-1 text-xs text-muted-foreground">{t('plugin_ticket.tags.suggestions')}</p>
              <div className="flex flex-wrap gap-1.5">
                {allTags.data.map((tag) => {
                  const active = tagDraft.split(/[,，]/).map((x) => x.trim()).includes(tag)
                  return (
                    <Button
                      key={tag}
                      type="button"
                      size="sm"
                      variant={active ? 'default' : 'outline'}
                      onClick={() => toggleTagSuggestion(tag)}
                    >
                      {tag}
                    </Button>
                  )
                })}
              </div>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">{t('plugin_ticket.tags.invalid')}</p>
        </div>
      </ResponsiveDialog>
    </PageContainer>
  )
}
