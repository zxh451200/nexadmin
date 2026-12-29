import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Download, ExternalLink, KeyRound, Loader2, PackagePlus, RefreshCw, Store, Trash2, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { usePermission } from '@/framework/auth/usePermission'
import { Alert, AlertDescription, AlertTitle } from '@/framework/ui/alert'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/framework/ui/card'
import { Skeleton } from '@/framework/ui/skeleton'
import { Textarea } from '@/framework/ui/textarea'
import { PluginFilterBar } from './FilterBar'
import { LicenseDialog } from './LicenseDialog'
import {
  MARKET_KEY,
  pageInstanceId,
  serverState,
  useInstallPlugin,
  useInstallPluginBatch,
  useCheckPluginUpdates,
  useMarketEnvironment,
  useMarket,
  useMarketJob,
  useRebuildServer,
  useRemovePlugin,
  type MarketEntry,
  type PluginEdition,
  type PluginInfo,
  type PluginStatus,
} from './api'

const PENDING_LICENSE = (id: string) => `market-pending-license:${id}`

/** pro 插件安装确认：可顺手粘贴授权文本；服务自重启恢复后自动弹出导入（sessionStorage 跨刷新桥接）。 */
function InstallDialog({
  entry,
  onClose,
  onConfirm,
}: {
  entry: MarketEntry | null
  onClose: () => void
  onConfirm: (license: string) => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  useEffect(() => setText(''), [entry?.id])
  return (
    <ResponsiveDialog side="right"
      open={!!entry}
      onOpenChange={(o) => !o && onClose()}
      title={t('pluginMgr.market.installLicense.title', { name: entry?.name ?? '' })}
      description={t('pluginMgr.market.installLicense.desc')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => onConfirm(text.trim())}>{t('pluginMgr.market.installLicense.confirm')}</Button>
        </>
      }
    >
      <Textarea
        rows={7}
        className="num break-all"
        placeholder={t('pluginMgr.market.installLicense.placeholder')}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
    </ResponsiveDialog>
  )
}

/** 安装/移除/重建任务的进度对话框：滚动日志 + 状态推进；触发自重启后等待服务恢复再整页刷新。 */
function JobDialog({
  jobId,
  edition,
  onClose,
}: {
  jobId: string | null
  edition?: PluginEdition
  onClose: () => void
}) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const { data: job, isError } = useMarketJob(jobId)
  const [waitingRestart, setWaitingRestart] = useState(false)
  const [restartTimedOut, setRestartTimedOut] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!jobId || restartTimedOut) return
    if (job?.state === 'failed' || job?.state === 'done') setWaitingRestart(false)
    else if (job?.state === 'restarting' || (!job && isError)) setWaitingRestart(true)
  }, [jobId, job, isError, restartTimedOut])

  useEffect(() => {
    if (!waitingRestart) return
    let stop = false
    let timer: number | undefined
    const deadline = Date.now() + 90_000
    const tick = async () => {
      const status = await serverState()
      const before = await pageInstanceId()
      if (stop) return
      if (status.alive && before && status.instanceId && status.instanceId !== before) {
        window.location.reload()
        return
      }
      if (Date.now() >= deadline) {
        setRestartTimedOut(true)
        setWaitingRestart(false)
        return
      }
      timer = window.setTimeout(tick, 2500)
    }
    void tick()
    return () => {
      stop = true
      window.clearTimeout(timer)
    }
  }, [waitingRestart])

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [job?.log.length])

  useEffect(() => {
    if (job?.state === 'done' || job?.state === 'failed') void qc.invalidateQueries({ queryKey: MARKET_KEY })
  }, [job?.state, qc])

  const stateNode = restartTimedOut || (isError && !waitingRestart) ? (
    <div className="flex flex-col gap-2 text-sm text-destructive">
      {t(restartTimedOut ? 'pluginMgr.market.job.restartTimeout' : 'pluginMgr.market.job.requestFailed')}
      <Button size="sm" variant="outline" className="self-start" onClick={() => window.location.reload()}>
        {t('pluginMgr.market.job.verify')}
      </Button>
    </div>
  ) : waitingRestart ? (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {t('pluginMgr.market.job.restarting')}
    </div>
  ) : job?.state === 'done' ? (
    <div className="flex items-center gap-2 text-sm">
      <CheckCircle2 className="h-4 w-4 text-primary" aria-hidden="true" />
      {t('pluginMgr.market.job.done')}
    </div>
  ) : job?.state === 'failed' ? (
    <div className="flex items-center gap-2 text-sm text-destructive">
      <XCircle className="h-4 w-4" aria-hidden="true" />
      {t('pluginMgr.market.job.failed')}
    </div>
  ) : (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      {t('pluginMgr.market.job.running')}
    </div>
  )

  return (
    <ResponsiveDialog
      open={!!jobId}
      onOpenChange={(o) => !o && !waitingRestart && onClose()}
      title={t('pluginMgr.market.job.title')}
      description={t('pluginMgr.market.job.desc')}
      footer={
        <Button variant="outline" size="sm" disabled={waitingRestart} onClick={onClose}>
          {t('pluginMgr.market.job.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {stateNode}
        {edition ? (
          <p className="text-xs text-muted-foreground">
            {t(edition === 'pro' ? 'pluginMgr.market.job.proNote' : 'pluginMgr.market.job.freeNote')}
          </p>
        ) : null}
        <div ref={logRef} className="max-h-72 overflow-y-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
          {(job?.log ?? []).map((line, i) => (
            <div key={i} className="whitespace-pre-wrap break-all text-muted-foreground">
              {line}
            </div>
          ))}
          {!job?.log?.length ? <span className="text-muted-foreground">{t('pluginMgr.market.job.empty')}</span> : null}
        </div>
      </div>
    </ResponsiveDialog>
  )
}

const STATUS_LABEL: Record<string, string> = {
  active: 'pluginMgr.status.active',
  unlicensed: 'pluginMgr.status.unlicensed',
  expired: 'pluginMgr.status.expired',
  invalid: 'pluginMgr.status.invalid',
  revoked: 'pluginMgr.status.revoked',
  disabled: 'pluginMgr.status.disabled',
}

// isNewer 比较市场目录版本与已装版本（按段逐段数值比较，段数不齐按 0 补）；
// 任何一端缺版本号都不算「有更新」，避免目录缺字段时误报。
function isNewer(catalog?: string, installed?: string): boolean {
  if (!catalog || !installed || catalog === installed) return false
  const a = catalog.split('.').map((x) => Number(x) || 0)
  const b = installed.split('.').map((x) => Number(x) || 0)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0)
  }
  return false
}

export default function MarketTab({ focus = '', active = true }: { focus?: string; active?: boolean }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const { has } = usePermission()
  const canInstall = has('plugin:install')
  const canLicense = has('plugin:license')
  const { data = [], isLoading, isError, refetch } = useMarket(active)
  const install = useInstallPlugin()
  const batch = useInstallPluginBatch()
  const checkUpdates = useCheckPluginUpdates()
  const environment = useMarketEnvironment(active)
  const remove = useRemovePlugin()
  const rebuild = useRebuildServer()
  const [jobId, setJobId] = useState<string | null>(null)
  const [jobEdition, setJobEdition] = useState<PluginEdition | null>(null)
  const [keyword, setKeyword] = useState(focus)
  // 已挂载时再次从深链进入：同步搜索词到新插件
  useEffect(() => {
    if (focus) setKeyword(focus)
  }, [focus])
  const [category, setCategory] = useState('')
  const [edition, setEdition] = useState('')
  const [installTarget, setInstallTarget] = useState<MarketEntry | null>(null)
  const [allowModified, setAllowModified] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [licenseTarget, setLicenseTarget] = useState<PluginInfo | null>(null)
  const [licensePrefill, setLicensePrefill] = useState('')
  const uploadRef = useRef<HTMLInputElement | null>(null)
  const busy = install.isPending || batch.isPending || checkUpdates.isPending || remove.isPending || rebuild.isPending || uploading
  const canBuild = environment.data?.ready === true

  // 本地 zip 上传安装：走与市场安装相同的 job 链路（安装 → 重建 → 自重启），
  // jobId 回来后弹任务对话框看实时日志；重启后按实例 ID 自动整页刷新。
  const onUpload = async (file: File) => {
    if (!canBuild || busy) return
    if (!file.name.toLowerCase().endsWith('.zip')) {
      toast.error(t('pluginMgr.market.upload.zipOnly'))
      return
    }
    if (file.size > 64 * 1024 * 1024) {
      toast.error(t('pluginMgr.market.upload.tooLarge', { size: 64 }))
      return
    }
    if (!(await confirm({ description: t('pluginMgr.market.confirmRestart') }))) return
    setUploading(true)
    const fd = new FormData()
    fd.append('file', file)
    try {
      const res = await import('@/framework/request/http').then(({ api }) =>
        api.post<{ jobId: string }>('/plugins/market/upload', fd, { timeout: 60_000 }),
      )
      setJobEdition(null)
      setJobId(res.jobId)
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    } finally {
      setUploading(false)
    }
  }

  // 重启恢复后：有待导入授权的插件（sessionStorage 桥）且状态为未授权 → 自动弹出导入。
  useEffect(() => {
    if (!data.length) return
    const pending = data.find(
      (e) => e.installedVersion && e.status === 'unlicensed' && sessionStorage.getItem(PENDING_LICENSE(e.id)),
    )
    if (!pending) return
    const content = sessionStorage.getItem(PENDING_LICENSE(pending.id)) ?? ''
    sessionStorage.removeItem(PENDING_LICENSE(pending.id))
    setLicensePrefill(content)
    setLicenseTarget({
      id: pending.id, name: pending.name, version: pending.installedVersion ?? '', edition: pending.edition,
      status: 'unlicensed', customer: '', expiresAt: null, reason: '',
    })
  }, [data])

  const categories = useMemo(() => {
    const set = new Set<string>()
    data.forEach((e) => e.category && set.add(e.category))
    return Array.from(set)
  }, [data])

  const outdated = useMemo(() => data.filter((e) => e.installed && !e.bundled && !e.needRestart && isNewer(e.version, e.installedVersion)), [data])

  const entries = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    return data.filter((e) => {
      if (category && e.category !== category) return false
      if (edition && e.edition !== edition) return false
      if (!kw) return true
      return (
        e.name.toLowerCase().includes(kw) ||
        e.id.toLowerCase().includes(kw) ||
        (e.description ?? '').toLowerCase().includes(kw)
      )
    })
  }, [data, keyword, category, edition])

  const confirmChanges = async (entries: MarketEntry[]): Promise<boolean | null> => {
    const status = await checkUpdates.mutateAsync(entries.map((e) => e.id))
    const changed = entries.filter((e) => status[e.id]?.exists && (status[e.id].modified || !status[e.id].baselineKnown))
    if (!changed.length) return false
    return (await confirm({ description: t('pluginMgr.market.modifiedConfirm', { names: changed.map((e) => e.name).join(', ') }) })) ? true : null
  }

  const onInstall = async (e: MarketEntry) => {
    if (!canBuild || busy) return
    try {
      const allow = await confirmChanges([e])
      if (allow === null) return
      if (e.edition === 'pro') {
        setAllowModified(allow)
        setInstallTarget(e)
        return
      }
      if (!(await confirm({ description: t('pluginMgr.market.confirmRestart') }))) return
      setJobEdition('free')
      install.mutate(
        { id: e.id, force: e.installed, allowModified: allow },
        { onSuccess: (res) => setJobId(res.jobId) },
      )
    } catch { return }
  }

  const onInstallConfirm = (e: MarketEntry, license: string) => {
    if (license) sessionStorage.setItem(PENDING_LICENSE(e.id), license)
    setInstallTarget(null)
    setJobEdition('pro')
    install.mutate(
      { id: e.id, force: e.installed, allowModified },
      { onSuccess: (res) => setJobId(res.jobId) },
    )
  }

  const onRemove = async (e: MarketEntry) => {
    if (!canBuild || busy) return
    if (!(await confirm({ destructive: true, description: t('pluginMgr.market.remove.confirm', { name: e.name }) }))) return
    setJobEdition(null)
    remove.mutate({ id: e.id }, { onSuccess: (res) => setJobId(res.jobId) })
  }

  // 内置插件在市场页唯一可做的动作是导授权——装/卸都要对源码目录动手，不给。
  const onLicense = (e: MarketEntry) => {
    setLicensePrefill('')
    setLicenseTarget({
      id: e.id,
      name: e.name,
      version: e.installedVersion ?? e.version ?? '',
      edition: e.edition,
      status: (e.status || 'unlicensed') as PluginStatus,
      customer: '',
      expiresAt: null,
      reason: '',
    })
  }

  const onUpdateAll = async () => {
    if (!canBuild || busy || !outdated.length) return
    try {
      const allow = await confirmChanges(outdated)
      if (allow === null) return
      if (!(await confirm({ description: t('pluginMgr.market.updateAll.confirm', { count: outdated.length }) }))) return
      setJobEdition(null)
      batch.mutate(
        { ids: outdated.map((e) => e.id), allowModified: allow },
        { onSuccess: (res) => setJobId(res.jobId) },
      )
    } catch { return }
  }

  return (
    <div className="flex flex-col gap-4">
      <PluginFilterBar
        keyword={keyword}
        onKeyword={setKeyword}
        placeholder={t('pluginMgr.market.search')}
        category={category}
        onCategory={setCategory}
        categories={categories}
        edition={edition}
        onEdition={setEdition}
        trailing={
          canInstall ? (
            <div className="flex items-center gap-2">
              {outdated.length > 0 ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canBuild || busy}
                  onClick={onUpdateAll}
                >
                  {t('pluginMgr.market.updateAll.button', { count: outdated.length })}
                </Button>
              ) : null}
              <input
                ref={uploadRef}
                type="file"
                accept=".zip,application/zip"
                aria-label={t('pluginMgr.market.upload.button')}
                className="sr-only"
                onChange={(e) => {
                  const f = (e.target.files ?? [])[0]
                  if (f) void onUpload(f)
                  if (uploadRef.current) uploadRef.current.value = ''
                }}
              />
              <Button size="sm" variant="outline" disabled={!canBuild || busy} onClick={() => uploadRef.current?.click()}>
                <PackagePlus className={install.isPending ? 'animate-spin' : ''} aria-hidden="true" />
                {t('pluginMgr.market.upload.button')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!canBuild || busy}
                onClick={() => void (async () => {
                  if (!(await confirm({ description: t('pluginMgr.market.confirmRestart') }))) return
                  setJobEdition(null)
                  rebuild.mutate(undefined, { onSuccess: (res) => setJobId(res.jobId) })
                })()}
              >
                <RefreshCw className={rebuild.isPending ? 'animate-spin' : ''} aria-hidden="true" />
                {t('pluginMgr.market.rebuild')}
              </Button>
            </div>
          ) : null
        }
      />

      <Alert variant={canBuild ? 'default' : 'warning'}>
        <div>
          <AlertTitle>{t(canBuild ? 'pluginMgr.market.environment.ready' : 'pluginMgr.market.environment.unavailable')}</AlertTitle>
          <AlertDescription>
            <p>{t('pluginMgr.market.environment.guidance')}</p>
            {environment.isLoading ? <p>{t('pluginMgr.market.environment.checking')}</p> : null}
            {environment.isError ? <p>{t('pluginMgr.market.environment.failed')}</p> : null}
            {environment.data?.issues.map((issue) => <p key={issue}>{t(`pluginMgr.market.environment.issue.${issue}`, { defaultValue: issue })}</p>)}
            {!canBuild ? <Button size="sm" variant="outline" className="mt-2" onClick={() => void environment.refetch()}>{t('pluginMgr.market.retry')}</Button> : null}
          </AlertDescription>
        </div>
      </Alert>
      {entries.some((e) => e.bundled) ? (
        <p className="text-xs text-muted-foreground">{t('pluginMgr.market.bundledNote')}</p>
      ) : null}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-3 md:gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-44 w-full" />
          ))}
        </div>
      ) : isError ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            <XCircle className="mx-auto mb-3 h-6 w-6 text-destructive" aria-hidden="true" />
            <p>{t('pluginMgr.market.error')}</p>
            <Button className="mt-3" size="sm" variant="outline" onClick={() => void refetch()}>
              {t('pluginMgr.market.retry')}
            </Button>
          </CardContent>
        </Card>
      ) : entries.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            <Store className="mx-auto mb-3 h-6 w-6" aria-hidden="true" />
            {data.length === 0 ? t('pluginMgr.market.empty') : t('pluginMgr.market.nomatch')}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {entries.map((e) => (
            <Card key={e.id} className="flex flex-col">
              <CardHeader className="pb-2">
                <CardTitle className="flex flex-wrap items-center gap-2 text-base font-medium">
                  <span className="min-w-0 truncate">{e.name}</span>
                  {e.version ? <span className="num text-xs font-normal text-muted-foreground">v{e.version}</span> : null}
                  {/* 目录里的 price（「待定」「¥299」）不再上屏：报价是商务侧的事，
                      用户要看的是免费还是专业档——右上角徽章与「免费/收费」筛选就是这个口径。 */}
                  {isNewer(e.version, e.installedVersion) ? (
                    <Badge variant="warning">{t('pluginMgr.market.updateAvailable', { version: e.version })}</Badge>
                  ) : null}
                  <Badge variant={e.edition === 'pro' ? 'info' : 'secondary'} className="ms-auto">
                    {t(`pluginMgr.edition.${e.edition}`)}
                  </Badge>
                </CardTitle>
                {e.description ? <p className="line-clamp-2 text-sm text-muted-foreground">{e.description}</p> : null}
              </CardHeader>
              <CardContent className="flex flex-1 flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {e.category ? <Badge variant="outline">{t(`pluginMgr.market.category.${e.category}`, e.category)}</Badge> : null}
                  {e.installed ? (
                    <Badge variant="success">{t('pluginMgr.market.installed')}</Badge>
                  ) : e.bundled ? (
                    <Badge variant="outline">{t('pluginMgr.market.bundled')}</Badge>
                  ) : null}
                  {e.needRestart ? <Badge variant="warning">{t('pluginMgr.market.pendingActivation')}</Badge> : null}
                  {e.sourceVersion && e.sourceVersion !== e.installedVersion ? (
                    <span className="text-xs text-muted-foreground">{t('pluginMgr.market.versions', { source: e.sourceVersion, running: e.installedVersion || '—' })}</span>
                  ) : null}
                  {e.installedVersion && e.status && STATUS_LABEL[e.status] ? (
                    <Badge variant="secondary">{t(STATUS_LABEL[e.status])}</Badge>
                  ) : null}
                  {e.repo ? (
                    <a
                      className="ms-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                      href={`https://github.com/${e.repo}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {e.repo}
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  ) : null}
                </div>
                {e.bundled ? (
                  // 内置插件不给「重装覆盖 / 卸载」：那是对源码目录动手，正确路径是改代码后重建；
                  // 卡片上只留真正能做的动作。
                  canLicense && e.edition === 'pro' ? (
                    <Button size="sm" variant="outline" className="mt-auto self-start" onClick={() => onLicense(e)}>
                      <KeyRound aria-hidden="true" />
                      {t('pluginMgr.license.action')}
                    </Button>
                  ) : null
                ) : canInstall ? (
                  <div className="mt-auto flex gap-2">
                    <Button size="sm" disabled={!canBuild || busy || e.needRestart} onClick={() => void onInstall(e)}>
                      {install.isPending ? (
                        <Loader2 className="animate-spin" aria-hidden="true" />
                      ) : (
                        <Download aria-hidden="true" />
                      )}
                      {e.installed ? t('pluginMgr.market.update') : t('pluginMgr.market.install')}
                    </Button>
                    {e.installed ? (
                      <Button size="sm" variant="outline" disabled={!canBuild || busy} onClick={() => onRemove(e)}>
                        <Trash2 aria-hidden="true" />
                        {t('pluginMgr.market.remove')}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <JobDialog
        key={jobId ?? 'idle'}
        jobId={jobId}
        edition={jobEdition ?? undefined}
        onClose={() => {
          setJobId(null)
          setJobEdition(null)
        }}
      />
      <InstallDialog
        entry={installTarget}
        onClose={() => setInstallTarget(null)}
        onConfirm={(license) => installTarget && onInstallConfirm(installTarget, license)}
      />
      <LicenseDialog plugin={licenseTarget} initialContent={licensePrefill} onOpenChange={(o) => !o && setLicenseTarget(null)} />
    </div>
  )
}
