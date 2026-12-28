import { useState } from 'react'
import { CalendarClock, CircleAlert, DatabaseBackup, Download, HardDrive, Loader2, Settings, Trash2, Wrench } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { CopyButton } from '@/framework/components/CopyButton'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { StatCard } from '@/framework/components/StatCard'
import { usePageLive, useRefreshOnResume } from '@/framework/hooks/use-page-active'
import { useHeaderSort } from '@/framework/hooks/use-header-sort'
import { Alert, AlertDescription, AlertTitle } from '@/framework/ui/alert'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Skeleton } from '@/framework/ui/skeleton'
import { formatSize } from '@/framework/upload/precheck'
import { BackupSettingsDialog } from './BackupSettingsDialog'
import {
  downloadBackup,
  useBackupConfig,
  useBackupList,
  useBackupStatus,
  useCreateBackup,
  useDeleteBackup,
  useDeleteBackups,
  type BackupRecord,
} from './api'

function saveBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export default function BackupPage() {
  const { t, i18n } = useTranslation()
  const confirm = useConfirm()
  const live = usePageLive()
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  // 表头排序：默认创建时间倒序（与后端回退一致），改排序回第一页
  const { sort, desc, sortProp } = useHeaderSort('created_at', true, () => setPage(1))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])

  // 有备份在进行时才轮询；页面不可见（切走标签 / 浏览器后台）时暂停，回来时立即刷新一次
  const status = useBackupStatus(live)
  const list = useBackupList(page, pageSize, sort, desc, live)
  const config = useBackupConfig()
  const create = useCreateBackup()
  const del = useDeleteBackup()
  const delBatch = useDeleteBackups()
  useRefreshOnResume(live, () => Promise.all([list.refetch(), status.refetch()]))

  const st = status.data
  const rows = list.data?.list ?? []
  const hasRunning = (st?.running ?? false) || rows.some((r) => r.status === 'running')
  const fmtTime = (s: string) => new Date(s).toLocaleString(i18n.language, { hour12: false })
  // 四列 KPI 卡宽度有限：只显示月日时分，完整秒级时间仍留在列表里
  const fmtShort = (s: string) =>
    new Intl.DateTimeFormat(i18n.language, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(s))
  // 引擎 id（mysql/mariadb/postgres）不直接显示，展示成产品名
  const engineName = st ? t(`backup.engine.${st.engine}`, { defaultValue: st.engine }) : ''
  // 说明里的工具名只取当前引擎会用的那套，与下方“缺少导出工具”告警保持一致
  const dumpTools = st ? t(`backup.tools.${st.engine}`, { defaultValue: 'mysqldump / mariadb-dump' }) : ''
  // 保留策略：0 表示不限制，与设置弹窗同一套说法
  const keepHint = (() => {
    const c = config.data
    if (!c) return undefined
    if (!c.keepDays && !c.keepCount) return t('backup.card.keepAll')
    const days = c.keepDays ? t('backup.settings.days', { count: c.keepDays }) : t('backup.settings.unlimited')
    const copies = c.keepCount ? t('backup.settings.copies', { count: c.keepCount }) : t('backup.settings.unlimited')
    return t('backup.card.keep', { days, copies })
  })()

  const backupNow = async () => {
    try {
      await create.mutateAsync()
      void status.refetch()
      toast.success(t('backup.started'))
    } catch {
      // 错误 toast（含“本机没有 mysqldump”的原因）由 http 拦截器弹出
    }
  }

  const download = async (r: BackupRecord) => {
    setDownloading(r.id)
    try {
      saveBlob(r.fileName, await downloadBackup(r.id))
    } catch {
      // 失败原因（含下载接口报错）由 http 拦截器统一弹出
    } finally {
      setDownloading(null)
    }
  }

  const remove = async (r: BackupRecord) => {
    if (!(await confirm({ description: t('backup.deleteConfirm', { name: r.fileName }), destructive: true }))) return
    try {
      await del.mutateAsync(r.id)
      setSelected((s) => s.filter((x) => x !== r.id))
      toast.success(t('common.operateSuccess'))
    } catch {
      // 错误 toast 由 http 拦截器弹出
    }
  }

  // 批量删除：判据与副作用（连带删磁盘文件、有进行中的备份则整批拒绝）都在后端，
  // 这里只按后端返回的实删条数如实提示——不足选中条数时不说「全部删除成功」。
  const removeMany = async (ids: string[]) => {
    if (!(await confirm({ description: t('backup.deleteBatchConfirm', { count: ids.length }), destructive: true }))) return
    try {
      const { deleted } = await delBatch.mutateAsync(ids)
      setSelected([])
      toast.success(deleted < ids.length ? t('backup.deletedPartial', { deleted, total: ids.length }) : t('common.operateSuccess'))
    } catch {
      // 具体原因（如「已有备份正在进行」）由 http 拦截器弹出
    }
  }

  const statusBadge = (r: BackupRecord) => {
    if (r.status === 'running')
      return (
        <Badge variant="info" className="gap-1">
          <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {t('backup.status.running')}
        </Badge>
      )
    if (r.status === 'failed')
      return (
        <Badge variant="destructive" title={r.error}>
          {t('backup.status.failed')}
        </Badge>
      )
    return (
      <span className="inline-flex items-center gap-1">
        <Badge variant="success">{t('backup.status.success')}</Badge>
        {r.remoteStatus === 'ok' && <Badge variant="info" title={t('backup.remote.okTitle')}>{t('backup.remote.ok')}</Badge>}
        {r.remoteStatus === 'failed' && (
          <Badge variant="warning" title={r.remoteError}>
            {t('backup.remote.failed')}
          </Badge>
        )}
      </span>
    )
  }

  const columns: Column<BackupRecord>[] = [
    {
      key: 'createdAt',
      title: t('backup.col.time'),
      sortKey: 'created_at',
      mobile: 'title',
      render: (r) => (
        <div className="min-w-0">
          <span className="num">{fmtTime(r.createdAt)}</span>
          {r.status === 'failed' && r.error ? <p className="max-w-xs truncate text-xs text-destructive">{r.error}</p> : null}
        </div>
      ),
    },
    { key: 'size', title: t('backup.col.size'), sortKey: 'size', align: 'end', render: (r) => <span className="num">{r.status === 'success' ? formatSize(r.size) : '-'}</span> },
    { key: 'source', title: t('backup.col.source'), sortKey: 'source', mobile: 'sub', render: (r) => t(`backup.source.${r.source}`) },
    { key: 'status', title: t('backup.col.status'), render: statusBadge },
    {
      key: 'sha256',
      title: t('backup.col.sha256'),
      // 列里只显示前 12 位，按钮复制的是完整摘要（与恢复时校验用的一致）
      render: (r) =>
        r.sha256 ? (
          <span className="inline-flex items-center gap-1">
            <code className="num text-xs" title={r.sha256}>
              {r.sha256.slice(0, 12)}
            </code>
            <CopyButton text={r.sha256} label={t('backup.copySha')} className="size-7" />
          </span>
        ) : (
          '-'
        ),
    },
  ]

  // 恢复命令里的目录取后端当前实际备份目录（可能被配置改过），含空格时加引号
  const rawDir = (st?.dir || './backup').replace(/\/+$/, '') || '/'
  const backupDir = /\s/.test(rawDir) ? `"${rawDir}"` : rawDir
  const restoreHelp = (
    <div className="mx-auto max-w-xl space-y-2 text-start">
      <p className="text-center text-sm font-medium">{t('backup.empty.title')}</p>
      <p className="text-center text-sm text-muted-foreground">{t('backup.empty.restoreHint')}</p>
      <pre className="overflow-x-auto rounded-md border border-border bg-muted/50 p-3 text-xs">
        <code>{`nexadmin-server stop\nnexadmin-server restore ${backupDir}/<file>.sql.gz\nnexadmin-server start`}</code>
      </pre>
    </div>
  )

  return (
    <PageContainer>
      <PageHeader
        title={t('backup.title')}
        description={st ? t('backup.description', { tools: dumpTools }) : undefined}
        actions={
          <Can perm="backup:edit">
            <Button variant="outline" onClick={() => setSettingsOpen(true)}>
              <Settings aria-hidden="true" />
              {t('backup.settings.open')}
            </Button>
            <Button onClick={() => void backupNow()} disabled={create.isPending || hasRunning || !st?.available}>
              {hasRunning ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <DatabaseBackup aria-hidden="true" />}
              {hasRunning ? t('backup.running') : t('backup.now')}
            </Button>
          </Can>
        }
      />

      {st && !st.available ? (
        <Alert variant="destructive">
          <CircleAlert className="size-4" aria-hidden="true" />
          <AlertTitle>{t('backup.unavailable.title')}</AlertTitle>
          <AlertDescription>
            {st.missing?.length ? t('backup.unavailable.detail', { tools: st.missing.join(' / ') }) : st.reason}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4 xl:grid-cols-4">
        {!st ? (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-32 w-full" />)
        ) : (
          <>
            <StatCard tone="chart-1"
              title={t('backup.card.tool')}
              value={st.available ? (st.tool ?? '-') : t('backup.card.toolMissing')}
              hint={engineName}
              icon={<Wrench aria-hidden="true" />}
            />
            <StatCard tone="chart-2"
              title={t('backup.card.disk')}
              value={st.diskFreeBytes == null ? t('backup.card.unknown') : formatSize(st.diskFreeBytes)}
              hint={t('backup.card.dir', { dir: st.dir })}
              icon={<HardDrive aria-hidden="true" />}
            />
            <StatCard tone="chart-4"
              title={t('backup.card.schedule')}
              value={st.schedule ? t('backup.settings.daily', { time: st.schedule }) : t('backup.settings.scheduleOff')}
              hint={st.nextRunAt ? t('backup.card.next', { time: fmtShort(st.nextRunAt) }) : undefined}
              icon={<CalendarClock aria-hidden="true" />}
            />
            <StatCard tone="chart-5"
              title={t('backup.card.last')}
              value={st.lastSuccessAt ? fmtShort(st.lastSuccessAt) : t('backup.card.never')}
              hint={keepHint}
              icon={<DatabaseBackup aria-hidden="true" />}
            />
          </>
        )}
      </div>

      <DataTable<BackupRecord>
        columns={columns}
        data={rows}
        rowKey="id"
        loading={list.isLoading}
        isError={list.isError}
        onRetry={() => list.refetch()}
        retrying={list.isFetching}
        sort={sortProp}
        columnSettingsKey="backup-records"
        emptyText={restoreHelp}
        pagination={{
          page,
          pageSize,
          total: list.data?.total ?? 0,
          onChange: (p, s) => {
            setPage(p)
            setPageSize(s)
          },
        }}
        selection={{ selected, onChange: setSelected }}
        batchActions={(ids) => (
          <Can perm="backup:edit">
            <Button variant="destructive" size="sm" disabled={delBatch.isPending} onClick={() => void removeMany(ids)}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        rowActions={(r) => (
          <>
            {r.status === 'success' ? (
              <Can perm="backup:download">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('common.download')}
                  disabled={downloading === r.id}
                  onClick={() => void download(r)}
                >
                  {downloading === r.id ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Download aria-hidden="true" />}
                </Button>
              </Can>
            ) : null}
            {r.status !== 'running' ? (
              <Can perm="backup:edit">
                <Button variant="ghost" size="icon" className="text-destructive" aria-label={t('common.delete')} onClick={() => void remove(r)}>
                  <Trash2 aria-hidden="true" />
                </Button>
              </Can>
            ) : null}
          </>
        )}
      />

      <BackupSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} value={config.data} />
    </PageContainer>
  )
}
