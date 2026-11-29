import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import { BasicTab } from './BasicTab'
import { BindingsTab } from './BindingsTab'
import { PasswordTab } from './PasswordTab'
import { PreferencesTab } from './PreferencesTab'
import { SessionsTab } from './SessionsTab'
import { TokensTab } from './TokensTab'
import { TwofactorTab } from './TwofactorTab'
import { WebauthnTab } from './WebauthnTab'

const TABS = [
  { key: 'basic', Comp: BasicTab },
  { key: 'password', Comp: PasswordTab },
  { key: 'bindings', Comp: BindingsTab },
  { key: 'twofactor', Comp: TwofactorTab },
  { key: 'passkey', Comp: WebauthnTab },
  { key: 'sessions', Comp: SessionsTab },
  { key: 'tokens', Comp: TokensTab },
  { key: 'preferences', Comp: PreferencesTab },
] as const

/** 自带卡片的 tab：表格/行列表自己就是那张卡，TabsContent 不再套外层框 */
const SELF_SURFACED = new Set<string>(['sessions', 'tokens', 'bindings', 'passkey'])

export default function ProfilePage() {
  const { t } = useTranslation()
  const [params] = useSearchParams() // 第三方绑定完成后以 ?tab=bindings 回到「账号绑定」
  const tab = TABS.find((x) => x.key === params.get('tab'))?.key ?? 'basic'
  return (
    <PageContainer>
      <PageHeader title={t('profile.menu')} description={t('profile.description')} />
      <Tabs defaultValue={tab} className="w-full">
        <TabsList className="h-auto w-full flex-wrap overflow-visible md:w-fit">
          {TABS.map(({ key }) => (
            // 手机端紧凑 chips：自然宽度换行，不撑满整行；桌面回到全局分段口径
            <TabsTrigger key={key} value={key} className="min-h-8 px-2.5 py-1 text-xs md:flex-none md:px-3.5 md:text-sm">
              {t(`profile.tab.${key}`)}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map(({ key, Comp }) => (
          // 列表/绑定类 tab 自己就是一张卡（表格/行列表），外面不再套框——套两层正是这里的问题；
          // 表单类 tab 没有自己的容器，由 TabsContent 提供那张卡。
          <TabsContent
            key={key}
            value={key}
            className={cn('mt-4', !SELF_SURFACED.has(key) && 'rounded-lg border border-border bg-card p-4 md:p-6')}
          >
            <Comp />
          </TabsContent>
        ))}
      </Tabs>
    </PageContainer>
  )
}
