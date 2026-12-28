import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/framework/ui/button'
import { cn } from '@/lib/utils'

/** 复制文本到剪贴板的图标按钮（共用；带成功勾号反馈）。
 *  text 是真正写入剪贴板的内容，可与按钮旁展示的截断文本不同（如完整哈希）。 */
export function CopyButton({ text, label, className }: { text: string; label?: string; className?: string }) {
  const { t } = useTranslation()
  const [done, setDone] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setDone(true)
      toast.success(t('common.copied'))
      window.setTimeout(() => setDone(false), 1500)
    } catch {
      toast.error(t('common.copyFailed'))
    }
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn('size-10 md:size-8', className)}
      aria-label={label ?? t('common.copy')}
      onClick={copy}
    >
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
  )
}
