import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/framework/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/framework/ui/dropdown-menu'

export type ExportFormat = 'xlsx' | 'csv'

export interface ExportFormatButtonProps {
  /** 选中格式后回调：由页面带着当前筛选提交异步导出任务 */
  onPick: (format: ExportFormat) => void
  disabled?: boolean
}

/**
 * 异步导出按钮：点开选落盘格式（xlsx 工作簿 / CSV 文本），onPick 拿到 format 后由页面提交。
 * 后端任务按 format 写 pkg/excel 的 xlsx 或带 BOM 的 CSV（公式注入防护两种格式都有）。
 */
export function ExportFormatButton({ onPick, disabled }: ExportFormatButtonProps) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>
          <Download aria-hidden="true" />
          {t('common.export')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onPick('xlsx')}>{t('common.exportXlsx')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onPick('csv')}>{t('common.exportCsv')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
