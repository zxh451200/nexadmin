import * as React from 'react'
import { cn } from '@/lib/utils'

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<'input'>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      className={cn(
        // 填充取 bg-card 而不是 bg-background：控件坐在卡片/弹窗上，用画布色会变成
        // 「比容器更暗的洞」（tangerine 画布 94%、卡片 100%，输入框一眼是灰雾块）。
        'flex h-9 w-full rounded-md border border-input bg-card dark:border-white/14 dark:bg-white/[0.045] px-3 py-1 text-base shadow-xs transition-[color,box-shadow,border-color] duration-(--motion-fast) ease-(--ease-standard) file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 md:h-8 md:text-sm',
        className,
      )}
      {...props}
    />
  ),
)
Input.displayName = 'Input'

export { Input }
