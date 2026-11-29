import { useState } from 'react'
import { LogOut, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { DataTable } from '@/framework/components/DataTable'
import { DictTag } from '@/framework/components/DictTag'
import { FilterBar } from '@/framework/components/FilterBar'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { RowActions } from '@/framework/components/RowActions'
import type { Column } from '@/framework/components/table/types'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { fmtDateTime } from '../oper-log/format'
import { useForceLogout, useOnlineList, type OnlineUser } from './api'

export default function OnlinePage() {
  const { t, i18n } = useTranslation()
  const { has } = usePermission()
  const confirm = useConfirm()
  const [draft, setDraft] = useState('')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)

  const { data, isLoading, isFetching, isError, refetch } = useOnlineList({ page, pageSize, keyword: keyword || undefined })
  const force = useForceLogout()

  const onForce = async (row: OnlineUser) => {
    const name = row.nickname || row.username
    if (!(await confirm({ destructive: true, description: t('online.confirm.forceLogout', { name }) }))) return
    try {
      await force.mutateAsync(row.id)
      toast.success(t('online.forced'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const time = (iso: string) => <span className="num">{fmtDateTime(iso, i18n.language)}</span>

  const columns: Column<OnlineUser>[] = [
    { key: 'username', title: t('online.col.username'), mobile: 'title' },
    { key: 'nickname', title: t('online.col.nickname'), mobile: 'sub' },
    { key: 'deptName', title: t('online.col.dept'), mobile: 'hidden' },
    {
      key: 'device',
      title: t('online.col.device'),
      mobile: 'sub',
      render: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <DictTag dict="online_device" value={r.device} />
          <span className="num text-xs text-muted-foreground md:hidden">{r.ip}</span>
        </span>
      ),
    },
    {
      key: 'client',
      title: t('online.col.client'),
      mobile: 'hidden',
      render: (r) => <span className="text-sm text-foreground">{[r.browser, r.os].filter(Boolean).join(' · ')}</span>,
    },
    { key: 'ip', title: t('online.col.ip'), mobile: 'hidden', render: (r) => <span className="num">{r.ip}</span> },
    { key: 'loginAt', title: t('online.col.loginAt'), mobile: 'hidden', render: (r) => time(r.loginAt) },
    { key: 'lastActiveAt', title: t('online.col.lastActive'), mobile: 'sub', render: (r) => <span className="num text-xs text-muted-foreground">{fmtDateTime(r.lastActiveAt, i18n.language)}</span> },
  ]

  return (
    <PageContainer>
      <PageHeader title={t('online.menu')} description={t('online.description')} />
      <FilterBar
        onSearch={() => {
          setKeyword(draft.trim())
          setPage(1)
        }}
        onReset={() => {
          setDraft('')
          setKeyword('')
          setPage(1)
        }}
      >
        <Input aria-label={t('online.filter.keyword')} className="md:w-64"
          id="ou-keyword"
          value={draft}
          placeholder={t('online.filter.keywordPlaceholder')}
          onChange={(e) => setDraft(e.target.value)}
        />
      </FilterBar>
      <DataTable<OnlineUser>
        toolbar={
          <Button type="button" variant="outline" disabled={isFetching} onClick={() => refetch()}>
            <RefreshCw className={isFetching ? 'animate-spin' : undefined} aria-hidden="true" />
            {t('common.refresh')}
          </Button>
        }
        columns={columns}
        mobileDense
        data={data?.list ?? []}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => refetch()}
        retrying={isFetching}
        hasFilters={hasActiveFilterValues({ keyword })}
        columnSettingsKey="online"
        rowActions={(row) => (
          <RowActions
            actions={has('online:forceLogout') ? [{ key: 'forceLogout', label: t('online.action.forceLogout'), icon: <LogOut aria-hidden="true" />, onSelect: () => void onForce(row), destructive: true }] : []}
            primaryKey="forceLogout"
          />
        )}
        pagination={{
          page,
          pageSize,
          total: data?.total ?? 0,
          onChange: (p, s) => {
            setPage(p)
            setPageSize(s)
          },
        }}
      />
    </PageContainer>
  )
}
