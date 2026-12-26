import { useEffect, useCallback, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronLeft, ChevronRight, ArrowLeft, Plus, Wifi, WifiOff } from 'lucide-react'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { EmptyState } from '@/framework/components/EmptyState'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { ApiError } from '@/framework/request/http'
import { useWs } from '@/framework/hooks/useWs'
import { useMediaQuery } from '@/framework/hooks/use-mobile'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Card } from '@/framework/ui/card'
import { Input } from '@/framework/ui/input'
import { Skeleton } from '@/framework/ui/skeleton'
import { cn } from '@/lib/utils'
import { invalidateDeviceQueries, useDeleteDevice, useDevice, useDeviceFeed, useDeviceStats, useDeviceStream, useDevices, type Device } from './api'
import { statusVariant } from './shared'
import { DeviceDetail, StatDot } from './DeviceDetail'
import { DeviceFormDialog } from './DeviceFormDialog'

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
