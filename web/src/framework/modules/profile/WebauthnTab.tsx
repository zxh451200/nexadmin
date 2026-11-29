import { useState } from 'react'
import { Fingerprint, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { passkeySupported } from '@/framework/auth/webauthn'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { useDeletePasskey, useRegisterPasskey, useWebAuthnCredentials } from './api'

/** 通行密钥（passkey / WebAuthn）：绑定后登录页可用生物识别或安全密钥直接登录，免输密码。 */
export function WebauthnTab() {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const q = useWebAuthnCredentials()
  const register = useRegisterPasskey()
  const remove = useDeletePasskey()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const rows = q.data ?? []

  const submit = async () => {
    try {
      await register.mutateAsync(name.trim())
      toast.success(t('profile.webauthn.registered'))
      setOpen(false)
      setName('')
    } catch (e) {
      // 用户取消 / 设备不支持 / 校验失败：请求层已静音，这里给一条可读的失败提示
      toast.error(e instanceof Error && e.message !== 'passkey aborted' ? e.message : t('profile.webauthn.failed'))
    }
  }

  const removeOne = async (id: string, credName: string) => {
    if (!(await confirm({ destructive: true, description: t('profile.webauthn.confirmDelete', { name: credName }) }))) return
    try {
      await remove.mutateAsync(id)
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">{t('profile.webauthn.description')}</p>
        <Button
          type="button"
          disabled={!passkeySupported() || register.isPending}
          onClick={() => {
            setName('')
            setOpen(true)
          }}
        >
          <Plus aria-hidden="true" />
          {t('profile.webauthn.register')}
        </Button>
      </div>
      {!passkeySupported() && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('profile.webauthn.unsupported')}
        </p>
      )}
      {q.isLoading ? null : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border py-8 text-muted-foreground">
          <Fingerprint className="size-8" aria-hidden="true" />
          <p className="text-sm">{t('profile.webauthn.empty')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {rows.map((r) => (
            <li key={r.id} className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2.5 md:px-4">
              <Fingerprint className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.name}</span>
              <span className="text-xs text-muted-foreground">
                {r.lastUsedAt
                  ? t('profile.webauthn.lastUsed', { time: new Date(r.lastUsedAt).toLocaleString() })
                  : t('profile.webauthn.neverUsed')}
              </span>
              <span className="text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleDateString()}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-9 text-destructive md:size-8"
                aria-label={t('profile.webauthn.delete')}
                disabled={remove.isPending}
                onClick={() => void removeOne(r.id, r.name)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ResponsiveDialog
        open={open}
        onOpenChange={setOpen}
        title={t('profile.webauthn.register')}
        description={t('profile.webauthn.dialogHint')}
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button onClick={() => void submit()} disabled={register.isPending || !name.trim()}>
              {register.isPending ? t('profile.webauthn.registering') : t('common.save')}
            </Button>
          </>
        }
      >
        <label className="flex flex-col gap-1 text-sm">
          <span>
            {t('profile.webauthn.name')}
            <RequiredMark />
          </span>
          <Input
            autoFocus
            value={name}
            maxLength={60}
            aria-label={t('profile.webauthn.name')}
            placeholder={t('profile.webauthn.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      </ResponsiveDialog>
    </div>
  )
}
