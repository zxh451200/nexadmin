import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { useSetCustomValues, useTicketFields, type Ticket } from './api'
import { FieldInputs } from './TicketFormFields'

export function CustomValuesDialog({ ticket, onClose }: { ticket: Ticket | null; onClose: () => void }) {
  const { t } = useTranslation()

  const [valuesDraft, setValuesDraft] = useState<Record<string, unknown>>({})

  // 打开弹窗时装载这张工单当前的附加字段
  useEffect(() => {
    if (!ticket) return
    setValuesDraft({ ...(ticket.customValues ?? {}) })
  }, [ticket])

  const fields = useTicketFields()
  const setValuesMut = useSetCustomValues()

  const enabledFields = (fields.data ?? []).filter((f) => f.enabled)

  const submitValues = async () => {
    if (!ticket) return
    // 清空的项发 null：后端的合并语义里 null 才是「删掉这个字段」。
    const patch = Object.fromEntries(
      Object.entries(valuesDraft).map(([code, v]) => [code, v === '' || v === undefined ? null : v]),
    )
    try {
      await setValuesMut.mutateAsync({ ticketNo: ticket.ticketNo, values: patch })
      onClose()
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  return (
    // 改附加字段：清空某项再保存就是删掉它（后端的合并语义里 null 才是删除）。
    <ResponsiveDialog side="right"
      open={!!ticket}
      onOpenChange={(o) => {
        if (!o) onClose()
      }}
      title={t('plugin_ticket.fields.editValues')}
      description={t('plugin_ticket.fields.editValuesFor', { no: ticket?.ticketNo ?? '' })}
      footer={
        <>
          <Button variant="outline" onClick={() => onClose()}>
            {t('common.cancel')}
          </Button>
          <Button disabled={setValuesMut.isPending} onClick={() => void submitValues()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3">
        <FieldInputs
          defs={enabledFields}
          values={valuesDraft}
          onChange={(code, v) => setValuesDraft((d) => ({ ...d, [code]: v }))}
        />
      </div>
    </ResponsiveDialog>
  )
}
