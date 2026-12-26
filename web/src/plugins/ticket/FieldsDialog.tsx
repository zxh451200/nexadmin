import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { EmptyState } from '@/framework/components/EmptyState'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import { Input } from '@/framework/ui/input'
import { cn } from '@/lib/utils'
import { useDeleteField, useSaveField, useTicketFields, type TicketField, type TicketFieldType } from './api'
import { FIELD_TYPES, emptyFieldForm } from './shared'
import { Field } from './TicketFormFields'

export function FieldsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  // 这几张表没有 tenant_id，后端写入口只认平台调用方；写按钮置灰并给一行说明，读与队列操作照常。
  const { isPlatform } = usePermission()

  const [fieldForm, setFieldForm] = useState(emptyFieldForm)

  // 打开弹窗时回到「新建字段」
  useEffect(() => {
    if (!open) return
    setFieldForm(emptyFieldForm)
  }, [open])

  const fields = useTicketFields()
  const saveFieldMut = useSaveField()
  const deleteFieldMut = useDeleteField()

  const editField = (row: TicketField) => {
    setFieldForm({
      id: row.id,
      code: row.code,
      label: row.label,
      type: row.type,
      optionsText: row.options.join(', '),
      required: row.required,
      enabled: row.enabled,
      sort: row.sort,
    })
  }

  const submitField = async () => {
    if (!fieldForm.code.trim() || !fieldForm.label.trim()) {
      toast.error(t('plugin_ticket.fields.requiredError'))
      return
    }
    const options = [...new Set(fieldForm.optionsText.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean))]
    if (fieldForm.type === 'select' && options.length === 0) {
      toast.error(t('plugin_ticket.fields.optionsRequired'))
      return
    }
    try {
      await saveFieldMut.mutateAsync({
        id: fieldForm.id,
        code: fieldForm.code.trim(),
        label: fieldForm.label.trim(),
        type: fieldForm.type,
        options: fieldForm.type === 'select' ? options : [],
        required: fieldForm.required,
        enabled: fieldForm.enabled,
        sort: fieldForm.sort,
      })
      setFieldForm(emptyFieldForm)
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const removeField = async (row: TicketField) => {
    if (!row.id) return
    if (!(await confirm({ description: t('plugin_ticket.fields.deleteConfirm', { label: row.label }) }))) return
    try {
      await deleteFieldMut.mutateAsync(row.id)
      if (fieldForm.id === row.id) setFieldForm(emptyFieldForm)
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  return (
    // 自定义字段定义：加字段不动表结构，值统一存在工单的 custom_values 里。
    <ResponsiveDialog side="right"
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_ticket.fields.title')}
      description={t('plugin_ticket.fields.description')}
      size="lg"
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="space-y-4">
        <PlatformNotice />
        {(fields.data ?? []).length === 0 ? (
          <EmptyState title={t('plugin_ticket.fields.empty')} className="py-6" />
        ) : (
          <div className="divide-y">
            {(fields.data ?? []).map((f) => (
              <div key={f.id ?? f.code} className="flex flex-wrap items-center gap-2 py-2">
                <span className={cn('font-medium', !f.enabled && 'text-muted-foreground')}>{f.label}</span>
                <span className="font-mono text-xs text-muted-foreground">{f.code}</span>
                <Badge variant="secondary">{t(`plugin_ticket.fields.types.${f.type}`)}</Badge>
                {f.required ? <Badge variant="outline">{t('plugin_ticket.fields.required')}</Badge> : null}
                {!f.enabled ? <Badge variant="outline">{t('plugin_ticket.fields.disabled')}</Badge> : null}
                {f.options.length > 0 ? (
                  <span className="text-xs text-muted-foreground">{f.options.join(' / ')}</span>
                ) : null}
                <span className="ms-auto flex items-center gap-1">
                  <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => editField(f)}>
                    {t('common.edit')}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => void removeField(f)} aria-label={t('common.delete')}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3">
          <Field label={t('plugin_ticket.fields.code')} required>
            <Input
              value={fieldForm.code}
              onChange={(e) => setFieldForm((f) => ({ ...f, code: e.target.value }))}
              maxLength={32}
              disabled={!!fieldForm.id}
              placeholder="order_channel"
            />
          </Field>
          <Field label={t('plugin_ticket.fields.label')} required>
            <Input value={fieldForm.label} onChange={(e) => setFieldForm((f) => ({ ...f, label: e.target.value }))} maxLength={64} />
          </Field>
          <Field label={t('plugin_ticket.fields.type')}>
            <SimpleSelect
              aria-label={t('plugin_ticket.fields.type')}
              value={fieldForm.type}
              onChange={(v) => setFieldForm((f) => ({ ...f, type: v as TicketFieldType }))}
              options={FIELD_TYPES.map((tp) => ({ value: tp, label: t(`plugin_ticket.fields.types.${tp}`) }))}
            />
          </Field>
          <Field label={t('plugin_ticket.fields.sort')}>
            <Input
              type="number"
              min={0}
              value={String(fieldForm.sort)}
              onChange={(e) => setFieldForm((f) => ({ ...f, sort: Math.max(0, Number(e.target.value) || 0) }))}
            />
          </Field>
        </div>
        {fieldForm.type === 'select' ? (
          <Field label={t('plugin_ticket.fields.options')} required>
            <Input
              value={fieldForm.optionsText}
              onChange={(e) => setFieldForm((f) => ({ ...f, optionsText: e.target.value }))}
              placeholder={t('plugin_ticket.fields.optionsPlaceholder')}
            />
          </Field>
        ) : null}
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5 text-sm">
            <Checkbox
              checked={fieldForm.required}
              onCheckedChange={(v) => setFieldForm((f) => ({ ...f, required: v === true }))}
            />
            {t('plugin_ticket.fields.required')}
          </label>
          <label className="flex items-center gap-1.5 text-sm">
            <Checkbox
              checked={fieldForm.enabled}
              onCheckedChange={(v) => setFieldForm((f) => ({ ...f, enabled: v === true }))}
            />
            {t('plugin_ticket.fields.enabled')}
          </label>
          <Button size="sm" disabled={!isPlatform || saveFieldMut.isPending} onClick={() => void submitField()}>
            {fieldForm.id ? t('common.save') : t('plugin_ticket.fields.add')}
          </Button>
          {fieldForm.id ? (
            <Button size="sm" variant="ghost" onClick={() => setFieldForm(emptyFieldForm)}>
              {t('common.cancel')}
            </Button>
          ) : null}
        </div>
      </div>
    </ResponsiveDialog>
  )
}
