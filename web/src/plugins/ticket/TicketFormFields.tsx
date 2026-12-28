import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DatePicker } from '@/framework/components/DatePicker'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Checkbox } from '@/framework/ui/checkbox'
import { Input } from '@/framework/ui/input'
import type { TicketField } from './api'
import { NONE } from './shared'

/**
 * 自定义字段的控件组：建单与「改附加字段」两处复用，渲染口径只有一份。
 * 单选的空值用哨兵而不是空串——Radix 的 SelectItem 不接受空 value。
 */
export function FieldInputs({
  defs,
  values,
  onChange,
  disabled,
}: {
  defs: TicketField[]
  values: Record<string, unknown>
  onChange: (code: string, value: unknown) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  if (defs.length === 0) return null
  return (
    <>
      {defs.map((f) => (
        <Field key={f.code} label={f.label} required={f.required}>
          {f.type === 'select' ? (
            <SimpleSelect
              aria-label={f.label}
              value={String(values[f.code] ?? '') || NONE}
              onChange={(v) => onChange(f.code, v === NONE ? '' : v)}
              options={[{ value: NONE, label: t('plugin_ticket.fields.unset') }, ...f.options.map((o) => ({ value: o, label: o }))]}
              disabled={disabled}
            />
          ) : f.type === 'bool' ? (
            <label className="flex h-9 items-center gap-2 text-sm">
              <Checkbox
                checked={values[f.code] === true}
                onCheckedChange={(v) => onChange(f.code, v === true)}
                aria-label={f.label}
              />
              {t('plugin_ticket.fields.yes')}
            </label>
          ) : f.type === 'date' ? (
            <DatePicker
              value={typeof values[f.code] === 'string' ? (values[f.code] as string) : null}
              onChange={(v) => onChange(f.code, v || undefined)}
              ariaLabel={f.label}
              disabled={disabled}
            />
          ) : (
            <Input
              type={f.type === 'number' ? 'number' : 'text'}
              value={String(values[f.code] ?? '')}
              onChange={(e) =>
                onChange(f.code, f.type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value)
              }
              aria-label={f.label}
              disabled={disabled}
            />
          )}
        </Field>
      ))}
    </>
  )
}

export function Field({ label, required, children }: { label: string; required?: boolean; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-foreground">
        {label}
        {/* 与框架其它表单同一枚 RequiredMark，不再手画星号 */}
        {required ? <RequiredMark /> : null}
      </span>
      {children}
    </label>
  )
}
