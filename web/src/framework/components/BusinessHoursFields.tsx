import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/framework/ui/checkbox'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { TimeField } from '@/framework/components/pickers/TimeField'
import { cn } from '@/lib/utils'

/** 工作日统一用 1=周一 … 7=周日；与 IM 和工单 SLA 后端口径一致。 */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const

export interface BusinessHoursValue {
  workdays: number[]
  startMinute: number
  endMinute: number
}

export interface BusinessHoursFieldsProps {
  value: BusinessHoursValue
  onChange: (value: BusinessHoursValue) => void
  required?: boolean
  disabled?: boolean
  /** 工单 SLA 允许 24:00 表示当天结束；IM 后端只收 HH:mm，不能开。 */
  allowEndOfDay?: boolean
  className?: string
}

/** 'HH:mm' ↔ 当天第几分钟。24:00 会转成 1440，供 SLA 的「全天」使用。 */
export function businessTimeToMinutes(value: string): number {
  const [hourText = '00', minuteText = '00'] = (value || '').split(':')
  const hour = Number(hourText)
  const minute = Number(minuteText)
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return 0
  return Math.max(0, Math.min(1440, Math.round(hour) * 60 + Math.round(minute)))
}

export function minutesToBusinessTime(value: number): string {
  const total = Math.max(0, Math.min(1440, Math.round(value)))
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** 客服工作时间与工单 SLA 营业时间共用的表单块：同样的星期顺序、勾选样式和时间选择器。 */
export function BusinessHoursFields({
  value,
  onChange,
  required,
  disabled,
  allowEndOfDay,
  className,
}: BusinessHoursFieldsProps) {
  const { t } = useTranslation()
  const id = useId()

  const toggleDay = (day: number) => {
    const workdays = value.workdays.includes(day)
      ? value.workdays.filter((d) => d !== day)
      : [...value.workdays, day].sort((a, b) => a - b)
    onChange({ ...value, workdays })
  }

  return (
    <div className={cn('space-y-3', className)}>
      <div className="space-y-1">
        <span className="text-xs font-medium text-foreground">
          {t('businessHours.workdays')}
          {required ? <RequiredMark /> : null}
        </span>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {WEEKDAYS.map((day) => {
            const label = t(`businessHours.weekdays.${day}`)
            const inputId = `${id}-${day}`
            return (
              <div key={day} className="flex items-center gap-1.5 text-sm">
                <Checkbox
                  id={inputId}
                  checked={value.workdays.includes(day)}
                  disabled={disabled}
                  onCheckedChange={() => toggleDay(day)}
                  aria-label={label}
                />
                <label htmlFor={inputId}>{label}</label>
              </div>
            )
          })}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3">
        <label className="block space-y-1">
          <span className="text-xs font-medium text-foreground">
            {t('businessHours.start')}
            {required ? <RequiredMark /> : null}
          </span>
          <TimeField
            value={minutesToBusinessTime(value.startMinute)}
            onChange={(next) => onChange({ ...value, startMinute: businessTimeToMinutes(next) })}
            disabled={disabled}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-foreground">
            {t('businessHours.end')}
            {required ? <RequiredMark /> : null}
          </span>
          <TimeField
            value={minutesToBusinessTime(value.endMinute)}
            onChange={(next) => onChange({ ...value, endMinute: businessTimeToMinutes(next) })}
            disabled={disabled}
            allowEndOfDay={allowEndOfDay}
          />
        </label>
      </div>
    </div>
  )
}
