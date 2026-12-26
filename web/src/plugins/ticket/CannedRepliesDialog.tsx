import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Textarea } from '@/framework/ui/textarea'
import { useCannedReplies, useCreateCanned, useDeleteCanned, useUpdateCanned, type CannedReply } from './api'
import { Field } from './TicketFormFields'

export function CannedRepliesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  // 这几张表没有 tenant_id，后端写入口只认平台调用方；写按钮置灰并给一行说明，读与队列操作照常。
  const { isPlatform } = usePermission()

  const [cannedForm, setCannedForm] = useState<{ id?: string; title: string; content: string }>({ title: '', content: '' })


  const canned = useCannedReplies()
  const createCanned = useCreateCanned()
  const updateCanned = useUpdateCanned()
  const deleteCanned = useDeleteCanned()

  const editCanned = (row: CannedReply) => {
    setCannedForm({ id: row.id, title: row.title, content: row.content })
  }

  const saveCanned = async () => {
    if (!cannedForm.title.trim() || !cannedForm.content.trim()) return
    try {
      if (cannedForm.id) {
        await updateCanned.mutateAsync({ id: cannedForm.id, title: cannedForm.title.trim(), content: cannedForm.content.trim() })
      } else {
        await createCanned.mutateAsync({ title: cannedForm.title.trim(), content: cannedForm.content.trim() })
      }
      setCannedForm({ title: '', content: '' })
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const removeCanned = async (row: CannedReply) => {
    if (!(await confirm({ description: t('plugin_ticket.canned.deleteConfirm', { title: row.title }) }))) return
    try {
      await deleteCanned.mutateAsync(row.id)
      if (cannedForm.id === row.id) setCannedForm({ title: '', content: '' })
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  return (
    // 快捷回复管理
    <ResponsiveDialog side="right"
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_ticket.canned.manage')}
      size="lg"
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="space-y-4">
        <PlatformNotice />
        <div className="space-y-2">
          {canned.data?.length ? (
            canned.data.map((row) => (
              <div key={row.id} className="flex items-start gap-2 rounded-md border p-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{row.title}</p>
                  <p className="line-clamp-2 text-xs text-muted-foreground">{row.content}</p>
                </div>
                <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => editCanned(row)}>
                  {t('common.edit')}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('common.delete')}
                  className="text-destructive"
                  disabled={!isPlatform}
                  onClick={() => void removeCanned(row)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">{t('plugin_ticket.canned.empty')}</p>
          )}
        </div>
        <div className="space-y-2 rounded-md bg-muted/50 p-3">
          <Field label={t('plugin_ticket.canned.title')} required>
            <Input
              value={cannedForm.title}
              placeholder={t('plugin_ticket.canned.titlePlaceholder')}
              onChange={(e) => setCannedForm((f) => ({ ...f, title: e.target.value }))}
              maxLength={100}
            />
          </Field>
          <Field label={t('plugin_ticket.canned.content')} required>
            <Textarea
              rows={3}
              value={cannedForm.content}
              placeholder={t('plugin_ticket.canned.contentPlaceholder')}
              onChange={(e) => setCannedForm((f) => ({ ...f, content: e.target.value }))}
              maxLength={2000}
            />
          </Field>
          <div className="flex justify-end gap-2">
            {cannedForm.id ? (
              <Button variant="ghost" onClick={() => setCannedForm({ title: '', content: '' })}>
                {t('plugin_ticket.canned.cancelEdit')}
              </Button>
            ) : null}
            <Button
              disabled={!isPlatform || !cannedForm.title.trim() || !cannedForm.content.trim() || createCanned.isPending || updateCanned.isPending}
              onClick={() => void saveCanned()}
            >
              {cannedForm.id ? t('plugin_ticket.canned.save') : t('plugin_ticket.canned.add')}
            </Button>
          </div>
        </div>
      </div>
    </ResponsiveDialog>
  )
}
