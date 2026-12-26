import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SwitchRow } from '@/framework/components/SwitchField'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { useSaveCustomerField, useDeleteCustomerField, useCustomerFields, type CrmField } from './api'

const FIELD_TYPES = ['text', 'number', 'select', 'date', 'bool'] as const

function emptyField(): CrmField {
  return { id: '', code: '', label: '', type: 'text', options: [], required: false, enabled: true, sort: 0 }
}

/**
 * 自定义字段管理：列表（含停用）+ 内嵌的增改表单 + 删除。字段定义是平台级表，
 * 入口只在平台调用方可见（isPlatform 已在工具栏门控），后端也以 crm:edit 二次把关。
 */
export function FieldsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { data: fields, isLoading } = useCustomerFields(open)
  const save = useSaveCustomerField()
  const del = useDeleteCustomerField()
  const [draft, setDraft] = useState<CrmField | null>(null)

  const closeForm = () => setDraft(null)

  const onDelete = async (f: CrmField) => {
    if (!(await confirm({ destructive: true, description: t('plugin_crm.customer.field.deleteConfirm', { label: f.label }) }))) return
    try {
      await del.mutateAsync(f.id)
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因已由请求层统一提示。
    }
  }

  return (
    <ResponsiveDialog side="right" open={open} onOpenChange={onOpenChange} size="lg" title={t('plugin_crm.customer.field.title')} description={t('plugin_crm.customer.field.hint')}>
      <div className="flex flex-col gap-3 p-4 text-sm">
        {draft === null ? (
          <>
            <Button variant="outline" size="sm" className="self-start" onClick={() => setDraft({ ...emptyField() })}>
              <Plus aria-hidden="true" />
              {t('plugin_crm.customer.field.add')}
            </Button>
            {isLoading ? (
              <p className="text-xs text-muted-foreground">{t('common.loading')}</p>
            ) : !fields?.length ? (
              <p className="py-6 text-center text-xs text-muted-foreground">{t('plugin_crm.customer.field.empty')}</p>
            ) : (
              <ul className="divide-y divide-border rounded-md border border-border">
                {fields.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <span className="font-medium text-foreground">{f.label}</span>
                    <span className="num font-mono text-xs text-muted-foreground">{f.code}</span>
                    <Badge variant="outline">{t(`plugin_crm.customer.field.type.${f.type}`)}</Badge>
                    {f.required ? <Badge variant="warning">{t('plugin_crm.customer.field.required')}</Badge> : null}
                    {!f.enabled ? <Badge variant="secondary">{t('plugin_crm.customer.field.disabled')}</Badge> : null}
                    <div className="ms-auto flex items-center gap-1">
                      <Button variant="ghost" size="icon" aria-label={t('common.edit')} onClick={() => setDraft(f)}>
                        <Pencil aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-destructive"
                        aria-label={t('common.delete')}
                        onClick={() => void onDelete(f)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              void save
                .mutateAsync(draft)
                .then(() => {
                  toast.success(t('common.operateSuccess'))
                  closeForm()
                })
                .catch(() => undefined)
            }}
          >
            <div className="grid grid-cols-1 gap-3">
              <label className="flex flex-col gap-1">
                <span>
                  {t('plugin_crm.customer.field.label')}
                  <RequiredMark />
                </span>
                <Input maxLength={64} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
              </label>
              <label className="flex flex-col gap-1">
                <span>{t('plugin_crm.customer.field.codeLabel')}</span>
                <Input
                  className="font-mono"
                  value={draft.code}
                  disabled={!!draft.id}
                  placeholder="vip_level"
                  onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                />
                <span className="text-[11px] text-muted-foreground">{t('plugin_crm.customer.field.codeHint')}</span>
              </label>
              <label className="flex flex-col gap-1">
                <span>{t('plugin_crm.customer.field.typeLabel')}</span>
                <Select value={draft.type} onValueChange={(v) => setDraft({ ...draft, type: v as CrmField['type'], options: [] })}>
                  <SelectTrigger aria-label={t('plugin_crm.customer.field.typeLabel')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FIELD_TYPES.map((tp) => (
                      <SelectItem key={tp} value={tp}>
                        {t(`plugin_crm.customer.field.type.${tp}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              {draft.type === 'select' ? (
                <label className="flex flex-col gap-1">
                  <span>
                    {t('plugin_crm.customer.field.optionsLabel')}
                    <RequiredMark />
                  </span>
                  <Input
                    value={draft.options.join(',')}
                    placeholder={t('plugin_crm.customer.field.optionsPlaceholder')}
                    onChange={(e) => setDraft({ ...draft, options: e.target.value.split(',') })}
                  />
                  <span className="text-[11px] text-muted-foreground">{t('plugin_crm.customer.field.optionsHint')}</span>
                </label>
              ) : null}
              <label className="flex flex-col gap-1">
                <span>{t('plugin_crm.customer.field.sortLabel')}</span>
                <Input inputMode="numeric" value={draft.sort} onChange={(e) => setDraft({ ...draft, sort: Number(e.target.value) || 0 })} />
              </label>
              <SwitchRow
                label={t('plugin_crm.customer.field.required')}
                checked={draft.required}
                onCheckedChange={(v) => setDraft({ ...draft, required: v })}
                bare
              />
              <SwitchRow
                label={t('plugin_crm.customer.field.enabledLabel')}
                checked={draft.enabled}
                onCheckedChange={(v) => setDraft({ ...draft, enabled: v })}
                bare
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={closeForm}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={save.isPending}>
                {t('common.save')}
              </Button>
            </div>
          </form>
        )}
      </div>
    </ResponsiveDialog>
  )
}
