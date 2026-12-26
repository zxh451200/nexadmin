import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { useSetTicketTags, useTicketTags, type Ticket } from './api'
import { Field } from './TicketFormFields'

export function TagDialog({ ticket, onClose }: { ticket: Ticket | null; onClose: () => void }) {
  const { t } = useTranslation()

  const [tagDraft, setTagDraft] = useState('')

  // 打开弹窗时装载这张工单现有的标签
  useEffect(() => {
    if (!ticket) return
    setTagDraft((ticket.tags ?? []).join(', '))
  }, [ticket])

  const allTags = useTicketTags()
  const setTagsMut = useSetTicketTags()

  const toggleTagSuggestion = (tag: string) => {
    const current = tagDraft.split(/[,，]/).map((x) => x.trim()).filter(Boolean)
    setTagDraft(
      current.includes(tag) ? current.filter((x) => x !== tag).join(', ') : [...current, tag].join(', '),
    )
  }

  const submitTags = async () => {
    if (!ticket) return
    const tags = [...new Set(tagDraft.split(/[,，]/).map((x) => x.trim()).filter(Boolean))]
    if (tags.length > 10 || tags.some((x) => [...x].length > 20)) {
      toast.error(t('plugin_ticket.tags.invalid'))
      return
    }
    try {
      await setTagsMut.mutateAsync({ ticketNo: ticket.ticketNo, tags })
      toast.success(t('common.operateSuccess'))
      onClose()
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  return (
    // 标签：逗号分隔，支持点选已有标签
    <ResponsiveDialog side="right"
      open={Boolean(ticket)}
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
      title={t('plugin_ticket.tags.edit')}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onClose()}>
            {t('common.cancel')}
          </Button>
          <Button disabled={setTagsMut.isPending} onClick={() => void submitTags()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('plugin_ticket.tags.title')}>
          <Input
            value={tagDraft}
            placeholder={t('plugin_ticket.tags.placeholder')}
            onChange={(e) => setTagDraft(e.target.value)}
            maxLength={220}
          />
        </Field>
        {allTags.data?.length ? (
          <div>
            <p className="mb-1 text-xs text-muted-foreground">{t('plugin_ticket.tags.suggestions')}</p>
            <div className="flex flex-wrap gap-1.5">
              {allTags.data.map((tag) => {
                const active = tagDraft.split(/[,，]/).map((x) => x.trim()).includes(tag)
                return (
                  <Button
                    key={tag}
                    type="button"
                    size="sm"
                    variant={active ? 'default' : 'outline'}
                    onClick={() => toggleTagSuggestion(tag)}
                  >
                    {tag}
                  </Button>
                )
              })}
            </div>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">{t('plugin_ticket.tags.invalid')}</p>
      </div>
    </ResponsiveDialog>
  )
}
