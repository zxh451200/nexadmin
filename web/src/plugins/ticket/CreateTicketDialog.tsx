import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInvalidateMenuBadges } from '@/framework/layout/menuBadge'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Textarea } from '@/framework/ui/textarea'
import { useCreateTicket, useTicketFields, type TicketPriority } from './api'
import { PRIORITIES, emptyCreateForm } from './shared'
import { FieldInputs, Field } from './TicketFormFields'

export function CreateTicketDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 建单成功后页面要做的事：切到新工单 */
  onCreated: (ticketNo: string) => void
}) {
  const { t } = useTranslation()
  const invalidateBadges = useInvalidateMenuBadges()

  const [createForm, setCreateForm] = useState(emptyCreateForm)
  const [createCustom, setCreateCustom] = useState<Record<string, unknown>>({})

  // 打开弹窗时清空表单
  useEffect(() => {
    if (!open) return
    setCreateForm(emptyCreateForm)
    setCreateCustom({})
  }, [open])

  const createTicket = useCreateTicket()
  const fields = useTicketFields()

  const submitCreate = async () => {
    if (!createForm.title.trim() || !createForm.content.trim()) {
      toast.error(t('plugin_ticket.create.required'))
      return
    }
    // 空着的字段不提交：后端把「没填」和「填了空串」当成两件事（必填项会因此报错）。
    const customValues = Object.fromEntries(
      Object.entries(createCustom).filter(([, v]) => v !== '' && v !== undefined && v !== null),
    )
    try {
      const created = await createTicket.mutateAsync({
        title: createForm.title.trim(),
        content: createForm.content.trim(),
        priority: createForm.priority,
        reporterName: createForm.reporterName.trim() || undefined,
        reporterId: createForm.reporterId.trim() || undefined,
        reporterEmail: createForm.reporterEmail.trim() || undefined,
        bizType: createForm.bizType.trim() || undefined,
        bizNo: createForm.bizNo.trim() || undefined,
        customValues: Object.keys(customValues).length ? customValues : undefined,
      })
      toast.success(t('common.operateSuccess'))
      invalidateBadges()
      onOpenChange(false)
      onCreated(created.ticketNo)
    } catch (e) {
      // 必填缺失、类型不符都由后端按请求语言给句子，前端不重造措辞。
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const enabledFields = (fields.data ?? []).filter((f) => f.enabled)

  return (
    // 代客建单
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_ticket.create.title')}
      description={t('plugin_ticket.create.description')}
      size="md"
      side="right"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={createTicket.isPending} onClick={() => void submitCreate()}>
            {t('plugin_ticket.create.submit')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('plugin_ticket.create.titleField')} required>
          <Input
            value={createForm.title}
            onChange={(e) => setCreateForm((f) => ({ ...f, title: e.target.value }))}
            maxLength={200}
          />
        </Field>
        <Field label={t('plugin_ticket.create.contentField')} required>
          <Textarea
            rows={4}
            value={createForm.content}
            onChange={(e) => setCreateForm((f) => ({ ...f, content: e.target.value }))}
            maxLength={2000}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3">
          <Field label={t('plugin_ticket.fields.priority')}>
            <SimpleSelect
              value={createForm.priority}
              onChange={(v) => setCreateForm((f) => ({ ...f, priority: v as TicketPriority }))}
              options={PRIORITIES.map((p) => ({ value: p, label: t(`plugin_ticket.priority.${p}`) }))}
              aria-label={t('plugin_ticket.fields.priority')}
            />
          </Field>
          <Field label={t('plugin_ticket.create.reporterName')}>
            <Input
              value={createForm.reporterName}
              placeholder={t('plugin_ticket.create.reporterNamePlaceholder')}
              onChange={(e) => setCreateForm((f) => ({ ...f, reporterName: e.target.value }))}
              maxLength={64}
            />
          </Field>
          <Field label={t('plugin_ticket.create.reporterId')}>
            <Input
              value={createForm.reporterId}
              placeholder={t('plugin_ticket.create.reporterIdPlaceholder')}
              onChange={(e) => setCreateForm((f) => ({ ...f, reporterId: e.target.value }))}
              maxLength={64}
            />
          </Field>
          <Field label={t('plugin_ticket.create.reporterEmail')}>
            <Input
              type="email"
              value={createForm.reporterEmail}
              placeholder="name@example.com"
              onChange={(e) => setCreateForm((f) => ({ ...f, reporterEmail: e.target.value }))}
              maxLength={128}
            />
          </Field>
          <Field label={t('plugin_ticket.create.bizType')}>
            <Input
              value={createForm.bizType}
              onChange={(e) => setCreateForm((f) => ({ ...f, bizType: e.target.value }))}
              maxLength={32}
            />
          </Field>
          <Field label={t('plugin_ticket.create.bizNo')}>
            <Input
              value={createForm.bizNo}
              onChange={(e) => setCreateForm((f) => ({ ...f, bizNo: e.target.value }))}
              maxLength={64}
            />
          </Field>
        </div>
        {/* 自定义字段：管理员定义的附加信息，建单时一并填；必填与类型由后端把关。 */}
        {enabledFields.length > 0 ? (
          <div className="grid grid-cols-1 gap-3">
            <FieldInputs
              defs={enabledFields}
              values={createCustom}
              onChange={(code, v) => setCreateCustom((c) => ({ ...c, [code]: v }))}
            />
          </div>
        ) : null}
      </div>
    </ResponsiveDialog>
  )
}
