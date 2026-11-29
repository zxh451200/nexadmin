import { isValidElement, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { renderCell, type Column } from './types'

interface Props<T> {
  columns: Column<T>[]
  row: T
  index: number
  /** 卡片左侧：多选框 / 拖动手柄 / 展开按钮 */
  leading?: ReactNode
  actions?: ReactNode
  /** 点击卡片主体区域 */
  onClick?: () => void
  /** 桌面窄栏用的紧凑行：标题/副标题 + 右侧操作，一行搞定，不显示其余字段 */
  dense?: boolean
}

/** 默认只显示前几个字段，其余点「更多」展开，避免一张卡片拉得很长 */
const COLLAPSED_FIELDS = 4

// 空值的口径：renderCell 的占位「-」与各页面自己回退的 '-' / '—' / 空串都算空。
// 空字段整行不渲染（label 连同 value 一起收掉），卡片不再被一排「-」撑高。
function isEmptyCell(node: ReactNode): boolean {
  if (node === null || node === undefined || node === false || node === true) return node === null || node === undefined || node === false
  if (typeof node === 'string') return ['-', '--', '—', '——'].includes(node.trim()) || node.trim() === ''
  if (isValidElement(node)) {
    const child = (node.props as { children?: unknown })?.children
    if (typeof child === 'string') return ['-', '--', '—', '——'].includes(child.trim()) || child.trim() === ''
  }
  return false
}

/**
 * 手机卡片主体：title 加粗做标题，sub 做副标题，normal 字段排成两列（小标签在上、值在下），
 * hidden 不显示；字段多时折叠；操作按钮收在底部一行。
 */
export function MobileCardContent<T>({ columns, row, index, leading, actions, onClick, dense }: Props<T>) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)

  const visible = columns.filter((c) => c.mobile !== 'hidden')
  const titleCol = visible.find((c) => c.mobile === 'title') ?? visible.find((c) => c.mobile !== 'sub')
  const subCols = visible.filter((c) => c.mobile === 'sub' && c !== titleCol)
  const normalCols = visible.filter((c) => c !== titleCol && c.mobile !== 'sub')
  const foldable = normalCols.length > COLLAPSED_FIELDS
  const shownCols = foldable && !expanded ? normalCols.slice(0, COLLAPSED_FIELDS) : normalCols

  if (dense) {
    return (
      <div className="flex items-center gap-1">
        {leading ? <div className="flex shrink-0 items-center">{leading}</div> : null}
        <div
          className={cn('min-w-0 flex-1 py-0.5', onClick && 'cursor-pointer')}
          onClick={onClick}
          role={onClick ? 'button' : undefined}
          tabIndex={onClick ? 0 : undefined}
          onKeyDown={
            onClick
              ? (e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) onClick()
                }
              : undefined
          }
        >
          {titleCol ? <div className="truncate text-sm font-medium leading-snug text-foreground">{renderCell(titleCol, row, index)}</div> : null}
          {subCols.map((c) => (
            <div key={c.key} className="truncate text-xs text-muted-foreground">
              {renderCell(c, row, index)}
            </div>
          ))}
        </div>
        {actions ? <div className="flex shrink-0 items-center">{actions}</div> : null}
      </div>
    )
  }

  return (
    <>
      <div className="flex items-start gap-1">
        {leading ? <div className="-ms-1 flex shrink-0 items-center">{leading}</div> : null}
        <div
          className={cn('min-w-0 flex-1', leading ? 'py-1' : 'py-0.5', onClick && 'cursor-pointer')}
          onClick={onClick}
          role={onClick ? 'button' : undefined}
          tabIndex={onClick ? 0 : undefined}
          onKeyDown={
            onClick
              ? (e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) onClick()
                }
              : undefined
          }
        >
          {titleCol ? (
            <div className="wrap-break-word text-[15px] font-semibold leading-snug text-foreground">{renderCell(titleCol, row, index)}</div>
          ) : null}
          {subCols.map((c) => (
            <div key={c.key} className="mt-0.5 wrap-break-word text-xs text-muted-foreground">
              {renderCell(c, row, index)}
            </div>
          ))}
          {shownCols.length > 0 ? (
            <dl className="mt-1.5 grid grid-cols-1 gap-x-4 gap-y-1 min-[480px]:grid-cols-2">
              {shownCols.map((c) => {
                const cell = renderCell(c, row, index)
                if (isEmptyCell(cell)) return null
                return (
                  <div key={c.key} className="flex min-w-0 items-baseline gap-1.5">
                    <dt className="shrink-0 text-xs text-muted-foreground">{c.title}</dt>
                    <dd className="min-w-0 wrap-break-word text-sm text-foreground">{cell}</dd>
                  </div>
                )
              })}
            </dl>
          ) : null}
        </div>
      </div>

      {foldable || actions ? (
        <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
          {foldable ? (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex h-9 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {expanded ? t('dataTable.collapse') : t('common.more')}
              <ChevronDown className={cn('size-3.5 transition-transform motion-reduce:transition-none', expanded && 'rotate-180')} aria-hidden="true" />
            </button>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap items-center justify-end gap-0.5 [&_svg]:stroke-[2.1]">{actions}</div>
        </div>
      ) : null}
    </>
  )
}
