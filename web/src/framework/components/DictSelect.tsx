import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { matchesSearch } from '@/framework/lib/pinyin-search'
import { PickerShell } from './pickers/PickerShell'
import { PickerTrigger } from './pickers/PickerTrigger'
import { OptionList, SEARCHABLE_OPTIONS_MIN, toArray, type Option, type PickerChange } from './pickers/OptionList'
import { useDictItems } from './pickers/useDictItems'

export interface DictSelectProps {
  dict: string
  value?: string | string[] | null
  onChange?: PickerChange
  multiple?: boolean
  allowClear?: boolean
  placeholder?: string
  /** 提供则在最前加一个 value='' 的「全部」选项，空值也显示这段文案（与页面里的「全部 X」下拉对齐） */
  allLabel?: string
  disabled?: boolean
  className?: string
  id?: string
}

export function DictSelect({ dict, value, onChange, multiple, allowClear = true, placeholder, allLabel, disabled, className, id }: DictSelectProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const { data = [], isLoading } = useDictItems(dict)
  const selected = toArray(value)
  // 给了 allLabel 时，空值就等于选中「全部」，触发器显示这段文案而不是「请选择」
  if (allLabel && selected.length === 0) selected.push('')

  // 下拉里用纯文本，彩色标签（DictTag）只用于列表展示
  const showSearch = data.length + (allLabel ? 1 : 0) >= SEARCHABLE_OPTIONS_MIN
  const kw = search.trim().toLowerCase()
  const options: Option[] = [
    // 搜索时收起「全部」项，避免它一直占着第一条
    ...(allLabel && !kw ? [{ value: '', label: allLabel }] : []),
    ...(showSearch && kw ? data.filter((d) => matchesSearch(d.label, kw)) : data).map((d) => ({
      value: String(d.value),
      label: d.label,
    })),
  ]
  const labels = selected.map((v) => (v === '' && allLabel ? allLabel : (data.find((d) => String(d.value) === v)?.label ?? v)))

  const pick = (v: string) => {
    if (multiple) {
      // 「全部」与其他项互斥：选了具体项就去掉「全部」空值，选「全部」则清空其他项
      if (allLabel && v === '') {
        onChange?.([''])
        return
      }
      const base = allLabel ? selected.filter((x) => x !== '') : selected
      onChange?.(base.includes(v) ? base.filter((x) => x !== v) : [...base, v])
    } else {
      onChange?.(v)
      setOpen(false)
    }
  }

  return (
    <PickerShell
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setSearch('') // 关弹层清掉搜索词，下次打开回到全量字典
      }}
      disabled={disabled}
      title={placeholder ?? t('common.pleaseSelect')}
      trigger={
        <PickerTrigger
          id={id}
          className={className}
          disabled={disabled}
          placeholder={placeholder}
          hasValue={selected.length > 0}
          allowClear={allowClear && !allLabel}
          onClear={() => onChange?.(multiple ? [] : '')}
          display={labels.join(', ')}
        />
      }
    >
      <OptionList
        options={options}
        value={selected}
        multiple={multiple}
        onSelect={pick}
        search={showSearch ? search : undefined}
        onSearchChange={showSearch ? setSearch : undefined}
        loading={isLoading}
      />
    </PickerShell>
  )
}
