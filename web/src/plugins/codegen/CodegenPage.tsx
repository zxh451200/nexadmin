import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Database, Download, FileDown, FolderInput, Pencil, Plus, RefreshCw, Save, Trash2, Upload } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSearchParams } from 'react-router-dom'
import { fmtDateTime } from '@/framework/modules/oper-log/format'
import { Can } from '@/framework/auth/Can'
import { usePermission } from '@/framework/auth/usePermission'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { EmptyState } from '@/framework/components/EmptyState'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { hasActiveFilterValues } from '@/framework/components/table/use-client-filter'
import { FilterBar } from '@/framework/components/FilterBar'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import { Input } from '@/framework/ui/input'
import { Label } from '@/framework/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import {
  GO_MODULE_RE,
  MODULE_RE,
  useColumns,
  useConfigs,
  useDeleteConfig,
  useDeleteConfigs,
  saveBlob,
  useDownload,
  useInstall,
  useInstallPlan,
  useMeta,
  usePreview,
  useRenameConfig,
  useRollbackInstall,
  useSaveConfig,
  useSchema,
  useTables,
  type ColumnConfig,
  type GenOutput,
  type GenProfile,
  type GenRequest,
  type InstallResult,
  type SaveConfigReq,
  type SavedGenConfig,
  type SubTableSpec,
  type TableDef,
  type TableInfo,
  type TableSchema,
} from './api'
import { ColumnsStep } from './ColumnsStep'
import { DefineTableDialog } from './DefineTableDialog'
import { PreviewStep } from './PreviewStep'
import { SubStep } from './SubStep'

type Step = 'table' | 'config' | 'preview'
type Source = { kind: 'table'; name: string } | { kind: 'define'; def: TableDef }

// 向导草稿存在 sessionStorage：刷新或切走再回来不丢配置；关标签页即清。
const DRAFT_KEY = 'nexadmin:codegen:draft'
interface Draft {
  step: Step
  source: Source
  cfg: ColumnConfig[]
  module: string
  goModule: string
  profile: GenProfile
  sub?: SubTableSpec
}

export default function CodegenPage() {
  const { t, i18n } = useTranslation()
  // 保存的配置在 plg_codegen_config（没有 tenant_id），install 写进项目根目录：都不属于某个租户。
  const { isPlatform } = usePermission()
  const confirm = useConfirm()
  const [step, setStep] = useState<Step>('table')
  const [draft, setDraft] = useState('')
  const [keyword, setKeyword] = useState('')
  const [source, setSource] = useState<Source>()
  const [defined, setDefined] = useState<TableSchema>()
  const [module, setModule] = useState('')
  const [goModule, setGoModule] = useState('')
  const [profile, setProfile] = useState<GenProfile>('full')
  const [cfg, setCfg] = useState<ColumnConfig[]>([])
  const [output, setOutput] = useState<GenOutput | undefined>()
  const [dirty, setDirty] = useState(false)
  const [doneOpen, setDoneOpen] = useState(false)
  const [defineOpen, setDefineOpen] = useState(false)
  // 载入已保存配置：等 schema 到手后再覆盖推荐配置；nonce 让重复载入同一份也能触发。
  const [pending, setPending] = useState<{ sig: string; cfg: ColumnConfig[]; module?: string; goModule?: string; profile?: GenProfile; sub?: SubTableSpec; nonce: number }>()
  const [sub, setSub] = useState<SubTableSpec>()
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [installOpen, setInstallOpen] = useState(false)
  const [overwrite, setOverwrite] = useState(false)
  const [autoRegister, setAutoRegister] = useState(true)
  const [result, setResult] = useState<InstallResult>()
  const [resultOpen, setResultOpen] = useState(false)
  const [cfgKeyword, setCfgKeyword] = useState('')
  const [cfgPage, setCfgPage] = useState(1)
  const [cfgPageSize, setCfgPageSize] = useState(10)
  const [renameTarget, setRenameTarget] = useState<SavedGenConfig>()
  const [renameName, setRenameName] = useState('')
  const importRef = useRef<HTMLInputElement>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const install = useInstall()
  const rollbackInstall = useRollbackInstall()
  const renameConfig = useRenameConfig()
  const meta = useMeta()

  const tables = useTables()
  const schema = useColumns(source?.kind === 'table' ? source.name : undefined)
  const defineSchema = useSchema()
  const preview = usePreview()
  const download = useDownload()
  const configs = useConfigs()
  const saveConfig = useSaveConfig()
  const removeConfig = useDeleteConfig()
  const removeConfigs = useDeleteConfigs()
  // 勾选的是「已保存配置」那张表（可删实体）；上面的表列表只是选表入口，不能删。
  const [selectedCfgs, setSelectedCfgs] = useState<string[]>([])

  const loaded = source?.kind === 'define' ? defined : source?.kind === 'table' ? schema.data : undefined
  const sig = source ? (source.kind === 'define' ? `define:${source.def.name}` : `table:${source.name}`) : ''

  // 换表或重新读到列：默认重置为服务端推荐配置；载入中的保存配置优先，并丢弃旧的预览。
  useEffect(() => {
    if (!loaded) return
    if (pending && pending.sig === sig) {
      setCfg(pending.cfg)
      if (pending.module) setModule(pending.module)
      if (pending.goModule !== undefined) setGoModule(pending.goModule)
      if (pending.profile) setProfile(pending.profile)
      setSub(pending.sub)
      setPending(undefined)
      setOutput(undefined)
      setDirty(false)
      return
    }
    // pending 对不上当前表（例如加载中途换了表）就丢弃，避免下次重选这张表时套用旧配置
    setPending(undefined)
    setCfg(loaded.columns.map((c, i) => ({ ...c.config, sort: c.config.sort || i + 1 })))
    setModule(loaded.suggestedModule)
    setSub(undefined)
    setOutput(undefined)
    setDirty(false)
  }, [loaded, pending, sig])

  // 首次进入：有草稿就恢复到「配置列」一步（预览产物不恢复，重新预览即可）。
  const restoredRef = useRef(false)
  useEffect(() => {
    if (restoredRef.current) return
    restoredRef.current = true
    const urlTable = searchParams.get('table')
    const urlStep: Step = searchParams.get('step') === 'config' ? 'config' : 'table'
    let d: Draft | undefined
    try {
      const raw = sessionStorage.getItem(DRAFT_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Draft
        if (parsed && parsed.source && Array.isArray(parsed.cfg) && parsed.cfg.length > 0) d = parsed
      }
    } catch {
      // 草稿损坏或不可读：退回 URL 里的表名
    }
    if (!d) {
      if (urlTable) {
        setSource({ kind: 'table', name: urlTable })
        setStep(urlStep)
      }
      return
    }
    const stepBack: Step = d.step === 'preview' ? 'config' : d.step
    if (d.source.kind === 'table') {
      setSource(d.source)
      setPending({ sig: `table:${d.source.name}`, cfg: d.cfg, module: d.module, goModule: d.goModule, profile: d.profile, sub: d.sub, nonce: Date.now() })
      setStep(stepBack)
      return
    }
    const def = d.source.def
    defineSchema
      .mutateAsync({ define: def })
      .then((sc) => {
        setDefined(sc)
        setSource({ kind: 'define', def })
        setPending({ sig: `define:${def.name}`, cfg: d.cfg, module: d.module, goModule: d.goModule, profile: d.profile, sub: d.sub, nonce: Date.now() })
        setStep(stepBack)
      })
      .catch(() => {
        // 草稿里的表定义已失效：丢弃草稿，从第一步重新来
        try {
          sessionStorage.removeItem(DRAFT_KEY)
        } catch {
          // 忽略
        }
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 配置一变就写回草稿；cfg 还没到手（schema 加载中）时不写，免得把旧草稿冲成空配置。
  useEffect(() => {
    if (!source || cfg.length === 0) return
    const draft: Draft = { step: step === 'preview' ? 'config' : step, source, cfg, module, goModule, profile, sub }
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
    } catch {
      // 隐私模式或配额满：不阻塞向导
    }
  }, [source, cfg, module, goModule, profile, sub, step])

  // 当前步骤与所选表同步到 URL（刷新 / 分享链接至少回到同一张表），用 replace 避免污染历史记录。
  useEffect(() => {
    const next = new URLSearchParams(searchParams)
    if (source?.kind === 'table') next.set('table', source.name)
    else next.delete('table')
    const urlStep = step === 'preview' ? 'config' : step
    if (urlStep === 'table') next.delete('step')
    else next.set('step', urlStep)
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true })
  }, [source, step, searchParams, setSearchParams])

  const moduleError = module && !MODULE_RE.test(module) ? t('plugin_codegen.errors.module') : undefined
  const goModuleError = goModule && !GO_MODULE_RE.test(goModule) ? t('plugin_codegen.errors.goModule') : undefined
  const canPreview = !!source && !!loaded && !!module && !moduleError && (profile === 'frontend' || !goModuleError)
  const registerText = result?.registered
    ? t('plugin_codegen.install.registerDone')
    : result?.registerNote === 'already'
      ? t('plugin_codegen.install.registerAlready')
      : result?.registerNote === 'no_file'
        ? t('plugin_codegen.install.registerNoFile')
        : result?.registerNote === 'no_markers'
          ? t('plugin_codegen.install.registerNoMarkers')
          : result?.registerNote === 'failed'
            ? t('plugin_codegen.install.registerFailed', { error: result.registerError ?? '' })
            : ''

  const request = (): GenRequest => {
    const base = { module, goModule: goModule || undefined, profile, columns: cfg, sub: sub?.foreignKey ? sub : undefined }
    return source?.kind === 'define'
      ? { ...base, define: source.def }
      : { ...base, table: source?.kind === 'table' ? source.name : '' }
  }
  const requestKey = JSON.stringify(request())
  useEffect(() => {
    setOutput(undefined)
  }, [requestKey])
  const discardChanges = async () => !dirty || confirm({ description: t('plugin_codegen.unsavedConfirm') })
  const installPlan = useInstallPlan({ ...request(), overwrite, register: profile !== 'frontend' && autoRegister }, installOpen)
  const validationOK = output?.validation?.ok !== false
  const installAllowed = meta.data?.installEnabled !== false

  const onPreview = async () => {
    try {
      setOutput(await preview.mutateAsync(request()))
      setStep('preview')
    } catch {
      // 错误提示由请求层统一弹出
    }
  }

  const onDownload = async () => {
    try {
      await download.mutateAsync(request())
      toast.success(t('plugin_codegen.downloaded'))
      setDoneOpen(true)
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const onInstall = async (ow = overwrite) => {
    try {
      const res = await install.mutateAsync({ ...request(), overwrite: ow, register: profile !== 'frontend' && autoRegister })
      setOverwrite(ow)
      setInstallOpen(false)
      setResult(res)
      setResultOpen(true)
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const onDefine = async (def: TableDef) => {
    if (!(await discardChanges())) return
    try {
      const sc = await defineSchema.mutateAsync({ define: def })
      setSource({ kind: 'define', def })
      setDefined(sc)
      setDefineOpen(false)
      setStep('config')
      setDirty(false)
    } catch {
      // 错误提示由请求层统一弹出
    }
  }

  const pickTable = async (name: string) => {
    if (!(await discardChanges())) return
    setSource({ kind: 'table', name })
    setStep('config')
    setDirty(false)
  }

  // 载入已保存配置：先补齐 schema（define 要重新合成一次），schema 到手后 effect 里覆盖配置。
  const loadConfig = async (c: SavedGenConfig) => {
    if (!(await discardChanges())) return
    try {
      if (c.define) {
        const sc = await defineSchema.mutateAsync({ define: c.define })
        setDefined(sc)
        setSource({ kind: 'define', def: c.define })
      } else {
        setSource({ kind: 'table', name: c.table })
      }
      setPending({
        sig: c.define ? `define:${c.define.name}` : `table:${c.table}`,
        cfg: (c.columns ?? []).map((x, i) => ({ ...x, sort: x.sort || i + 1 })),
        module: c.module,
        goModule: c.goModule,
        profile: c.profile,
        sub: c.sub,
        nonce: Date.now(),
      })
      setStep('config')
      setDirty(false)
    } catch {
      setPending(undefined)
      toast.error(t('common.operateFailed'))
    }
  }

  const onSave = async () => {
    const name = saveName.trim()
    if (!name) return
    if (savedConfigs.some((c) => c.name === name)) {
      if (!(await confirm({ description: t('plugin_codegen.saved.overwriteConfirm', { name }) }))) return
    }
    try {
      await saveConfig.mutateAsync({
        name,
        module,
        goModule: goModule || undefined,
        profile,
        table: source?.kind === 'table' ? source.name : undefined,
        define: source?.kind === 'define' ? source.def : undefined,
        columns: cfg,
        sub: sub?.foreignKey ? sub : undefined,
      })
      setSaveOpen(false)
      toast.success(t('plugin_codegen.saved.saved', { name }))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const onDeleteConfig = async (c: SavedGenConfig) => {
    if (await confirm({ destructive: true, description: t('plugin_codegen.saved.deleteConfirm', { name: c.name }) })) {
      try {
        await removeConfig.mutateAsync(c.id)
        setSelectedCfgs((s) => s.filter((id) => id !== c.id))
        toast.success(t('common.operateSuccess'))
      } catch {
        toast.error(t('common.operateFailed'))
      }
    }
  }

  // 批量删：一次提交点名的 id。后端一条 DELETE 只动这些 id，deleted 是实删条数
  // （已被别人删掉的不计入，一条都没删到时报 404 走失败分支），据实提示不写成「全部删除成功」。
  const onDeleteConfigBatch = async (ids: string[]) => {
    if (!(await confirm({ destructive: true, description: t('plugin_codegen.saved.deleteBatchConfirm', { count: ids.length }) }))) {
      return
    }
    try {
      const { deleted } = await removeConfigs.mutateAsync(ids)
      setSelectedCfgs([])
      toast.success(deleted < ids.length ? t('plugin_codegen.saved.deletedPartial', { deleted, total: ids.length }) : t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const onRollback = async () => {
    if (!result?.backupDir) return
    if (!(await confirm({ destructive: true, description: t('plugin_codegen.install.rollbackConfirm') }))) return
    try {
      const res = await rollbackInstall.mutateAsync(result.backupDir)
      toast.success(t('plugin_codegen.install.rollbackDone', { restored: res.restored.length, removed: res.removed.length, skipped: res.skipped.length }))
      setResultOpen(false)
    } catch {
      // 失败原因（备份目录无效等）由请求层统一弹出
    }
  }

  const onRename = async () => {
    if (!renameTarget) return
    const name = renameName.trim()
    if (!name) return
    try {
      await renameConfig.mutateAsync({ id: renameTarget.id, name })
      setRenameTarget(undefined)
      toast.success(t('plugin_codegen.saved.renameDone', { name }))
    } catch {
      // 重名冲突等错误由请求层统一提示
    }
  }

  const onExportConfigs = () => {
    const rows = savedConfigs.map(({ name, module, goModule, profile, table, define, columns, sub }) => ({
      name, module, goModule, profile, table, define, columns, sub,
    }))
    saveBlob(new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }), 'codegen-configs.json')
  }

  const onImportFile = async (file: File) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(await file.text())
    } catch {
      toast.error(t('plugin_codegen.saved.importInvalid'))
      return
    }
    if (!Array.isArray(parsed)) {
      toast.error(t('plugin_codegen.saved.importInvalid'))
      return
    }
    const items = parsed.filter(
      (r): r is SaveConfigReq => !!r && typeof r === 'object' && typeof (r as SaveConfigReq).name === 'string' && typeof (r as SaveConfigReq).module === 'string',
    )
    if (items.length === 0) {
      toast.error(t('plugin_codegen.saved.importInvalid'))
      return
    }
    if (!(await confirm({ description: t('plugin_codegen.saved.importConfirm', { count: items.length }) }))) return
    let done = 0
    for (const it of items) {
      try {
        await saveConfig.mutateAsync({
          name: it.name, module: it.module, goModule: it.goModule, profile: it.profile ?? 'full',
          table: it.table, define: it.define, columns: it.columns, sub: it.sub,
        })
        done++
      } catch {
        // 单条失败不阻断其余配置，最后按实际成功数提示
      }
    }
    toast.success(t('plugin_codegen.saved.importDone', { count: done }))
  }

  const allTables = tables.data ?? []
  const rows = allTables.filter((x) => x.name.includes(keyword.trim().toLowerCase()))
  const tableColumns: Column<TableInfo>[] = [
    { key: 'name', title: t('plugin_codegen.tables.name'), mobile: 'title', render: (r) => <span className="font-mono text-sm">{r.name}</span> },
  ]
  const savedConfigs = configs.data ?? []
  const cfgQuery = cfgKeyword.trim().toLowerCase()
  const filteredConfigs = cfgQuery
    ? savedConfigs.filter((c) => {
        const tableName = c.define ? `biz_${c.define.name}` : c.table
        return c.name.toLowerCase().includes(cfgQuery) || c.module.toLowerCase().includes(cfgQuery) || tableName.toLowerCase().includes(cfgQuery)
      })
    : savedConfigs
  const cfgPageCount = Math.max(1, Math.ceil(filteredConfigs.length / cfgPageSize))
  const safeCfgPage = Math.min(cfgPage, cfgPageCount)
  const pagedConfigs = filteredConfigs.slice((safeCfgPage - 1) * cfgPageSize, safeCfgPage * cfgPageSize)
  const configColumns: Column<SavedGenConfig>[] = [
    { key: 'name', title: t('plugin_codegen.saved.name'), mobile: 'title', render: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'module', title: t('plugin_codegen.config.module'), render: (r) => <Badge variant="outline">{r.module}</Badge> },
    {
      key: 'table',
      title: t('plugin_codegen.tables.name'),
      render: (r) => <span className="font-mono text-xs text-muted-foreground">{r.define ? `biz_${r.define.name}` : r.table}</span>,
    },
    {
      key: 'updatedAt',
      title: t('plugin_codegen.saved.updatedAt'),
      mobile: 'hidden',
      render: (r) => (r.updatedAt ? <span className="num text-xs text-muted-foreground">{fmtDateTime(r.updatedAt, i18n.language)}</span> : <span className="text-muted-foreground">-</span>),
    },
  ]

  return (
    <PageContainer>
      <PageHeader title={t('plugin_codegen.title')} description={t('plugin_codegen.description')} />
      <Tabs value={step} onValueChange={(v) => setStep(v as Step)} className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <TabsList>
            <TabsTrigger value="table">{t('plugin_codegen.steps.table')}</TabsTrigger>
            <TabsTrigger value="config" disabled={!source}>
              {t('plugin_codegen.steps.config')}
            </TabsTrigger>
            <TabsTrigger value="preview" disabled={!output}>
              {t('plugin_codegen.steps.preview')}
            </TabsTrigger>
          </TabsList>
          {dirty && source ? <Badge variant="warning">{t('plugin_codegen.unsaved')}</Badge> : null}
        </div>

        <TabsContent value="table" className="m-0 flex flex-col gap-4">
          {!tables.isError && !tables.isLoading && allTables.length === 0 ? (
            <EmptyState
              icon={<Database aria-hidden="true" />}
              title={t('plugin_codegen.tables.emptyTitle')}
              description={t('plugin_codegen.tables.emptyHint')}
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={() => setDefineOpen(true)}>
                    <Plus aria-hidden="true" />
                    {t('plugin_codegen.tables.new')}
                  </Button>
                  <Button variant="outline" onClick={() => void tables.refetch()}>
                    {t('plugin_codegen.tables.refresh')}
                  </Button>
                </div>
              }
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">{t('plugin_codegen.tables.hint')}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" onClick={() => void tables.refetch()} disabled={tables.isFetching}>
                    <RefreshCw className={tables.isFetching ? 'animate-spin' : undefined} aria-hidden="true" />
                    {t('plugin_codegen.tables.refresh')}
                  </Button>
                  <Button onClick={() => setDefineOpen(true)}>
                    <Plus aria-hidden="true" />
                    {t('plugin_codegen.tables.new')}
                  </Button>
                </div>
              </div>
              <FilterBar
                onSearch={() => setKeyword(draft)}
                onReset={() => {
                  setDraft('')
                  setKeyword('')
                }}
              >
                <Input
                  className="md:w-56"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={t('plugin_codegen.tables.search')}
                  aria-label={t('plugin_codegen.tables.search')}
                />
              </FilterBar>
              <DataTable
                columns={tableColumns}
                data={rows}
                rowKey="name"
                loading={tables.isLoading}
                isError={tables.isError}
                onRetry={() => void tables.refetch()}
                retrying={tables.isFetching}
                hasFilters={hasActiveFilterValues({ keyword })}
                pagination={false}
                emptyText={t('plugin_codegen.tables.empty')}
                onRowClick={(r) => pickTable(r.name)}
                rowActions={(r) => (
                  <Button variant="outline" size="sm" onClick={() => pickTable(r.name)}>
                    {t('plugin_codegen.tables.select')}
                  </Button>
                )}
              />
            </>
          )}
          <section className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-muted-foreground">{t('plugin_codegen.saved.title')}</p>
              <div className="flex flex-wrap items-center gap-2">
                {savedConfigs.length > 0 ? (
                  <Input
                    className="md:w-56"
                    value={cfgKeyword}
                    onChange={(e) => { setCfgKeyword(e.target.value); setCfgPage(1) }}
                    placeholder={t('plugin_codegen.saved.search')}
                    aria-label={t('plugin_codegen.saved.search')}
                  />
                ) : null}
                <Button variant="outline" size="sm" onClick={onExportConfigs} disabled={!savedConfigs.length}>
                  <FileDown aria-hidden="true" />
                  {t('plugin_codegen.saved.export')}
                </Button>
                <Can perm="codegen:edit">
                  <Button variant="outline" size="sm" onClick={() => importRef.current?.click()} disabled={!isPlatform}>
                    <Upload aria-hidden="true" />
                    {t('plugin_codegen.saved.import')}
                  </Button>
                </Can>
                <input
                  ref={importRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void onImportFile(f)
                  }}
                />
              </div>
            </div>
            <PlatformNotice />
            <DataTable
              columns={configColumns}
              data={pagedConfigs}
              rowKey="id"
              loading={configs.isLoading}
              isError={configs.isError}
              onRetry={() => void configs.refetch()}
              retrying={configs.isFetching}
              pagination={{ page: safeCfgPage, pageSize: cfgPageSize, total: filteredConfigs.length, onChange: (p, ps) => { setCfgPage(p); setCfgPageSize(ps) } }}
              hasFilters={!!cfgQuery}
              emptyText={cfgQuery ? t('common.emptyFiltered') : t('plugin_codegen.saved.empty')}
                selection={{ selected: selectedCfgs, onChange: setSelectedCfgs }}
                batchActions={(ids) => (
                  <Can perm="codegen:edit">
                    <Button variant="destructive" size="sm" disabled={!isPlatform || removeConfigs.isPending} onClick={() => void onDeleteConfigBatch(ids)}>
                      <Trash2 aria-hidden="true" />
                      {t('common.delete')}
                    </Button>
                  </Can>
                )}
              onRowClick={(r) => void loadConfig(r)}
              rowActions={(r) => (
                <>
                  <Button variant="outline" size="sm" onClick={() => void loadConfig(r)}>
                    {t('plugin_codegen.saved.load')}
                  </Button>
                  <Can perm="codegen:edit">
                    <Button variant="ghost" size="icon" aria-label={t('plugin_codegen.saved.rename')} title={t('plugin_codegen.saved.rename')} disabled={!isPlatform} onClick={() => { setRenameTarget(r); setRenameName(r.name) }}>
                      <Pencil aria-hidden="true" />
                    </Button>
                    <Button variant="ghost" size="icon" className="text-destructive" aria-label={t('common.delete')} disabled={!isPlatform} onClick={() => void onDeleteConfig(r)}>
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </Can>
                </>
              )}
            />
          </section>
        </TabsContent>

        <TabsContent value="config" className="m-0 flex flex-col gap-4">
          {loaded ? (
            <div className="flex flex-col gap-3">
              {source?.kind === 'define' ? (
                <p className="text-xs text-muted-foreground">{t(profile === 'frontend' ? 'plugin_codegen.define.frontendPendingHint' : 'plugin_codegen.define.pendingHint', { table: loaded.table })}</p>
              ) : null}
              <ColumnsStep
                schema={loaded}
                cfg={cfg}
                onCfgChange={(next) => { setCfg(next); setDirty(true) }}
                module={module}
                onModuleChange={(v) => { setModule(v); setDirty(true) }}
                goModule={goModule}
                onGoModuleChange={(v) => { setGoModule(v); setDirty(true) }}
                profile={profile}
                onProfileChange={(v) => { setProfile(v); setDirty(true) }}
                moduleError={moduleError}
                goModuleError={goModuleError}
                subSlot={
                  <SubStep tables={allTables} mainTable={loaded.table} value={sub} onChange={(v) => { setSub(v); setDirty(true); setOutput(undefined) }} />
                }
              />
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-muted-foreground">{schema.isError ? t('plugin_codegen.errors.load') : t('common.loading')}</p>
              {schema.isError ? (
                <Button variant="outline" size="sm" onClick={() => void schema.refetch()} disabled={schema.isFetching}>
                  {t('common.retry')}
                </Button>
              ) : null}
            </div>
          )}
          <PlatformNotice />
          <div className="flex flex-wrap justify-end gap-2">
            <Can perm="codegen:edit">
              <Button variant="outline" onClick={() => { setSaveName(module); setSaveOpen(true) }} disabled={!isPlatform || !canPreview}>
                <Save aria-hidden="true" />
                {t('plugin_codegen.action.saveConfig')}
              </Button>
            </Can>
            <Button variant="outline" onClick={() => setStep('table')}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
              {t('plugin_codegen.action.back')}
            </Button>
            <Button onClick={onPreview} disabled={!canPreview || preview.isPending}>
              {t('plugin_codegen.action.preview')}
              <ArrowRight className="rtl:rotate-180" aria-hidden="true" />
            </Button>
          </div>
        </TabsContent>

        <TabsContent value="preview" className="m-0 flex flex-col gap-4">
          {output ? <PreviewStep output={output} /> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={() => setStep('config')}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
              {t('plugin_codegen.action.back')}
            </Button>
            <Can perm="codegen:install">
              <Button variant="outline" onClick={() => { setOverwrite(false); setInstallOpen(true) }} disabled={!isPlatform || !installAllowed || !output || !validationOK}>
                <FolderInput aria-hidden="true" />
                {t('plugin_codegen.action.install')}
              </Button>
            </Can>
            <Can perm="codegen:download">
              <Button onClick={onDownload} disabled={!output || !validationOK || download.isPending}>
                <Download aria-hidden="true" />
                {t('plugin_codegen.action.download')}
              </Button>
            </Can>
          </div>
          {!installAllowed ? <p className="text-xs text-muted-foreground">{t('plugin_codegen.install.disabled')}</p> : null}
        </TabsContent>
      </Tabs>

      <DefineTableDialog open={defineOpen} onOpenChange={setDefineOpen} pending={defineSchema.isPending} onSubmit={onDefine} />

      <ResponsiveDialog side="right"
        open={saveOpen}
        onOpenChange={setSaveOpen}
        title={t('plugin_codegen.saved.saveTitle')}
        footer={
          <>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={() => void onSave()} disabled={!saveName.trim() || saveConfig.isPending}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="codegen-save-name">
            {t('plugin_codegen.saved.name')}
            <RequiredMark />
          </Label>
          <Input
            id="codegen-save-name"
            value={saveName}
            onChange={(e) => setSaveName(e.target.value)}
            maxLength={64}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') void onSave()
            }}
          />
          <p className="text-xs text-muted-foreground">{t('plugin_codegen.saved.saveHint')}</p>
        </div>
      </ResponsiveDialog>

      <ResponsiveDialog
        open={installOpen}
        onOpenChange={setInstallOpen}
        title={t('plugin_codegen.install.title')}
        footer={
          <>
            <Button variant="outline" onClick={() => setInstallOpen(false)}>{t('common.cancel')}</Button>
            <Button onClick={() => void onInstall()} disabled={install.isPending || installPlan.isFetching || !installPlan.data?.canInstall}>
              {t('plugin_codegen.action.install')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-muted-foreground">{t('plugin_codegen.install.desc')}</p>
          <label className="flex items-center gap-2">
            <Checkbox checked={overwrite} onCheckedChange={(v) => setOverwrite(v === true)} />
            {t('plugin_codegen.install.overwrite')}
          </label>
          <p className="text-xs text-muted-foreground">{t('plugin_codegen.install.overwriteHint')}</p>
          {profile !== 'frontend' ? (
            <>
              <label className="flex items-center gap-2">
                <Checkbox checked={autoRegister} onCheckedChange={(v) => setAutoRegister(v === true)} />
                {t('plugin_codegen.install.register')}
              </label>
              <p className="text-xs text-muted-foreground">{t('plugin_codegen.install.registerHint')}</p>
            </>
          ) : null}
          <p className="text-xs text-muted-foreground">{t(profile === 'frontend' ? 'plugin_codegen.install.frontendRestartHint' : 'plugin_codegen.install.restartHint')}</p>
          {installPlan.isFetching ? <p className="text-xs text-muted-foreground">{t('common.loading')}</p> : null}
          {installPlan.isError ? <p className="text-xs text-destructive">{t('plugin_codegen.install.planFailed')}</p> : null}
          {installPlan.data ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-col gap-1">
                <p className="text-xs text-muted-foreground">{t('plugin_codegen.install.resultRoot')}</p>
                <code className="break-all rounded bg-muted px-2 py-1 font-mono text-xs">{installPlan.data.root}</code>
              </div>
              {!installPlan.data.canInstall ? <p className="text-xs text-destructive">{t('plugin_codegen.install.planBlocked')}</p> : null}
              <ul className="max-h-72 divide-y divide-border overflow-y-auto overscroll-contain rounded-md border border-border">
                {installPlan.data.files.map((f) => (
                  <li key={f.path} className="flex flex-col gap-1 px-2 py-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="min-w-0 flex-1 break-all font-mono text-[11px]" dir="ltr">{f.path}</code>
                      <Badge variant={f.action === 'protected' ? 'destructive' : f.action === 'overwrite' || f.action === 'register' ? 'warning' : 'secondary'}>
                        {t(`plugin_codegen.install.actions.${f.action}`)}
                      </Badge>
                    </div>
                    {f.diff ? (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-muted-foreground">{t('plugin_codegen.install.diff')}</summary>
                        <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-[11px] leading-relaxed" dir="ltr">
                          {f.diff.split('\n').map((line, i) => (
                            <div
                              key={i}
                              className={
                                line.startsWith('+') && !line.startsWith('+++')
                                  ? 'text-success'
                                  : line.startsWith('-') && !line.startsWith('---')
                                    ? 'text-destructive'
                                    : line.startsWith('@@')
                                      ? 'text-muted-foreground'
                                      : undefined
                              }
                            >
                              {line || ' '}
                            </div>
                          ))}
                        </pre>
                      </details>
                    ) : null}
                  </li>
                ))}
              </ul>
              {installPlan.data.registerError ? <p className="break-all text-xs text-destructive">{installPlan.data.registerError}</p> : null}
            </div>
          ) : null}
        </div>
      </ResponsiveDialog>

      <ResponsiveDialog
        open={resultOpen}
        onOpenChange={setResultOpen}
        title={t('plugin_codegen.install.resultTitle')}
        description={t('plugin_codegen.install.resultSummary', {
          written: result?.written.length ?? 0,
          skipped: result?.skipped.length ?? 0,
          overwritten: result?.overwritten.length ?? 0,
        })}
        footer={
          <>
            {result?.backupDir ? (
              <Button variant="outline" onClick={() => void onRollback()} disabled={rollbackInstall.isPending}>
                {t('plugin_codegen.install.rollback')}
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => setResultOpen(false)}>{t('common.close')}</Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-sm">
          <div className="flex flex-col gap-1">
            <p className="text-xs text-muted-foreground">{t('plugin_codegen.install.resultRoot')}</p>
            <code className="break-all rounded bg-muted px-2 py-1 font-mono text-xs">{result?.root}</code>
          </div>
          {result?.backupDir ? (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted-foreground">{t('plugin_codegen.install.resultBackup')}</p>
              <code className="break-all rounded bg-muted px-2 py-1 font-mono text-xs">{result.backupDir}</code>
            </div>
          ) : null}
          <PathList title={t('plugin_codegen.install.resultWritten', { count: result?.written.length ?? 0 })} paths={result?.written ?? []} />
          {result && result.overwritten.length > 0 ? (
            <PathList title={t('plugin_codegen.install.resultOverwritten', { count: result.overwritten.length })} paths={result.overwritten} warn />
          ) : null}
          {result && result.skipped.length > 0 ? (
            <PathList title={t('plugin_codegen.install.resultSkipped', { count: result.skipped.length })} paths={result.skipped} warn />
          ) : null}
          {registerText ? <p className="text-xs text-muted-foreground">{registerText}</p> : null}
        </div>
      </ResponsiveDialog>

      <ResponsiveDialog
        open={!!renameTarget}
        onOpenChange={(open) => { if (!open) setRenameTarget(undefined) }}
        title={t('plugin_codegen.saved.renameTitle')}
        footer={
          <>
            <Button variant="outline" onClick={() => setRenameTarget(undefined)}>{t('common.cancel')}</Button>
            <Button onClick={() => void onRename()} disabled={!renameName.trim() || renameConfig.isPending}>
              {t('common.save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="codegen-rename-name">
            {t('plugin_codegen.saved.name')}
            <RequiredMark />
          </Label>
          <Input
            id="codegen-rename-name"
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            maxLength={64}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') void onRename()
            }}
          />
        </div>
      </ResponsiveDialog>

      <ResponsiveDialog
        open={doneOpen}
        onOpenChange={setDoneOpen}
        title={t('plugin_codegen.done.title')}
        description={t('plugin_codegen.done.description')}
        footer={<Button onClick={() => setDoneOpen(false)}>{t('common.confirm')}</Button>}
      >
        <ul className="flex flex-col gap-2 text-sm">
          {(output?.notes ?? []).map((n) => {
            const [head, tail] = t(`plugin_codegen.notes.${n.code}`).split('{{value}}')
            return (
              <li key={n.code}>
                {head}
                {n.value ? <code className="ms-2 rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{n.value}</code> : null}
                {tail}
              </li>
            )
          })}
        </ul>
      </ResponsiveDialog>
    </PageContainer>
  )
}

/** 安装回执里的路径清单：长路径折行，列表超高后独立滚动（不把弹窗撑到屏幕外）。 */
function PathList({ title, paths, warn }: { title: string; paths: string[]; warn?: boolean }) {
  if (paths.length === 0) return null
  return (
    <div className="flex flex-col gap-1">
      <p className={warn ? 'text-xs font-medium text-destructive' : 'text-xs font-medium'}>{title}</p>
      <ul className="max-h-40 overflow-y-auto overscroll-contain rounded-md border border-border p-2 font-mono text-[11px]">
        {paths.map((p) => (
          <li key={p} className="break-all">
            {p}
          </li>
        ))}
      </ul>
    </div>
  )
}
