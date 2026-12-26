import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { usePermission } from '@/framework/auth/usePermission'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Switch } from '@/framework/ui/switch'
import { useSaveTicketSettings, useTicketSettings } from './api'

/**
 * 通知设置：客户邮件开关（坐席公开回复 / 解决 / 关闭时通知报告人）与客服门户地址。
 * 门户地址是邮件里「查看工单」链接的前缀；合法性（http/https、拒绝内网地址）由后端把关。
 */
export function TicketSettingsDialog({ onOpenChange }: { onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const { isPlatform } = usePermission()
  const { data, isLoading } = useTicketSettings()
  const save = useSaveTicketSettings()
  const [emailNotify, setEmailNotify] = useState(false)
  const [portal, setPortal] = useState('')
  const [hydrated, setHydrated] = useState(false)

  // 设置查到货再回填一次：弹窗开着时后台轮询回来的新值不覆盖正在编辑的表单。
  useEffect(() => {
    if (data && !hydrated) {
      setEmailNotify(data.emailNotifyEnabled)
      setPortal(data.portalUrl ?? '')
      setHydrated(true)
    }
  }, [data, hydrated])

  const submit = async () => {
    try {
      await save.mutateAsync({ emailNotifyEnabled: emailNotify, portalUrl: portal.trim() })
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
    } catch (e) {
      // 门户地址不合法等由后端按请求语言给整句，前端不重造措辞。
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  return (
    <ResponsiveDialog side="right"
      open
      onOpenChange={onOpenChange}
      title={t('plugin_ticket.settings.title')}
      description={t('plugin_ticket.settings.description')}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!isPlatform || save.isPending || isLoading} onClick={() => void submit()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <PlatformNotice />
        <label className="flex items-center justify-between gap-2">
          <span className="text-sm text-foreground">{t('plugin_ticket.settings.emailNotify')}</span>
          <Switch checked={emailNotify} onCheckedChange={setEmailNotify} aria-label={t('plugin_ticket.settings.emailNotify')} />
        </label>
        <p className="text-xs text-muted-foreground">{t('plugin_ticket.settings.emailNotifyHint')}</p>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-foreground">{t('plugin_ticket.settings.portalUrl')}</span>
          <Input
            value={portal}
            placeholder="https://support.example.com"
            onChange={(e) => setPortal(e.target.value)}
            maxLength={255}
          />
          <span className="block text-xs text-muted-foreground">{t('plugin_ticket.settings.portalUrlHint')}</span>
        </label>
      </div>
    </ResponsiveDialog>
  )
}
