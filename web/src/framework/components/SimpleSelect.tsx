import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { matchesSearch } from '@/framework/lib/pinyin-search'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { cn } from '@/lib/utils'
import { OptionList, SEARCHABLE_OPTIONS_MIN } from './pickers/OptionList'
import { PickerShell } from './pickers/PickerShell'
import { PickerTrigger } from './pickers/PickerTrigger'

export interface SimpleSelectOption {
  value: string
  label: string
}

export interface SimpleSelectProps {
  value: string
  onChange: (value: string) => void
  options: SimpleSelectOption[]
  placeholder?: string
  /** 无可见文字标签时必须给，读屏与测试都靠它 */
  'aria-label'?: string
  /**
   * 维度名，显示在触发器里选中值的前面（如「状态 · 已解决」）。
   * 只给 aria-label 的话，选完值屏上就只剩一个值，看不出这是在筛什么。
   */
  label?: string
  className?: string
  disabled?: boolean
}

/** 选项较多时改用带搜索框的弹层单选；外观与 SelectTrigger 一致，选中即关闭 */
function SearchableSelect({
  value,
  onChange,
  options,
  placeholder,
  label,
  className,
  disabled,
  ariaLabel,
}: Omit<SimpleSelectProps, 'aria-label'> & { ariaLabel?: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const kw = search.trim().toLowerCase()
  const shown = useMemo(
    () => (kw ? options.filter((o) => matchesSearch(o.label, kw)) : options),
    [options, kw],
  )
  const current = options.find((o) => o.value === value) ?? (value ? { value, label: value } : undefined)

  return (
    <PickerShell
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setSearch('') // 关弹层清掉搜索词，下次打开回到全量清单
      }}
      disabled={disabled}
      title={label ?? ariaLabel ?? placeholder ?? t('common.pleaseSelect')}
      trigger={
        <PickerTrigger
          className={cn('w-auto min-w-24 max-w-56 whitespace-nowrap', className)}
          disabled={disabled}
          aria-label={ariaLabel ?? label}
          placeholder={placeholder}
          hasValue={!!current}
          allowClear={false}
          display={
            current ? (
              <span className="flex min-w-0 items-center gap-1">
                {label ? <span className="shrink-0 text-muted-foreground">{label}</span> : null}
                <span className="truncate">{current.label}</span>
              </span>
            ) : null
          }
        />
      }
    >
      <OptionList
        options={shown}
        value={[value]}
        onSelect={(v) => {
          onChange(v)
          setOpen(false)
        }}
        search={search}
        onSearchChange={setSearch}
        emptyText={t('common.empty')}
      />
    </PickerShell>
  )
}

/** 只有选项没有分组的轻量下拉，尺寸/圆角/箭头与全站 SelectTrigger 一致，不要再手写原生 <select> */
export function SimpleSelect({
  value,
  onChange,
  options,
  placeholder,
  label,
  className,
  disabled,
  ...rest
}: SimpleSelectProps) {
  // 选项多到开始滚动时自动补搜索框，筛选下拉无需逐处声明
  if (options.length >= SEARCHABLE_OPTIONS_MIN) {
    return (
      <SearchableSelect
        value={value}
        onChange={onChange}
        options={options}
        placeholder={placeholder}
        label={label}
        className={className}
        disabled={disabled}
        ariaLabel={rest['aria-label']}
      />
    )
  }
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        aria-label={rest['aria-label'] ?? label}
        // max-w-56：长字典标签把触发器撑到无限宽、挤走工具栏兄弟元素；省略号由 ui/select 的 line-clamp-1 兜底
        className={cn('w-auto min-w-24 max-w-56 whitespace-nowrap', className)}
      >
        {label ? <span className="shrink-0 text-muted-foreground">{label}</span> : null}
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
