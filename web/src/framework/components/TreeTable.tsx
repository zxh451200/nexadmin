import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight, ChevronUp, IndentDecrease, IndentIncrease, Info, Loader2, MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { DndContext, DragOverlay, type DragEndEvent, type DragStartEvent, type Modifier } from '@dnd-kit/core'
import { SortableContext, type SortingStrategy } from '@dnd-kit/sortable'
import { useCompactLayout } from './table/use-compact-layout'
import { ApiError } from '@/framework/request/http'
import { useOverflowX } from './table/use-overflow-x'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import { Skeleton } from '@/framework/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/framework/ui/table'
import { cn } from '@/lib/utils'
import { EmptyState } from './EmptyState'
import { ListErrorBanner } from './ListErrorBanner'
import { BatchBar } from './table/BatchBar'
import { ExpandAllToggle } from './ExpandAllToggle'
import { ColumnSettings } from './table/ColumnSettings'
import { MobileCardContent } from './table/MobileCard'
import { DragChip, SortableHandle, SortableItem } from './table/SortableItem'
import { alignClass, renderCell, type Column } from './table/types'
import { useColumnSettings } from './table/use-column-settings'
import { pointerFirstCollision, useDragCursor, useEdgeAutoScroll, useSortableSensors } from './table/use-sortable-sensors'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/framework/ui/dropdown-menu'

export interface TreeTableProps<T extends { id: string; children?: T[] }> {
  columns: Column<T>[]
  data: T[]
  rowActions?: (row: T) => ReactNode
  /** 手机端行操作收进同一个更多菜单，避免与排序菜单并排多个入口。 */
  mobileRowMenu?: (row: T) => ReactNode
  /** 手机端改用紧凑树行，桌面端保持表格布局。 */
  mobileDense?: boolean
  /** 同一父级内拖动排序；根级 parentId 为 null */
  onReorder?: (parentId: string | null, orderedIds: string[]) => void | Promise<unknown>
  /** 跨父级移动：拖到目标节点上会成为其最后一个子节点。 */
  /**
   * 跨父级移动；afterId 表示插到该同级之后（空串=插到最前，undefined=追加到末尾）。
   * 落点是插入线，能力上必须能表达「插在第 N 行之后」。
   */
  onMove?: (id: string, parentId: string | null, afterId?: string) => void | Promise<unknown>
  /**
   * 落点前先问一句「这样放允许吗」，返回 i18n key 就拦截并提示。
   * target 是悬停行；拖到顶级（回到根那一组）时传 null。
   * 用于「按钮不能有子菜单」「按钮不能脱离父菜单」这类只有页面知道的规则，省掉一次必然失败的服务端往返。
   */
  blockNest?: (active: T, target: T | null) => string | null
  /** 最大层级（根 = 1）；给了就在拖拽阶段拦截，不让用户拖出必然失败的层级 */
  maxDepth?: number
  defaultExpandAll?: boolean
  /** 筛选时用：不管记忆的展开状态，全部展开以便看到命中项 */
  forceExpandAll?: boolean
  /**
   * 行多选。树形语义：勾一个节点等于勾它整棵子树（与后端级联删除同口径），
   * 父节点在只选中部分后代时显示半选。
   */
  selection?: { selected: string[]; onChange: (selected: string[]) => void }
  /** 选中行后显示的批量操作；函数形式可拿到已选 id */
  batchActions?: ReactNode | ((selected: string[]) => ReactNode)
  loading?: boolean
  total?: number
  hasFilters?: boolean
  filteredEmptyText?: ReactNode
  isError?: boolean
  onRetry?: () => void
  retrying?: boolean
  toolbar?: ReactNode
  columnSettingsKey?: string
  onRowClick?: (row: T) => void
  reorderDisabledReason?: ReactNode
  emptyText?: ReactNode
  className?: string
}

/** 按深度缩进（逻辑类 ps-，静态列出以便 Tailwind 扫描） */
const INDENT = ['ps-0', 'ps-6', 'ps-12', 'ps-18', 'ps-24', 'ps-30', 'ps-36', 'ps-42', 'ps-48']
/** 横向位移超过多少像素视为「改变层级」而不是排序 */
const NEST_OFFSET = 24
/** 一层缩进的宽度（与 INDENT 的步进一致）：往左拖过几档缩进就升几级；落位线每级也缩这么多 */
const INDENT_STEP = 24
/** 横向跟手打五折：位移看得见（这就是「往树内侧拖=降级」的手势反馈），又不至于把行甩出滚动容器 */
const dampX: Modifier = ({ transform }) => ({ ...transform, x: transform.x * 0.5 })

/** 起拖事件里的指针坐标；键盘起拖（空格）没有坐标，返回 null——不能拿 0,0 当指针去算落点 */
function startPoint(ev: Event | undefined): { x: number; y: number } | null {
  if (!ev) return null
  if ('clientX' in ev && typeof (ev as MouseEvent).clientX === 'number') {
    return { x: (ev as MouseEvent).clientX, y: (ev as MouseEvent).clientY }
  }
  if ('touches' in ev) {
    const t = (ev as TouchEvent).touches[0] ?? (ev as TouchEvent).changedTouches[0]
    if (t) return { x: t.clientX, y: t.clientY }
  }
  return null
}

/** 关闭 dnd-kit 的实时行位移：落位由插入线 + 冻结快照表达，避免线与行错位和大树每帧重算 */
const noSortStrategy: SortingStrategy = () => null

/** 书写方向：树区在 LTR 靠左、RTL 靠右，落位线几何与缩进手势都按它镜像 */
const isRtl = () => document.documentElement.dir === 'rtl'

const groupId = (parentId: string | null) => `g:${parentId ?? ''}`

/** 没传 selection 时的稳定空数组：每次新建会让 selectedSet 的 useMemo 失效 */
const NO_SELECTION: string[] = []

function SelectBox({
  checked,
  onChange,
  label,
}: {
  checked: boolean | 'indeterminate'
  onChange: () => void
  label: string
}) {
  return (
    <div className="flex h-9 w-11 shrink-0 items-center justify-center md:h-9 md:w-9" onClick={(e) => e.stopPropagation()}>
      <Checkbox checked={checked} onCheckedChange={onChange} aria-label={label} />
    </div>
  )
}

function collectParents<T extends { id: string; children?: T[] }>(nodes: T[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.children?.length) {
      out.push(n.id)
      collectParents(n.children, out)
    }
  }
  return out
}

function siblingsOf<T extends { id: string; children?: T[] }>(nodes: T[], parentId: string | null): T[] | undefined {
  if (parentId === null) return nodes
  for (const n of nodes) {
    if (n.id === parentId) return n.children
    const found = n.children ? siblingsOf(n.children, parentId) : undefined
    if (found) return found
  }
  return undefined
}

function reorderTree<T extends { id: string; children?: T[] }>(nodes: T[], parentId: string | null, ids: string[]): T[] {
  const sortBy = (list: T[]) => ids.map((id) => list.find((n) => n.id === id)).filter((n): n is T => !!n)
  if (parentId === null) return sortBy(nodes)
  return nodes.map((n) => {
    if (n.id === parentId && n.children) return { ...n, children: sortBy(n.children) }
    return n.children ? { ...n, children: reorderTree(n.children, parentId, ids) } : n
  })
}

export function TreeTable<T extends { id: string; children?: T[] }>({
  columns,
  data,
  rowActions,
  mobileRowMenu,
  mobileDense,
  onReorder,
  onMove,
  blockNest,
  maxDepth,
  defaultExpandAll,
  forceExpandAll,
  selection,
  batchActions,
  loading,
  total,
  hasFilters,
  filteredEmptyText,
  isError,
  onRetry,
  retrying,
  toolbar,
  columnSettingsKey,
  onRowClick,
  reorderDisabledReason,
  emptyText,
  className,
}: TreeTableProps<T>) {
  const { t } = useTranslation()
  const { ref: rootRef, compact: isMobile, phone } = useCompactLayout()
  const dense = isMobile && (mobileDense || !phone)
  const sensors = useSortableSensors()
  const { hidden, toggle, reset, visibleColumns } = useColumnSettings(columns, columnSettingsKey)

  const [override, setOverride] = useState<T[] | null>(null)
  useEffect(() => setOverride(null), [data])
  const tree = override ?? data

  // 展开状态记在 localStorage（按 columnSettingsKey，没有就按页面路径），刷新后保持。
  // defaultExpandAll 的页面不吃记忆：一次随手折叠的记忆会永久压住「默认全部展开」，
  // 之后每次进页都是折叠的（部门树实测如此），这类页面每次进页都按默认全部展开。
  const storageKey = `nex-tree-expanded:${columnSettingsKey ?? window.location.pathname}`
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    if (defaultExpandAll) return new Set()
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) return new Set<string>(JSON.parse(raw) as string[])
    } catch {
      // 存储不可用或数据损坏：按默认处理
    }
    return new Set()
  })
  /** 是否展开（forceExpandAll 时一律展开） */
  const isOpen = (n: T) => !!n.children?.length && (forceExpandAll || expanded.has(n.id))
  const commitExpanded = (next: Set<string>) => {
    // 刚展开的子树做一次入场动画（单行展开与「全部展开」都走这里）
    const opened = [...next].filter((id) => !expanded.has(id))
    if (opened.length) {
      const ids = new Set<string>()
      const walk = (n: T) => {
        for (const child of n.children ?? []) {
          ids.add(child.id)
          walk(child)
        }
      }
      for (const id of opened) {
        const node = findNode(tree, id)
        if (node) walk(node)
      }
      // 不去清这个标记：CSS 动画在行首次带上该类时播一次，
      // 若中途移除类，动画会被截断成「闪一下」（实测只显示 2 帧）。
      if (ids.size) setRevealed((prev) => new Set([...prev, ...ids]))
    }
    setExpanded(next)
    if (!defaultExpandAll) {
      try {
        localStorage.setItem(storageKey, JSON.stringify([...next]))
      } catch {
        // 存储不可用时仅本次生效
      }
    }
  }
  const [dragId, setDragId] = useState<string | null>(null)
  // 排序请求在途锁：一次拖拽/上移还没落库时忽略第二次操作，避免两棵整树并发提交乱序
  const busyRef = useRef(false)
  // 浮层内容：起拖时按 id 从数据里取第一列的单元格，宽度取被拖行的实际宽度
  const [dragChip, setDragChip] = useState<{ label: ReactNode; width: number } | null>(null)
  // 拖动中的「松手会发生什么」预览：右移=降为子级、左移=升一级、虚线框=回顶级；被 blockNest 拦下时给原因
  useDragCursor(!!dragId)
  // 拖到视口边缘时自动滚动（长表必需）
  useEdgeAutoScroll(!!dragId, () => scrollRef.current)
  const initialized = useRef(false) // 默认全部展开只在首批数据到达时套用一次
  useEffect(() => {
    if (!defaultExpandAll || initialized.current || data.length === 0) return
    initialized.current = true
    setExpanded(new Set(collectParents(data)))
  }, [data, defaultExpandAll])

  const allParents = useMemo(() => collectParents(tree), [tree])
  // 展开动画：由 commitExpanded 标记「刚露出来的子树」，CSS 负责那一小段淡入+位移。
  // 收起是瞬间的——表格行没有可过渡的高度容器，硬做会出现行高跳变。
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set())

  const toggleNode = (id: string) => {
    const next = new Set(expanded)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    commitExpanded(next)
  }

  const depthOf = (nodes: T[], id: string | null, level = 0): number | undefined => {
    if (id === null) return level - 1
    for (const node of nodes) {
      if (node.id === id) return level
      const hit = node.children?.length ? depthOf(node.children, id, level + 1) : undefined
      if (hit !== undefined) return hit
    }
    return undefined
  }
  const heightOf = (node: T): number => 1 + Math.max(0, ...(node.children ?? []).map(heightOf))
  const findNode = (nodes: T[], id: string): T | undefined => {
    for (const node of nodes) {
      if (node.id === id) return node
      const hit = node.children?.length ? findNode(node.children, id) : undefined
      if (hit) return hit
    }
    return undefined
  }

  /** id 的父级：根级节点返回 null，找不到返回 undefined */
  const parentOf = (nodes: T[], id: string | null): string | null | undefined => {
    if (id === null) return null
    const walk = (list: T[], parent: string | null): string | null | undefined => {
      for (const node of list) {
        if (node.id === id) return parent
        if (node.children?.length) {
          const hit = walk(node.children, node.id)
          if (hit !== undefined) return hit
        }
      }
      return undefined
    }
    return walk(nodes, null)
  }
  const containsNode = (nodes: T[], ancestor: string, target: string): boolean => {
    for (const node of nodes) {
      if (node.id === ancestor) return !!node.children?.some((child) => child.id === target || containsNode([child], child.id, target))
      if (node.children && containsNode(node.children, ancestor, target)) return true
    }
    return false
  }
  const moveTree = (nodes: T[], id: string, parentId: string | null, afterId?: string): T[] => {
    let moved: T | undefined
    const remove = (list: T[]): T[] => list.flatMap((node) => {
      if (node.id === id) { moved = node; return [] }
      return [node.children ? { ...node, children: remove(node.children) } : node]
    })
    const without = remove(nodes)
    if (!moved) return nodes
    // afterId 未给=追加到末尾；空串=插到最前；否则插到该同级之后
    const insertAt = (list: T[]): T[] => {
      const at = afterId === undefined ? list.length : afterId === '' ? 0 : list.findIndex((n) => n.id === afterId) + 1
      const copy = [...list]
      copy.splice(at < 0 ? list.length : at, 0, moved!)
      return copy
    }
    if (parentId === null) return insertAt(without)
    const descend = (list: T[]): T[] => list.map((node) => {
      if (node.id === parentId) return { ...node, children: insertAt(node.children ?? []) }
      return node.children ? { ...node, children: descend(node.children) } : node
    })
    return descend(without)
  }

  // ---- 拖动落点：插入线 + 缩进（Notion / Airtable / antd Tree 同一套）----
  // 线的纵向位置 = 插到哪一行前后，左缩进 = 落成第几级。不再有投放框，也不整行高亮。
  const [pointer, setPointer] = useState<{ x: number; y: number; startX: number } | null>(null)

  useEffect(() => {
    if (!dragId) return
    // 指针坐标每帧最多同步一次：pointermove 在 120Hz 鼠标上会一帧触发多次 setState，
    // 整棵树的落点计算跟着重算；用 rAF 合帧后手感不变，重渲染减半。
    let raf = 0
    let latest: { x: number; y: number } | null = null
    const flush = () => {
      raf = 0
      if (!latest) return
      const { x, y } = latest
      setPointer((p) => (p ? { ...p, x, y } : p))
    }
    const track = (x: number, y: number) => {
      latest = { x, y }
      if (!raf) raf = requestAnimationFrame(flush)
    }
    const onPointer = (ev: PointerEvent) => track(ev.clientX, ev.clientY)
    const onTouch = (ev: TouchEvent) => {
      const t = ev.touches[0]
      if (t) track(t.clientX, t.clientY)
    }
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('touchmove', onTouch, { passive: true })
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('touchmove', onTouch)
    }
  }, [dragId])

  /** 拖动开始时快照一次行坐标：排序动画会改行位置，实时读 DOM 会「套住自己」来回跳 */
  type RowBox = { top: number; bottom: number; left: number; right: number; nameStart: number; nameEdge: number | null }
  const [rects, setRects] = useState<Map<string, RowBox>>(() => new Map())
  // 起拖后内容层被滚走多少：快照坐标是起拖那一刻的屏幕坐标，落点命中要按这个位移换算回去，
  // 否则长树一旦触发边缘自动滚动，指针还停在原处、行已经跑走，落点就指错行。
  // 直接量内容层的屏幕位置，不去猜「哪个元素在滚」：任何祖先滚动（含嵌套滚动、虚拟滚动）都会让它移动。
  const [scrollShift, setScrollShift] = useState({ x: 0, y: 0 })
  const anchorRect = useRef<{ left: number; top: number } | null>(null)
  const contentEl = () => rootRef.current?.querySelector('table') ?? rootRef.current

  const syncShift = () => {
    const base = anchorRect.current
    const el = contentEl()
    if (!base || !el) return
    const r = el.getBoundingClientRect()
    const x = Math.round(base.left - r.left)
    const y = Math.round(base.top - r.top)
    setScrollShift((prev) => (prev.x === x && prev.y === y ? prev : { x, y }))
  }

  const snapshotRects = () => {
    const next = new Map<string, RowBox>()
    // 树区在 LTR 靠左、RTL 靠右：nameStart 是「这一级的名称从哪条物理边起算」，nameEdge 是落位线的另一头，
    // 两者都按方向取，后面算宽度就不用再分叉。
    const rtl = isRtl()
    // 只扫自己的行：多页签 keep-alive 会把别的页签的 TreeTable 留在 DOM 里（display:none，rect 全 0），
    // document 级扫描会把它们的坐标混进快照——reorder 落位线的 firstAnchor 兜底取的正是 Map 的第一行，
    // 拿到 0 之后蓝线就从屏幕左缘画起，横贯侧栏和内容区。
    const scope = rootRef.current
    if (!scope) return
    for (const el of scope.querySelectorAll<HTMLElement>('[data-sortable-id]')) {
      const id = el.dataset.sortableId
      if (!id) continue
      const r = el.getBoundingClientRect()
      if (!r.width && !r.height) continue // 隐藏行零尺寸：既无法命中也不该当锚点

      // 落位线的尺子是「名称文字的左沿」，第 N 级往里缩 N 档，正好压在第 N 级行名称的起笔处——
      // 「落在第几级」与上方可见的行缩进共用同一把尺，肉眼可对。
      // 取名称文字（箭头之后的 min-w-0 容器，见下面 cells 的 ci===0 分支）而不是 td 左沿：
      // td 左沿还含着 12px 内边距 + 20px 拖动把手 + 箭头，从那儿起画，竖拐角会悬在勾选框与
      // 行内容之间的空白里，跟这一行对不上。没有该锚点（纯卡片布局）才退回 td 左沿。
      // 只有勾选列才是名称列之前的独立 td；把 onReorder 也算进来会取到下一列（负责人/电话），
      // 落位线就画到名称列外面去了。
      const leadingCells = selection ? 1 : 0
      const nameCell = el.querySelectorAll('td')[leadingCells]?.getBoundingClientRect()
      const textEl = el.querySelector<HTMLElement>('[data-name-anchor]')
      const textRect = textEl?.getBoundingClientRect()
      const fallbackStart = rtl ? (nameCell?.right ?? r.right) : (nameCell?.left ?? r.left)
      next.set(id, {
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        nameStart: textRect ? (rtl ? textRect.right : textRect.left) : fallbackStart,
        nameEdge: nameCell ? (rtl ? nameCell.left : nameCell.right) : null,
      })
    }
    setRects(next)
    const r = contentEl()?.getBoundingClientRect()
    anchorRect.current = r ? { left: r.left, top: r.top } : null
    setScrollShift({ x: 0, y: 0 })
  }

  useEffect(() => {
    if (!dragId) return
    let raf = 0
    // scroll 不冒泡，用捕获阶段收所有祖先的滚动（含边缘自动滚动写 scrollTop 触发的那次）
    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(syncShift)
    }
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      cancelAnimationFrame(raf)
    }
    // syncShift 只读 ref 和 setState，闭包过期也无妨
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragId])

  /** 某节点（连着它已展开的后代）最后一行的底边 */
  const subtreeBottom = (id: string) => {
    const node = findNode(tree, id)
    if (!node) return null
    const deepest = (n: T): T => (isOpen(n) && n.children?.length ? deepest(n.children[n.children.length - 1]) : n)
    return rects.get(deepest(node).id)?.bottom ?? null
  }

  /** 某个父级子树最后一行的底边：append 进去时会落在它下面（用快照坐标） */
  const appendAnchor = (parentId: string | null) => {
    const list = parentId === null ? tree : (findNode(tree, parentId)?.children ?? [])
    if (!list.length) return null
    return subtreeBottom(list[list.length - 1].id)
  }

  type DropPlan = {
    y: number
    left: number
    width: number
    mode: 'reorder' | 'move' | 'blocked'
    parentId: string | null
    afterId?: string
    edge?: 'before' | 'after'
    overId: string
    /** 落点所在的层级（0=顶级），用于在指示器上直接标出"会放到第几级" */
    depth: number
    reason?: string
  }

  const drop = useMemo<DropPlan | null>(() => {
    if (!dragId || !pointer || rects.size === 0 || (!onMove && !onReorder)) return null
    const active = dragId
    const activeNode = findNode(tree, active)
    if (!activeNode) return null
    // 快照坐标是起拖那一刻的屏幕坐标：滚了多少就补多少，指针才和行对得上
    const pointY = pointer.y + scrollShift.y

    // 指针落在谁的快照行里（跳过自己；越过首尾时贴到首行/末行）
    let overId: string | null = null
    let box: RowBox | null = null
    for (const [id, r] of rects) {
      if (id === active) continue
      if (pointY >= r.top && pointY <= r.bottom) {
        overId = id
        box = r
        break
      }
    }
    if (!overId) {
      // 落在行与行之间的空隙（表格行有 padding）：取纵向最近的一行，而不是「贴到末行」——
      // 后者会让指针一进空隙目标就跳到表格底部，手感就是「拖不动/乱跳」。
      // 线性找最小距离，不 sort 全表：大树下每帧少一次 O(n log n)。
      let best: [string, RowBox] | null = null
      let bestDist = Infinity
      for (const [id, r] of rects) {
        if (id === active) continue
        const dist = Math.abs(pointY - (r.top + r.bottom) / 2)
        if (dist < bestDist) {
          bestDist = dist
          best = [id, r]
        }
      }
      if (!best) return null
      overId = best[0]
      box = best[1]
    }
    const overNode = findNode(tree, overId)
    if (!overNode || !box || containsNode(tree, active, overId)) return null
    const rtl = isRtl()
    // 手势按书写方向取号：往「树内侧」拖是降级，RTL 下内侧是物理左
    const dx = (pointer.x - pointer.startX) * (rtl ? -1 : 1)
    const activeParent = parentOf(tree, active) ?? null
    const overParent = parentOf(tree, overId) ?? null
    const firstAnchor = rects.values().next().value?.nameStart ?? (rtl ? box.right : box.left)

    const plan = (o: {
      y: number
      depth: number
      mode: DropPlan['mode']
      parentId: string | null
      afterId?: string
      edge?: 'before' | 'after'
      reason?: string
    }): DropPlan => {
      // 落位线从「第 N 级名称的真实起笔处」画起：所有行结构一致（同一套把手 + 箭头 + 文字），
      // 所以只认一个基准——第一行（必是顶级）名称文字的左沿，再往里缩 depth 档即可对上第 N 级。
      // 不能拿「悬停那一行」的文字左沿当基准：那行的文字本身就带着自己的缩进，再加 depth 档会多缩一级。
      const step = Math.max(0, o.depth) * INDENT_STEP
      const start = firstAnchor + (rtl ? -step : step)
      // 线只画到名称列那一头：整行在宽表格里是两三千像素，一条贯穿屏幕的蓝线读起来像进度条，
      // 反而把「落在哪一行、第几级」这两个真正的信息淹了。卡片布局量不到 td（nameEdge 为 null）才退回整行。
      const far = box!.nameEdge ?? (rtl ? box!.left : box!.right)
      // 不再用 120px 兜底硬撑：名称列窄到放不下时（三级只剩 100 出头），硬撑会让线越过 nameEdge
      // 压到右侧列上；宁可短一点，也要让「线尾 = 名称列右沿」这个对应关系成立。
      const width = Math.max(32, Math.abs(far - start) - 8)
      return {
        y: o.y,
        left: rtl ? start - width : start,
        width,
        mode: o.mode,
        parentId: o.parentId,
        afterId: o.afterId,
        edge: o.edge,
        overId: overId!,
        depth: o.depth,
        reason: o.reason,
      }
    }
    const siblingsOf = (pid: string | null): T[] => (pid === null ? tree : (findNode(tree, pid)?.children ?? []))
    /** 插到 overId 前/后：before 要取它的前一个同级，空串表示插到最前 */
    const afterIdAt = (edge: 'before' | 'after', pid: string | null): string => {
      if (edge === 'after') return overId
      const list = siblingsOf(pid)
      const idx = list.findIndex((n) => n.id === overId)
      return idx > 0 ? list[idx - 1].id : ''
    }

    if (dx > NEST_OFFSET && onMove) {
      // 挂到悬停行下面：落在它最后一个子节点之后（没有子节点就插到最前）
      const depth = (depthOf(tree, overId) ?? 0) + 1
      const kids = overNode.children ?? []
      const afterId = kids.length ? kids[kids.length - 1].id : ''
      const y = appendAnchor(overId) ?? box.bottom
      // depth 是 0 基（根=0），maxDepth 是「最多几级」：最深后代的下标不能 >= maxDepth
      if (maxDepth && depth + heightOf(activeNode) - 1 >= maxDepth) {
        return plan({ y, depth, mode: 'blocked', parentId: overId, afterId, reason: 'dataTable.maxDepthReached' })
      }
      const reason = blockNest?.(activeNode, overNode) ?? null
      return plan({ y, depth, mode: reason ? 'blocked' : 'move', parentId: overId, afterId, reason: reason ?? undefined })
    }
    if (dx < -NEST_OFFSET && onMove && activeParent !== null) {
      // 往左拖过几档缩进就升几级：一次拖拽能从第 3 级直接回到第 1 级，
      // 落点插到升上去那一级的祖先之后，位置精确，不是甩到祖父末尾。
      const activeDepth = depthOf(tree, active) ?? 0
      const ancestors: string[] = []
      let cur: string = active
      for (let i = 0; i < activeDepth; i++) {
        const p = parentOf(tree, cur)
        if (p === null || p === undefined) break
        ancestors.push(p)
        cur = p
      }
      if (!ancestors.length) return null
      const levels = Math.min(ancestors.length, 1 + Math.floor((-dx - NEST_OFFSET) / INDENT_STEP))
      const afterId = ancestors[levels - 1] as string
      const parentId = levels < ancestors.length ? (ancestors[levels] ?? null) : null
      const y = subtreeBottom(afterId)
      if (y === null) return null
      const rootReason = parentId === null ? (blockNest?.(activeNode, null) ?? null) : null
      return plan({
        y,
        depth: parentId === null ? 0 : (depthOf(tree, parentId) ?? 0) + 1,
        mode: rootReason ? 'blocked' : 'move',
        parentId,
        afterId,
        reason: rootReason ?? undefined,
      })
    }
    const edge = pointY < box.top + (box.bottom - box.top) / 2 ? 'before' : 'after'
    // 插到某行「之后」时，新节点会排在它整棵子树之后：落位线也得画在子树底部，
    // 否则父级展开时线会落在它的子级中间，看着像插进子级里。
    const afterY = edge === 'after' ? (subtreeBottom(overId) ?? box.bottom) : box.top
    if (overParent === activeParent) {
      return plan({
        y: afterY,
        depth: depthOf(tree, overId) ?? 0,
        mode: 'reorder',
        parentId: overParent,
        edge,
        afterId: afterIdAt(edge, overParent),
      })
    }
    // 跨组但没横向位移：插到悬停行的前/后（同样是位置精确，不是追加到组尾）
    if (!onMove) return null
    const groupReason = overParent === null ? (blockNest?.(activeNode, null) ?? null) : null
    return plan({
      y: afterY,
      depth: depthOf(tree, overId) ?? 0,
      mode: groupReason ? 'blocked' : 'move',
      parentId: overParent,
      afterId: afterIdAt(edge, overParent),
      edge,
      reason: groupReason ?? undefined,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragId, pointer, rects, scrollShift, tree, expanded, onMove, onReorder, blockNest, maxDepth])

  // 落点层级文案：拖拽浮层的徽标 + 落位线的 sr-only 播报共用一份，避免两处各写一遍分叉
  const dropLevelText = !drop
    ? ''
    : drop.depth === 0
      ? t('dataTable.dropTopLevel')
      : t('dataTable.dropLevel', { level: drop.depth + 1 })

  const onDragStart = (e: DragStartEvent) => {
    if (busyRef.current) return
    const id = String(e.active.id)
    setDragId(id)
    // 键盘起拖没有指针坐标：保持 pointer=null，落点改由 onDragEnd 的 e.over 决定，
    // 否则 0,0 会被当成「指针在第一行」，键盘拖拽永远被丢到最前。
    const start = startPoint(e.activatorEvent)
    setPointer(start ? { x: start.x, y: start.y, startX: start.x } : null)
    snapshotRects()
    const node = findNode(tree, id)
    const first = columns[0]
    setDragChip({
      label: node && first ? renderCell(first, node, 0) : null,
      width: Math.round(e.active.rect.current.initial?.width ?? 0),
    })
  }

  // 拖到折叠的父级上悬停 600ms 自动展开（Notion / Ant Tree 同款）：
  // 不展开就只能靠「右拖挂进去」盲放，展开后子级露出来，落点一目了然。
  // 指针一动 drop 就换 overId、计时器重置——悬停不动才触发。
  // 展开会改变行布局，展开后下一帧重拍快照，落点计算才不会错位。
  useEffect(() => {
    if (!dragId || !drop || drop.mode === 'blocked') return
    const node = findNode(tree, drop.overId)
    if (!node?.children?.length || isOpen(node)) return
    const timer = window.setTimeout(() => {
      commitExpanded(new Set(expanded).add(node.id))
      requestAnimationFrame(() => snapshotRects())
    }, 600)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragId, drop, expanded])
  const onDragCancel = () => {
    setDragId(null)
    setDragChip(null)
    setPointer(null)
  }

  const reorderFailed = (err: unknown) => {
    setOverride(null)
    // ApiError 已经由 http 拦截器按服务端原因弹过一条，这里只兜底非 API 异常，避免双 toast
    if (!(err instanceof ApiError)) toast.error(t('dataTable.reorderFailed'))
  }

  const moveTo = async (id: string, parentId: string | null, afterId?: string) => {
    if (!onMove || busyRef.current) return
    busyRef.current = true
    if (parentId !== null) commitExpanded(new Set(expanded).add(parentId))
    setOverride(moveTree(tree, id, parentId, afterId))
    try {
      await onMove(id, parentId, afterId)
    } catch (err) {
      reorderFailed(err)
    } finally {
      busyRef.current = false
    }
  }

  // ---- 键盘重排：拖拽不稳时的确定路径（Notion / Linear 都提供）----
  // 只用 Alt 组合键：不劫持 Tab（那是焦点导航），也不和 dnd-kit 的「空格起拖 + 方向键移动」冲突。
  const nudgeRow = async (id: string, delta: -1 | 1) => {
    if (!onReorder || busyRef.current) return
    const pid = parentOf(tree, id) ?? null
    const list = siblingsOf(tree, pid)
    if (!list) return
    const i = list.findIndex((n) => n.id === id)
    const j = i + delta
    if (i < 0 || j < 0 || j >= list.length) return
    const ids = list.map((n) => n.id)
    const [moved] = ids.splice(i, 1)
    ids.splice(j, 0, moved)
    busyRef.current = true
    setOverride(reorderTree(tree, pid, ids))
    try {
      await onReorder(pid, ids)
    } catch (err) {
      reorderFailed(err)
    } finally {
      busyRef.current = false
    }
  }

  /** 降级：成为上一个同级节点的最后一个子节点（没有上一个同级就什么都不做） */
  const indentRow = async (id: string) => {
    if (!onMove) return
    const node = findNode(tree, id)
    const pid = parentOf(tree, id) ?? null
    const list = siblingsOf(tree, pid)
    if (!node || !list) return
    const i = list.findIndex((n) => n.id === id)
    if (i <= 0) return
    const prev = list[i - 1]
    if (!prev) return
    if (maxDepth && (depthOf(tree, prev.id) ?? 0) + 1 + heightOf(node) - 1 >= maxDepth) {
      toast.error(t('dataTable.maxDepthReached', { count: maxDepth }))
      return
    }
    const reason = blockNest?.(node, prev)
    if (reason) {
      toast.error(t(reason, { count: maxDepth }))
      return
    }
    const kids = prev.children ?? []
    await moveTo(id, prev.id, kids.length ? kids[kids.length - 1].id : '')
  }

  /** 升级：插到原父级之后（位置精确，不是甩到祖父末尾） */
  const outdentRow = async (id: string) => {
    if (!onMove) return
    const pid = parentOf(tree, id) ?? null
    if (pid === null) return
    const grand = parentOf(tree, pid) ?? null
    if (grand === null) {
      const node = findNode(tree, id)
      const reason = node ? (blockNest?.(node, null) ?? null) : null
      if (reason) {
        toast.error(t(reason, { count: maxDepth }))
        return
      }
    }
    await moveTo(id, grand, pid)
  }

  const onRowKeyDown = (e: React.KeyboardEvent, id: string) => {
    if (!e.altKey) return
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      void nudgeRow(id, -1)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      void nudgeRow(id, 1)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      void indentRow(id)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      void outdentRow(id)
    }
  }

  const onDragEnd = async (e: DragEndEvent) => {
    const active = String(e.active.id)
    const activeNode = findNode(tree, active)
    const plan = drop
    setDragId(null)
    setDragChip(null)
    setPointer(null)
    if (!activeNode || busyRef.current) return

    if (plan?.mode === 'blocked') {
      toast.error(t(plan.reason ?? 'dataTable.nestBlocked', { count: maxDepth }))
      return
    }
    if (plan?.mode === 'move') {
      await moveTo(active, plan.parentId, plan.afterId)
      return
    }
    if (!onReorder) return
    // 键盘拖动没有指针：退回按 over 做同组排序
    const overId = plan?.overId ?? (e.over ? String(e.over.id) : null)
    if (!overId) return
    const parentId = parentOf(tree, overId) ?? null
    // 跨父级只能靠 onMove 表达：没有 onMove 时不能把外来的 id 塞进别组的排序请求（服务端必 409）
    if (parentId !== (parentOf(tree, active) ?? null)) return
    const list = siblingsOf(tree, parentId)
    if (!list) return
    const ids = list.map((n) => n.id).filter((id) => id !== active)
    const idx = ids.indexOf(overId)
    if (idx < 0) return
    // 键盘拖拽没有落点线（plan 为空）：按原顺序判断往哪边拖——往下拖插到目标之后，往上拖插到之前
    const fromIdx = list.findIndex((n) => n.id === active)
    const overIdx = list.findIndex((n) => n.id === overId)
    const insertAfter = plan?.edge ? plan.edge === 'after' : fromIdx < overIdx
    ids.splice(insertAfter ? idx + 1 : idx, 0, active)
    busyRef.current = true
    setOverride(reorderTree(tree, parentId, ids))
    try {
      await onReorder(parentId, ids)
    } catch (err) {
      reorderFailed(err)
    } finally {
      busyRef.current = false
    }
  }

  const clickProps = (row: T) =>
    onRowClick
      ? {
          onClick: () => onRowClick(row),
          tabIndex: 0,
          onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
            if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(row)
          },
        }
      : {}

  // 起拖时不收起被拖节点的子树：整表会在抓起的瞬间向上重排，目标位置从指针底下跑掉——
  // 这是树形表拖动「发涩/乱跳」的主因。布局保持稳定，只有被拖行压暗。

  /**
   * 展开箭头；叶子行留同尺寸空位（不画箭头但占位），否则同层「有子级/没子级」的名称左沿会参差，
   * 而且每级 24px 的缩进也就断了——空位是层级的一部分，不能省，只能决定它排在把手前面还是后面。
   */
  const renderToggle = (node: T, big?: boolean) => {
    // md: 必须显式写同值：Button size=icon 自带 md:h-9 md:w-9，twMerge 不会让无前缀的
    // h-6 w-6 覆盖它，否则 md 以上箭头按钮 36px、叶子占位 24px，目录行图标与文字整体右移 12px。
    const size = big ? 'h-9 w-9 md:h-9 md:w-9' : 'h-6 w-6 md:h-6 md:w-6'
    if (!node.children?.length) return <span className={cn('inline-block shrink-0', size)} aria-hidden="true" />
    const open = forceExpandAll || expanded.has(node.id)
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={cn('shrink-0', size)}
        aria-expanded={open}
        aria-label={open ? t('dataTable.collapse') : t('dataTable.expand')}
        onClick={(e) => {
          e.stopPropagation()
          toggleNode(node.id)
        }}
      >
        <ChevronRight
          className={cn(
            'h-4 w-4 transition-transform duration-(--motion-fast) ease-(--ease-standard) motion-reduce:transition-none rtl:rotate-180',
            open ? 'rotate-90 rtl:rotate-90' : 'rotate-0 rtl:rotate-180',
          )}
          aria-hidden="true"
        />
      </Button>
    )
  }

  const colSpan = visibleColumns.length + (selection ? 1 : 0) + (rowActions ? 1 : 0)
  // 只有表格真的横向溢出时才吸附操作列
  const { ref: scrollRef, overflowing } = useOverflowX<HTMLDivElement>()
  const pinActions = overflowing && !!rowActions
  const empty = !loading && tree.length === 0
  const failedEmpty = !!isError && empty
  const staleError = !!isError && !loading && tree.length > 0
  const emptyNode = failedEmpty ? (
    <EmptyState
      title={t('common.loadFailed')}
      action={
        onRetry ? (
          <Button type="button" variant="outline" disabled={retrying} onClick={onRetry}>
            {retrying ? <Loader2 className="me-1 size-4 animate-spin" aria-hidden="true" /> : null}
            {t('common.retry')}
          </Button>
        ) : null
      }
    />
  ) : (
    <EmptyState
      title={hasFilters ? filteredEmptyText ?? t('common.emptyFiltered') : emptyText}
      description={hasFilters ? t('common.emptyFilteredHint') : undefined}
    />
  )

  const wrapGroup = (parentId: string | null, nodes: T[], content: ReactNode) =>
    onReorder ? (
      <SortableContext
        id={groupId(parentId)}
        items={nodes.map((n) => n.id)}
        // 落位靠自己的插入线 + 冻结快照，不让 dnd-kit 实时位移各行：
        // 否则行在指针下换位而线指旧几何，且大树每帧要为所有行重算排序变换。
        strategy={noSortStrategy}
      >
        {content}
      </SortableContext>
    ) : (
      content
    )

  // dnd-kit 自带的播报是硬编码英文；用行号重新播报，避免中文界面里给读屏用户念英文 ID
  const flatIds = useMemo(() => {
    const out: string[] = []
    const walk = (nodes: T[]) => nodes.forEach((n) => { out.push(n.id); if (n.children?.length) walk(n.children) })
    walk(tree)
    return out
  }, [tree])
  const rowno = (id: unknown) => Math.max(1, flatIds.indexOf(String(id)) + 1)

  // ---- 行多选（勾父带子）----
  // 后端删父节点会级联删整棵子树，所以「选中」的口径必须和被删的集合一致：
  // 勾一个节点就是勾它和它的全部后代，父节点只在选中部分后代时显示半选。
  const selected = selection?.selected ?? NO_SELECTION
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const subtreeIds = (node: T): string[] => [node.id, ...(node.children ?? []).flatMap(subtreeIds)]
  const allRowsSelected = flatIds.length > 0 && flatIds.every((id) => selectedSet.has(id))
  const toggleAllRows = () => {
    if (!selection) return
    selection.onChange(allRowsSelected ? [] : [...flatIds])
  }
  const toggleRowSelection = (node: T) => {
    if (!selection) return
    const ids = subtreeIds(node)
    const picked = ids.every((id) => selectedSet.has(id))
    selection.onChange(picked ? selected.filter((x) => !ids.includes(x)) : [...new Set([...selected, ...ids])])
  }
  const rowChecked = (node: T): boolean | 'indeterminate' => {
    if (selectedSet.has(node.id)) return true
    return subtreeIds(node).some((id) => selectedSet.has(id)) ? 'indeterminate' : false
  }
  const headChecked: boolean | 'indeterminate' = allRowsSelected
    ? true
    : selected.length > 0 ? 'indeterminate' : false
  const a11y = useMemo(
    () => ({
      announcements: {
        onDragStart: ({ active }: { active: { id: string | number } }) => t('dataTable.a11y.picked', { row: rowno(active.id) }),
        onDragOver: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
          over ? t('dataTable.a11y.over', { row: rowno(active.id), target: rowno(over.id) }) : t('dataTable.a11y.overEmpty', { row: rowno(active.id) }),
        onDragEnd: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) => {
          if (!over) return t('dataTable.a11y.droppedEmpty', { row: rowno(active.id) })
          // 被规则拦下的这次拖放并没有生效，别对着读屏用户说「已放到第 N 行」
          const a = findNode(tree, String(active.id))
          const tgt = findNode(tree, String(over.id))
          const reason = a && tgt ? blockNest?.(a, tgt) ?? null : null
          return reason ? t(reason) : t('dataTable.a11y.dropped', { row: rowno(active.id), target: rowno(over.id) })
        },
        onDragCancel: ({ active }: { active: { id: string | number } }) => t('dataTable.a11y.cancelled', { row: rowno(active.id) }),
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, flatIds, tree, blockNest],
  )

  const renderRows = (nodes: T[], parentId: string | null, depth: number): ReactNode =>
    wrapGroup(
      parentId,
      nodes,
      nodes.map((node, index) => {
        // 缩进加在标题格上：箭头/名称自然跟随，层级一眼可见；拖动把手并进同一格，不设独立空白列
        const indent = INDENT[Math.min(depth, INDENT.length - 1)]
        const cells = (
          <>
            {selection ? (
              <TableCell className="w-12 py-0">
                <SelectBox checked={rowChecked(node)} onChange={() => toggleRowSelection(node)} label={t('dataTable.selectRow')} />
              </TableCell>
            ) : null}
            {visibleColumns.map((c, ci) => (
              <TableCell key={c.key} className={cn('whitespace-nowrap', alignClass(c.align))}>
                {ci === 0 ? (
                  <div className={cn('flex items-center gap-1', indent)}>
                    {/* 箭头（叶子是等宽空位）在前、拖动把手贴着名称：两者顺序反过来时，
                        叶子行的 24px 空位正落在把手与名称之间，hover 一出把手就露出一大块空白。
                        换个先后，名称坐标一分不差（24+把手20+两个 gap），空位并进左侧缩进里。 */}
                    {renderToggle(node)}
                    {onReorder ? (
                      // 把手静默（见 drag-handle-quiet），hover 浮现；20px 折进首列左内边距的观感里
                      <span className="inline-flex" onKeyDown={(e) => onRowKeyDown(e, node.id)}>
                        <SortableHandle className="drag-handle-quiet h-8 w-5 md:h-8 md:w-5" />
                      </span>
                    ) : null}
                    <div className="min-w-0" data-name-anchor="1">{renderCell(c, node, index)}</div>
                  </div>
                ) : (
                  renderCell(c, node, index)
                )}
              </TableCell>
            ))}
            {rowActions ? (
              <TableCell
                className={cn(
                  'w-px whitespace-nowrap text-end',
                  pinActions &&
                    (selectedSet.has(node.id)
                      ? // 选中行不挂 hover 色：row-selected 不透明，行体与钉住的行尾同色
                        'sticky inset-e-0 z-10 row-selected shadow-[inset_1px_0_0_hsl(var(--border))]'
                      : 'sticky inset-e-0 z-10 bg-card shadow-[inset_1px_0_0_hsl(var(--border))] group-hover:row-hover'),
                )}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="row-actions flex items-center justify-end gap-1 [&_svg]:stroke-[2.1]">{rowActions(node)}</div>
              </TableCell>
            ) : null}
          </>
        )
        return (
          <Fragment key={node.id}>
            {onReorder ? (
              <SortableItem id={node.id} as="tr" className={cn('group', onRowClick && 'cursor-pointer', selectedSet.has(node.id) && 'row-selected', revealed.has(node.id) && 'tree-row-in')} {...clickProps(node)}>
                {cells}
              </SortableItem>
            ) : (
              <TableRow className={cn('group', onRowClick && 'cursor-pointer', selectedSet.has(node.id) && 'row-selected', revealed.has(node.id) && 'tree-row-in')} {...clickProps(node)}>
                {cells}
              </TableRow>
            )}
            {isOpen(node) ? renderRows(node.children ?? [], node.id, depth + 1) : null}
          </Fragment>
        )
      }),
    )

  const desktop = (
    <div className="card-edge overflow-hidden rounded-xl border border-border bg-card">
      {/* 列多时横向滚动，不许把最后一列（操作）裁掉 */}
      <div ref={scrollRef} className="overflow-x-auto">
        <Table>
        <TableHeader>
          <TableRow>
            {selection ? (
              <TableHead className="w-12">
                <SelectBox checked={headChecked} onChange={toggleAllRows} label={t('dataTable.selectAllRows')} />
              </TableHead>
            ) : null}
            {visibleColumns.map((c) => (
              <TableHead
                key={c.key}
                style={c.width !== undefined ? { width: c.width } : undefined}
                className={cn('whitespace-nowrap', alignClass(c.align))}
              >
                {c.title}
              </TableHead>
            ))}
            {rowActions ? (
              // 操作列吸在右侧：宽表格横向滚动时也始终可见
              <TableHead
                className={cn(
                  'w-px whitespace-nowrap text-end',
                  pinActions && 'sticky inset-e-0 z-20 bg-card shadow-[inset_1px_0_0_hsl(var(--border))]',
                )}
              >
                {t('common.actions')}
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading
            ? Array.from({ length: 5 }, (_, i) => (
                <TableRow key={`sk${i}`}>
                  {Array.from({ length: colSpan }, (_, j) => (
                    <TableCell key={j}>
                      <Skeleton className="h-5 w-full" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            : null}
          {empty ? (
            <TableRow>
              <TableCell colSpan={colSpan}>
                {emptyNode}
              </TableCell>
            </TableRow>
          ) : null}
          {!loading ? renderRows(tree, null, 0) : null}
        </TableBody>
      </Table>
      </div>
    </div>
  )

  const renderCards = (nodes: T[], parentId: string | null, depth: number): ReactNode =>
    wrapGroup(
      parentId,
      nodes,
      nodes.map((node, index) => {
        const mobileMenu = mobileRowMenu?.(node)
        // 卡片布局的「更多」菜单：层级操作与上移/下移共用同一套入口（手机没有横向拖拽手势）
        const canIndent =
          !!onMove && index > 0 && !(maxDepth && depth + heightOf(node) >= maxDepth)
        const canOutdent = !!onMove && depth > 0
        const card = (
          <div
            className={cn(
              dense
                ? 'rounded-lg border border-border bg-card px-2 py-1 transition-colors hover:row-hover'
                : 'card-edge rounded-xl border border-border bg-card px-3 py-2.5',
              selectedSet.has(node.id) && 'row-selected',
              revealed.has(node.id) && 'tree-row-in',
            )}
          >
            <MobileCardContent
              dense={dense}
              columns={visibleColumns}
              row={node}
              index={index}
              onClick={onRowClick ? () => onRowClick(node) : undefined}
              leading={
                <>
                  {selection ? (
                    <SelectBox
                      checked={rowChecked(node)}
                      onChange={() => toggleRowSelection(node)}
                      label={t('dataTable.selectRow')}
                    />
                  ) : null}
                  {renderToggle(node, true)}
                  {onReorder ? (
                    <span className="inline-flex" onKeyDown={(e) => onRowKeyDown(e, node.id)}>
                      <SortableHandle />
                    </span>
                  ) : null}
                </>
              }
              actions={
                onReorder || onMove || mobileMenu ? (
                  <>
                    {!mobileMenu && rowActions ? <div className="flex items-center gap-1 [&>button]:size-10">{rowActions(node)}</div> : null}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="ghost" size="icon" className="size-10" aria-label={t('common.more')}>
                          <MoreHorizontal className="size-4" aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-40">
                        {mobileMenu}
                        {(onReorder || onMove) && mobileMenu ? <DropdownMenuSeparator /> : null}
                        {onReorder ? (
                          <DropdownMenuItem
                            disabled={index <= 0}
                            className="min-h-11 md:min-h-9"
                            onSelect={() => void nudgeRow(node.id, -1)}
                          >
                            <ChevronUp aria-hidden="true" />
                            {t('dataTable.moveUp')}
                          </DropdownMenuItem>
                        ) : null}
                        {onReorder ? (
                          <DropdownMenuItem
                            disabled={index >= nodes.length - 1}
                            className="min-h-11 md:min-h-9"
                            onSelect={() => void nudgeRow(node.id, 1)}
                          >
                            <ChevronDown aria-hidden="true" />
                            {t('dataTable.moveDown')}
                          </DropdownMenuItem>
                        ) : null}
                        {onReorder && onMove ? <DropdownMenuSeparator /> : null}
                        {onMove ? (
                          <DropdownMenuItem
                            disabled={!canIndent}
                            className="min-h-11 md:min-h-9"
                            onSelect={() => void indentRow(node.id)}
                          >
                            <IndentIncrease aria-hidden="true" />
                            {t('dataTable.indent')}
                          </DropdownMenuItem>
                        ) : null}
                        {onMove ? (
                          <DropdownMenuItem
                            disabled={!canOutdent}
                            className="min-h-11 md:min-h-9"
                            onSelect={() => void outdentRow(node.id)}
                          >
                            <IndentDecrease aria-hidden="true" />
                            {t('dataTable.outdent')}
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                ) : (
                  rowActions?.(node)
                )
              }
            />
          </div>
        )
        const children = isOpen(node) ? (
          <div className={cn('ms-4 flex flex-col border-s border-border ps-3', dense ? 'mt-1.5 gap-1.5' : 'mt-3 gap-3')}>
            {renderCards(node.children ?? [], node.id, depth + 1)}
          </div>
        ) : null
        // SortableItem 只包卡片本身：如果连子树一起包，父级的命中矩形会覆盖所有后代，
        // 拖拽时指针先命中父级、又被「不能拖进自己子树」挡掉，卡片布局永远没有落点。
        return (
          <div key={node.id}>
            {onReorder ? <SortableItem id={node.id}>{card}</SortableItem> : card}
            {children}
          </div>
        )
      }),
    )

  const mobile = (
    <div className={dense ? 'flex flex-col gap-1.5' : 'flex flex-col gap-3'}>
      {selection && tree.length > 0 && !loading ? (
        <label className="flex min-h-9 items-center gap-1 text-sm text-muted-foreground">
          <SelectBox checked={headChecked} onChange={toggleAllRows} label={t('dataTable.selectAllRows')} />
          {t('common.selectAll')}
        </label>
      ) : null}
      {loading
        ? Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="space-y-2 rounded-lg border border-border bg-card p-3">
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-4 w-full" />
            </div>
          ))
        : null}
      {empty ? (
        <div className="rounded-lg border border-border bg-card">
          {emptyNode}
        </div>
      ) : null}
      {!loading ? renderCards(tree, null, 0) : null}
    </div>
  )

  const list = isMobile ? mobile : desktop

  return (
    <div ref={rootRef} className={cn('flex flex-col gap-3', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{toolbar}</div>
        <div className="flex items-center gap-1.5 md:gap-2">
          {allParents.length > 0 ? (
            <ExpandAllToggle
              ids={allParents}
              expanded={forceExpandAll ? new Set(allParents) : expanded}
              onChange={commitExpanded}
              className="h-10 md:h-9"
            />
          ) : null}
          {columnSettingsKey && !isMobile ? (
            <ColumnSettings columns={columns} hidden={hidden} onToggle={toggle} onReset={reset} />
          ) : null}
        </div>
      </div>

      {reorderDisabledReason && !onReorder && !onMove && !loading && tree.length > 0 ? (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{reorderDisabledReason}</span>
        </div>
      ) : null}

      {staleError && onRetry ? <ListErrorBanner onRetry={onRetry} retrying={retrying} /> : null}

      {(onReorder || onMove) ? (
        <DndContext
          sensors={sensors}
          collisionDetection={pointerFirstCollision}
          modifiers={[dampX]}
          accessibility={a11y}
          // 自动滚动由 useEdgeAutoScroll 接管：dnd-kit 自带的与它叠加会双倍滚动
          autoScroll={false}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragCancel={onDragCancel}
        >
          {list}
          {/* 浮层挂到 body：页面里任何带 transform 的祖先都会让 position:fixed 改按它计算，
              表现就是拖拽时浮层离指针很远（偏一个侧栏/顶栏的距离）。 */}
          {createPortal(
            <DragOverlay dropAnimation={null}>
              {dragChip?.label ? (
                <DragChip
                  width={dragChip.width}
                  hint={
                    drop
                      ? drop.mode === 'blocked' && drop.reason
                        ? { text: t(drop.reason, { count: maxDepth }), danger: true }
                        : { text: dropLevelText }
                      : null
                  }
                >
                  {dragChip.label}
                </DragChip>
              ) : null}
            </DragOverlay>,
            document.body,
          )}
          {dragId && drop
            ? createPortal(
                <div
                  data-drop-line="1"
                  className="pointer-events-none fixed z-60"
                  style={{ left: drop.left - scrollShift.x, top: drop.y - 12 - scrollShift.y, width: drop.width }}
                  role="status"
                  aria-live="polite"
                >
                  {/* 落位线画成 └ 形：横线回答「插到哪一行之后」，起点的竖拐角回答「插到第几级」——
                      每级只差 24px 缩进，光靠横线起点位移，在宽名称列里读不出级差；竖段把层级变成一个
                      能和上方同级行对齐的坐标。竖段 12px 只压在上一行下半截，离行文字还留 3px，不碰字。
                      仍不画端点圆点：圆点会把插入缝读成可拖动的滑轨，而它本身不可交互。
                      层级文案不挂在线尾：线尾外面紧接着链接列，放过去会压住列内容；改由拖拽浮层的徽标承担，
                      这里只留一段 sr-only 文本给读屏，图形本身 decorative。 */}
                  <span className="sr-only">
                    {dropLevelText}
                    {drop.mode === 'blocked' && drop.reason ? `，${t(drop.reason, { count: maxDepth })}` : ''}
                  </span>
                  <svg
                    aria-hidden="true"
                    width={drop.width + 1}
                    height={14}
                    viewBox={`0 0 ${drop.width + 1} 14`}
                    className={cn('block overflow-visible', drop.mode === 'blocked' ? 'text-destructive' : 'text-primary')}
                    style={isRtl() ? { transform: 'scaleX(-1)', transformOrigin: 'center' } : undefined}
                  >
                    <path
                      d={`M 1 1 V 12 H ${drop.width}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>,
                document.body,
              )
            : null}
        </DndContext>
      ) : (
        list
      )}

      {total !== undefined && !failedEmpty ? (
        <div className="num text-end text-sm text-muted-foreground">{t('dataTable.totalCount', { count: total })}</div>
      ) : null}

      {selection && selected.length > 0 ? (
        <BatchBar count={selected.length} onClear={() => selection.onChange([])}>
          {typeof batchActions === 'function' ? batchActions(selected) : batchActions}
        </BatchBar>
      ) : null}
    </div>
  )
}
