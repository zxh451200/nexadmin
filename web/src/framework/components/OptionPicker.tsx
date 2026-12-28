import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { matchesSearch } from '@/framework/lib/pinyin-search'
import { OptionList, SEARCHABLE_OPTIONS_MIN, type Option } from './pickers/OptionList'
import { PickerShell } from './pickers/PickerShell'
import { PickerTrigger } from './pickers/PickerTrigger'

export interface OptionPickerProps {
  value: string[]
  onChange: (v: string[]) => void
  options: Option[]
  /** 手机抽屉标题 / 无障碍名（必填：DrawerTitle 依赖它） */
  title: string
  placeholder?: string
  disabled?: boolean
  className?: string
  /** 是否显示搜索框；默认选项达到 SEARCHABLE_OPTIONS_MIN 时自动开启，显式 false 可关闭。按 label/拼音过滤 */
  searchable?: boolean
}

/** 静态选项的弹出多选（本地枚举没有字典时的筛选选择器）：勾选不关弹层，触发器按选项顺序显示已选标签。 */
export function OptionPicker({ value, onChange, options, title, placeholder, disabled, className, searchable }: OptionPickerProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  // 选项多时默认开搜索；显式传 searchable={false} 才可关闭
  const showSearch = searchable ?? options.length >= SEARCHABLE_OPTIONS_MIN
  const kw = search.trim().toLowerCase()
  const shown = useMemo(
    () => (showSearch && kw ? options.filter((o) => matchesSearch(o.label, kw)) : options),
    [options, showSearch, kw],
  )
  const labelOf = useMemo(() => new Map(options.map((o) => [o.value, o.label])), [options])
  // 触发器按选项声明顺序显示已选，与清单视觉一致；选项外的存量值（老数据）原样显示
  const display = useMemo(
    () =>
      value
        .map((v) => labelOf.get(v) ?? v)
        .join(t('common.listSeparator')),
    [value, labelOf, t],
  )
  return (
    <PickerShell
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setSearch('') // 关弹层清掉搜索词，下次打开回到全量清单
      }}
      disabled={disabled}
      title={title}
      trigger={
        <PickerTrigger
          className={className}
          disabled={disabled}
          placeholder={placeholder ?? title}
          hasValue={value.length > 0}
          allowClear={false}
          display={display}
        />
      }
    >
      <OptionList
        options={shown}
        value={value}
        multiple
        onSelect={(v) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])}
        search={showSearch ? search : undefined}
        onSearchChange={showSearch ? setSearch : undefined}
        emptyText={t('common.empty')}
      />
    </PickerShell>
  )
}
