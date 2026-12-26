import { Fragment, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/framework/ui/button'

export function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation()
  const [done, setDone] = useState(false)
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-10 md:size-8"
      aria-label={label}
      title={label}
      onClick={() => {
        void (async () => {
          try {
            await navigator.clipboard.writeText(text)
            setDone(true)
            toast.success(t('plugin_saml.btn.copied'))
            window.setTimeout(() => setDone(false), 1500)
          } catch {
            toast.error(t('plugin_saml.btn.copyFailed'))
          }
        })()
      }}
    >
      {done ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
  )
}

function breakable(value: string) {
  const parts = value.split(/([/?&=_.-])/)
  return parts.map((part, index) => (
    <Fragment key={index}>
      {part}
      {index < parts.length - 1 ? <wbr /> : null}
    </Fragment>
  ))
}

export function ValueRow({ label, value, children }: { label: string; value?: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:gap-1.5">
      <span className="shrink-0 text-muted-foreground">{label}:</span>
      <div className="flex w-full min-w-0 items-start gap-1 sm:w-auto sm:flex-1">
        <code className="min-w-0 flex-1 [overflow-wrap:anywhere] rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{value ? breakable(value) : '—'}</code>
        <div className="flex shrink-0 items-center gap-1">{children}</div>
      </div>
    </div>
  )
}
