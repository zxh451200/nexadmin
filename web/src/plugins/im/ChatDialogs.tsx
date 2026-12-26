import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { cn } from '@/lib/utils'
import { useAgents, type ImAgent, type ImConversation } from './api'
import { uaSummary } from './format'

/** 访客来源：IP / 来源页 / 设备浏览器（服务端在访客打开会话时记录，仅坐席可见）。 */
export function SourceDialog({
  open,
  onOpenChange,
  conv,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  conv: ImConversation
}) {
  const { t } = useTranslation()
  const rows: { label: string; value: ReactNode }[] = [
    {
      label: t('plugin_im.source.ref'),
      value: conv.visitorRef ? (
        <a
          href={conv.visitorRef}
          target="_blank"
          rel="noreferrer noopener"
          className="break-all text-primary hover:underline"
        >
          {conv.visitorRef}
        </a>
      ) : (
        <span className="text-muted-foreground">{t('plugin_im.source.refEmpty')}</span>
      ),
    },
    {
      label: t('plugin_im.source.ip'),
      value: conv.visitorIp || <span className="text-muted-foreground">{t('plugin_im.source.ipEmpty')}</span>,
    },
    {
      label: t('plugin_im.source.ua'),
      value: conv.visitorUa ? uaSummary(conv.visitorUa) : <span className="text-muted-foreground">{t('plugin_im.source.uaEmpty')}</span>,
    },
  ]
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_im.source.title')}
      description={t('plugin_im.source.hint')}
      size="sm"
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('common.close')}
        </Button>
      }
    >
      <dl className="space-y-3 text-sm">
        {rows.map((row) => (
          <div key={row.label}>
            <dt className="text-xs text-muted-foreground">{row.label}</dt>
            <dd className="mt-0.5 break-all">{row.value}</dd>
          </div>
        ))}
        {conv.visitorUa ? (
          <div>
            <dt className="text-xs text-muted-foreground">{t('plugin_im.source.uaRaw')}</dt>
            <dd className="mt-0.5 break-all font-mono text-[11px] leading-relaxed text-muted-foreground">{conv.visitorUa}</dd>
          </div>
        ) : null}
      </dl>
    </ResponsiveDialog>
  )
}

/** 合并会话：填写目标会话号，把当前会话的消息并进去，当前会话随之结束。 */
export function MergeDialog({
  open,
  onOpenChange,
  conv,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  conv: ImConversation
  onConfirm: (conv: ImConversation, target: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const [target, setTarget] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setTarget('')
  }, [open])
  const submit = async () => {
    const to = target.trim()
    if (!to) return
    setBusy(true)
    const ok = await onConfirm(conv, to)
    setBusy(false)
    if (ok) onOpenChange(false)
  }
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_im.merge.title')}
      description={t('plugin_im.merge.hint', { no: conv.convNo })}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={busy || !target.trim()}>
            {t('common.confirm')}
          </Button>
        </>
      }
    >
      <label className="flex flex-col gap-1 text-sm">
        <span>
          {t('plugin_im.merge.target')}
          <RequiredMark />
        </span>
        <Input
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          placeholder="IM..."
          aria-label={t('plugin_im.merge.target')}
          className="font-mono"
          autoFocus
        />
      </label>
      <p className="mt-2 text-xs text-muted-foreground">{t('plugin_im.merge.warning')}</p>
    </ResponsiveDialog>
  )
}

export function TransferDialog({
  open,
  onOpenChange,
  conv,
  onPick,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  conv: ImConversation
  onPick: (agent: ImAgent) => void
}) {
  const { t } = useTranslation()
  const agents = useAgents(open)
  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_im.transferTitle')}
      description={t('plugin_im.transferHint')}
      size="sm"
    >
      <div className="max-h-72 overflow-y-auto">
        {(agents.data ?? []).map((agent) => (
          <button
            key={agent.id}
            type="button"
            disabled={agent.id === conv.assigneeId}
            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-start text-sm transition-colors hover:bg-accent disabled:opacity-50"
            onClick={() => onPick(agent)}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={cn('size-2 shrink-0 rounded-full', agent.online ? 'bg-success' : 'bg-muted-foreground/40')}
                aria-hidden="true"
              />
              <span className="truncate">{agent.nickname || agent.username}</span>
              <span className="sr-only">{agent.online ? t('plugin_im.online') : t('plugin_im.offline')}</span>
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{agent.username}</span>
          </button>
        ))}
        {agents.isLoading ? <div className="py-4 text-center text-sm text-muted-foreground">{t('plugin_im.loading')}</div> : null}
        {!agents.isLoading && (agents.data ?? []).length === 0 ? (
          <div className="py-6 text-center text-sm text-muted-foreground">{t('plugin_im.transferEmpty')}</div>
        ) : null}
      </div>
    </ResponsiveDialog>
  )
}
