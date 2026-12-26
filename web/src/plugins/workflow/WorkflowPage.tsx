import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Can } from '@/framework/auth/Can'
import { StatCard } from '@/framework/components/StatCard'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { Button } from '@/framework/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import { cn } from '@/lib/utils'
import { useDefs, useWorkflowStats } from './api'
import { type Filter } from './shared'
import { StartFlow } from './StartFlow'
import { InstanceList } from './InstanceList'
import { DefList } from './DefList'
import { InstanceDrawer } from './InstanceDrawer'

export default function WorkflowPage() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<Filter | 'defs'>('todo')
  const [selected, setSelected] = useState<string | undefined>()
  const [starting, setStarting] = useState(false)
  const { data: stats } = useWorkflowStats()
  // 没有已发布定义时发起入口不可用，直接不渲染；加载期间也先隐藏，避免按钮闪现。
  const { data: defsData, isLoading: defsLoading } = useDefs({ page: 1, pageSize: 200 })
  const startable = (defsData?.list ?? []).some((d) => d.status === 'published')

  const cards = [
    { label: t('plugin_workflow.tabs.todo'), value: stats?.todo ?? 0, tone: 'warning' as const },
    { label: t('plugin_workflow.status.running'), value: stats?.running ?? 0, tone: 'primary' as const },
    { label: t('plugin_workflow.status.approved'), value: stats?.approved ?? 0, tone: 'success' as const },
    { label: t('plugin_workflow.status.rejected'), value: stats?.rejected ?? 0, tone: 'destructive' as const },
    { label: t('plugin_workflow.status.cancelled'), value: stats?.cancelled ?? 0, tone: 'info' as const },
  ]

  return (
    <PageContainer>
      <PageHeader title={t('plugin_workflow.title')} description={t('plugin_workflow.description')} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {cards.map((c, index) => (
          <StatCard
            key={c.label}
            title={c.label}
            value={c.value}
            tone={c.tone}
            className={cn(index === cards.length - 1 && 'col-span-2 md:col-span-1')}
          />
        ))}
      </div>
      <Tabs value={tab} onValueChange={(v) => setTab(v as Filter | 'defs')} className="flex flex-col gap-4">
        {/* 发起入口跟着列表走（与各页 DataTable toolbar 的「新建」同位），不飘在页头右上角 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList>
            <TabsTrigger value="todo">{t('plugin_workflow.tabs.todo')}</TabsTrigger>
            <TabsTrigger value="done">{t('plugin_workflow.tabs.done')}</TabsTrigger>
            <TabsTrigger value="mine">{t('plugin_workflow.tabs.mine')}</TabsTrigger>
            <TabsTrigger value="all">{t('plugin_workflow.tabs.all')}</TabsTrigger>
            <Can perm="workflow:edit">
              <TabsTrigger value="defs">{t('plugin_workflow.tabs.defs')}</TabsTrigger>
            </Can>
          </TabsList>
          <Can perm="workflow:start">
            {startable ? (
              <Button onClick={() => setStarting(true)}>
                <Plus aria-hidden="true" />
                {t('plugin_workflow.startAction')}
              </Button>
            ) : null}
          </Can>
        </div>
        <TabsContent value="todo" className="m-0">
          <InstanceList filter="todo" onSelect={setSelected} />
        </TabsContent>
        <TabsContent value="done" className="m-0">
          <InstanceList filter="done" onSelect={setSelected} />
        </TabsContent>
        <TabsContent value="mine" className="m-0">
          <InstanceList filter="mine" onSelect={setSelected} />
        </TabsContent>
        <TabsContent value="all" className="m-0">
          <InstanceList filter="all" onSelect={setSelected} />
        </TabsContent>
        <Can perm="workflow:edit">
          <TabsContent value="defs" className="m-0">
            <DefList />
          </TabsContent>
        </Can>
      </Tabs>
      <InstanceDrawer id={selected} onClose={() => setSelected(undefined)} />
      <StartFlow
        open={starting}
        onClose={() => setStarting(false)}
        defs={(defsData?.list ?? []).map((d) => ({ id: d.id, name: d.name, key: d.key, status: d.status }))}
        defsLoading={defsLoading}
      />
    </PageContainer>
  )
}
