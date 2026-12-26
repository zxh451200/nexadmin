import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { usePermission } from '@/framework/auth/usePermission'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { BusinessHoursFields, businessTimeToMinutes, minutesToBusinessTime } from '@/framework/components/BusinessHoursFields'
import { TimezoneSelect } from '@/framework/components/TimezoneSelect'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { SwitchRow } from '@/framework/components/SwitchField'
import { Textarea } from '@/framework/ui/textarea'
import { useImSettings, useSaveImSettings, type ImSettings } from './api'

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const { has } = usePermission()
  const settings = useImSettings(open)
  const save = useSaveImSettings()
  // 读设置只要 im:list，写要 im:edit：只读角色也该看得到当前配置，但保存按钮不给
  const canEdit = has('im:edit')
  const [form, setForm] = useState<ImSettings | null>(null)

  useEffect(() => {
    if (settings.data) setForm(settings.data)
  }, [settings.data])
  useEffect(() => {
    if (!open) setForm(null)
  }, [open])

  const submit = async () => {
    if (!form) return
    try {
      await save.mutateAsync(form)
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog side="right"
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_im.settings.title')}
      description={t('plugin_im.settings.hint')}
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2">
          {canEdit ? null : (
            <span className="me-auto text-xs text-muted-foreground">{t('plugin_im.settings.readonlyHint')}</span>
          )}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          {canEdit ? (
            <Button onClick={() => void submit()} disabled={!form || save.isPending}>
              {save.isPending ? t('common.loading') : t('common.save')}
            </Button>
          ) : null}
        </div>
      }
    >
      {!form ? (
        settings.isError ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <p className="text-sm text-destructive">{t('common.loadFailed')}</p>
            <Button variant="outline" size="sm" onClick={() => void settings.refetch()} disabled={settings.isFetching}>
              {t('common.retry')}
            </Button>
          </div>
        ) : (
          <div className="py-6 text-center text-sm text-muted-foreground">{t('plugin_im.loading')}</div>
        )
      ) : (
        <div className="flex flex-col gap-4">
          <SwitchRow
            label={t('plugin_im.settings.businessHours')}
            checked={form.businessHours}
            onCheckedChange={(checked) => setForm({ ...form, businessHours: checked })}
          />
          <SwitchRow
            label={t('plugin_im.settings.autoAssign')}
            description={t('plugin_im.settings.autoAssignHint')}
            checked={form.autoAssign}
            onCheckedChange={(checked) => setForm({ ...form, autoAssign: checked })}
          />
          <SwitchRow
            label={t('plugin_im.settings.aiEnabled')}
            description={t('plugin_im.settings.aiEnabledHint')}
            checked={form.aiEnabled}
            onCheckedChange={(checked) => setForm({ ...form, aiEnabled: checked })}
          />
          {form.aiEnabled ? (
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {t('plugin_im.settings.aiFallbackText')}
              <Textarea
                rows={2}
                maxLength={500}
                value={form.aiFallbackText}
                onChange={(e) => setForm({ ...form, aiFallbackText: e.target.value })}
                placeholder={t('plugin_im.settings.aiFallbackHint')}
              />
            </label>
          ) : null}
          <BusinessHoursFields
            required
            value={{
              workdays: form.workdays,
              startMinute: businessTimeToMinutes(form.hoursStart),
              endMinute: businessTimeToMinutes(form.hoursEnd),
            }}
            onChange={({ workdays, startMinute, endMinute }) =>
              setForm({
                ...form,
                workdays,
                hoursStart: minutesToBusinessTime(startMinute),
                hoursEnd: minutesToBusinessTime(endMinute),
              })
            }
          />
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">{t('plugin_im.settings.timezone')}</span>
            <TimezoneSelect
              value={form.timezone || null}
              onChange={(v) => setForm({ ...form, timezone: v })}
              allowClear
            />
          </div>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('plugin_im.settings.offlineText')}
            <Textarea rows={2} value={form.offlineText} onChange={(e) => setForm({ ...form, offlineText: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('plugin_im.settings.inviteDelay')}
            <Input
              type="number"
              min={0}
              max={600}
              value={form.inviteDelay}
              onChange={(e) => setForm({ ...form, inviteDelay: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('plugin_im.settings.inviteText')}
            <Textarea rows={2} value={form.inviteText} onChange={(e) => setForm({ ...form, inviteText: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('plugin_im.settings.welcomeText')}
            <Textarea
              rows={2}
              maxLength={500}
              value={form.welcomeText}
              onChange={(e) => setForm({ ...form, welcomeText: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('plugin_im.settings.bannedWords')}
            <Textarea
              rows={3}
              value={(form.bannedWords ?? []).join('\n')}
              onChange={(e) =>
                setForm({
                  ...form,
                  bannedWords: e.target.value
                    .split('\n')
                    .map((w) => w.trim())
                    .filter(Boolean),
                })
              }
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t('plugin_im.settings.retentionDays')}
            <Input
              type="number"
              min={0}
              max={3650}
              value={form.retentionDays}
              onChange={(e) => setForm({ ...form, retentionDays: Number(e.target.value) || 0 })}
            />
            <span>{t('plugin_im.settings.retentionHint')}</span>
          </label>
        </div>
      )}
    </ResponsiveDialog>
  )
}
