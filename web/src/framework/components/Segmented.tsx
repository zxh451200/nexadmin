import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { segmentedListClass, segmentedSlidingItemClass } from '@/framework/ui/tabs'

export interface SegmentedOption {
  value: string
  label: ReactNode
  /** label 只有图标时必须给，读屏靠它 */
  ariaLabel?: string
  /** 图标按钮等需要改尺寸时用，与条目基础样式合并 */
  className?: string
}

export interface SegmentedProps {
  value: string
  onChange: (value: string) => void
  options: SegmentedOption[]
  /** 无可见标题时必须给，读屏靠它 */
  ariaLabel: string
  className?: string
}

/** 胶囊的位置与尺寸都从选中项量出来，不假设所有条目等宽 */
interface PillBox {
  left: number
  top: number
  width: number
  height: number
}

/**
 * 分段控件：两三个互斥选项的行内切换（图表类型、视图切换、日志/统计等）。
 *
 * 外观与 Tabs、顶部标签条同一口径（样式常量在 ui/tabs.tsx），只是语义是紧凑开关、
 * 不承担导航面板职责。别在这里另起一套圆角/底色，否则同一产品会出现两种「选中」。
 *
 * 选中底色是一枚共享胶囊，选项切换时用 transform 滑过去。不给条目加 transition-colors：
 * 那种做法是内容已切、胶囊还在上一格渐变，看起来像切换有延迟（ui/tabs.tsx 有记录）。
 * 胶囊随内容同时移动，才既有动效又不拖拍。
 */
export function Segmented({ value, onChange, options, ariaLabel, className }: SegmentedProps) {
  const trackRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef(new Map<string, HTMLButtonElement>())
  const [pill, setPill] = useState<PillBox | null>(null)

  const measure = useCallback(() => {
    const track = trackRef.current
    const item = itemRefs.current.get(value)
    if (!track || !item) {
      setPill(null)
      return
    }
    const next = { left: item.offsetLeft, top: item.offsetTop, width: item.offsetWidth, height: item.offsetHeight }
    setPill((prev) =>
      prev && prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.height === next.height
        ? prev
        : next,
    )
  }, [value])

  // 在浏览器绘制前先量一次：首帧不会出现「文字已经翻白、胶囊还没到位」。
  useLayoutEffect(() => {
    measure()
  }, [measure, options.length])

  // 字体加载、文案切换、容器变宽变窄都会改变条目宽度；跟住元素本身，不靠 window.resize。
  useEffect(() => {
    const track = trackRef.current
    if (!track || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(track)
    track.querySelectorAll('button').forEach((el) => ro.observe(el))
    return () => ro.disconnect()
  }, [measure, options.length])

  return (
    <div role="group" aria-label={ariaLabel} className={cn(segmentedListClass, className)}>
      {/* 多一层无内边距的 track：胶囊按条目在 track 内的偏移定位，不受外层 padding/border 影响 */}
      <div ref={trackRef} className="relative isolate flex h-full w-max items-center gap-0.5">
        {pill ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0 z-0 rounded-md bg-primary shadow-xs transition-[transform,width] duration-(--motion-fast) ease-(--ease-standard) motion-reduce:transition-none"
            style={{ top: pill.top, width: pill.width, height: pill.height, transform: `translateX(${pill.left}px)` }}
          />
        ) : null}
        {options.map((o) => (
          <button
            key={o.value}
            ref={(el) => {
              if (el) itemRefs.current.set(o.value, el)
              else itemRefs.current.delete(o.value)
            }}
            type="button"
            aria-pressed={value === o.value}
            aria-label={o.ariaLabel}
            data-state={value === o.value ? 'active' : 'inactive'}
            onClick={() => onChange(o.value)}
            // 纯点击激活：键盘聚焦不改变选中，焦点环是键盘用户唯一的落点指示（Radix Tabs
            // 焦点即激活、蓝底即指示，所以 segmentedItemClass 里不带环）。
            className={cn(
              segmentedSlidingItemClass,
              'relative z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              o.className,
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}
