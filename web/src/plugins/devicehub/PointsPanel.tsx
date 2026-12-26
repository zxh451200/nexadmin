import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { EmptyState } from '@/framework/components/EmptyState'
import { FormGrid, FormGridFull, FormSection } from '@/framework/components/FormLayout'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { SwitchRow } from '@/framework/components/SwitchField'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { useDeletePoint, useDevice, useSavePoint, type Point, type PointDataType, type PointInput } from './api'
import { DATA_TYPES } from './shared'
import { Field } from './DeviceFormDialog'

// ---- 测点管理 ----

export function PointsPanel({ deviceNo, points }: { deviceNo: string; points: Point[] }) {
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
