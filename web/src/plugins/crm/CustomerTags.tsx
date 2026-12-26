import { useState } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { useSetCustomerTags, type CrmCustomer } from './api'

/** TagEditor 是标签输入的最小形态：回车/逗号添加、点 X 移除、来自全站使用中标签的建议。 */
function TagEditor({ tags, onChange, suggestions }: { tags: string[]; onChange: (tags: string[]) => void; suggestions: string[] }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')
  const add = () => {
    const tag = draft.trim()
    if (!tag || tags.includes(tag)) {
      setDraft('')
      return
    }
    onChange([...tags, tag])
    setDraft('')
  }
  const rest = suggestions.filter((s) => !tags.includes(s)).slice(0, 8)
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Input
          value={draft}
          maxLength={20}
          placeholder={t('plugin_crm.tags.inputPlaceholder')}
          aria-label={t('plugin_crm.fields.tags')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add()
            }
          }}
          onBlur={add}
        />
        <Button type="button" variant="outline" size="sm" onClick={add}>
          {t('common.add')}
        </Button>
      </div>
      {tags.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <Badge key={tag} variant="secondary" className="gap-1 px-2 py-0.5 text-xs">
              {tag}
              <button
                type="button"
                aria-label={`${t('common.remove')} ${tag}`}
                onClick={() => onChange(tags.filter((x) => x !== tag))}
                className="text-muted-foreground hover:text-foreground"
              >
                <X aria-hidden="true" className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      ) : null}
      {rest.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <span>{t('plugin_crm.tags.suggestions')}</span>
          {rest.map((s) => (
            <button
              key={s}
              type="button"
              className="rounded-full border border-border px-2 py-0.5 text-xs hover:bg-muted"
              onClick={() => onChange([...tags, s])}
            >
              + {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** 单客户打标：整份替换该客户的标签（与后端 PUT /customers/:id/tags 同语义）。 */export function CustomerTagDialog({
  open,
  onOpenChange,
  customer,
  suggestions,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  customer: CrmCustomer | null
  suggestions: string[]
}) {
  const { t } = useTranslation()
  const save = useSetCustomerTags()
  // 弹窗在调用处以 key={customer.id} 挂载：每个客户各挂一次，初值天然是它的当前标签，
  // 关闭即丢草稿，不需要额外的 hydration 状态。
  const [tags, setTags] = useState<string[]>(customer?.tags ?? [])
  if (!open || !customer) return null
  return (
    <ResponsiveDialog side="right" open={open} onOpenChange={onOpenChange} size="sm" title={t('plugin_crm.tags.title', { name: customer.name })}>
      <div className="space-y-3 p-4">
        <TagEditor tags={tags} onChange={setTags} suggestions={suggestions} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={save.isPending}
            onClick={() => {
              void save
                .mutateAsync({ id: customer.id, tags })
                .then(() => {
                  toast.success(t('common.operateSuccess'))
                  onOpenChange(false)
                })
                .catch(() => undefined)
            }}
          >
            {t('common.save')}
          </Button>
        </div>
      </div>
    </ResponsiveDialog>
  )
}

/** 批量追加标签：给勾选的客户每人补上这些词（已有该词的自动跳过）。 */
export function BatchTagDialog({
  open,
  onOpenChange,
  count,
  suggestions,
  onSave,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  count: number
  suggestions: string[]
  onSave: (tags: string[]) => void
}) {
  const { t } = useTranslation()
  const [tags, setTags] = useState<string[]>([])
  if (!open) return null
  return (
    <ResponsiveDialog side="right" open={open} onOpenChange={onOpenChange} size="sm" title={t('plugin_crm.tags.batchTitle', { count })}>
      <div className="space-y-3 p-4">
        <TagEditor tags={tags} onChange={setTags} suggestions={suggestions} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={tags.length === 0}
            onClick={() => {
              onSave(tags)
              setTags([])
              onOpenChange(false)
            }}
          >
            {t('common.save')}
          </Button>
        </div>
      </div>
    </ResponsiveDialog>
  )
}
