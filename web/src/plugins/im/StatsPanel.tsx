import { useState } from 'react'
import { CircleCheck, MessageSquare, Star, Timer } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ChartCard } from '@/framework/components/ChartCard'
import { StatCard } from '@/framework/components/StatCard'
import { TrendChart } from '@/framework/components/TrendChart'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Skeleton } from '@/framework/ui/skeleton'
import { cn } from '@/lib/utils'
import { useImStats } from './api'

/** 秒数转「1m 20s」；0 显示占位符。 */
function fmtDuration(sec: number): string {
  if (!sec) return '—'
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  if (m < 60) return `${m}m ${sec % 60}s`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m`
}

/** 统计面板：窗口内总量、首响、满意度、按天趋势与坐席工作量（独立 Tab，不再是弹窗）。 */
export function StatsPanel() {
  const { t } = useTranslation()
  const [days, setDays] = useState(7)
  const stats = useImStats(days, true)
  const s = stats.data
  return (
    <div className="flex flex-col gap-4">
      {!s ? (
        // 与工单统计面板同一加载形态：骨架占位，不再是一行「加载中」文本
        <div className="flex flex-col gap-4 py-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-28 w-full" />
            ))}
          </div>
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {/* 时间窗与工单统计同款：右上下拉，而不是一排按钮——两处复盘面板保持一个形态 */}
          <div className="flex justify-end">
            <SimpleSelect
              aria-label={t('plugin_im.stats.days', { count: days })}
              className="w-32"
              value={String(days)}
              onChange={(v) => setDays(Number(v))}
              options={[7, 30, 90].map((d) => ({ value: String(d), label: t('plugin_im.stats.days', { count: d }) }))}
            />
          </div>
          {/* tone/icon 与工单 KPI 卡同一语言：色条与图标色块来自 [data-tone] 语义令牌 */}
          <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
            <StatCard
              tone="chart-1"
              title={t('plugin_im.stats.total')}
              value={s.total}
              hint={t('plugin_im.stats.openHint', { count: s.open })}
              icon={<MessageSquare aria-hidden="true" />}
            />
            <StatCard tone="chart-2" title={t('plugin_im.stats.closed')} value={s.closed} icon={<CircleCheck aria-hidden="true" />} />
            <StatCard
              tone="info"
              title={t('plugin_im.stats.firstResponse')}
              value={fmtDuration(s.avgFirstResponseSec)}
              hint={t('plugin_im.stats.samples', { count: s.firstResponseCount })}
              icon={<Timer aria-hidden="true" />}
            />
            <StatCard
              tone="warning"
              title={t('plugin_im.stats.rating')}
              value={s.ratingCount ? s.avgRating.toFixed(1) : '—'}
              hint={t('plugin_im.stats.samples', { count: s.ratingCount })}
              icon={<Star aria-hidden="true" />}
            />
          </div>
          <ChartCard title={t('plugin_im.stats.daily')}>
            <TrendChart
              data={s.daily}
              xKey="date"
              type="line"
              series={[
                { key: 'created', label: t('plugin_im.stats.createdSeries') },
                { key: 'closed', label: t('plugin_im.stats.closedSeries') },
              ]}
            />
          </ChartCard>
          <ChartCard title={t('plugin_im.stats.agents')}>
            <div className="divide-y divide-border rounded-md border border-border">
              {s.agents.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                  <span
                    className={cn('size-2 shrink-0 rounded-full', a.online ? 'bg-success' : 'bg-muted-foreground/40')}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate">{a.name || a.id}</span>
                  <span className="text-xs text-muted-foreground">{t('plugin_im.stats.assignedShort', { count: a.assigned })}</span>
                  <span className="text-xs text-muted-foreground">{t('plugin_im.stats.closedShort', { count: a.closed })}</span>
                  <span className="text-xs text-muted-foreground">
                    ★ {a.avgRating ? a.avgRating.toFixed(1) : '—'}
                  </span>
                </div>
              ))}
              {s.agents.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-muted-foreground">{t('plugin_im.stats.noAgents')}</div>
              ) : null}
            </div>
          </ChartCard>
          {s.truncated ? <p className="text-xs text-warning">{t('plugin_im.stats.truncated', { count: 5000 })}</p> : null}
        </div>
      )}
    </div>
  )
}
