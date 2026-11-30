import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import DevicePage from './DevicePage'
import OverviewPage from './OverviewPage'

type View = 'overview' | 'monitor'

const isView = (v: string | null): v is View => v === 'overview' || v === 'monitor'

/** 设备中心：总览与监控合成一个菜单，页内 Tab 切换；旧路由继续作为深链入口。 */
export default function DeviceCenterPage() {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const search = useMemo(() => new URLSearchParams(location.search), [location.search])

  // /devicehub/overview、/devicehub/monitor 是历史深链：路径优先决定初始 Tab；
  // 切 Tab 时统一落到 /devicehub?view=...，同时保留 device / tab 等监控页参数。
  const path = location.pathname.replace(/\/+$/, '')
  const pathView: View | undefined = path.endsWith('/devicehub/overview')
    ? 'overview'
    : path.endsWith('/devicehub/monitor')
      ? 'monitor'
      : undefined
  const viewParam = search.get('view')
  const view: View = pathView ?? (isView(viewParam) ? viewParam : 'overview')

  const switchView = (next: string) => {
    if (!isView(next)) return
    const params = new URLSearchParams(location.search)
    params.set('view', next)
    const query = params.toString()
    navigate({ pathname: '/devicehub', search: query ? `?${query}` : '' }, { replace: true })
  }

  return (
    <PageContainer className="h-full min-h-0">
      <PageHeader
        title={t('plugin_devicehub.title')}
        description={t('plugin_devicehub.description')}
      />
      <Tabs
        value={view}
        onValueChange={switchView}
        className="flex min-h-0 flex-1 flex-col gap-3"
      >
        <TabsList className="w-fit">
          <TabsTrigger value="overview">{t('plugin_devicehub.center.overview')}</TabsTrigger>
          <TabsTrigger value="monitor">{t('plugin_devicehub.center.monitor')}</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="min-h-0 flex-1">
          <OverviewPage />
        </TabsContent>
        <TabsContent value="monitor" className="min-h-0 flex-1">
          <DevicePage embedded />
        </TabsContent>
      </Tabs>
    </PageContainer>
  )
}
