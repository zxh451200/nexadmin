import { useEffect, useState, type ComponentProps } from 'react'
import { Icon as LucideIcon, type LucideProps } from 'lucide-react'
import dynamicIconImports from 'lucide-react/dynamicIconImports'

type IconNodeData = ComponentProps<typeof LucideIcon>['iconNode']
type IconModule = { __iconNode?: IconNodeData }

const importers = dynamicIconImports as unknown as Record<string, () => Promise<IconModule>>
const cache = new Map<string, IconNodeData>()
const pending = new Map<string, Promise<IconNodeData | undefined>>()

// PascalCase（Building2 / Fingerprint）与 kebab-case（building-2）统一转 lucide 图标键。
function toKebab(name: string) {
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([a-zA-Z])([0-9]+)/g, '$1-$2')
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((s) => s.toLowerCase())
    .join('-')
}

function loadIcon(key: string): Promise<IconNodeData | undefined> {
  if (cache.has(key)) return Promise.resolve(cache.get(key))
  const existing = pending.get(key)
  if (existing) return existing
  const importer = importers[key]
  if (!importer) return Promise.resolve(undefined)
  const p = importer()
    .then((mod) => {
      const node = mod.__iconNode
      if (node) cache.set(key, node)
      pending.delete(key)
      return node
    })
    .catch(() => {
      pending.delete(key)
      return undefined
    })
  pending.set(key, p)
  return p
}

/**
 * 按 lucide 图标名渲染（支持 PascalCase、kebab-case 与别名），找不到时渲染圆点。
 * 通过 dynamicIconImports 逐图标按需 import()，不再把 1500+ 图标全量打进首屏 vendor。
 */
export function DynamicIcon({ name, ...props }: { name?: string } & LucideProps) {
  const key = name ? toKebab(name) : ''
  const [iconNode, setIconNode] = useState<IconNodeData | undefined>(() => (key ? cache.get(key) : undefined))

  useEffect(() => {
    let active = true
    const hit = key ? cache.get(key) : undefined
    if (hit) {
      setIconNode(hit)
      return
    }
    setIconNode(undefined)
    if (!key) return
    void loadIcon(key).then((node) => {
      if (active) setIconNode(node)
    })
    return () => { active = false }
  }, [key])

  if (!iconNode) return <span className="inline-block size-1.5 rounded-full bg-current" aria-hidden="true" />
  return <LucideIcon iconNode={iconNode} aria-hidden="true" {...props} />
}
