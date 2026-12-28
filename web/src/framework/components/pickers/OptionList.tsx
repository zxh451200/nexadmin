import * as React from 'react'
import { Check, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

/** 选项达到该数量就自动给下拉加搜索框（约等于列表开始出现滚动条的长度） */
export const SEARCHABLE_OPTIONS_MIN = 8

/** 选择器 onChange：单选为 string，多选为 string[]；调用方各自按场景收窄，此处保持宽松以免逐处断言 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PickerChange = (value: any) => void

export interface Option {
  value: string
  label: string
  /** 额外渲染内容（如 Badge） */
  node?: React.ReactNode
  disabled?: boolean
}

export interface OptionListProps {
  options: Option[]
  value: string[]
  multiple?: boolean
  onSelect: (value: string) => void
  /** 提供则显示搜索框 */
  search?: string
  onSearchChange?: (s: string) => void
  loading?: boolean
  footer?: React.ReactNode
  emptyText?: string
  className?: string
}

/** 通用单/多选列表（带可选搜索框），用于 DictSelect / RemoteSelect / CountrySelect */
export function OptionList({
  options,
  value,
  multiple,
  onSelect,
  search,
  onSearchChange,
  loading,
  footer,
  emptyText,
  className,
}: OptionListProps) {
  const { t } = useTranslation()
  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      {onSearchChange && (
        <div className="relative border-b border-border p-2">
          <Search className="pointer-events-none absolute inset-s-5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input
            value={search ?? ''}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t('picker.searchPlaceholder')}
            aria-label={t('common.search')}
            className="h-9 w-full rounded-md border border-input bg-card ps-9 pe-3 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring dark:border-white/14 dark:bg-white/[0.045] md:h-8 md:text-sm"
          />
        </div>
      )}
      <ul role="listbox" aria-multiselectable={multiple} className="max-h-72 overflow-y-auto p-1">
        {options.map((o) => {
          const selected = value.includes(o.value)
          return (
            <li key={o.value} role="option" aria-selected={selected}>
              <button
                type="button"
                disabled={o.disabled}
                onClick={() => onSelect(o.value)}
                className={cn(
                  // 与 SelectItem 同尺寸同视觉：勾选在右、ps-2/pe-8、hover 用 accent
                  'relative flex min-h-9 w-full items-center rounded-sm py-1.5 ps-2 pe-8 text-start text-sm',
                  'hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-hidden',
                  // 选中态常驻底色 + 主色文字：宽弹层里右侧的勾离标签几百像素，只靠一个小勾看不出选了哪几行
                  selected && 'bg-accent text-primary',
                  'disabled:pointer-events-none disabled:opacity-50 md:min-h-0 md:text-sm',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{o.node ?? o.label}</span>
                <span className="absolute inset-e-2 flex size-3.5 items-center justify-center">
                  {selected ? <Check className="size-4" aria-hidden="true" /> : null}
                </span>
              </button>
            </li>
          )
        })}
        {!options.length && (
          <li className="px-2 py-6 text-center text-sm text-muted-foreground">
            {loading ? t('common.loading') : emptyText ?? t('common.empty')}
          </li>
        )}
      </ul>
      {footer}
    </div>
  )
}

export function toArray(v: string | string[] | null | undefined): string[] {
  if (v == null || v === '') return []
  return Array.isArray(v) ? v : [v]
}
