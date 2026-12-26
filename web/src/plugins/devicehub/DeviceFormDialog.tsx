import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { JsonInput } from '@/framework/components/JsonInput'
import { FormGrid, FormSection } from '@/framework/components/FormLayout'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { SwitchRow } from '@/framework/components/SwitchField'
import { LocationField, type GeoPoint } from '@/framework/map'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { useSaveDevice, type Device, type DeviceProtocol } from './api'
import { PROTOCOLS } from './shared'

export function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: React.ReactNode; children: React.ReactNode }) {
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

// 设备表单：协议相关字段切换
export function DeviceFormDialog({ device, onOpenChange }: { device: Device | null; onOpenChange: (v: boolean) => void }) {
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
