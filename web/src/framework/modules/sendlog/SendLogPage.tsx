import { useState } from 'react'
import { Eraser, Eye, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { pageAfterDelete } from '@/framework/hooks/page-fallback'
import { useHeaderSort } from '@/framework/hooks/use-header-sort'
import { DataTable } from '@/framework/components/DataTable'
import { DateRangePicker, type DateRangeValue } from '@/framework/components/DateRangePicker'
import { RowActions } from '@/framework/components/RowActions'
import { FilterBar } from '@/framework/components/FilterBar'
import { OptionPicker } from '@/framework/components/OptionPicker'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import type { Column } from '@/framework/components/table/types'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { fmtDateTime } from '../oper-log/format'
import {
  SEND_CHANNELS,
  SEND_STATUSES,
  useDeleteSendLogs,
  useSendLogList,
  type SendLog,
  type SendLogQuery,
} from './api'
import { SendLogCleanDialog } from './SendLogCleanDialog'
import { SendLogDetailDialog } from './SendLogDetailDialog'
import { CHANNEL_VARIANT, STATUS_VARIANT } from './status'

interface Filters {
  recipient: string
  channel: string[]
  status: string[]
  range: DateRangeValue
}

const emptyFilters: Filters = { recipient: '', channel: [], status: [], range: {} }

function toQuery(f: Filters): Omit<SendLogQuery, 'page' | 'pageSize'> {
  return {
    recipient: f.recipient.trim() || undefined,
    channel: f.channel.length ? f.channel.join(',') : undefined,
    status: f.status.length ? f.status.join(',') : undefined,
    startDate: f.range.from,
    endDate: f.range.to,
  }
}

export default function SendLogPage() {
  const { t, i18n } = useTranslation()
  const confirm = useConfirm()
  const [draft, setDraft] = useState<Filters>(emptyFilters)
  const [applied, setApplied] = useState<Filters>(emptyFilters)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  // 表头排序：与筛选分开存；默认最新在前（与后端回退一致）
  const { sort, desc, sortProp } = useHeaderSort('created_at', true, () => setPage(1))
  const [selected, setSelected] = useState<string[]>([])
  const [detail, setDetail] = useState<SendLog | null>(null)
  const [cleanOpen, setCleanOpen] = useState(false)

  const { data, isLoading, isError, isFetching, refetch } = useSendLogList({ page, pageSize, ...toQuery(applied), sort, desc })
  const del = useDeleteSendLogs()

  const search = () => {
    setApplied(draft)
    setPage(1)
    setSelected([])
  }
  const reset = () => {
    setDraft(emptyFilters)
    setApplied(emptyFilters)
    setPage(1)
    setSelected([])
  }

  const onDelete = async (ids: string[]) => {
    if (!(await confirm({ destructive: true, description: t('sendlog.confirm.delete', { count: ids.length }) }))) return
    try {
      const rows = data?.list ?? []
      const removed = rows.filter((r) => ids.includes(r.id)).length
      await del.mutateAsync(ids)
      setPage(pageAfterDelete(page, rows.length, removed))
      setSelected([])
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.operateFailed'))
    }
  }

  const columns: Column<SendLog>[] = [
    {
      key: 'channel',
      title: t('sendlog.col.channel'),
      sortKey: 'channel',
      mobile: 'title',
      render: (r) => <Badge variant={CHANNEL_VARIANT[r.channel]}>{t(`sendlog.channel.${r.channel}`)}</Badge>,
    },
    {
      key: 'scene',
      title: t('sendlog.col.scene'),
      sortKey: 'scene',
      mobile: 'sub',
      render: (r) => (
        <span className="inline-flex items-center gap-1.5">
          <span>{t(`sendlog.scene.${r.scene}`, { defaultValue: r.scene })}</span>
          <Badge variant={STATUS_VARIANT[r.status]} className="md:hidden">{t(`sendlog.status.${r.status}`)}</Badge>
        </span>
      ),
    },
    { key: 'recipient', title: t('sendlog.col.recipient'), mobile: 'sub', render: (r) => <span className="num text-xs">{r.recipient || '-'}</span> },
    {
      key: 'subject',
      title: t('sendlog.col.subject'),
      mobile: 'hidden',
      render: (r) =>
        r.subject ? (
          <span className="block max-w-xs truncate" title={r.subject}>
            {r.subject}
          </span>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
    },
    {
      key: 'status',
      title: t('sendlog.col.status'),
      mobile: 'hidden',
      render: (r) => <Badge variant={STATUS_VARIANT[r.status]}>{t(`sendlog.status.${r.status}`)}</Badge>,
    },
    {
      key: 'error',
      title: t('sendlog.col.error'),
      mobile: 'hidden',
      render: (r) =>
        r.error ? (
          <span className="block max-w-xs truncate text-muted-foreground" title={r.error}>
            {r.error}
          </span>
        ) : (
          <span className="text-muted-foreground">-</span>
        ),
    },
    { key: 'durationMs', title: t('sendlog.col.duration'), align: 'end', sortKey: 'duration_ms', mobile: 'hidden', render: (r) => <span className="num">{r.durationMs} ms</span> },
    { key: 'createdAt', title: t('sendlog.col.time'), sortKey: 'created_at', mobile: 'hidden', render: (r) => <span className="num">{fmtDateTime(r.createdAt, i18n.language)}</span> },
  ]

  return (
    <PageContainer>
      <PageHeader title={t('sendlog.menu')} description={t('sendlog.description')} />
      <FilterBar onSearch={search} onReset={reset}>
        <Input aria-label={t('sendlog.filter.recipient')} className="md:w-64"
          id="sl-recipient"
          value={draft.recipient}
          placeholder={t('sendlog.filter.recipientPlaceholder')}
          onChange={(e) => setDraft({ ...draft, recipient: e.target.value })}
        />
        <OptionPicker
          title={t('sendlog.filter.channel')}
          value={draft.channel}
          onChange={(v) => setDraft({ ...draft, channel: v })}
          options={SEND_CHANNELS.map((k) => ({ value: k, label: t(`sendlog.channel.${k}`) }))}
          className="md:w-44"
          placeholder={t('sendlog.filter.channel')}
        />
        <OptionPicker
          title={t('sendlog.filter.status')}
          value={draft.status}
          onChange={(v) => setDraft({ ...draft, status: v })}
          options={SEND_STATUSES.map((k) => ({ value: k, label: t(`sendlog.status.${k}`) }))}
          className="md:w-44"
          placeholder={t('sendlog.filter.status')}
        />
        <DateRangePicker value={draft.range} onChange={(v) => setDraft({ ...draft, range: v })} ariaLabel={t('sendlog.filter.time')} className="md:w-64" placeholder={t('sendlog.filter.time')} />
      </FilterBar>
      <DataTable<SendLog>
        sort={sortProp}
        toolbar={
          <Can perm="sendlog:delete">
            <Button type="button" variant="outline" onClick={() => setCleanOpen(true)}>
              <Eraser aria-hidden="true" />
              {t('sendlog.action.clean')}
            </Button>
          </Can>
        }
        columns={columns}
        mobileDense
        data={data?.list ?? []}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => refetch()}
        retrying={isFetching}
        hasFilters={hasActiveFilterValues(toQuery(applied))}
        columnSettingsKey="sendlog"
        onRowClick={setDetail}
        rowActions={(l) => <RowActions actions={[{ key: 'detail', label: t('common.detail'), icon: <Eye aria-hidden="true" />, onSelect: () => setDetail(l) }]} primaryKey="detail" />}
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="sendlog:delete">
            <Button type="button" variant="destructive" size="sm" className="h-10 md:h-8" onClick={() => onDelete(ids)}>
              <Trash2 aria-hidden="true" />
              {t('sendlog.action.deleteSelected')}
            </Button>
          </Can>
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
      <SendLogDetailDialog log={detail} onClose={() => setDetail(null)} />
      <SendLogCleanDialog
        open={cleanOpen}
        onOpenChange={setCleanOpen}
        onDone={() => {
          setSelected([])
          setPage(1)
        }}
      />
    </PageContainer>
  )
}
