import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DateTimePicker } from '@/framework/components/DateTimePicker'
import { EmptyState } from '@/framework/components/EmptyState'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { TrendChart } from '@/framework/components/TrendChart'
import { Button } from '@/framework/ui/button'
import { formatTime, formatTimeSec } from './format'
import { exportHistory, useHistory, type Point } from './api'

// ---- 历史趋势 ----

export function HistoryPanel({ deviceNo, points }: { deviceNo: string; points: Point[] }) {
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
            <DateTimePicker
              className="w-56"
              value={customFrom}
              onChange={setCustomFrom}
              placeholder={t('plugin_devicehub.history.from')}
              ariaLabel={t('plugin_devicehub.history.from')}
            />
            <span className="text-xs text-muted-foreground" aria-hidden="true">
              →
            </span>
            <DateTimePicker
              className="w-56"
              value={customTo}
              onChange={setCustomTo}
              placeholder={t('plugin_devicehub.history.to')}
              ariaLabel={t('plugin_devicehub.history.to')}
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
