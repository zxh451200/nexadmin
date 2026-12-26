import { lazy, Suspense, useState } from 'react'
import { History, Pencil, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { EmptyState } from '@/framework/components/EmptyState'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { useHeaderSort } from '@/framework/hooks/use-header-sort'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { fetchDefVersionXML, useDefs, useDefVersions, useDeleteDef, useDeleteDefs, useRollbackDef, useSaveDef, useTemplates, type WfDef } from './api'
import { formatTime } from './format'
import { BLANK_BPMN_XML } from './blank-bpmn'

// bpmn-js 体积较大，只在打开定义编辑器时加载，避免拖慢流程中心首屏。
const BpmnDesigner = lazy(() => import('./BpmnDesigner').then((m) => ({ default: m.BpmnDesigner })))

// ---- 流程定义（bpmn-js 建模） ----

export function DefList() {
  const { t, i18n } = useTranslation()
  const confirm = useConfirm()
  const [editing, setEditing] = useState<WfDef | 'new' | null>(null)
  const [versionsOf, setVersionsOf] = useState<WfDef | null>(null)
  const [page, setPage] = useState(1)
  const [pageSize] = useState(50)
  // 表头排序：默认新建在前（id DESC，与后端回退序一致），改排序回第一页
  const { sort, desc, sortProp } = useHeaderSort('id', true, () => setPage(1))
  // 勾选用独立状态：外层 selected 是「打开哪个实例详情」，与批量选择不是一回事。
  const [selectedDefs, setSelectedDefs] = useState<string[]>([])

  const defs = useDefs({ page, pageSize, sort, desc })
  const remove = useDeleteDef()
  const removeBatch = useDeleteDefs()
  const templates = useTemplates()

  const onDelete = async (d: WfDef) => {
    if (await confirm({ destructive: true, description: t('plugin_workflow.defDeleteConfirm', { name: d.name }) })) {
      try {
        await remove.mutateAsync(d.id)
        setSelectedDefs((s) => s.filter((id) => id !== d.id))
        toast.success(t('common.operateSuccess'))
      } catch {
        // 失败原因由 http 拦截器统一弹出
      }
    }
  }

  // 批量删：一次提交点名的 id，后端逐条走单条删除的判断并在一个事务里走完。
  // 在途实例按发起时存下的定义快照继续执行、历史版本与待办都不随定义删除（与单条一致），
  // deleted 是实删条数：越权/已被删掉的 id 不计入，一条都没删到时整批报 404 走失败分支。
  const onDeleteBatch = async (ids: string[]) => {
    if (!(await confirm({ destructive: true, description: t('plugin_workflow.defDeleteBatchConfirm', { count: ids.length }) }))) {
      return
    }
    try {
      const { deleted } = await removeBatch.mutateAsync(ids)
      setSelectedDefs([])
      toast.success(deleted < ids.length ? t('plugin_workflow.deletedPartial', { deleted, total: ids.length }) : t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const columns: Column<WfDef>[] = [
    {
      key: 'name',
      title: t('plugin_workflow.fields.defName'),
      sortKey: 'name',
      mobile: 'title',
      render: (d) => (
        <div className="min-w-0">
          <span className="font-medium text-foreground">{d.name}</span>
          <div className="max-w-[16rem] truncate text-xs text-muted-foreground" title={`${d.key} · v${d.version}`}>
            {d.key} · v{d.version}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      title: t('plugin_workflow.fields.status'),
      render: (d) => (
        <Badge variant={d.status === 'published' ? 'success' : d.status === 'disabled' ? 'destructive' : 'secondary'}>
          {t(`plugin_workflow.defStatus.${d.status}`)}
        </Badge>
      ),
    },
    {
      key: 'updatedAt',
      title: t('plugin_workflow.fields.updatedAt'),
      sortKey: 'updated_at',
      render: (d) => <span className="num text-xs text-muted-foreground">{formatTime(d.updatedAt, i18n.language)}</span>,
    },
  ]

  return (
    <div className="space-y-4">
      <DataTable
        columns={columns}
        data={defs.data?.list ?? []}
        rowKey="id"
        loading={defs.isLoading}
        isError={defs.isError}
        onRetry={() => void defs.refetch()}
        retrying={defs.isFetching}
        sort={sortProp}
        columnSettingsKey="plugin-workflow-defs"
        pagination={{ page, pageSize, total: defs.data?.total ?? 0, onChange: setPage }}
        emptyText={t('plugin_workflow.empty')}
        selection={{ selected: selectedDefs, onChange: setSelectedDefs }}
        batchActions={(ids) => (
          <Can perm="workflow:edit">
            <Button variant="destructive" size="sm" disabled={removeBatch.isPending} onClick={() => void onDeleteBatch(ids)}>
              <Trash2 aria-hidden="true" />
              {t('common.delete')}
            </Button>
          </Can>
        )}
        toolbar={
          <Can perm="workflow:edit">
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden="true" />
              {t('plugin_workflow.defCreate')}
            </Button>
          </Can>
        }
        rowActions={(d) => (
          <Can perm="workflow:edit">
            <Button variant="ghost" size="icon" aria-label={t('common.edit')} onClick={() => setEditing(d)}>
              <Pencil aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" aria-label={t('plugin_workflow.defVersions')} onClick={() => setVersionsOf(d)}>
              <History aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon" className="text-destructive" aria-label={t('common.delete')} onClick={() => void onDelete(d)}>
              <Trash2 aria-hidden="true" />
            </Button>
          </Can>
        )}
      />

      {editing ? (
        <DefEditor
          def={editing === 'new' ? null : editing}
          templates={templates.data ?? []}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <DefVersionsDialog def={versionsOf} onClose={() => setVersionsOf(null)} />
    </div>
  )
}

// ---- 定义版本历史 ----

function DefVersionsDialog({ def, onClose }: { def: WfDef | null; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const confirm = useConfirm()
  const rollback = useRollbackDef()
  const { data: versions = [], isLoading } = useDefVersions(def?.id)
  const [xml, setXml] = useState<{ version: number; text: string } | null>(null)
  const [loadingXml, setLoadingXml] = useState(false)

  const onView = async (version: number) => {
    if (xml?.version === version) {
      setXml(null)
      return
    }
    setLoadingXml(true)
    try {
      setXml({ version, text: await fetchDefVersionXML(def!.id, version) })
    } catch {
      // fetchDefVersionXML 是 silent 请求：这条 toast 是版本 XML 加载失败的唯一反馈，不能删
      toast.error(t('common.operateFailed'))
    } finally {
      setLoadingXml(false)
    }
  }

  const onRollback = async (version: number) => {
    if (!def || !(await confirm({ destructive: true, description: t('plugin_workflow.rollbackVersionConfirm', { version }) }))) return
    try {
      await rollback.mutateAsync({ id: def.id, version })
      toast.success(t('plugin_workflow.rollbackVersionDone', { version }))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog
      open={!!def}
      onOpenChange={(o) => !o && onClose()}
      title={`${t('plugin_workflow.defVersions')} · ${def?.name ?? ''}`}
      description={t('plugin_workflow.defVersionsHint', { version: def?.version ?? 0 })}
      size="lg"
      footer={
        <Button variant="outline" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {isLoading ? <p className="text-sm text-muted-foreground">{t('plugin_workflow.loading')}</p> : null}
      {!isLoading && versions.length === 0 ? (
        <EmptyState title={t('plugin_workflow.defVersionsEmpty')} />
      ) : null}
      <ul className="flex flex-col divide-y">
        {versions.map((v) => (
          <li key={v.version} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <span className="num w-12 font-medium">v{v.version}</span>
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{v.name}</span>
            <span className="num text-xs text-muted-foreground">{formatTime(v.updatedAt, i18n.language)}</span>
            <Button variant="ghost" size="sm" onClick={() => void onView(v.version)}>
              {xml?.version === v.version ? t('plugin_workflow.hideXml') : t('plugin_workflow.viewXml')}
            </Button>
            <Button variant="outline" size="sm" disabled={rollback.isPending} onClick={() => void onRollback(v.version)}>
              {t('plugin_workflow.rollbackVersion')}
            </Button>
          </li>
        ))}
      </ul>
      {loadingXml ? <p className="text-xs text-muted-foreground">{t('plugin_workflow.loading')}</p> : null}
      {xml ? (
        <pre className="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-3 text-xs">{xml.text}</pre>
      ) : null}
    </ResponsiveDialog>
  )
}

function DefEditor({
  def,
  templates,
  onClose,
}: {
  def: WfDef | null
  templates: { key: string; name: string; definition: { key: string }; xml?: string }[]
  onClose: () => void
}) {
  const { t } = useTranslation()
  const save = useSaveDef()
  const [name, setName] = useState(def?.name ?? '')
  const [key, setKey] = useState(def?.key ?? '')
  const [status, setStatus] = useState(def?.status ?? 'draft')
  const [templateKey, setTemplateKey] = useState('__blank')
  const [xml, setXml] = useState(def?.xml || BLANK_BPMN_XML)

  const submit = async () => {
    if (!name.trim() || !key.trim()) {
      toast.error(t('plugin_workflow.defNameKeyRequired'))
      return
    }
    if (!xml.trim()) {
      toast.error(t('plugin_workflow.designer.emptyDiagram'))
      return
    }
    try {
      await save.mutateAsync({
        id: def?.id,
        data: {
          key: key.trim(),
          name: name.trim(),
          status,
          // 定义以 XML 为准，由后端 ImportXML 解析；definition 仅作兼容字段。
          definition: def?.definition ?? { key: key.trim(), name: name.trim(), start: 'start', nodes: [], edges: [] },
          xml,
        },
      })
      toast.success(t('common.operateSuccess'))
      onClose()
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog side="right"
      open
      onOpenChange={(v) => !v && onClose()}
      title={def ? t('plugin_workflow.defEdit') : t('plugin_workflow.defCreate')}
      size="xl"
      className="space-y-4"
      // bpmn-js 替换菜单(.djs-popup)是 position:fixed + 视口坐标；DialogContent 的 translate 会为 fixed 子元素建立定位基准，把菜单偏移出弹窗。去掉 translate 改 margin 居中后恢复正常。
      contentClassName="[translate:none]! inset-0 m-auto h-fit"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={save.isPending}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-muted-foreground">
            {t('plugin_workflow.fields.defName')}
            <RequiredMark />
          </span>
          <Input required value={name} onChange={(e) => setName(e.target.value)} className="w-56" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-muted-foreground">
            {t('plugin_workflow.fields.defKey')}
            <RequiredMark />
          </span>
          <Input required value={key} onChange={(e) => setKey(e.target.value)} disabled={!!def} className="w-44 font-mono" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs text-muted-foreground">{t('plugin_workflow.fields.status')}</span>
          <SimpleSelect
            className="w-32"
            aria-label={t('plugin_workflow.fields.status')}
            value={status}
            onChange={(v) => setStatus(v as 'draft' | 'published' | 'disabled')}
            options={[
              { value: 'draft', label: t('plugin_workflow.defStatus.draft') },
              { value: 'published', label: t('plugin_workflow.defStatus.published') },
              { value: 'disabled', label: t('plugin_workflow.defStatus.disabled') },
            ]}
          />
        </label>
        {!def && templates.length > 0 ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted-foreground">{t('plugin_workflow.fromTemplate')}</span>
            <SimpleSelect
              className="w-44"
              aria-label={t('plugin_workflow.fromTemplate')}
              value={templateKey}
              onChange={(v) => {
                setTemplateKey(v)
                const tpl = templates.find((tp) => tp.key === v)
                if (tpl) {
                  setKey(tpl.definition.key)
                  setName(tpl.name)
                  if (tpl.xml) setXml(tpl.xml)
                }
              }}
              options={[
                { value: '__blank', label: t('plugin_workflow.fromTemplateBlank') },
                ...templates.map((tp) => ({ value: tp.key, label: tp.name })),
              ]}
            />
          </label>
        ) : null}
      </div>
      <Suspense
        fallback={
          <div className="flex h-[360px] items-center justify-center rounded-lg border bg-muted/20 text-sm text-muted-foreground md:h-[480px]">
            {t('plugin_workflow.loading')}
          </div>
        }
      >
        <BpmnDesigner xml={xml} onChange={setXml} />
      </Suspense>
    </ResponsiveDialog>
  )
}
