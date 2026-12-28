import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Languages, Search, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { DataTable } from '@/framework/components/DataTable'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { getCompiledCatalog } from '@/framework/i18n/init'
import { useLanguages } from '@/framework/i18n/useLanguages'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import { Input } from '@/framework/ui/input'
import { Label } from '@/framework/ui/label'
import { Progress } from '@/framework/ui/progress'
import { Textarea } from '@/framework/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import {
  publishLang,
  saveBatchEntries,
  translateTexts,
  useEntries,
  usePublish,
  useRollback,
  useSaveEntry,
  useVersions,
  useAiGatewayStatus,
  type BatchSaveItem,
  type Entry,
} from './api'
import { samePlaceholders } from './placeholders'

interface CatalogRow {
  id: string // 用 key 当行 id，供 DataTable selection 稳定识别
  key: string
  source: string
  value: string
  kind: 'missing' | 'draft' | 'ready' | 'empty'
  statusText: string
}

type FilterMode = 'all' | 'missing' | 'draft'

const MAX_AI_BATCH_ITEMS = 40
const MAX_AI_BATCH_CHARS = 6000
const MAX_DB_BATCH_ITEMS = 300
const AI_CONCURRENCY = 3

function chunkDb<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

function chunkAiJobs(jobs: Array<{ key: string; source: string }>): Array<Array<{ key: string; source: string }>> {
  const out: Array<Array<{ key: string; source: string }>> = []
  let cur: Array<{ key: string; source: string }> = []
  let chars = 0
  for (const job of jobs) {
    const len = Array.from(job.source).length
    if (cur.length > 0 && (cur.length >= MAX_AI_BATCH_ITEMS || chars + len > MAX_AI_BATCH_CHARS)) {
      out.push(cur)
      cur = []
      chars = 0
    }
    cur.push(job)
    chars += len
  }
  if (cur.length) out.push(cur)
  return out
}

export default function I18nEditorPage() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const confirm = useConfirm()
  const { languages } = useLanguages()
  const { has } = usePermission()
  const canEdit = has('i18n-editor:edit')
  const canPublish = has('i18n-editor:publish')

  const codes = useMemo(() => languages.map((l) => l.code), [languages])
  const baseLang = useMemo(() => languages.find((l) => l.default)?.code ?? codes[0] ?? 'zh-CN', [languages, codes])
  const [lang, setLang] = useState('')
  const active = codes.includes(lang) ? lang : (codes.find((c) => c !== baseLang) ?? baseLang)

  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const [filterMode, setFilterMode] = useState<FilterMode>('all')
  const [keyword, setKeyword] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [selected, setSelected] = useState<string[]>([])
  const [autoPublishAfter, setAutoPublishAfter] = useState(false)

  const [aiBusy, setAiBusy] = useState(false)
  const [oneBusy, setOneBusy] = useState(false)
  const [prefillBusy, setPrefillBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number; saved: number; failed: number } | null>(null)
  const [failedJobs, setFailedJobs] = useState<Array<{ key: string; source: string }>>([])
  const [failNote, setFailNote] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const lastModeRef = useRef<'fillMissing' | 'upsert'>('fillMissing')
  useEffect(() => () => abortRef.current?.abort(), [])

  const baseCatalogQ = useQuery({
    queryKey: ['i18n-editor', 'compiled-catalog', baseLang],
    queryFn: () => getCompiledCatalog(baseLang),
    placeholderData: keepPreviousData,
    enabled: !!baseLang,
    staleTime: Infinity,
  })
  const targetCatalogQ = useQuery({
    queryKey: ['i18n-editor', 'compiled-catalog', active],
    queryFn: () => getCompiledCatalog(active),
    placeholderData: keepPreviousData,
    enabled: !!active,
    staleTime: Infinity,
  })
  const entries = useEntries(active)
  const versions = useVersions(active)
  const save = useSaveEntry()
  const publish = usePublish()
  const rollback = useRollback()
  const ai = useAiGatewayStatus()

  const dbList = useMemo(() => entries.data?.list ?? [], [entries.data?.list])
  const dbByKey = useMemo(() => {
    const m = new Map<string, Entry>()
    for (const row of dbList) m.set(row.key, row)
    return m
  }, [dbList])

  const rows = useMemo<CatalogRow[]>(() => {
    const baseMap = baseCatalogQ.data ?? {}
    const targetMap = targetCatalogQ.data ?? {}
    const allKeys = new Set([...Object.keys(baseMap), ...Object.keys(targetMap), ...dbByKey.keys()])
    const sorted = Array.from(allKeys).sort((a, b) => a.localeCompare(b))
    return sorted.map((k) => {
      const db = dbByKey.get(k)
      const val = db ? db.value : (targetMap[k] ?? '')
      const source = baseMap[k] ?? targetMap[k] ?? ''
      // 原文与译文都为空（例如配置项里刻意留空的 remark）：没有可翻译/可预填的内容，
      // 不记为「未翻译」，否则会永远卡在未翻译计数里、点预填/机翻又无事可做。
      const kind: CatalogRow['kind'] = !val.trim()
        ? (source.trim() ? 'missing' : 'empty')
        : db?.status === 'draft' ? 'draft' : 'ready'
      return {
        id: k,
        key: k,
        source,
        value: val,
        kind,
        statusText: t(`plugin_i18n_editor.status.${kind}`),
      }
    })
  }, [baseCatalogQ.data, targetCatalogQ.data, dbByKey, t])

  const stats = useMemo(() => {
    // 「无原文」的空词条不计入总数/未翻译：它们没有可翻译内容，计入只会让覆盖率永远差几条。
    const actionable = rows.filter((r) => r.kind !== 'empty')
    const total = actionable.length
    const done = actionable.reduce((acc, r) => acc + (r.value.trim() ? 1 : 0), 0)
    const drafts = dbList.reduce((acc, e) => acc + (e.status === 'draft' ? 1 : 0), 0)
    return { total, done, missing: total - done, drafts, pct: total ? Math.round((done * 100) / total) : 100 }
  }, [rows, dbList])

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    return rows.filter((r) => {
      if (filterMode === 'missing' && r.kind !== 'missing') return false
      if (filterMode === 'draft' && dbByKey.get(r.key)?.status !== 'draft') return false
      if (q && !r.key.toLowerCase().includes(q) && !r.source.toLowerCase().includes(q) && !r.value.toLowerCase().includes(q)) return false
      return true
    })
  }, [rows, filterMode, keyword, dbByKey])

  const paged = useMemo(() => filtered.slice((page - 1) * pageSize, page * pageSize), [filtered, page, pageSize])
  const selectedRow = useMemo(() => rows.find((r) => r.key === key), [rows, key])
  const isBaseTargetSame = active === baseLang
  const aiReady = ai.enabled && canEdit && !isBaseTargetSame

  const refreshAfterBatch = async () => {
    await qc.invalidateQueries({ queryKey: ['plugin_i18n_editor'] })
  }

  const changeLanguage = (next: string) => {
    setLang(next)
    setKey('')
    setValue('')
    setFilterMode('all')
    setKeyword('')
    setPage(1)
    setSelected([])
    setFailedJobs([])
    setFailNote('')
    setProgress(null)
  }

  const selectEntry = (row: CatalogRow) => {
    setKey(row.key)
    // 没翻过的新词条：把基准原文填进输入框方便就地改/参考；已有译文或草稿则载入当前值。
    setValue(row.value || row.source)
  }

  // 机翻核心流程：并发池调 AI → 本地先做一次占位符校验 → 分批写草稿 → 按需发布一次版本快照。
  const runTranslate = async (jobsInput: Array<{ key: string; source: string }>, mode: 'fillMissing' | 'upsert') => {
    if (!active || !baseLang || isBaseTargetSame || jobsInput.length === 0) return
    const jobs = jobsInput.filter((j) => j.source.trim() && j.source.length <= 2000)
    if (!jobs.length) return
    const langSnapshot = active
    lastModeRef.current = mode
    const controller = new AbortController()
    abortRef.current = controller
    const { signal } = controller
    const chunks = chunkAiJobs(jobs)

    setAiBusy(true)
    setFailedJobs([])
    setFailNote('')
    setProgress({ done: 0, total: jobs.length, saved: 0, failed: 0 })

    let cursor = 0
    let processed = 0
    let okCount = 0
    let failCount = 0
    const collected: BatchSaveItem[] = []
    const failed: Array<{ key: string; source: string }> = []

    const worker = async () => {
      while (!signal.aborted) {
        const idx = cursor++
        if (idx >= chunks.length) return
        const batch = chunks[idx]
        try {
          const res = await translateTexts({ texts: batch.map((b) => b.source), from: baseLang, to: langSnapshot, signal })
          const out = res.texts ?? []
          for (let i = 0; i < batch.length; i++) {
            const job = batch[i]
            const val = out[i]
            if (typeof val === 'string' && val.trim() !== '' && Array.from(val).length <= 2000 && samePlaceholders(job.source, val)) {
              collected.push({ key: job.key, value: val, source: job.source })
              okCount++
            } else {
              failed.push(job)
              failCount++
            }
          }
        } catch {
          if (signal.aborted) return
          for (const job of batch) {
            failed.push(job)
            failCount++
          }
        }
        processed += batch.length
        setProgress({ done: Math.min(processed, jobs.length), total: jobs.length, saved: okCount, failed: failCount })
      }
    }

    await Promise.all(Array.from({ length: Math.min(AI_CONCURRENCY, chunks.length) }, () => worker()))

    // 把已拿到的译文落库（取消时也保住已完成部分），fillMissing 不会冲掉其他人刚保存的翻译。
    let savedTotal = 0
    let rejectedTotal = 0
    let storageFailed = false
    for (const group of chunkDb(collected, MAX_DB_BATCH_ITEMS)) {
      try {
        const res = await saveBatchEntries({ lang: langSnapshot, mode, autoPublish: false, entries: group })
        savedTotal += res.saved
        rejectedTotal += res.rejected
      } catch {
        storageFailed = true
        rejectedTotal += group.length
      }
    }

    let publishedVersion = 0
    if (autoPublishAfter && !signal.aborted && savedTotal > 0 && !storageFailed) {
      try {
        const pub = await publishLang(langSnapshot)
        publishedVersion = pub.version
        await refreshAfterBatch()
      } catch {
        storageFailed = true
      }
    } else {
      await refreshAfterBatch()
    }

    setAiBusy(false)
    setProgress(null)
    setFailedJobs(failed)
    setSelected([])
    if (failCount + rejectedTotal > 0) {
      const sample = failed.slice(0, 5).map((f) => f.key).join(', ')
      setFailNote(sample ? t('plugin_i18n_editor.failSummary', { keys: sample }) : '')
    }

    if (signal.aborted) {
      toast.info(publishedVersion > 0
        ? t('plugin_i18n_editor.progress.cancelledPublished', { saved: savedTotal, version: publishedVersion })
        : t('plugin_i18n_editor.progress.cancelled', { saved: savedTotal }))
      return
    }
    const base = t('plugin_i18n_editor.progress.done', {
      saved: savedTotal,
      failed: failCount + rejectedTotal,
      publishedSuffix: publishedVersion > 0
        ? t('plugin_i18n_editor.progress.publishedSuffix', { version: publishedVersion })
        : t('plugin_i18n_editor.progress.draftSuffix'),
    })
    toast.success(base)
  }

  const onTranslateMissing = () => {
    const jobs = rows.filter((r) => r.kind === 'missing').map((r) => ({ key: r.key, source: r.source }))
    void runTranslate(jobs, 'fillMissing')
  }

  const onTranslateSelected = async () => {
    if (!selected.length) return
    const setSel = new Set(selected)
    const jobs = rows.filter((r) => setSel.has(r.key)).map((r) => ({ key: r.key, source: r.source }))
    const ok = await confirm({
      title: t('plugin_i18n_editor.confirmOverwriteTitle'),
      description: t('plugin_i18n_editor.confirmOverwriteDesc', { count: jobs.length }),
    })
    if (ok) void runTranslate(jobs, 'upsert')
  }

  const onRetryFailed = () => {
    void runTranslate(failedJobs, lastModeRef.current)
  }

  const onPrefill = async () => {
    const missing = rows.filter((r) => r.kind === 'missing' && r.source.trim() !== '')
    if (!missing.length) {
      toast.info(t('plugin_i18n_editor.nothingToPrefill'))
      return
    }
    const ok = await confirm({
      title: t('plugin_i18n_editor.confirmPrefillTitle'),
      description: t('plugin_i18n_editor.confirmPrefillDesc', { base: baseLang, lang: active }),
    })
    if (!ok) return
    setPrefillBusy(true)
    let saved = 0
    let skipped = 0
    try {
      for (const group of chunkDb(missing, MAX_DB_BATCH_ITEMS)) {
        const res = await saveBatchEntries({
          lang: active,
          mode: 'fillMissing',
          autoPublish: false,
          entries: group.map((r) => ({ key: r.key, value: r.source, source: r.source })),
        })
        saved += res.saved
        skipped += res.skipped
      }
      await refreshAfterBatch()
      toast.success(t('plugin_i18n_editor.prefillResult', { saved, skipped }))
    } catch {
      toast.error(t('common.operateFailed'))
      await refreshAfterBatch()
    } finally {
      setPrefillBusy(false)
    }
  }

  const onTranslateOne = async () => {
    const src = selectedRow?.source || ''
    if (!src.trim() || !active) return
    setOneBusy(true)
    try {
      const res = await translateTexts({ texts: [src], from: baseLang, to: active })
      const out = (res.texts ?? [])[0]
      if (typeof out === 'string' && out.trim() && samePlaceholders(src, out)) {
        setValue(out)
      } else {
        toast.error(t('plugin_i18n_editor.placeholderMismatch'))
      }
    } catch {
      toast.error(t('common.operateFailed'))
    } finally {
      setOneBusy(false)
    }
  }

  const onSaveManual = () => {
    save.mutate(
      { lang: active, key: key.trim(), value },
      {
        onSuccess: () => toast.success(t('plugin_i18n_editor.savedOk')),
        onError: (err) => toast.error(err.message || t('plugin_i18n_editor.placeholderMismatch')),
      },
    )
  }

  const onPublish = () => {
    publish.mutate(active, {
      onSuccess: () => toast.success(t('plugin_i18n_editor.publishedOk')),
      onError: () => toast.error(t('plugin_i18n_editor.publishFailed')),
    })
  }

  const busy = aiBusy || prefillBusy

  return (
    <PageContainer>
      <PageHeader title={t('plugin_i18n_editor.title')} description={t('plugin_i18n_editor.description')} />

      {/* 顶部操作区收在一张卡里：上层「语言/状态 + 发布/回滚」，下层「批量操作 + 筛选/搜索」，
          窄屏各自纵向堆叠而不是用 ms-auto 把按钮挤到下一行的角落里。 */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Select value={active} onValueChange={changeLanguage} disabled={busy}>
              <SelectTrigger className="w-48" aria-label={t('plugin_i18n_editor.title')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {codes.map((code) => (
                  <SelectItem key={code} value={code}>
                    {languages.find((l) => l.code === code)?.name ?? code}（{code}）
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="secondary">{t('plugin_i18n_editor.baseSource')}: {baseLang}</Badge>
              <Badge variant="outline">{t('plugin_i18n_editor.stats.coverage', { pct: stats.pct, done: stats.done, total: stats.total })}</Badge>
              <Badge variant={stats.missing > 0 ? 'warning' : 'success'}>{t('plugin_i18n_editor.stats.missing', { count: stats.missing })}</Badge>
              {stats.drafts > 0 ? <Badge variant="secondary">{t('plugin_i18n_editor.stats.drafts', { count: stats.drafts })}</Badge> : null}
            </div>
          </div>

          {canPublish ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={onPublish} disabled={!active || publish.isPending || busy}>
                {t('plugin_i18n_editor.publish')}
              </Button>
              <Select onValueChange={(version) => rollback.mutate({ lang: active, version: Number(version) })}>
                <SelectTrigger className="w-44" aria-label={t('plugin_i18n_editor.rollback')}>
                  <SelectValue placeholder={t('plugin_i18n_editor.rollback')} />
                </SelectTrigger>
                <SelectContent>
                  {(versions.data ?? []).map((item) => (
                    <SelectItem key={item.version} value={String(item.version)}>
                      {t('plugin_i18n_editor.version', { version: item.version })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">{t('plugin_i18n_editor.publishHint')}</p>

        {canEdit ? (
          <>
            <div className="flex flex-col gap-3 border-t border-border pt-3 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="default" disabled={!aiReady || busy || stats.missing === 0} onClick={onTranslateMissing} title={aiReady ? undefined : t('plugin_i18n_editor.aiUnavailable')}>
                  <Sparkles aria-hidden="true" />
                  {t('plugin_i18n_editor.actions.aiMissing')}
                </Button>
                <Button variant="outline" disabled={busy || stats.missing === 0 || isBaseTargetSame} onClick={() => void onPrefill()}>
                  <Copy aria-hidden="true" />
                  {t('plugin_i18n_editor.actions.prefill')}
                </Button>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Checkbox checked={autoPublishAfter} onCheckedChange={(v) => setAutoPublishAfter(v === true)} />
                  {t('plugin_i18n_editor.autoPublishAfter')}
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select value={filterMode} onValueChange={(v) => { setFilterMode(v as FilterMode); setPage(1) }}>
                  <SelectTrigger className="w-40" aria-label={t('plugin_i18n_editor.columns.status')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('plugin_i18n_editor.filter.all')}</SelectItem>
                    <SelectItem value="missing">{t('plugin_i18n_editor.filter.missing')}</SelectItem>
                    <SelectItem value="draft">{t('plugin_i18n_editor.filter.draft')}</SelectItem>
                  </SelectContent>
                </Select>
                <div className="relative min-w-0 flex-1 sm:flex-none">
                  <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    value={keyword}
                    onChange={(e) => { setKeyword(e.target.value); setPage(1) }}
                    placeholder={t('plugin_i18n_editor.searchPlaceholder')}
                    className="w-full ps-8 sm:w-60"
                  />
                </div>
              </div>
            </div>
            {!aiReady ? <p className="text-xs text-muted-foreground">{t('plugin_i18n_editor.aiUnavailable')}</p> : null}
          </>
        ) : null}
      </div>

      {aiBusy && progress ? (
        <div className="space-y-2 rounded-md border bg-muted/20 p-3" role="status">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>{t('plugin_i18n_editor.progress.running', progress)}</span>
            <Button size="sm" variant="outline" onClick={() => abortRef.current?.abort()}>
              {t('plugin_i18n_editor.actions.cancel')}
            </Button>
          </div>
          <Progress value={progress.total ? (progress.done * 100) / progress.total : 0} />
        </div>
      ) : null}

      {failedJobs.length > 0 && !aiBusy ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs">
          <div className="space-y-1">
            <p className="text-muted-foreground">{t('plugin_i18n_editor.actions.retryFailed', { count: failedJobs.length })}</p>
            {failNote ? <p className="text-muted-foreground">{failNote}</p> : null}
          </div>
          <Button size="sm" variant="outline" disabled={!aiReady} onClick={onRetryFailed}>
            <Sparkles aria-hidden="true" />
            {t('plugin_i18n_editor.actions.retryFailed', { count: failedJobs.length })}
          </Button>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.65fr)_minmax(300px,1fr)]">
        <DataTable<CatalogRow>
          data={paged}
          rowKey="id"
          loading={entries.isLoading || baseCatalogQ.isLoading || targetCatalogQ.isLoading}
          isError={entries.isError || baseCatalogQ.isError || targetCatalogQ.isError}
          onRetry={() => {
            void entries.refetch()
            void baseCatalogQ.refetch()
            void targetCatalogQ.refetch()
          }}
          retrying={entries.isFetching}
          pagination={{
            page,
            pageSize,
            total: filtered.length,
            onChange: (p, s) => { setPage(p); setPageSize(s) },
          }}
          selection={canEdit ? { selected, onChange: setSelected } : undefined}
          batchActions={canEdit ? (
            <Button size="sm" variant="outline" disabled={!aiReady || busy} onClick={() => void onTranslateSelected()}>
              <Sparkles aria-hidden="true" />
              {t('plugin_i18n_editor.actions.aiSelected', { count: selected.length })}
            </Button>
          ) : undefined}
          hasFilters={filterMode !== 'all' || keyword.trim() !== ''}
          emptyText={t('plugin_i18n_editor.empty')}
          filteredEmptyText={t('plugin_i18n_editor.filteredEmpty')}
          activeRowId={selectedRow?.id}
          onRowClick={canEdit ? selectEntry : undefined}
          columns={[
            {
              key: 'key',
              title: t('plugin_i18n_editor.columns.key'),
              mobile: 'title',
              render: (row) => <span className="block max-w-[14rem] truncate font-mono text-xs" title={row.key}>{row.key}</span>,
            },
            {
              key: 'value',
              title: t('plugin_i18n_editor.columns.value'),
              render: (row) => row.value
                ? <span className="line-clamp-2 max-w-64" title={row.value}>{row.value}</span>
                : <span className="text-muted-foreground">-</span>,
            },
            {
              key: 'source',
              title: t('plugin_i18n_editor.columns.source'),
              render: (row) => <span className="line-clamp-2 max-w-56 text-muted-foreground" title={row.source}>{row.source || '-'}</span>,
            },
            {
              key: 'status',
              title: t('plugin_i18n_editor.columns.status'),
              render: (row) => (
                <Badge variant={row.kind === 'missing' ? 'warning' : row.kind === 'draft' ? 'secondary' : 'outline'}>
                  {row.statusText}
                </Badge>
              ),
            },
          ]}
          rowActions={canEdit ? (row) => (
            <Button size="sm" variant="outline" className="min-h-9 md:min-h-8" onClick={() => selectEntry(row)}>
              {t('plugin_i18n_editor.edit')}
            </Button>
          ) : undefined}
        />

        {canEdit ? (
          <section className="h-fit space-y-3 rounded-lg border bg-muted/20 p-4" aria-label={t('plugin_i18n_editor.edit')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium text-foreground">{t('plugin_i18n_editor.edit')}</h2>
              <div className="flex items-center gap-1.5">
                <Badge variant="secondary" className="gap-1">
                  <Languages className="size-3.5" aria-hidden="true" />
                  {active}
                </Badge>
                {selectedRow?.key ? (
                  <span className="text-xs text-muted-foreground">
                    {t('plugin_i18n_editor.currentVersion', { version: dbByKey.get(selectedRow.key)?.version ?? 0 })}
                  </span>
                ) : null}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="i18n-entry-key">{t('plugin_i18n_editor.key')}</Label>
              <Input id="i18n-entry-key" value={key} onChange={(event) => setKey(event.target.value)} placeholder={t('plugin_i18n_editor.key')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="i18n-entry-source">{t('plugin_i18n_editor.sourceLabel', { lang: baseLang })}</Label>
              <Textarea id="i18n-entry-source" value={selectedRow?.source ?? ''} readOnly rows={2} className="bg-muted/40 text-muted-foreground" />
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="i18n-entry-value">{t('plugin_i18n_editor.value')}</Label>
                <Button type="button" size="sm" variant="ghost" disabled={!aiReady || oneBusy || !selectedRow?.source} onClick={() => void onTranslateOne()}>
                  <Sparkles aria-hidden="true" />
                  {t('plugin_i18n_editor.actions.translateOne')}
                </Button>
              </div>
              <Textarea id="i18n-entry-value" value={value} onChange={(event) => setValue(event.target.value)} placeholder={t('plugin_i18n_editor.value')} rows={4} />
            </div>
            <Button disabled={!key.trim() || !active || save.isPending} onClick={onSaveManual}>
              {t('plugin_i18n_editor.save')}
            </Button>
          </section>
        ) : null}
      </div>
    </PageContainer>
  )
}
