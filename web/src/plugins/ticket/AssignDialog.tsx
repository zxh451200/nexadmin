import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useInvalidateMenuBadges } from '@/framework/layout/menuBadge'
import { RemoteSelect } from '@/framework/components/RemoteSelect'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { useAssignTicket, type Ticket } from './api'

export function AssignDialog({ ticket, onClose }: { ticket: Ticket | null; onClose: () => void }) {
  const { t } = useTranslation()
  const invalidateBadges = useInvalidateMenuBadges()

  const [assignUserId, setAssignUserId] = useState('')

  // 打开弹窗时从空选起
  useEffect(() => {
    if (!ticket) return
    setAssignUserId('')
  }, [ticket])

  const assign = useAssignTicket()

  const submitAssign = async () => {
    if (!ticket || !assignUserId) return
    try {
      // assigneeId 保持字符串：雪花 ID 过 Number() 会丢精度（改派给错误的人）
      await assign.mutateAsync({ ticketNo: ticket.ticketNo, assigneeId: assignUserId, assigneeName: '' })
      toast.success(t('common.operateSuccess'))
      invalidateBadges()
      onClose()
      setAssignUserId('')
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  return (
    // 转派：候选人来自用户列表接口（需要 user:list），负责人姓名由后端补全
    <ResponsiveDialog
      open={Boolean(ticket)}
      onOpenChange={(open) => {
        if (!open) {
          onClose()
          setAssignUserId('')
        }
      }}
      title={t('plugin_ticket.transfer.title')}
      description={t('plugin_ticket.transfer.description')}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onClose()}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!assignUserId || assign.isPending} onClick={() => void submitAssign()}>
            {t('plugin_ticket.transfer.confirm')}
          </Button>
        </>
      }
    >
      <RemoteSelect
        url="/users"
        labelKey="nickname"
        value={assignUserId}
        onChange={(v) => setAssignUserId(Array.isArray(v) ? (v[0] ?? '') : v)}
        placeholder={t('plugin_ticket.transfer.placeholder')}
        initialOptions={
          ticket && ticket.assigneeName
            ? [{ value: ticket.assigneeId, label: ticket.assigneeName }]
            : undefined
        }
      />
    </ResponsiveDialog>
  )
}
