import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/framework/components/EmptyState'
import { Badge } from '@/framework/ui/badge'
import { Skeleton } from '@/framework/ui/skeleton'
import { formatTimeSec } from './format'
import { useDeviceLogs } from './api'
import { levelVariant } from './shared'

// ---- 日志 ----

/**
 * 采集/指令日志：服务端每设备保留 200 条环形缓冲（进程重启即清），这里只负责按时间倒序铺开。
 * 页面打开时 4s 轮询一次——日志是「正在发生」的东西，静态快照看不出故障还在不在继续。
 */
export function LogsPanel({ deviceNo }: { deviceNo: string }) {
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
