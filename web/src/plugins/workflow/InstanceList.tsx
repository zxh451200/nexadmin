import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/framework/components/EmptyState'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { cn } from '@/lib/utils'
import { useInstances } from './api'
import { formatTime, statusVariant } from './format'
import { type Filter, useUserNames } from './shared'

// ---- 实例列表 ----

export function InstanceList({ filter, onSelect }: { filter: Filter; onSelect: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  const [page, setPage] = useState(1)
  const [pageSize] = useState(20)
  const [keyword, setKeyword] = useState('')
  const [applied, setApplied] = useState('')
  const [status, setStatus] = useState('')
  // Radix Select 的选项值不能是空串：空值触发器渲染成空白，「全部」用一个非空哨兵值表达。
  const ALL = '__all'

  useEffect(() => {
    const timer = setTimeout(() => {
      setApplied(keyword.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [keyword])

  const query = {
    page,
    pageSize,
    keyword: applied || undefined,
    status: status || undefined,
    todo: filter === 'todo' ? '1' : undefined,
    done: filter === 'done' ? '1' : undefined,
    mine: filter === 'mine' ? 'started' : undefined,
  }
  const instances = useInstances(query)
  const names = useUserNames((instances.data?.list ?? []).map((w) => w.submitter))
  const rows = instances.data?.list ?? []
  // 关键词四个实例 tab 都给（待办多了找单子靠它）；状态筛选只对完整列表有意义。
  const showStatus = filter === 'all' || filter === 'mine'

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder={t('plugin_workflow.searchPlaceholder')}
            aria-label={t('plugin_workflow.searchPlaceholder')}
            className="w-full sm:w-64"
          />
          {showStatus ? (
            <SimpleSelect
              className="w-36"
              aria-label={t('plugin_workflow.fields.status')}
              value={status || ALL}
              onChange={(v) => {
                setStatus(v === ALL ? '' : v)
                setPage(1)
              }}
              options={[
                { value: ALL, label: t('plugin_workflow.statusAll') },
                { value: 'running', label: t('plugin_workflow.status.running') },
                { value: 'approved', label: t('plugin_workflow.status.approved') },
                { value: 'rejected', label: t('plugin_workflow.status.rejected') },
                { value: 'cancelled', label: t('plugin_workflow.status.cancelled') },
              ]}
            />
          ) : null}
      </div>

      <div className="overflow-hidden rounded-lg border bg-card">
        {instances.isLoading && rows.length === 0 ? (
          <div className="p-4 text-center text-sm text-muted-foreground">{t('plugin_workflow.loading')}</div>
        ) : null}
        {rows.map((w) => (
          <button
            key={w.id}
            type="button"
            onClick={() => onSelect(w.id)}
            className={cn('flex w-full flex-col gap-1 border-b px-4 py-2.5 text-start text-sm last:border-b-0 hover:bg-accent')}
          >
            <div className="flex w-full items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium text-foreground">{w.title || w.defKey}</span>
              <Badge variant={statusVariant(w.status)}>{t(`plugin_workflow.status.${w.status}`)}</Badge>
            </div>
            <div className="flex w-full items-center gap-2 text-xs text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">
                {w.businessKey ? `${w.bizType}/${w.businessKey} · ` : ''}
                {w.pending.length > 0
                  ? `${t('plugin_workflow.currentApprovers')}: ${[
                      ...new Set(w.pending.map((p) => (p.assignee ? names(p.assignee) || p.nodeName : t('plugin_workflow.anyone')))),
                    ].join(t('common.listSeparator'))}`
                  : w.current.join(', ')}
              </span>
              <span>{t('plugin_workflow.submitter')}: {names(w.submitter) || t('plugin_workflow.unknownUser')}</span>
              <span>{formatTime(w.updatedAt, i18n.language)}</span>
            </div>
          </button>
        ))}
        {!instances.isLoading && rows.length === 0 ? (
          <EmptyState title={t('plugin_workflow.empty')} className="py-8" />
        ) : null}
        {(instances.data?.total ?? 0) > page * pageSize || page > 1 ? (
          <div className="flex items-center justify-between border-t px-4 py-2 text-xs text-muted-foreground">
            <span>{t('plugin_workflow.total', { count: instances.data?.total ?? 0 })}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                {t('plugin_workflow.prev')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page * pageSize >= (instances.data?.total ?? 0)}
                onClick={() => setPage((p) => p + 1)}
              >
                {t('plugin_workflow.next')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
