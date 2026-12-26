import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Button } from '@/framework/ui/button'
import { useAssignGroup, useGroups, type Ticket } from './api'
import { groupLabel } from './shared'

export function MoveGroupDialog({ ticket, onClose }: { ticket: Ticket | null; onClose: () => void }) {
  const { t } = useTranslation()

  const [moveGroupId, setMoveGroupId] = useState('0')

  // 打开弹窗时选中这张工单现在所在的组
  useEffect(() => {
    if (!ticket) return
    setMoveGroupId(ticket.groupId && ticket.groupId !== '0' ? ticket.groupId : '0')
  }, [ticket])

  const groups = useGroups()
  const assignGroupMut = useAssignGroup()

  const submitMove = async () => {
    if (!ticket) return
    // 没换组就直接关窗：所在组已停用时下拉会保留该组，避免提交后被后端拒绝
    if (moveGroupId === (ticket.groupId && ticket.groupId !== '0' ? ticket.groupId : '0')) {
      onClose()
      return
    }
    try {
      await assignGroupMut.mutateAsync({ ticketNo: ticket.ticketNo, groupId: moveGroupId })
      toast.success(t('common.operateSuccess'))
      onClose()
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  return (
    // 转组：工单移到另一个队列
    <ResponsiveDialog
      open={Boolean(ticket)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('plugin_ticket.groups.move')}
      description={t('plugin_ticket.groups.moveDesc')}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onClose()}>
            {t('common.cancel')}
          </Button>
          <Button disabled={assignGroupMut.isPending} onClick={() => void submitMove()}>
            {t('plugin_ticket.groups.move')}
          </Button>
        </>
      }
    >
      <SimpleSelect
        aria-label={t('plugin_ticket.groups.label')}
        value={moveGroupId}
        onChange={setMoveGroupId}
        options={[
          { value: '0', label: t('plugin_ticket.groups.none') },
          ...(groups.data ?? [])
            .filter((g) => g.enabled || g.id === ticket?.groupId)
            .map((g) => ({ value: g.id, label: groupLabel(g, t) })),
        ]}
      />
    </ResponsiveDialog>
  )
}
