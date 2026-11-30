import { useEffect, useCallback, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronLeft, ChevronRight, ArrowLeft, Bell, BellOff, CircleCheck, CircleX, Loader2, MapPin, Pencil, Plus, Power, Trash2, TriangleAlert, User, UserCheck, Wifi, WifiOff } from 'lucide-react'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { EmptyState } from '@/framework/components/EmptyState'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { JsonInput } from '@/framework/components/JsonInput'
import { FormGrid, FormGridFull, FormSection } from '@/framework/components/FormLayout'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ApiError } from '@/framework/request/http'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { SwitchRow } from '@/framework/components/SwitchField'
import { LocationField, type GeoPoint } from '@/framework/map'
import { TrendChart } from '@/framework/components/TrendChart'
import { useWs } from '@/framework/hooks/useWs'
import { useMediaQuery } from '@/framework/hooks/use-mobile'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Card } from '@/framework/ui/card'
import { Input } from '@/framework/ui/input'
import { Skeleton } from '@/framework/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import { cn } from '@/lib/utils'
import { formatAgo, formatTime, formatTimeSec } from './format'
import {
  exportHistory,
  invalidateDeviceQueries,
  useAckAlarmEvent,
  useAlarmEvents,
  useClearAlarmEvent,
  useCommands,
  useCreateCommand,
  useDeleteAlarmRule,
  useDeleteDevice,
  useDeletePoint,
  useDevice,
  useDeviceFeed,
  useDeviceRules,
  useDeviceLogs,
  useDeviceStats,
  useDeviceStream,
  useDevices,
  useHistory,
  usePoints,
  useSaveAlarmRule,
  useSaveDevice,
  useSavePoint,
  useSilenceAlarmEvent,
  type AlarmEvent,
  type AlarmLevel,
  type AlarmOp,
  type AlarmRule,
  type AlarmStatus,
  type CommandRow,
  type Device,
  type DeviceProtocol,
  type Point,
  type PointDataType,
  type PointInput,
} from './api'

const PROTOCOLS: DeviceProtocol[] = ['modbus-tcp', 'modbus-rtu', 'mqtt', 's7', 'opcua']
const DATA_TYPES: PointDataType[] = ['bool', 'int16', 'uint16', 'int32', 'float32']
const OPS: AlarmOp[] = ['gt', 'lt', 'ge', 'le', 'eq', 'ne']
const LEVELS: AlarmLevel[] = ['info', 'warn', 'critical']

function statusVariant(s: string): 'success' | 'secondary' | 'destructive' | 'outline' {
  if (s === 'online') return 'success'
  if (s === 'offline') return 'secondary'
  return 'outline'
}

function levelVariant(l: string): 'warning' | 'destructive' | 'info' {
  if (l === 'critical') return 'destructive'
  if (l === 'warn') return 'warning'
  return 'info'
}

function alarmStatusVariant(s: AlarmStatus): 'warning' | 'info' | 'secondary' {
  if (s === 'active') return 'warning'
  if (s === 'ack') return 'info'
  return 'secondary'
}

export default function DevicePage({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  // 左栏设备列表：服务端搜索 + 分页（设备多了以后全量拉取扛不住）；
  // 在线在前、离线其次、停用沉底由后端排序，前端不再二次排。
  const DEVICES_PAGE_SIZE = 20
  const [kw, setKw] = useState('')
  const [kwQuery, setKwQuery] = useState('')
  const [page, setPage] = useState(1)
  // 搜索防抖：输入停 300ms 才打接口，且翻回第一页
  useEffect(() => {
    const t = setTimeout(() => {
      setKwQuery(kw.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [kw])
  const devices = useDevices({ kw: kwQuery, page, pageSize: DEVICES_PAGE_SIZE })
  const list = useMemo(() => devices.data?.list ?? [], [devices.data])
  const total = devices.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / DEVICES_PAGE_SIZE))
  // 删掉末页最后一条后页码要自己回退：否则 total 还有值、当前页却已空，
  // 列表区整块空白，底部还显示「第 3/2 页」（DataTable 自带这套自愈，这里是手写分页）。
  useEffect(() => {
    if (page > pages) setPage(pages)
  }, [page, pages])

  // URL ?device=DEV... 直达某台设备（站内信/书签）；默认选第一台
  const [selectedNo, setSelectedNo] = useState<string | undefined>(params.get('device') ?? undefined)
  const selectedDevice = useDevice(selectedNo)
  const clearSelection = useCallback(() => {
    setSelectedNo(undefined)
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('device')
        return next
      },
      { replace: true },
    )
  }, [setParams])
  useEffect(() => {
    if (selectedDevice.error instanceof ApiError && selectedDevice.error.status === 404) clearSelection()
  }, [selectedDevice.error, clearSelection])
  useEffect(() => {
    if (!selectedNo && list.length > 0) setSelectedNo(list[0].deviceNo)
  }, [list, selectedNo])
  const select = (no: string) => {
    setSelectedNo(no)
    const next = new URLSearchParams(params)
    next.set('device', no)
    setParams(next, { replace: true })
  }
  // 单栏（<lg）时列表与详情二选一：70vh 的列表压在详情上头，点了行只能在下面几百像素外
  // 找变化，列表内部还在自己滚。这里让 ?device= 同时表示「已进入详情」，返回即摘掉它。
  const singlePane = useMediaQuery('(max-width: 1023px)')
  const urlDevice = params.get('device')
  const showDetail = !!selectedNo && (!singlePane || !!urlDevice)
  const backToList = () => {
    const next = new URLSearchParams(params)
    next.delete('device')
    setParams(next, { replace: true })
  }
  // 单栏切换列表/详情时把视口拉回卡片顶部：否则会停在上一屏的滚动位置，进详情直接落在中段，
  // 设备名和返回按钮都在视口上方
  const cardRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (singlePane) cardRef.current?.scrollIntoView({ block: 'start' })
  }, [singlePane, showDetail])

  // 顶部总览：不点进详情就知道机群整体健不健康
  const stats = useDeviceStats()

  // 实时链路状态：WS 断开时页面并未死掉（8s 轮询兜底），但用户得知道此刻看到的数据
  // 是推的还是轮询来的，避免盯着一个已经不动的值以为还是实时。
  const { status: wsStatus } = useWs()

  // WS：按帧类型只刷受影响的那几块（8s 轮询兜底）。状态帧 → 列表/统计/详情/告警；
  // 测点帧 → 实时值；告警帧 → 告警流水与规则。历史趋势不跟帧（见 invalidateDeviceQueries 注释）
  useDeviceFeed(() => invalidateDeviceQueries(queryClient, ['devices', 'stats', 'device', 'alarms']))
  useDeviceStream(selectedNo, (f) => {
    if (f.type === 'alarm') invalidateDeviceQueries(queryClient, ['alarms', 'rules'])
    else if (f.type === 'tick') invalidateDeviceQueries(queryClient, ['points'])
  })

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Device | null>(null)

  const openCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }
  const openEdit = (d: Device) => {
    setEditing(d)
    setFormOpen(true)
  }
  const del = useDeleteDevice()
  const onDelete = async (d: Device) => {
    if (!(await confirm({ destructive: true, description: t('plugin_devicehub.device.deleteConfirm', { name: d.name }) }))) return
    try {
      await del.mutateAsync(d.deviceNo)
      toast.success(t('common.operateSuccess'))
      clearSelection()
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  // 左栏：标题 + 搜索 + 设备行 + 翻页。宽屏下高度由整卡决定、行区自己滚；
  // 单栏时按内容自然铺开，不让列表在页面里再套一层滚动。
  const listPane = (
    <div className="flex flex-col gap-2 p-2 lg:min-h-0 lg:border-e">
      <div className="flex items-center justify-between gap-2 px-1 pt-1">
        <span className="text-sm font-medium text-foreground">{t('plugin_devicehub.device.list')}</span>
        <span className="num text-xs text-muted-foreground tabular-nums">{total}</span>
      </div>
      <Input
        className="h-8"
        value={kw}
        onChange={(e) => setKw(e.target.value)}
        placeholder={t('plugin_devicehub.device.search')}
        aria-label={t('plugin_devicehub.device.search')}
      />
      {devices.isLoading ? (
        /* 加载骨架按行形状占位，与 DataTable 的骨架同一语言 */
        <div className="flex flex-col gap-2 py-2">
          {Array.from({ length: 6 }, (_, k) => (
            <Skeleton key={k} className="h-12 w-full" />
          ))}
        </div>
      ) : total === 0 ? (
        kwQuery ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{t('plugin_devicehub.device.noMatch')}</p>
        ) : (
          <EmptyState title={t('plugin_devicehub.device.empty')} className="py-8" />
        )
      ) : (
        <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
          {list.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => select(d.deviceNo)}
              aria-current={d.deviceNo === selectedNo ? 'true' : undefined}
              className={cn(
                'flex w-full flex-col gap-1 rounded-md px-2 py-2 text-start transition-colors hover:bg-accent',
                d.deviceNo === selectedNo && 'bg-accent',
              )}
            >
              <span className="flex w-full items-center gap-2">
                <span className="min-w-0 flex-1 truncate font-medium text-foreground">{d.name}</span>
                <Badge variant={statusVariant(d.status)}>{t(`plugin_devicehub.status.${d.status}`)}</Badge>
              </span>
              <span className="flex w-full items-center gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 truncate font-mono">{d.deviceNo}</span>
                <span className="shrink-0">{t(`plugin_devicehub.protocol.${d.protocol}`)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {total > DEVICES_PAGE_SIZE ? (
        <div className="flex items-center justify-between px-1 pb-1 text-xs text-muted-foreground">
          <span className="tabular-nums">{t('plugin_devicehub.device.pageInfo', { page, pages })}</span>
          <span className="flex items-center">
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={page <= 1}
              aria-label={t('plugin_devicehub.device.pagePrev')}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={page >= pages}
              aria-label={t('plugin_devicehub.device.pageNext')}
              onClick={() => setPage((p) => Math.min(pages, p + 1))}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  )

  const addButton = (
    <Can perm="devicehub:edit">
      <Button onClick={openCreate}>
        <Plus aria-hidden="true" />
        {t('plugin_devicehub.device.add')}
      </Button>
    </Can>
  )
  // 宽屏满高：总览条固定，下面整卡撑满剩余高度，列表与详情各自在卡内滚动，
  // 不再出现「列表滚一段 → 页面再滚一段」的双层滚动，分栏竖线也能拉到底。
  const content = (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-border bg-card px-4 py-2.5 text-sm">
        {stats.data ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              {t('plugin_devicehub.overview.total')}
              <span className="font-semibold text-foreground tabular-nums">{stats.data.total}</span>
            </span>
            <StatDot tone="success" label={t('plugin_devicehub.status.online')} value={stats.data.online} />
            <StatDot tone="neutral" label={t('plugin_devicehub.status.offline')} value={stats.data.offline} />
            <StatDot tone="neutral" label={t('plugin_devicehub.status.disabled')} value={stats.data.disabled} />
          </>
        ) : null}
        <span
          className={cn(
            'ms-auto inline-flex items-center gap-1.5 text-xs',
            wsStatus === 'open' ? 'text-muted-foreground' : 'text-warning',
          )}
          title={t('plugin_devicehub.ws.hint')}
        >
          {wsStatus === 'open' ? (
            <Wifi aria-hidden="true" className="size-3.5 text-success" />
          ) : (
            <WifiOff aria-hidden="true" className="size-3.5" />
          )}
          {wsStatus === 'open' ? t('plugin_devicehub.ws.connected') : t('plugin_devicehub.ws.fallback')}
        </span>
      </div>
      <Card
        ref={cardRef}
        className="overflow-hidden lg:grid lg:min-h-0 lg:flex-1 lg:grid-cols-[20rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]"
      >
        {singlePane ? (
          showDetail && selectedNo ? (
            <>
              {/* 单栏进详情：给一条明确的回头路，不然只能靠浏览器后退 */}
              <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
                <Button variant="ghost" size="sm" onClick={backToList}>
                  <ArrowLeft aria-hidden="true" />
                  {t('plugin_devicehub.device.backToList')}
                </Button>
              </div>
              <DeviceDetail deviceNo={selectedNo} device={selectedDevice.data} onEdit={openEdit} onDelete={onDelete} />
            </>
          ) : (
            listPane
          )
        ) : (
          <>
            {listPane}
            {/* 详情 */}
            {showDetail && selectedNo ? (
              <DeviceDetail deviceNo={selectedNo} device={selectedDevice.data} onEdit={openEdit} onDelete={onDelete} />
            ) : (
              <div className="flex min-h-64 items-center justify-center text-sm text-muted-foreground lg:border-s">
                {t('plugin_devicehub.pickDevice')}
              </div>
            )}
          </>
        )}
      </Card>
      {formOpen ? <DeviceFormDialog device={editing} onOpenChange={setFormOpen} /> : null}
    </>
  )

  // 合并进设备中心后由外层提供页头；新增设备按钮留在内容区，避免两个页面标题叠在一起。
  if (embedded) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-3">
        <div className="flex justify-end">{addButton}</div>
        {content}
      </div>
    )
  }
  return (
    <PageContainer className={singlePane ? undefined : 'h-full min-h-0'}>
      <PageHeader
        title={t('plugin_devicehub.title')}
        description={t('plugin_devicehub.description')}
        actions={addButton}
      />
      {content}
    </PageContainer>
  )
}

function DeviceDetail({
  deviceNo,
  device,
  onEdit,
  onDelete,
}: {
  deviceNo: string
  device?: Device
  onEdit: (d: Device) => void
  onDelete: (d: Device) => void
}) {
  const { t } = useTranslation()
  const d = device
  const points = usePoints(deviceNo)
  // 告警/指令用 Tab 切换，实时值常驻上方；?tab=alarms 供总览/站内信深链直达。
  const [params, setParams] = useSearchParams()
  const urlTab = params.get('tab') ?? ''
  const [tab, setTab] = useState(['points', 'history', 'commands', 'alarms', 'logs'].includes(urlTab) ? urlTab : 'points')
  useEffect(() => {
    if (['points', 'history', 'commands', 'alarms', 'logs'].includes(urlTab)) setTab(urlTab)
  }, [urlTab])
  const changeTab = (v: string) => {
    setTab(v)
    const next = new URLSearchParams(params)
    next.set('tab', v)
    setParams(next, { replace: true })
  }

  return (
    // 宽屏下是第二栏：自带分栏竖线，整栏自己滚（列表滚它的、详情滚它的）；
    // 单栏时上方有返回条，不再额外画 border-t
    <div className="flex min-h-0 flex-col gap-3 p-4 lg:border-s lg:overflow-y-auto">
      {/* 头部两行：第一行设备名 + 状态 + 操作；第二行编号/协议/地址，视觉上不与操作按钮抢一行 */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-base font-semibold text-foreground">{d?.name}</span>
            {d ? <Badge variant={statusVariant(d.status)}>{t(`plugin_devicehub.status.${d.status}`)}</Badge> : null}
          </div>
          <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
            {deviceNo}
            {d ? ` · ${t(`plugin_devicehub.protocol.${d.protocol}`)} · ${d.endpoint}` : ''}
          </p>
          {d?.location ? (
            <p className="mt-0.5 truncate text-xs text-muted-foreground" title={d.location}>
              <MapPin aria-hidden="true" className="me-1 inline size-3" />
              {d.location}
              {d.lng != null && d.lat != null ? `（${d.lng.toFixed(6)}, ${d.lat.toFixed(6)}）` : ''}
            </p>
          ) : null}
          {/* 离线设备最想知道「多久没上来了」：状态徽标只说离线，说不清是刚掉还是停了三天 */}
          {d && d.status !== 'online' ? (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {d.lastSeenAt ? t('plugin_devicehub.device.lastSeenAgo', { ago: formatAgo(d.lastSeenAt) }) : t('plugin_devicehub.device.neverSeen')}
            </p>
          ) : null}
          {/* 最后一次采集错误：不点进「日志」也能看到原因（采集恢复后服务端会清空这一行） */}
          {d?.lastError ? (
            <p className="mt-0.5 flex items-start gap-1 text-xs text-destructive" title={d.lastError}>
              <TriangleAlert className="mt-px size-3 shrink-0" aria-hidden="true" />
              <span className="line-clamp-2 wrap-break-word">{d.lastError}</span>
            </p>
          ) : null}
        </div>
        {d ? (
          <span className="flex shrink-0 items-center gap-1">
            <Can perm="devicehub:edit">
              <Button variant="ghost" size="icon" aria-label={t('common.edit')} onClick={() => onEdit(d)}>
                <Pencil aria-hidden="true" />
              </Button>
            </Can>
            <Can perm="devicehub:edit">
              {/* 二次确认只由 onDelete 负责：这里再 confirm 一次会让用户连着点两个「确认」 */}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="text-destructive"
                aria-label={t('common.delete')}
                onClick={() => onDelete(d)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </Can>
          </span>
        ) : null}
      </div>

      {/* 实时值卡片：只放启用的测点（停用测点常年显示「从未采集」，是纯噪音），高度封顶可滚。
          右上角给「多久没更新」：值自身上没有时间戳变化，采集停了页面看起来和正常一模一样。 */}
      {(() => {
        const live = (points.data ?? []).filter((p) => p.enabled)
        // 一个测点都没有时整块不渲染：空态引导只留给下方「测点配置」页签说一遍，别一句话一屏出两次
        if ((points.data ?? []).length === 0) return null
        const latest = live.reduce<string | null>((acc, p) => (p.lastTs && (!acc || p.lastTs > acc) ? p.lastTs : acc), null)
        const stale = latest != null && Date.now() - new Date(latest).getTime() > 90_000
        return (
          <>
            {live.length > 0 ? (
              <p className={cn('text-[11px]', stale ? 'text-warning' : 'text-muted-foreground')}>
                {latest
                  ? stale
                    ? t('plugin_devicehub.live.stale', { ago: formatAgo(latest) })
                    : t('plugin_devicehub.live.updated', { ago: formatAgo(latest) })
                  : t('plugin_devicehub.live.none')}
              </p>
            ) : null}
            <div className="max-h-56 overflow-y-auto">
              {(points.data ?? []).length > 0 && live.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">{t('plugin_devicehub.point.noneEnabled')}</p>
              ) : null}
              <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                {live.map((p) => (
                  <div key={p.id} className="rounded-lg border border-border p-2.5">
                    <p className="truncate text-xs text-muted-foreground" title={p.name}>
                      {p.name}
                    </p>
                    <p className="mt-1 flex items-baseline gap-1">
                      <span className="truncate text-lg font-semibold text-foreground tabular-nums">
                        {p.lastTs ? (p.lastValueStr !== '' && p.lastValueStr !== undefined ? p.lastValueStr : fmtNum(p.lastValueNum)) : '—'}
                      </span>
                      {p.unit ? <span className="text-xs text-muted-foreground">{p.unit}</span> : null}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {p.lastTs ? formatTime(p.lastTs) : t('plugin_devicehub.point.never')}
                    </p>
                  </div>
                ))}
                </div>
            </div>
          </>
        )
      })()}

      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList className="w-fit">
          <TabsTrigger value="points">{t('plugin_devicehub.tab.points')}</TabsTrigger>
          <TabsTrigger value="history">{t('plugin_devicehub.tab.history')}</TabsTrigger>
          <TabsTrigger value="commands">{t('plugin_devicehub.tab.commands')}</TabsTrigger>
          <TabsTrigger value="alarms">{t('plugin_devicehub.tab.alarms')}</TabsTrigger>
          <TabsTrigger value="logs">{t('plugin_devicehub.tab.logs')}</TabsTrigger>
        </TabsList>
        <TabsContent value="points">
          <PointsPanel key={deviceNo} deviceNo={deviceNo} points={points.data ?? []} />
        </TabsContent>
        <TabsContent value="history">
          {/* key：换设备必须重挂面板。否则本地 state 还指着上一台的测点，历史的
              keepPreviousData 还会把上一台的数据当占位图先画在新设备的名字下面。 */}
          <HistoryPanel key={deviceNo} deviceNo={deviceNo} points={points.data ?? []} />
        </TabsContent>
        <TabsContent value="commands">
          <CommandsPanel key={deviceNo} deviceNo={deviceNo} points={points.data ?? []} />
        </TabsContent>
        <TabsContent value="alarms">
          <AlarmsPanel key={deviceNo} deviceNo={deviceNo} points={points.data ?? []} />
        </TabsContent>
        <TabsContent value="logs">
          <LogsPanel key={deviceNo} deviceNo={deviceNo} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

function fmtNum(v?: number | null): string {
  if (v === null || v === undefined) return '—'
  return Math.abs(v - Math.trunc(v)) < 1e-9 ? String(Math.trunc(v)) : String(Math.round(v * 1000) / 1000)
}

/** 总览条上的一格：圆点定调（同 QueueStatus 的语言），数字说话。 */
function StatDot({ tone, label, value }: { tone: 'success' | 'destructive' | 'neutral'; label: string; value: number }) {
  const color = tone === 'success' ? 'bg-success' : tone === 'destructive' ? 'bg-destructive' : 'bg-muted-foreground/50'
  return (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
      <span className={cn('size-1.5 shrink-0 rounded-full', color)} aria-hidden="true" />
      {label}
      <span className="font-semibold text-foreground tabular-nums">{value}</span>
    </span>
  )
}

// ---- 测点管理 ----

function PointsPanel({ deviceNo, points }: { deviceNo: string; points: Point[] }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const del = useDeletePoint(deviceNo)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Point | null>(null)

  const openForm = (p: Point | null) => {
    setEditing(p)
    setOpen(true)
  }
  const remove = async (p: Point) => {
    if (!(await confirm({ destructive: true, description: t('plugin_devicehub.point.deleteConfirm', { name: p.name }) }))) return
    try {
      await del.mutateAsync(p.id)
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <div className="space-y-2">
      <Can perm="devicehub:edit">
        <Button size="sm" variant="outline" onClick={() => openForm(null)}>
          <Plus aria-hidden="true" />
          {t('plugin_devicehub.point.add')}
        </Button>
      </Can>
      {points.length === 0 ? (
        <EmptyState title={t('plugin_devicehub.point.empty')} className="py-6" />
      ) : (
        <div className="divide-y divide-border rounded-lg border border-border">
          {/* 列标签：地址是等宽串、单位更像跟在值后面，没有表头时一行读起来像「母线电压 hr:40003 V」 */}
          <div className="hidden grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_4rem_5rem] gap-2 bg-muted/40 px-3 py-1.5 text-[11px] font-medium text-muted-foreground sm:grid">
            <span>{t('plugin_devicehub.point.name')}</span>
            <span>{t('plugin_devicehub.point.address')}</span>
            <span>{t('plugin_devicehub.point.unit')}</span>
            <span className="text-end">{t('common.actions')}</span>
          </div>
          {points.map((p) => (
            <div
              key={p.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-sm sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_4rem_5rem]"
            >
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium text-foreground">{p.name}</span>
                  {p.rw === 'rw' ? <Badge variant="secondary" className="shrink-0">{t('plugin_devicehub.point.rw')}</Badge> : null}
                  {!p.enabled ? <Badge variant="outline" className="shrink-0">{t('plugin_devicehub.point.disabled')}</Badge> : null}
                </span>
                {/* 窄屏没有地址列，地址折到名称下面；宽屏走独立列 */}
                <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground sm:hidden">
                  {p.address}
                  {p.unit ? ` · ${p.unit}` : ''}
                </span>
              </span>
              <span className="hidden truncate font-mono text-xs text-muted-foreground sm:block">{p.address}</span>
              <span className="hidden truncate text-xs text-muted-foreground sm:block">{p.unit || '—'}</span>
              <span className="flex justify-end">
                <Can perm="devicehub:edit">
                  <Button variant="ghost" size="icon" aria-label={t('common.edit')} onClick={() => openForm(p)}>
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="icon" className="text-destructive" aria-label={t('common.delete')} onClick={() => void remove(p)}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </Can>
              </span>
            </div>
          ))}
        </div>
      )}
      {open ? <PointFormDialog deviceNo={deviceNo} point={editing} onOpenChange={setOpen} /> : null}
    </div>
  )
}

function PointFormDialog({ deviceNo, point, onOpenChange }: { deviceNo: string; point: Point | null; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const save = useSavePoint(deviceNo)
  // 地址格式按当前设备的协议给：四种协议并列成一段会把首行撑成半屏，也逼用户自己挑
  const protocol = useDevice(deviceNo).data?.protocol ?? 'modbus-tcp'
  const [form, setForm] = useState<PointInput>(
    point
      ? {
          name: point.name, address: point.address, unit: point.unit, rw: point.rw,
          dataType: point.dataType, scale: point.scale, pollIntervalMs: point.pollIntervalMs,
          deadband: point.deadband, enabled: point.enabled, sort: point.sort,
        }
      : { name: '', address: '', unit: '', rw: 'r', dataType: 'float32', scale: 1, pollIntervalMs: 0, deadband: 0, enabled: true, sort: 0 },
  )
  // 行内校验提示：提交未过时点亮，行内小字按当前值定位（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const nameMissing = !form.name.trim()
  const addressMissing = !form.address.trim()
  const submit = async () => {
    if (!form.name.trim() || !form.address.trim()) {
      setShowErrors(true)
      toast.error(t('plugin_devicehub.point.required'))
      return
    }
    setShowErrors(false)
    try {
      await save.mutateAsync({ ...form, pointId: point?.id })
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }
  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      title={point ? t('plugin_devicehub.point.edit') : t('plugin_devicehub.point.add')}
      size="md"
      side="right"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button disabled={save.isPending} onClick={() => void submit()}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <FormSection title={t('plugin_devicehub.point.section.basic')}>
          <FormGrid cols={1}>
            <Field label={t('plugin_devicehub.point.name')} required>
              <Input
                value={form.name}
                aria-invalid={showErrors && nameMissing}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                maxLength={100}
              />
              {showErrors && nameMissing ? <span className="text-xs text-destructive">{t('plugin_devicehub.point.required')}</span> : null}
            </Field>
            <Field label={t('plugin_devicehub.point.unit')}>
              <Input value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} maxLength={16} placeholder={t('plugin_devicehub.point.unitPlaceholder')} />
            </Field>
            {/* 地址是等宽长串、又是必填的关键字段，独占整行 */}
            <FormGridFull>
              <Field
                label={t('plugin_devicehub.point.address')}
                required
                hint={<code className="font-mono">{t(`plugin_devicehub.point.addressFormat.${protocol}`)}</code>}
              >
                <Input
                  value={form.address}
                  aria-invalid={showErrors && addressMissing}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                  className="font-mono"
                  maxLength={128}
                />
                {showErrors && addressMissing ? (
                  <span className="text-xs text-destructive">{t('plugin_devicehub.point.required')}</span>
                ) : null}
              </Field>
            </FormGridFull>
            <Field label={t('plugin_devicehub.point.dataType')}>
              <SimpleSelect
                value={form.dataType}
                onChange={(v) => setForm((f) => ({ ...f, dataType: v as PointDataType }))}
                options={DATA_TYPES.map((dt) => ({ value: dt, label: dt }))}
                aria-label={t('plugin_devicehub.point.dataType')}
              />
            </Field>
            <Field label={t('plugin_devicehub.point.rw')}>
              <SimpleSelect
                value={form.rw}
                onChange={(v) => setForm((f) => ({ ...f, rw: v as PointInput['rw'] }))}
                options={[
                  { value: 'r', label: t('plugin_devicehub.point.readonly') },
                  { value: 'rw', label: t('plugin_devicehub.point.readwrite') },
                ]}
                aria-label={t('plugin_devicehub.point.rw')}
              />
            </Field>
          </FormGrid>
        </FormSection>
        {/* 换算与落库规则说明集中成一段，避免每个数字框下面各挂两行小字 */}
        <FormSection title={t('plugin_devicehub.point.section.collect')} description={t('plugin_devicehub.point.collectHint')}>
          <FormGrid cols={1}>
            <Field label={t('plugin_devicehub.point.scale')}>
              <Input type="number" step="0.001" min="0" className="num" value={form.scale} onChange={(e) => setForm((f) => ({ ...f, scale: Number(e.target.value) || 1 }))} />
            </Field>
            <Field label={t('plugin_devicehub.point.deadband')}>
              <Input type="number" step="0.001" min="0" className="num" value={form.deadband} onChange={(e) => setForm((f) => ({ ...f, deadband: Number(e.target.value) || 0 }))} />
            </Field>
            <Field label={t('plugin_devicehub.point.sort')}>
              <Input type="number" className="num" value={form.sort} onChange={(e) => setForm((f) => ({ ...f, sort: Math.trunc(Number(e.target.value)) || 0 }))} />
            </Field>
          </FormGrid>
        </FormSection>
        <SwitchRow
          label={t('plugin_devicehub.point.enabled')}
          description={t('plugin_devicehub.point.enabledHint')}
          checked={form.enabled}
          onCheckedChange={(v) => setForm((f) => ({ ...f, enabled: v }))}
        />
      </div>
    </ResponsiveDialog>
  )
}

function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-foreground">
        {label}
        {required ? <RequiredMark /> : null}
      </span>
      {children}
      {hint ? <span className="block text-[11px] leading-relaxed text-muted-foreground">{hint}</span> : null}
    </label>
  )
}

// ---- 历史趋势 ----

function HistoryPanel({ deviceNo, points }: { deviceNo: string; points: Point[] }) {
  const { t } = useTranslation()
  const numeric = points.filter((p) => p.dataType !== 'bool')
  const [pickedId, setPickedId] = useState(numeric[0]?.id ?? '')
  // 换设备后面板不会重挂，选中项必须按当前设备的测点校验：否则还拿着上一台的 pointId 去查，
  // 图表要么空、要么是别人的数据。测点被删掉时同理回落到第一个。
  const pointId = numeric.some((p) => p.id === pickedId) ? pickedId : (numeric[0]?.id ?? '')
  // 预设档 + 自定义窗口；自定义两端都解析出有效区间才发查询，跨度 >48h 与预设同一判据落到小时聚合
  const [range, setRange] = useState('24')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  // 区间右端跟着时钟走：页面一直开着时，图表右沿不能永远停在打开那一刻
  // （实时帧只刷测点值，历史靠这里每分钟把窗口往前推一格）
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])
  const query = useMemo(() => {
    const pick = (from: Date, to: Date) => ({
      pointId,
      from: from.toISOString(),
      to: to.toISOString(),
      bucket: (to.getTime() - from.getTime()) / 3600_000 > 48 ? 'hour' : 'raw',
    })
    if (range === 'custom') {
      const from = customFrom ? new Date(customFrom) : null
      const to = customTo ? new Date(customTo) : null
      if (!from || !to || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) return null
      return pick(from, to)
    }
    const to = new Date(now)
    return pick(new Date(to.getTime() - Number(range) * 3600_000), to)
  }, [pointId, range, customFrom, customTo, now])
  const history = useHistory(deviceNo, query ?? { pointId: '' })
  const rows = history.data?.rows ?? []
  // 后端按查询窗口降采样，bucket 回传实际采样间隔（raw/hour/5s/2m…），展示出来避免误读
  const bucket = history.data?.bucket ?? ''
  const resolution =
    bucket === 'raw'
      ? t('plugin_devicehub.history.raw')
      : bucket === 'hour'
        ? t('plugin_devicehub.history.hour')
        : bucket
          ? t('plugin_devicehub.history.resolution', { bucket })
          : ''
  // 秒级间隔精确到秒，其余沿用分钟粒度
  const fmtTs = bucket.endsWith('s') ? formatTimeSec : formatTime

  // 没有数值型测点时连选择器与图表一起收掉：只留一副空图框架，等于假装「有数据但画不出来」
  if (numeric.length === 0) return <EmptyState title={t('plugin_devicehub.history.noNumeric')} className="py-8" />

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SimpleSelect
          className="w-56"
          aria-label={t('plugin_devicehub.point.name')}
          value={pointId}
          onChange={setPickedId}
          options={numeric.map((p) => ({ value: p.id, label: p.unit ? `${p.name} (${p.unit})` : p.name }))}
        />
        <SimpleSelect
          className="w-36"
          aria-label={t('plugin_devicehub.history.range')}
          value={range}
          onChange={setRange}
          options={[
            { value: '1', label: t('plugin_devicehub.history.h1') },
            { value: '24', label: t('plugin_devicehub.history.h24') },
            { value: '168', label: t('plugin_devicehub.history.d7') },
            { value: '720', label: t('plugin_devicehub.history.d30') },
            { value: 'custom', label: t('plugin_devicehub.history.custom') },
          ]}
        />
        {range === 'custom' ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="datetime-local"
              className="w-56"
              value={customFrom}
              aria-label={t('plugin_devicehub.history.from')}
              onChange={(e) => setCustomFrom(e.target.value)}
            />
            <span className="text-xs text-muted-foreground" aria-hidden="true">
              →
            </span>
            <Input
              type="datetime-local"
              className="w-56"
              value={customTo}
              aria-label={t('plugin_devicehub.history.to')}
              onChange={(e) => setCustomTo(e.target.value)}
            />
          </div>
        ) : null}
      </div>
      {query === null ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t('plugin_devicehub.history.customIncomplete')}</p>
      ) : rows.length === 0 ? (
        <EmptyState title={t('plugin_devicehub.history.empty')} className="py-8" />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {resolution ? <span className="text-xs text-muted-foreground">{resolution}</span> : null}
            <Button size="sm" variant="outline" className="ms-auto" onClick={() => void exportHistory(deviceNo, query)}>
              {t('plugin_devicehub.history.export')}
            </Button>
          </div>
          <TrendChart
            data={rows.map((r) => ({ ts: fmtTs(r.ts), avg: r.avg, min: r.min, max: r.max }))}
            // raw 分辨率下后端把 min/max/avg 填成同一个原始读数，三条线严丝合缝地重合，
            // 图例却摆出三个统计口径——只画一条「值」，别让人以为这里还有别的信息
            series={
              bucket === 'raw'
                ? [{ key: 'avg', label: t('plugin_devicehub.history.value') }]
                : [
                    { key: 'avg', label: t('plugin_devicehub.history.avg') },
                    { key: 'min', label: t('plugin_devicehub.history.min') },
                    { key: 'max', label: t('plugin_devicehub.history.max') },
                  ]
            }
            xKey="ts"
          />
        </>
      )}
    </div>
  )
}

// ---- 指令下发 ----

function CommandsPanel({ deviceNo, points }: { deviceNo: string; points: Point[] }) {
  const { t } = useTranslation()
  const writable = points.filter((p) => p.rw === 'rw')
  const create = useCreateCommand(deviceNo)
  const commands = useCommands(deviceNo)
  const [pickedId, setPickedId] = useState(writable[0]?.id ?? '')
  // 同 HistoryPanel：换设备后按当前设备的可写测点校验，不能沿用上一台的 pointId
  const pointId = writable.some((p) => p.id === pickedId) ? pickedId : (writable[0]?.id ?? '')
  const target = writable.find((x) => x.id === pointId)
  const [value, setValue] = useState('')
  // 行内校验提示：提交未过时点亮，行内小字按当前值定位（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const valueMissing = value === ''
  const valueNotBool = target?.dataType === 'bool' && value !== '0' && value !== '1'

  const submit = async () => {
    if (!pointId || value === '') {
      setShowErrors(true)
      toast.error(t('plugin_devicehub.command.required'))
      return
    }
    const p = writable.find((x) => x.id === pointId)
    // bool 测点只接受 0/1
    if (p?.dataType === 'bool' && value !== '0' && value !== '1') {
      setShowErrors(true)
      toast.error(t('plugin_devicehub.command.boolOnly'))
      return
    }
    setShowErrors(false)
    try {
      await create.mutateAsync({ pointId, value: Number(value) })
      toast.success(t('plugin_devicehub.command.sent'))
      setValue('')
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <div className="space-y-3">
      <Can perm="devicehub:control">
        {/* items-start：两列按标签顶部对齐。原来 items-end 让底边对齐，而左列多一行「当前值」、
            右列出错时多一行校验提示，两列高度不等，控件与「下发」按钮就被顶成错位的一排。 */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          <div className="shrink-0 space-y-1">
            <span className="block text-xs font-medium text-foreground">{t('plugin_devicehub.command.point')}</span>
            <SimpleSelect
              className="w-56"
              aria-label={t('plugin_devicehub.command.point')}
              value={pointId}
              onChange={setPickedId}
              options={writable.map((p) => ({ value: p.id, label: p.name }))}
            />
            {/* 下达前得看见「现在是多少」：否则只能凭记忆填一个数，填错就是一台设备跑飞。
                min-h 占位，切换测点时整块高度不跳动 */}
            <span className="block min-h-4 text-[11px] text-muted-foreground">
              {target
                ? t('plugin_devicehub.command.current', {
                    value: target.lastTs
                      ? `${target.lastValueStr !== '' && target.lastValueStr !== undefined ? target.lastValueStr : fmtNum(target.lastValueNum)}${target.unit ? ` ${target.unit}` : ''}`
                      : t('plugin_devicehub.point.never'),
                  })
                : null}
            </span>
          </div>
          <div className="shrink-0 space-y-1">
            <span className="block text-xs font-medium text-foreground">
              {t('plugin_devicehub.command.value')}
              <RequiredMark />
            </span>
            {/* 按钮与输入框同排：按钮跟着控件走，不会被下方的校验提示顶偏 */}
            <div className="flex items-center gap-2">
              {target?.dataType === 'bool' ? (
                // 开关量不给自由输入：只能填 0/1，让用户手打纯属制造一次报错
                <SimpleSelect
                  className="w-32"
                  aria-label={t('plugin_devicehub.command.value')}
                  value={value}
                  onChange={setValue}
                  options={[
                    { value: '1', label: '1 · ON' },
                    { value: '0', label: '0 · OFF' },
                  ]}
                />
              ) : (
                <Input
                  className="w-32"
                  aria-label={t('plugin_devicehub.command.value')}
                  value={value}
                  aria-invalid={showErrors && (valueMissing || valueNotBool)}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder={t('plugin_devicehub.command.valuePlaceholder')}
                />
              )}
              <Button onClick={() => void submit()} disabled={create.isPending}>
                {t('plugin_devicehub.command.send')}
              </Button>
            </div>
            {showErrors && valueMissing ? <span className="block text-xs text-destructive">{t('plugin_devicehub.command.required')}</span> : null}
            {showErrors && valueNotBool ? <span className="block text-xs text-destructive">{t('plugin_devicehub.command.boolOnly')}</span> : null}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t('plugin_devicehub.command.hint')}</p>
      </Can>
      {commands.data?.length ? (
        <div className="divide-y divide-border rounded-lg border border-border">
          {(commands.data as CommandRow[]).map((cmd) => (
            <div key={cmd.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="font-mono text-xs text-muted-foreground">#{cmd.id}</span>
              {cmd.status === 'done' ? (
                <CircleCheck aria-hidden="true" className="size-4 text-success" />
              ) : cmd.status === 'queued' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none" />
              ) : (
                <CircleX aria-hidden="true" className="size-4 text-destructive" />
              )}
              <span className="text-xs">{t(`plugin_devicehub.command.status.${cmd.status}`)}</span>
              <span className="font-mono text-xs">{cmd.rawValue}</span>
              {cmd.result ? <span className="text-xs text-muted-foreground">{cmd.result}</span> : null}
              {/* 下发人与回执时间都由后端落库带回：审计不进弹窗也能对账（谁、何时下发、何时执行成功） */}
              {cmd.operatorName ? (
                <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground" title={t('plugin_devicehub.command.operator')}>
                  <User aria-hidden="true" className="size-3" />
                  {cmd.operatorName}
                </span>
              ) : null}
              {cmd.status === 'done' && cmd.doneAt ? (
                <span className="text-xs text-muted-foreground">{t('plugin_devicehub.command.receipt', { time: formatTime(cmd.doneAt) })}</span>
              ) : null}
              <span className="ms-auto text-xs text-muted-foreground">{formatTime(cmd.createdAt)}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

// ---- 日志 ----

/**
 * 采集/指令日志：服务端每设备保留 200 条环形缓冲（进程重启即清），这里只负责按时间倒序铺开。
 * 页面打开时 4s 轮询一次——日志是「正在发生」的东西，静态快照看不出故障还在不在继续。
 */
function LogsPanel({ deviceNo }: { deviceNo: string }) {
  const { t } = useTranslation()
  const logs = useDeviceLogs(deviceNo)
  const rows = logs.data?.list ?? []
  const capacity = logs.data?.capacity ?? 200

  if (logs.isLoading) {
    return (
      <div className="space-y-1.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
    )
  }
  if (rows.length === 0) {
    return <EmptyState title={t('plugin_devicehub.log.empty')} description={t('plugin_devicehub.log.emptyHint')} className="py-6" />
  }
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{t('plugin_devicehub.log.hint', { count: capacity })}</p>
      <div className="divide-y divide-border rounded-lg border border-border text-xs">
        {rows.map((l, i) => (
          <div key={`${l.ts}-${i}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-3 py-1.5">
            <span className="shrink-0 font-mono tabular-nums text-muted-foreground">{formatTimeSec(l.ts)}</span>
            <Badge variant={levelVariant(l.level)} className="shrink-0">
              {t(`plugin_devicehub.log.level.${l.level}`)}
            </Badge>
            <span className="shrink-0 text-muted-foreground">{t(`plugin_devicehub.log.kind.${l.kind}`)}</span>
            {l.target ? <span className="shrink-0 font-mono text-foreground/70">{l.target}</span> : null}
            <span className="min-w-0 flex-1 wrap-break-word text-foreground">{l.message}</span>
            {/* 合并后的重复次数：掉线期间同一条错误会一直刷，压成 ×37 比铺 37 行有用 */}
            {l.repeat > 1 ? <span className="shrink-0 tabular-nums text-muted-foreground">×{l.repeat}</span> : null}
            {l.costMs ? <span className="shrink-0 font-mono tabular-nums text-muted-foreground">{l.costMs} ms</span> : null}
          </div>
        ))}
      </div>
    </div>
  )
}

// ---- 告警 ----

function AlarmsPanel({ deviceNo, points }: { deviceNo: string; points: Point[] }) {
  const { t } = useTranslation()
  const [ruleOpen, setRuleOpen] = useState(false)
  const [editingRule, setEditingRule] = useState<AlarmRule | null>(null)
  // 规则一次拉回、按测点分组；没有规则的测点整块不渲染，避免出现一堆空标题
  const rules = useDeviceRules(deviceNo).data
  const rulesByPoint = useMemo(() => {
    const m: Record<string, AlarmRule[]> = {}
    for (const r of rules ?? []) (m[r.pointId] ??= []).push(r)
    return m
  }, [rules])
  // 事件流：级别筛选 + 分页——事件只增不删，不翻页五十条以后就翻不动了
  const EVENTS_PAGE_SIZE = 10
  // 「全部级别」用 'all' 而不是空串：Radix 的 Select 把 value='' 当成「未选中」，
  // 选项文字进不了触发器，筛选框会一直显示成一个空白胶囊（2026-11-23 实测）。
  const [level, setLevel] = useState('all')
  // 未处理 = active + ack：认领后仍留在「未处理」视图里，直到人工/自动恢复。
  const [status, setStatus] = useState('all')
  const [page, setPage] = useState(1)
  const [silenceEvent, setSilenceEvent] = useState<AlarmEvent | null>(null)
  const confirm = useConfirm()
  const ack = useAckAlarmEvent()
  const clear = useClearAlarmEvent()
  const events = useAlarmEvents(deviceNo, {
    level: level === 'all' ? undefined : level,
    status: status === 'all' ? undefined : status,
    page,
    pageSize: EVENTS_PAGE_SIZE,
  })
  const eventRows = events.data?.list ?? []
  const eventTotal = events.data?.total ?? 0
  const eventPages = Math.max(1, Math.ceil(eventTotal / EVENTS_PAGE_SIZE))
  useEffect(() => {
    if (page > eventPages) setPage(eventPages)
  }, [page, eventPages])

  const onAck = async (event: AlarmEvent) => {
    try {
      await ack.mutateAsync(event.id)
      toast.success(t('plugin_devicehub.alarm.ackDone'))
    } catch {
      // 失败原因由 http 拦截器统一提示
    }
  }

  const onClear = async (event: AlarmEvent) => {
    if (
      !(await confirm({
        title: t('plugin_devicehub.alarm.clearTitle'),
        description: t('plugin_devicehub.alarm.clearConfirm'),
        confirmText: t('plugin_devicehub.alarm.clear'),
      }))
    )
      return
    try {
      await clear.mutateAsync(event.id)
      toast.success(t('plugin_devicehub.alarm.clearDone'))
    } catch {
      // 失败原因由 http 拦截器统一提示
    }
  }

  return (
    <div className="space-y-5">
      {/* 规则与事件是两种东西（一处配置、一处流水），挤在一起时分不清哪行是规则哪行是历史告警 */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-foreground">{t('plugin_devicehub.alarm.rulesTitle')}</h3>
          <Can perm="devicehub:edit">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEditingRule(null)
                setRuleOpen(true)
              }}
            >
              <Plus aria-hidden="true" />
              {t('plugin_devicehub.alarm.addRule')}
            </Button>
          </Can>
        </div>
        {points
          .filter((p) => (rulesByPoint[p.id]?.length ?? 0) > 0)
          .map((p) => (
            <PointRules
              key={p.id}
              point={p}
              rules={rulesByPoint[p.id]}
              onEdit={(r) => {
                setEditingRule(r)
                setRuleOpen(true)
              }}
            />
          ))}
      </section>
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium text-foreground">{t('plugin_devicehub.alarm.eventsTitle')}</h3>
          <div className="flex items-center gap-2">
            <SimpleSelect
              className="w-32"
              aria-label={t('plugin_devicehub.alarm.statusText')}
              value={status}
              onChange={(v) => {
                setStatus(v)
                setPage(1)
              }}
              options={[
                { value: 'all', label: t('plugin_devicehub.alarm.statusAll') },
                { value: 'unsettled', label: t('plugin_devicehub.alarm.unsettled') },
                { value: 'cleared', label: t('plugin_devicehub.alarm.status.cleared') },
              ]}
            />
            <SimpleSelect
              className="w-32"
              aria-label={t('plugin_devicehub.alarm.levelText')}
              value={level}
              onChange={(v) => {
                setLevel(v)
                setPage(1)
              }}
              options={[
                { value: 'all', label: t('plugin_devicehub.alarm.levelAll') },
                ...LEVELS.map((l) => ({ value: l, label: t(`plugin_devicehub.alarm.level.${l}`) })),
              ]}
            />
          </div>
        </div>
        {eventRows.length === 0 ? (
          <EmptyState title={t('plugin_devicehub.alarm.empty')} className="py-6" />
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {eventRows.map((e) => {
              const silenced = !!e.silencedUntil && new Date(e.silencedUntil).getTime() > Date.now()
              return (
                <div key={e.id} className={cn('px-3 py-2 text-sm', e.status === 'cleared' && 'opacity-70')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={levelVariant(e.level)}>{t(`plugin_devicehub.alarm.level.${e.level}`)}</Badge>
                    <Badge variant={alarmStatusVariant(e.status)}>{t(`plugin_devicehub.alarm.status.${e.status}`)}</Badge>
                    {silenced ? (
                      <Badge variant="outline">
                        <BellOff className="size-3" aria-hidden="true" />
                        {t('plugin_devicehub.alarm.silenced')}
                      </Badge>
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">{e.message}</span>
                    <span className="text-xs text-muted-foreground">{formatTime(e.createdAt)}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {e.ackByName ? <span>{t('plugin_devicehub.alarm.ackedBy', { name: e.ackByName })}</span> : null}
                    {silenced ? (
                      <span>{t('plugin_devicehub.alarm.silencedUntil', { time: formatTime(e.silencedUntil!) })}</span>
                    ) : null}
                    {e.clearedAt ? (
                      <span>{t('plugin_devicehub.alarm.clearedAt', { time: formatTime(e.clearedAt) })}</span>
                    ) : null}
                    {e.status !== 'cleared' ? (
                      <Can perm="devicehub:edit">
                        <div className="ms-auto flex flex-wrap items-center justify-end gap-1">
                          {e.status === 'active' ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={ack.isPending}
                              onClick={() => void onAck(e)}
                            >
                              <UserCheck aria-hidden="true" />
                              {t('plugin_devicehub.alarm.ack')}
                            </Button>
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={ack.isPending || clear.isPending}
                            onClick={() => setSilenceEvent(e)}
                          >
                            {silenced ? <Bell aria-hidden="true" /> : <BellOff aria-hidden="true" />}
                            {t(silenced ? 'plugin_devicehub.alarm.unsilence' : 'plugin_devicehub.alarm.silence')}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={ack.isPending || clear.isPending}
                            onClick={() => void onClear(e)}
                          >
                            <CircleCheck aria-hidden="true" />
                            {t('plugin_devicehub.alarm.clear')}
                          </Button>
                        </div>
                      </Can>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {eventTotal > EVENTS_PAGE_SIZE ? (
          <div className="flex items-center justify-end gap-1 text-xs text-muted-foreground">
            <span className="me-auto tabular-nums">{t('plugin_devicehub.alarm.eventsTotal', { total: eventTotal })}</span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={page <= 1}
              aria-label={t('plugin_devicehub.device.pagePrev')}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <span className="tabular-nums">{t('plugin_devicehub.device.pageInfo', { page, pages: eventPages })}</span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={page >= eventPages}
              aria-label={t('plugin_devicehub.device.pageNext')}
              onClick={() => setPage((p) => Math.min(eventPages, p + 1))}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </section>
      {ruleOpen ? <AlarmRuleDialog points={points} rule={editingRule} onOpenChange={setRuleOpen} /> : null}
      {silenceEvent ? (
        <AlarmSilenceDialog event={silenceEvent} onOpenChange={(v) => !v && setSilenceEvent(null)} />
      ) : null}
    </div>
  )
}

// AlarmSilenceDialog 选择静默时长；已静默的事件提供「取消静默」。
function AlarmSilenceDialog({ event, onOpenChange }: { event: AlarmEvent; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const silence = useSilenceAlarmEvent()
  const current = !!event.silencedUntil && new Date(event.silencedUntil).getTime() > Date.now()
  const [minutes, setMinutes] = useState(current ? '0' : '60')
  const durations = [
    { value: '60', label: t('plugin_devicehub.alarm.duration.1h') },
    { value: '480', label: t('plugin_devicehub.alarm.duration.8h') },
    { value: '1440', label: t('plugin_devicehub.alarm.duration.24h') },
    { value: '10080', label: t('plugin_devicehub.alarm.duration.7d') },
  ]
  const submit = async () => {
    try {
      await silence.mutateAsync({ id: event.id, minutes: Number(minutes) })
      toast.success(minutes === '0' ? t('plugin_devicehub.alarm.unsilenceDone') : t('plugin_devicehub.alarm.silenceDone'))
      onOpenChange(false)
    } catch {
      // 失败原因由 http 拦截器统一提示
    }
  }
  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      title={t('plugin_devicehub.alarm.silenceTitle')}
      description={t('plugin_devicehub.alarm.silenceDesc')}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button disabled={silence.isPending} onClick={() => void submit()}>
            {silence.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}
            {t(minutes === '0' ? 'plugin_devicehub.alarm.unsilence' : 'plugin_devicehub.alarm.silence')}
          </Button>
        </>
      }
    >
      <SimpleSelect
        className="w-full"
        aria-label={t('plugin_devicehub.alarm.silenceDuration')}
        value={minutes}
        onChange={setMinutes}
        options={current ? [{ value: '0', label: t('plugin_devicehub.alarm.unsilence') }, ...durations] : durations}
      />
    </ResponsiveDialog>
  )
}

// PointRules 是某个测点的告警规则行：规则由父级一次拉回后分组传入，没有规则的测点不渲染。
function PointRules({ point, rules, onEdit }: { point: Point; rules: AlarmRule[]; onEdit: (r: AlarmRule) => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const save = useSaveAlarmRule()
  const del = useDeleteAlarmRule()
  return (
    <div className="divide-y divide-border rounded-lg border border-border">
      {rules.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
          <Badge variant={levelVariant(r.level)}>{t(`plugin_devicehub.alarm.level.${r.level}`)}</Badge>
          <span className="min-w-0 truncate font-medium">{point.name}</span>
          <span className="num text-muted-foreground">
            {opSymbol(r.op)} {r.threshold}
          </span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.name}</span>
          {!r.enabled ? <span className="text-xs text-muted-foreground">{t('plugin_devicehub.alarm.ruleDisabled')}</span> : null}
          {r.lastFiredAt ? (
            <span className="text-xs text-muted-foreground">
              {t('plugin_devicehub.alarm.lastFired')} {formatTime(r.lastFiredAt)}
            </span>
          ) : null}
          <Can perm="devicehub:edit">
            {/* 启停做成一条开关，不进表单：停用规则不该走「编辑 → 翻开关 → 保存」三步 */}
            <Button
              variant="ghost"
              size="icon"
              aria-label={r.enabled ? t('plugin_devicehub.alarm.disableRule') : t('plugin_devicehub.alarm.enableRule')}
              disabled={save.isPending}
              onClick={() => {
                save
                  .mutateAsync({
                    ruleId: r.id,
                    pointId: r.pointId,
                    name: r.name,
                    op: r.op,
                    threshold: r.threshold,
                    level: r.level,
                    enabled: !r.enabled,
                    cooldownSeconds: r.cooldownSeconds,
                  })
                  .then(() => toast.success(t('common.operateSuccess')))
                  .catch(() => {
                    // 失败原因由 http 拦截器统一弹出
                  })
              }}
            >
              <Power aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" aria-label={t('common.edit')} onClick={() => onEdit(r)}>
              <Pencil aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('plugin_devicehub.alarm.deleteRule')}
              disabled={del.isPending}
              onClick={async () => {
                if (!(await confirm({ destructive: true, description: t('plugin_devicehub.alarm.deleteRuleConfirm', { name: r.name }) }))) return
                try {
                  await del.mutateAsync(r.id)
                  toast.success(t('common.operateSuccess'))
                } catch {
                  // 失败原因由 http 拦截器统一弹出
                }
              }}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </Can>
        </div>
      ))}
    </div>
  )
}

function AlarmRuleDialog({ points, rule, onOpenChange }: { points: Point[]; rule: AlarmRule | null; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const save = useSaveAlarmRule()
  const [pointId, setPointId] = useState(rule?.pointId ?? points[0]?.id ?? '')
  const [name, setName] = useState(rule?.name ?? '')
  const [op, setOp] = useState<AlarmOp>(rule?.op ?? 'gt')
  const [threshold, setThreshold] = useState(rule ? String(rule.threshold) : '')
  const [level, setLevel] = useState<AlarmLevel>(rule?.level ?? 'warn')
  const [cooldown, setCooldown] = useState(rule?.cooldownSeconds ?? 300)
  const [enabled, setEnabled] = useState(rule?.enabled ?? true)
  // 行内校验提示：提交未过时点亮，行内小字按当前值定位（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const nameMissing = !name.trim()
  const thresholdMissing = threshold === ''

  const submit = async () => {
    if (!pointId || !name.trim() || threshold === '') {
      setShowErrors(true)
      toast.error(t('plugin_devicehub.alarm.required'))
      return
    }
    setShowErrors(false)
    try {
      await save.mutateAsync({
        ruleId: rule?.id,
        pointId, name: name.trim(), op, threshold: Number(threshold), level, enabled, cooldownSeconds: cooldown,
      })
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      title={rule ? t('plugin_devicehub.alarm.editRule') : t('plugin_devicehub.alarm.addRule')}
      size="md"
      side="right"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button disabled={save.isPending} onClick={() => void submit()}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3">
          <Field label={t('plugin_devicehub.point.name')} required>
            <SimpleSelect
              className="w-full"
              aria-label={t('plugin_devicehub.point.name')}
              value={pointId}
              onChange={setPointId}
              options={points.map((p) => ({ value: p.id, label: p.name }))}
            />
          </Field>
          <Field label={t('plugin_devicehub.alarm.name')} required>
            <Input
              value={name}
              aria-invalid={showErrors && nameMissing}
              onChange={(e) => setName(e.target.value)}
              maxLength={100}
            />
            {showErrors && nameMissing ? <span className="text-xs text-destructive">{t('plugin_devicehub.alarm.required')}</span> : null}
          </Field>
          <Field label={t('plugin_devicehub.alarm.op')}>
            <SimpleSelect
              value={op}
              onChange={(v) => setOp(v as AlarmOp)}
              options={OPS.map((o) => ({ value: o, label: opSymbol(o) }))}
              aria-label={t('plugin_devicehub.alarm.op')}
            />
          </Field>
          <Field label={t('plugin_devicehub.alarm.threshold')} required>
            <Input
              type="number"
              step="0.001"
              value={threshold}
              aria-invalid={showErrors && thresholdMissing}
              onChange={(e) => setThreshold(e.target.value)}
            />
            {showErrors && thresholdMissing ? <span className="text-xs text-destructive">{t('plugin_devicehub.alarm.required')}</span> : null}
          </Field>
          <Field label={t('plugin_devicehub.alarm.levelText')}>
            <SimpleSelect
              value={level}
              onChange={(v) => setLevel(v as AlarmLevel)}
              options={LEVELS.map((l) => ({ value: l, label: t(`plugin_devicehub.alarm.level.${l}`) }))}
              aria-label={t('plugin_devicehub.alarm.levelText')}
            />
          </Field>
          <Field label={t('plugin_devicehub.alarm.cooldown')} hint={t('plugin_devicehub.alarm.cooldownHint')}>
            <Input type="number" min="0" value={cooldown} onChange={(e) => setCooldown(Math.trunc(Number(e.target.value)) || 0)} />
          </Field>
        </div>
        <SwitchRow
          label={t('plugin_devicehub.alarm.enabled')}
          description={t('plugin_devicehub.alarm.enabledHint')}
          checked={enabled}
          onCheckedChange={setEnabled}
        />
      </div>
    </ResponsiveDialog>
  )
}

function opSymbol(op: AlarmOp): string {
  return { gt: '>', lt: '<', ge: '>=', le: '<=', eq: '=', ne: '≠' }[op]
}

// 设备表单：协议相关字段切换
function DeviceFormDialog({ device, onOpenChange }: { device: Device | null; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const save = useSaveDevice()
  const [form, setForm] = useState({
    name: device?.name ?? '',
    protocol: (device?.protocol ?? 'modbus-tcp') as DeviceProtocol,
    endpoint: device?.endpoint ?? '',
    config: device?.config ?? '',
    enabled: device?.enabled ?? true,
  })
  // 安装位置：LocationField 选点或手填；坐标存 WGS-84 原值
  const [loc, setLoc] = useState<GeoPoint | null>(
    device?.lng != null && device?.lat != null
      ? { lng: device.lng, lat: device.lat, address: device.location || undefined }
      : null,
  )
  // 行内校验提示：提交未过时点亮，行内小字按当前值定位（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const nameMissing = !form.name.trim()
  const endpointMissing = !form.endpoint.trim()

  const submit = async () => {
    if (!form.name.trim() || !form.endpoint.trim()) {
      setShowErrors(true)
      toast.error(t('plugin_devicehub.device.required'))
      return
    }
    setShowErrors(false)
    try {
      await save.mutateAsync({
        ...form,
        deviceNo: device?.deviceNo,
        location: loc ? { lng: loc.lng, lat: loc.lat, address: loc.address } : null,
      })
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog
      open
      onOpenChange={onOpenChange}
      title={device ? t('plugin_devicehub.device.edit') : t('plugin_devicehub.device.add')}
      size="md"
      side="right"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button disabled={save.isPending} onClick={() => void submit()}>{t('common.save')}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <FormSection title={t('plugin_devicehub.device.section.basic')}>
          <FormGrid cols={1}>
            <Field label={t('plugin_devicehub.device.name')} required>
              <Input
                value={form.name}
                aria-invalid={showErrors && nameMissing}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                maxLength={100}
              />
              {showErrors && nameMissing ? <span className="text-xs text-destructive">{t('plugin_devicehub.device.required')}</span> : null}
            </Field>
            <Field label={t('plugin_devicehub.device.protocol')} required>
              <SimpleSelect
                value={form.protocol}
                onChange={(v) => setForm((f) => ({ ...f, protocol: v as DeviceProtocol }))}
                options={PROTOCOLS.map((p) => ({ value: p, label: t(`plugin_devicehub.protocol.${p}`) }))}
                aria-label={t('plugin_devicehub.device.protocol')}
              />
            </Field>
          </FormGrid>
        </FormSection>
        <FormSection title={t('plugin_devicehub.device.section.connection')}>
          <FormGrid>
            <Field
              label={t('plugin_devicehub.device.endpoint')}
              required
              hint={
                form.protocol === 'mqtt'
                  ? t('plugin_devicehub.device.endpointMqttHint')
                  : form.protocol === 's7'
                    ? t('plugin_devicehub.device.endpointS7Hint')
                    : form.protocol === 'opcua'
                      ? t('plugin_devicehub.device.endpointOpcuaHint')
                      : t('plugin_devicehub.device.endpointHint')
              }
            >
              <Input
                value={form.endpoint}
                aria-invalid={showErrors && endpointMissing}
                onChange={(e) => setForm((f) => ({ ...f, endpoint: e.target.value }))}
                className="font-mono"
                maxLength={255}
                placeholder={form.protocol === 'mqtt' ? 'tcp://192.168.1.10:1883' : '192.168.1.20:502'}
              />
              {showErrors && endpointMissing ? (
                <span className="text-xs text-destructive">{t('plugin_devicehub.device.required')}</span>
              ) : null}
            </Field>
            <Field
              label={t('plugin_devicehub.device.config')}
              hint={
                <>
                  <span className="block">{t(`plugin_devicehub.device.configExample.${form.protocol}`)}</span>
                  {/* 密码字段回显为 ***：原样提交即沿用已保存的密码，改密才需重填 */}
                  <span className="block">{t('plugin_devicehub.device.configSecretHint')}</span>
                </>
              }
            >
              <JsonInput
                rows={3}
                value={form.config}
                onChange={(v) => setForm((f) => ({ ...f, config: v }))}
                placeholder={'{"unitId":1,"pollIntervalMs":5000}'}
              />
            </Field>
          </FormGrid>
        </FormSection>
        {/* 安装位置：地图选点（地图插件）或手填坐标；坐标原值存 WGS-84 */}
        <FormSection title={t('plugin_devicehub.device.location')}>
          <LocationField addressLabel={t('plugin_devicehub.device.locationAddress')} value={loc} onChange={setLoc} />
        </FormSection>
        <SwitchRow
          label={t('plugin_devicehub.device.enabled')}
          description={t('plugin_devicehub.device.enabledHint')}
          checked={form.enabled}
          onCheckedChange={(v) => setForm((f) => ({ ...f, enabled: v }))}
        />
      </div>
    </ResponsiveDialog>
  )
}
