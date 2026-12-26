import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'

/**
 * 标签多选：候选来自已有的 GET /tags（点选），allowCreate 时还能手输。
 * SimpleSelect 是单选控件，标签是数组，所以这里用点选标签行；上限与工单标签同一口径。
 */
export function TagMultiSelect({
  value,
  onChange,
  options,
  allowCreate,
  hint,
}: {
  value: string[]
  onChange: (tags: string[]) => void
  options: string[]
  allowCreate?: boolean
  hint?: string
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const toggle = (tag: string) => onChange(value.includes(tag) ? value.filter((x) => x !== tag) : [...value, tag])
  const addTyped = () => {
    const tag = text.trim()
    if (!tag) return
    if (!value.includes(tag)) onChange([...value, tag])
    setText('')
  }
  return (
    <div className="space-y-1.5">
      {value.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {value.map((tag) => (
            <Badge key={tag} variant="secondary" className="gap-1">
              #{tag}
              <button
                type="button"
                onClick={() => onChange(value.filter((x) => x !== tag))}
                aria-label={t('plugin_ticket.rules.removeTag', { tag })}
                className="text-muted-foreground hover:text-foreground"
              >
                ×
              </button>
            </Badge>
          ))}
        </div>
      ) : null}
      {options.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {options.map((tag) => (
            <Button
              key={tag}
              type="button"
              size="sm"
              variant={value.includes(tag) ? 'default' : 'outline'}
              className="h-6 px-2 text-xs"
              onClick={() => toggle(tag)}
            >
              #{tag}
            </Button>
          ))}
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">{t('plugin_ticket.rules.noTagOptions')}</p>
      )}
      {allowCreate ? (
        <div className="flex items-center gap-1.5">
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addTyped()
              }
            }}
            placeholder={t('plugin_ticket.rules.tagPlaceholder')}
            aria-label={t('plugin_ticket.rules.addTags')}
            maxLength={20}
            className="h-8"
          />
          <Button type="button" variant="outline" size="sm" className="h-8 shrink-0" disabled={!text.trim()} onClick={addTyped}>
            {t('plugin_ticket.rules.addTag')}
          </Button>
        </div>
      ) : null}
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  )
}
