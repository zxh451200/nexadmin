import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { isOAuthRedirectRejected, oauthRedirectUri } from '@/framework/auth/oauth'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Label } from '@/framework/ui/label'
import { fmtDateTime } from '../oper-log/format'
import { useBindEmail, useBindPhone, useBindProvider, useBindings, useSendEmailCode, useSendSmsCode, useUnbind, useUnbindEmail } from './api'

function EmailDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [left, setLeft] = useState(0)
  const send = useSendEmailCode()
  const bind = useBindEmail()

  useEffect(() => {
    if (open) {
      setEmail('')
      setCode('')
      setLeft(0)
    }
  }, [open])

  useEffect(() => {
    if (left <= 0) return
    const timer = setTimeout(() => setLeft((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [left])

  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email.trim())
  const codeOk = /^\d{6}$/.test(code)

  const onSend = async () => {
    if (!emailOk) return toast.error(t('profile.bindings.emailInvalid'))
    try {
      await send.mutateAsync(email.trim())
      setLeft(60)
      toast.success(t('profile.bindings.emailSent'))
    } catch {
      // 失败原因（占用 / 冷却 / 邮件未配置）由 http 拦截器统一弹出
    }
  }

  const onSubmit = async () => {
    if (!emailOk) return toast.error(t('profile.bindings.emailInvalid'))
    if (!codeOk) return toast.error(t('profile.bindings.codeInvalid'))
    try {
      await bind.mutateAsync({ email: email.trim(), code })
      toast.success(t('profile.bindings.bindDone'))
      onOpenChange(false)
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('profile.bindings.emailDialog')}
      size="sm"
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={bind.isPending} onClick={onSubmit}>
            {t('common.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="bind-email">
            {t('profile.bindings.emailInput')}
            <RequiredMark />
          </Label>
          <Input
            id="bind-email"
            type="email"
            inputMode="email"
            maxLength={100}
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="bind-email-code">
            {t('profile.bindings.codeInput')}
            <RequiredMark />
          </Label>
          <div className="flex gap-2">
            <Input
              id="bind-email-code"
              className="min-w-0 flex-1"
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
            <Button type="button" variant="outline" className="shrink-0" disabled={left > 0 || send.isPending} onClick={onSend}>
              {left > 0 ? t('profile.bindings.resend', { count: left }) : t('profile.bindings.sendEmailCode')}
            </Button>
          </div>
        </div>
      </div>
    </ResponsiveDialog>
  )
}

function PhoneDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { t } = useTranslation()
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [left, setLeft] = useState(0)
  const send = useSendSmsCode()
  const bind = useBindPhone()

  useEffect(() => {
    if (open) {
      setPhone('')
      setCode('')
      setLeft(0)
    }
  }, [open])

  useEffect(() => {
    if (left <= 0) return
    const timer = setTimeout(() => setLeft((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [left])

  const phoneOk = /^1\d{10}$/.test(phone)
  const codeOk = /^\d{6}$/.test(code)

  const onSend = async () => {
    if (!phoneOk) return toast.error(t('profile.bindings.phoneInvalid'))
    try {
      await send.mutateAsync(phone)
      setLeft(60)
      toast.success(t('profile.bindings.codeSent'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const onSubmit = async () => {
    if (!phoneOk) return toast.error(t('profile.bindings.phoneInvalid'))
    if (!codeOk) return toast.error(t('profile.bindings.codeInvalid'))
    try {
      await bind.mutateAsync({ phone, code })
      toast.success(t('profile.bindings.bindDone'))
      onOpenChange(false)
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('profile.bindings.phoneDialog')}
      size="sm"
      footer={
        <>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={bind.isPending} onClick={onSubmit}>
            {t('common.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="bind-phone">
            {t('profile.bindings.phoneInput')}
            <RequiredMark />
          </Label>
          <Input
            id="bind-phone"
            type="tel"
            inputMode="numeric"
            maxLength={11}
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="bind-code">
            {t('profile.bindings.codeInput')}
            <RequiredMark />
          </Label>
          <div className="flex gap-2">
            <Input
              id="bind-code"
              className="min-w-0 flex-1"
              inputMode="numeric"
              maxLength={6}
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
            <Button type="button" variant="outline" className="shrink-0 md:h-8" disabled={left > 0 || send.isPending} onClick={onSend}>
              {left > 0 ? t('profile.bindings.resend', { count: left }) : t('profile.bindings.sendCode')}
            </Button>
          </div>
        </div>
      </div>
    </ResponsiveDialog>
  )
}

export function BindingsTab() {
  const { t, i18n } = useTranslation()
  const confirm = useConfirm()
  const { data } = useBindings()
  const bindProvider = useBindProvider()
  const unbind = useUnbind()
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)
  const unbindEmail = useUnbindEmail()

  const onUnbindEmail = async () => {
    if (!(await confirm({ destructive: true, description: t('profile.bindings.confirmUnbindEmail') }))) return
    try {
      await unbindEmail.mutateAsync()
      toast.success(t('profile.bindings.unbindDone'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const onUnbind = async (key: string, name: string) => {
    if (!(await confirm({ destructive: true, description: t('profile.bindings.confirmUnbind', { name }) }))) return
    try {
      await unbind.mutateAsync(key)
      toast.success(t('profile.bindings.unbindDone'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  // 跳转到第三方授权页；回来后由 /login/oauth/:provider 页完成绑定并回到本页
  // startOAuthBind 是 silent 请求：失败时这里这条 toast 是唯一反馈，不能删
  const onBind = async (key: string, name: string) => {
    try {
      await bindProvider.mutateAsync(key)
    } catch (e) {
      toast.error(
        isOAuthRedirectRejected(e)
          ? t('login.oauthRedirectNotAllowed', { url: oauthRedirectUri(key), name })
          : e instanceof Error
            ? e.message
            : t('common.operateFailed'),
      )
    }
  }

  // 行样式对齐列表页的表格行：同一张卡里一行一条、内容左动作右、行间一条分隔线，
  // 不再每条绑定各自套一张小卡——卡套卡在 Tab 内容卡里看着像套了两层
  const row = 'flex flex-col gap-3 py-2.5 sm:flex-row sm:items-center sm:justify-between'

  return (
    // 账号绑定自带一张卡（外层 TabsContent 对它的 tab 是平铺的）：卡片随内容限宽，
    // 不在宽屏下右侧留一大块空卡底；卡内一行一条
    <div className="max-w-2xl rounded-lg border border-border bg-card p-4 md:p-6">
      <div className="flex flex-col gap-6">
      <section className="flex flex-col">
        <h3 className="pb-1 text-sm font-medium text-foreground">{t('profile.bindings.phoneTitle')}</h3>
        <div className="divide-y divide-border/60 border-t border-border/60">
          <div className={row}>
            {/* 行结构与第三方账号一致：名称 + 绑定徽章 + 副文本在左，动作在右 */}
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-foreground">{t('profile.bindings.phoneTitle')}</span>
                <Badge variant={data?.phone ? 'success' : 'secondary'}>
                  {data?.phone ? t('profile.bindings.bound') : t('profile.bindings.notBound')}
                </Badge>
              </div>
              {data?.phone ? (
                <span className="num truncate text-xs text-muted-foreground">{t('profile.bindings.phoneBound', { phone: data.phone })}</span>
              ) : (
                <span className="text-xs text-muted-foreground">{t('profile.bindings.phoneHint')}</span>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {data?.phone ? (
                <>
                  <Button type="button" variant="outline" onClick={() => setPhoneOpen(true)}>
                    {t('profile.bindings.change')}
                  </Button>
                  <Button type="button" variant="ghost" className="text-destructive" onClick={() => onUnbind('phone', t('profile.bindings.phoneTitle'))}>
                    {t('profile.bindings.unbind')}
                  </Button>
                </>
              ) : (
                <Button type="button" onClick={() => setPhoneOpen(true)}>
                  {t('profile.bindings.bind')}
                </Button>
              )}
            </div>
          </div>
        </div>
      </section>
      <section className="flex flex-col">
        <h3 className="pb-1 text-sm font-medium text-foreground">{t('profile.bindings.emailTitle')}</h3>
        <div className="divide-y divide-border/60 border-t border-border/60">
          <div className={row}>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-foreground">{t('profile.bindings.emailTitle')}</span>
                <Badge variant={data?.email ? 'success' : 'secondary'}>
                  {data?.email ? t('profile.bindings.bound') : t('profile.bindings.notBound')}
                </Badge>
              </div>
              {data?.email ? (
                <span className="num truncate text-xs text-muted-foreground">{data.email}</span>
              ) : (
                <span className="text-xs text-muted-foreground">{t('profile.bindings.emailHint')}</span>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {data?.email ? (
                <>
                  <Button type="button" variant="outline" onClick={() => setEmailOpen(true)}>
                    {t('profile.bindings.change')}
                  </Button>
                  <Button type="button" variant="ghost" className="text-destructive" onClick={() => void onUnbindEmail()}>
                    {t('profile.bindings.unbind')}
                  </Button>
                </>
              ) : (
                <Button type="button" onClick={() => setEmailOpen(true)}>
                  {t('profile.bindings.bind')}
                </Button>
              )}
            </div>
          </div>
        </div>
      </section>
      <section className="flex flex-col">
        <h3 className="pb-1 text-sm font-medium text-foreground">{t('profile.bindings.thirdParty')}</h3>
        <div className="divide-y divide-border/60 border-t border-border/60">
          {(data?.providers ?? []).map((p) => (
            <div key={p.key} className={row}>
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-foreground">{p.name}</span>
                  <Badge variant={p.bound ? 'success' : 'secondary'}>
                    {p.bound ? t('profile.bindings.bound') : t('profile.bindings.notBound')}
                  </Badge>
                </div>
                {p.bound ? (
                  <span className="truncate text-xs text-muted-foreground">
                    {t('profile.bindings.boundAs', { name: p.externalName ?? '-', time: fmtDateTime(p.boundAt, i18n.language) })}
                  </span>
                ) : null}
              </div>
              {p.bound ? (
                <Button type="button" variant="outline" className="shrink-0" onClick={() => onUnbind(p.key, p.name)}>
                  {t('profile.bindings.unbind')}
                </Button>
              ) : (
                <Button type="button" className="shrink-0" disabled={bindProvider.isPending} onClick={() => void onBind(p.key, p.name)}>
                  {t('profile.bindings.bind')}
                </Button>
              )}
            </div>
          ))}
        </div>
      </section>
      <PhoneDialog open={phoneOpen} onOpenChange={setPhoneOpen} />
      <EmailDialog open={emailOpen} onOpenChange={setEmailOpen} />
      </div>
    </div>
  )
}
