import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ChevronLeft, ChevronRight, Bell, BellOff, CircleCheck, Loader2, Pencil, Plus, Power, Trash2, UserCheck } from 'lucide-react'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { EmptyState } from '@/framework/components/EmptyState'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { SwitchRow } from '@/framework/components/SwitchField'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { cn } from '@/lib/utils'
import { formatTime } from './format'
import { useAckAlarmEvent, useAlarmEvents, useClearAlarmEvent, useDeleteAlarmRule, useDeviceRules, useSaveAlarmRule, useSilenceAlarmEvent, type AlarmEvent, type AlarmLevel, type AlarmOp, type AlarmRule, type Point } from './api'
import { OPS, LEVELS, levelVariant, alarmStatusVariant, opSymbol } from './shared'
import { Field } from './DeviceFormDialog'

// ---- 告警 ----

export function AlarmsPanel({ deviceNo, points }: { deviceNo: string; points: Point[] }) {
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
