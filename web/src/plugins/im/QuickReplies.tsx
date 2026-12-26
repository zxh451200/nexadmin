import { useState } from 'react'
import { MessageSquare, Pencil, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/framework/ui/popover'
import { Textarea } from '@/framework/ui/textarea'
import { useDeleteQuickReply, useQuickReplies, useSaveQuickReply, type ImQuickReply } from './api'

export function QuickReplyPicker({ onPick }: { onPick: (content: string) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const replies = useQuickReplies(open)
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon" aria-label={t('plugin_im.quickReply.title')}>
            <MessageSquare aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-1">
          <div className="max-h-64 overflow-y-auto">
            {(replies.data ?? []).map((q) => (
              <button
                key={q.id}
                type="button"
                className="block w-full rounded-sm px-2 py-1.5 text-start text-sm hover:bg-accent"
                onClick={() => {
                  onPick(q.content)
                  setOpen(false)
                }}
              >
                <div className="font-medium text-foreground">{q.title}</div>
                <div className="truncate text-xs text-muted-foreground">{q.content}</div>
              </button>
            ))}
            {!replies.isLoading && (replies.data ?? []).length === 0 ? (
              <div className="px-2 py-3 text-center text-xs text-muted-foreground">{t('plugin_im.quickReply.empty')}</div>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>
      <Can perm="im:edit">
        <QuickReplyManager />
      </Can>
    </>
  )
}

function QuickReplyManager() {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const [open, setOpen] = useState(false)
  const replies = useQuickReplies(open)
  const save = useSaveQuickReply()
  const del = useDeleteQuickReply()
  const [editing, setEditing] = useState<string | undefined>()
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')

  const reset = () => {
    setEditing(undefined)
    setTitle('')
    setContent('')
  }
  const submit = async () => {
    if (!title.trim() || !content.trim()) return
    try {
      await save.mutateAsync({ id: editing, title: title.trim(), content: content.trim() })
      reset()
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }
  const onDelete = async (q: ImQuickReply) => {
    if (!(await confirm({ destructive: true, description: t('plugin_im.quickReply.deleteConfirm', { name: q.title }) }))) return
    try {
      await del.mutateAsync(q.id)
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => setOpen(true)}
        aria-label={t('plugin_im.quickReply.manage')}
        title={t('plugin_im.quickReply.manage')}
      >
        <Pencil aria-hidden="true" />
      </Button>
      <ResponsiveDialog side="right" open={open} onOpenChange={setOpen} title={t('plugin_im.quickReply.manage')} size="md">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 rounded-md border p-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {t('plugin_im.quickReply.name')}
                <RequiredMark />
              </span>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('plugin_im.quickReply.name')}
                aria-label={t('plugin_im.quickReply.name')}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {t('plugin_im.quickReply.content')}
                <RequiredMark />
              </span>
              <Textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={t('plugin_im.quickReply.content')}
                aria-label={t('plugin_im.quickReply.content')}
                rows={3}
              />
            </label>
            <div className="flex justify-end gap-2">
              {editing ? (
                <Button variant="ghost" size="sm" onClick={reset}>
                  {t('common.cancel')}
                </Button>
              ) : null}
              <Button size="sm" onClick={() => void submit()} disabled={save.isPending || !title.trim() || !content.trim()}>
                {save.isPending ? t('common.loading') : editing ? t('common.save') : t('common.add')}
              </Button>
            </div>
          </div>
          <div className="max-h-64 overflow-y-auto">
            {(replies.data ?? []).map((q: ImQuickReply) => (
              <div key={q.id} className="flex items-start gap-2 border-b px-1 py-2 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-foreground">{q.title}</div>
                  <div className="line-clamp-2 text-xs text-muted-foreground">{q.content}</div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('common.edit')}
                  onClick={() => {
                    setEditing(q.id)
                    setTitle(q.title)
                    setContent(q.content)
                  }}
                >
                  <Pencil aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('common.delete')}
                  onClick={() => {
                    void onDelete(q)
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            ))}
            {!replies.isLoading && (replies.data ?? []).length === 0 ? (
              <div className="py-6 text-center text-sm text-muted-foreground">{t('plugin_im.quickReply.empty')}</div>
            ) : null}
          </div>
        </div>
      </ResponsiveDialog>
    </>
  )
}
