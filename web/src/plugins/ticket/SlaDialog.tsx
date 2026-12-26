import { useEffect, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { DatePicker } from '@/framework/components/DatePicker'
import { BusinessHoursFields } from '@/framework/components/BusinessHoursFields'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import {
  useDeleteSLAPolicy,
  useSLA,
  useSLAPolicies,
  useSaveSLA,
  useSaveSLAPolicy,
  type SLASetting,
  type TicketPriority,
} from './api'
import { PRIORITIES, defaultSLA, cloneSLA, minutesToHours, hoursToMinutes, NONE } from './shared'
import { Field } from './TicketFormFields'

export function SlaDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  // 这几张表没有 tenant_id，后端写入口只认平台调用方；写按钮置灰并给一行说明，读与队列操作照常。
  const { isPlatform } = usePermission()

  const [slaForm, setSlaForm] = useState<SLASetting>(defaultSLA)
  // SLA 对话框当前是在「新建一套策略」还是「改已有的一套」：编码只在新建时可填，
  // 改已有策略的编码等于另起一套、留下孤儿。
  const [policyNew, setPolicyNew] = useState(false)

  // 打开弹窗时装载已保存的设置。
  // 依赖故意只写 open：弹窗开着时后台刷新，不能把正在编辑的表单冲掉。
  useEffect(() => {
    if (!open) return
    setSlaForm(cloneSLA(slaQuery.data ?? defaultSLA))
    setPolicyNew(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const slaQuery = useSLA()
  const saveSLA = useSaveSLA()
  const slaPolicies = useSLAPolicies()
  const savePolicyMut = useSaveSLAPolicy()
  const deletePolicyMut = useDeleteSLAPolicy()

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
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  return (
    // SLA 策略：营业时间 + 按优先级的首响/解决时限
    <ResponsiveDialog side="right"
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_ticket.sla.title')}
      description={t('plugin_ticket.sla.description')}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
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
  )
}
