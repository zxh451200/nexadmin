import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FieldHint } from '@/framework/components/FieldHint'
import { cn } from '@/lib/utils'
import { useLocaleForm } from './LocaleFormProvider'

/** 消费方据此把自己的 Input/Textarea 置灰；标签与「共用」标记由 SharedFieldShell 负责。 */
export function useSharedField() {
  const { isSource } = useLocaleForm()
  return { disabled: !isSource }
}

/** 不随语言变化的字段外壳：译文态下置灰标签并打上「共用」标记，免得有人以为要重填。 */
export function SharedFieldShell({
  labelKey,
  required,
  hint,
  badge,
  children,
  className,
}: {
  labelKey: string
  required?: boolean
  hint?: string
  /** 标签旁的状态徽章（如「需重启生效」）：跟着标签走，比塞进提示文案更容易被看见 */
  badge?: ReactNode
  children: ReactNode
  className?: string
}) {
  const { t } = useTranslation()
  const { isSource } = useLocaleForm()
  return (
    // 用 div 而非 label：children 里是 input + 多个 button/a + 说明文字（VideoUrlField、
    // ImagesField 等复合控件），label 内嵌交互元素既是无效 HTML，又会把说明文字上的
    // 鼠标按下转发给内部 input，导致这段提示文字拖选时焦点跳进输入框、复制不到。
    // 各控件都自带 aria-label，不依赖 label 关联，改 div 不影响可访问性。
    <div className={cn('flex flex-col gap-1 text-sm', className)}>
      {/* min-h-7：与 LocalizedField 的标签行等高，两列表单的输入框才能对齐。
          用 div 而非 span：badge 槽常传 Badge（div 根节点），span 里嵌 div 是无效 HTML */}
      <div className={cn('flex min-h-7 items-center gap-1.5', !isSource && 'text-muted-foreground')}>
        <span className="inline-flex items-baseline">
          {t(labelKey)}
          {required ? (
            <span aria-hidden="true" className="ms-0.5 text-destructive">*</span>
          ) : null}
        </span>
        {badge}
        <FieldHint text={hint} />
        {!isSource ? (
          <span className="rounded border px-1 text-[10px] font-semibold">{t('localeForm.sharedTag')}</span>
        ) : null}
      </div>
      {children}
    </div>
  )
}
