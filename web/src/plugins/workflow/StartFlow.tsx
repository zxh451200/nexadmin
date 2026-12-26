import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useStartInstance } from './api'
import { StartDialog } from './StartDialog'

// ---- 发起 ----

export function StartFlow({
  open,
  onClose,
  defs,
  defsLoading,
}: {
  open: boolean
  onClose: () => void
  defs: { id: string; name: string; key: string; status: string }[]
  defsLoading: boolean
}) {
  const { t } = useTranslation()
  const start = useStartInstance()

  return (
    <StartDialog
      open={open}
      defs={defs}
      loading={defsLoading}
      onClose={onClose}
      onSubmit={async (v) => {
        try {
          const inst = await start.mutateAsync({
            defId: v.defId, title: v.title, bizType: v.bizType, businessKey: v.businessKey, vars: v.vars ?? {},
          })
          toast.success(t('plugin_workflow.startSuccess', { title: inst.title || v.title }))
          onClose()
        } catch {
          // 失败原因由 http 拦截器统一弹出
        }
      }}
    />
  )
}
