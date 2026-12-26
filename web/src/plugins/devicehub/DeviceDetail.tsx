import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { MapPin, Pencil, Trash2, TriangleAlert } from 'lucide-react'
import { Can } from '@/framework/auth/Can'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import { cn } from '@/lib/utils'
import { formatAgo, formatTime } from './format'
import { usePoints, type Device } from './api'
import { statusVariant, fmtNum } from './shared'
import { PointsPanel } from './PointsPanel'
import { HistoryPanel } from './HistoryPanel'
import { CommandsPanel } from './CommandsPanel'
import { LogsPanel } from './LogsPanel'
import { AlarmsPanel } from './AlarmsPanel'

export function DeviceDetail({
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

/** 总览条上的一格：圆点定调（同 QueueStatus 的语言），数字说话。 */
export function StatDot({ tone, label, value }: { tone: 'success' | 'destructive' | 'neutral'; label: string; value: number }) {
  const color = tone === 'success' ? 'bg-success' : tone === 'destructive' ? 'bg-destructive' : 'bg-muted-foreground/50'
  return (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
      <span className={cn('size-1.5 shrink-0 rounded-full', color)} aria-hidden="true" />
      {label}
      <span className="font-semibold text-foreground tabular-nums">{value}</span>
    </span>
  )
}
