import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, GripVertical, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Can } from '@/framework/auth/Can'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import { Card } from '@/framework/ui/card'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { Skeleton } from '@/framework/ui/skeleton'
import { cn } from '@/lib/utils'
import { ApiError } from '@/framework/request/http'
import { invalidateLanguagesCache } from '@/framework/i18n/init'
import { useAdminLanguages, useSaveLanguages, type LanguageRow } from './api'

/** 编辑期在 LanguageRow 上挂一个稳定 key：拖拽与未保存草稿都靠它认行。
 *  dirTouched=false 表示这是新增行且用户没动过方向：随代码自动推导（与服务端留空推导同规则），
 *  用户在 Select 里选过就置 true，此后不再自动改；从服务端加载的行是 undefined，永不自动改。 */
type EditableRow = LanguageRow & { rowId: string; dirTouched?: boolean }

const DRAFT_KEY = 'nex-language-draft'
let seq = 0
const nextId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}`

const emptyRow = (): EditableRow => ({
  rowId: nextId(), code: '', name: '', dir: '', default: false, htmlLang: '', ogLocale: '', prefix: '', dateFormat: '', enabled: true, dirTouched: false,
})

// 保存是整表替换：用固定字段顺序做指纹（忽略 rowId），避免对象键序不同造成“永远显示未保存”。
const signature = (rows: LanguageRow[]) =>
  rows
    .map((r) => [r.code, r.name, r.dir, r.default ? '1' : '0', r.htmlLang, r.ogLocale, r.prefix, r.dateFormat, r.enabled === false ? '0' : '1'].join('\u0001'))
    .join('\u0002')

// 与后端 core/languages.go 对齐：code 每段 2–8 位（zh-a 这类前端放过、后端会拒）；
// prefix 放行下划线——同语基撞码时后端按 en-US → en_gb 回退，前端不能把合法回退值判成非法。
const CODE_RE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/
const PREFIX_RE = /^[a-z0-9]+([-_][a-z0-9]+)*$/
// 与 core/languages.go reservedPrefixes 保持一致：这些首段已被 API/后台/静态资源/包市场占用。
const RESERVED_PREFIXES = new Set(['api', 'admin', 'assets', 'website-assets', 'plugins', 'website', 'system', 'internal'])

// RTL 语基与服务端 core/languages.go 的 rtlRe 同一张清单：新增行 dir 留空时前端先按代码
// 预推导出同一结果，用户看到的默认值就是保存后会生效的值，而不是「界面 LTR、重启后 RTL」。
const RTL_BASE = /^(ar|he|fa|ur|yi|ps|ku)(-|$)/
const deriveDir = (code: string): 'ltr' | 'rtl' => (RTL_BASE.test(code.trim()) ? 'rtl' : 'ltr')

/** 一行语言的错误分别挂在各自字段下：code 是「格式 / 重复」，prefix 是「格式」。
 *  错误要跟着出错输入框走，不能像旧版那样全堆在 code 字段下面，让人看着 prefix 的
 *  红字去改代码。kind 用于保存失败时把视口滚到出错字段。 */
function rowError(
  r: LanguageRow,
  rows: LanguageRow[],
  index: number,
  dupMsg: string,
  codeMsg: string,
  prefixMsg: string,
  prefixReservedMsg: string,
): { kind: 'code' | 'prefix'; message: string } | null {
  const code = r.code.trim()
  if (!CODE_RE.test(code)) return { kind: 'code', message: codeMsg }
  if (rows.some((o, i) => i !== index && o.code.trim().toLowerCase() === code.toLowerCase())) return { kind: 'code', message: dupMsg }
  if (!r.default && r.prefix && !PREFIX_RE.test(r.prefix.trim())) return { kind: 'prefix', message: prefixMsg }
  if (!r.default && r.prefix && RESERVED_PREFIXES.has(r.prefix.trim().toLowerCase())) return { kind: 'prefix', message: prefixReservedMsg }
  return null
}

/**
 * 平台语言清单：全站唯一的语言真源。
 *
 * 这里是整表替换（与后端一致），所以编辑发生在本地副本上，点保存才落库。
 * 公开站前缀与后台文案包支持运行期热更新（needRestart 恒为 false），保存即生效。
 * 日常只改「显示名称」，hreflang / og:locale / 日期格式是派生值，收在每张卡片的高级里。
 * 列表顺序就是语言切换器里的顺序，可拖拽调整；未保存的修改会暂存草稿，切走再回来能恢复。
 */
export function LanguageSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { isPlatform } = usePermission()
  const confirm = useConfirm()
  const { data, isLoading } = useAdminLanguages()
  const save = useSaveLanguages()
  const [rows, setRows] = useState<EditableRow[]>([])
  const [hydrated, setHydrated] = useState(false)
  const restoredDraft = useRef(false)
  const hydratedRef = useRef(false)
  // 新增行 / 报错行的聚焦：目标卡片可能出现在视口外，滚到可见处并聚焦对应输入框。
  // focusRow 携带字段位（code/prefix），保存报错时直接落到出错的那颗输入框上。
  const [focusRow, setFocusRow] = useState<{ rowId: string; field: 'code' | 'prefix' } | null>(null)
  const fieldInputs = useRef(new Map<string, HTMLInputElement>())
  useEffect(() => {
    if (!focusRow) return
    const el = fieldInputs.current.get(`${focusRow.rowId}:${focusRow.field}`)
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el?.focus()
    setFocusRow(null)
  }, [focusRow])
  // 服务端上一份数据的指纹：用来区分“确实刷新了”和“本地有改动，别覆盖”
  const serverSig = useRef('')
  // rows 的最新值：effect 里判断“是否与服务端一致”要用它，不能读闭包里的旧值
  const rowsRef = useRef<EditableRow[]>([])
  rowsRef.current = rows

  // base 是编辑时的语言码集合（乐观锁指纹）：保存时发给服务端比对。
  const baseRef = useRef('')
  useEffect(() => {
    if (!data) return
    baseRef.current = data.map((r) => r.code).sort().join(',')
    const next = data.map((r) => ({ ...r, rowId: nextId() }))
    // updater 必须保持纯函数：StrictMode 会拿同一份 prev 调用两次，
    // 所以“该不该采用服务端数据”要在外面算好，不能靠 updater 里改 ref 再判断。
    const firstLoad = !hydratedRef.current
    hydratedRef.current = true
    const cleanBefore = signature(rowsRef.current) === serverSig.current
    serverSig.current = signature(data)
    setHydrated(true)
    setRows((prev) => (firstLoad || cleanBefore ? next : prev))
  }, [data])

  // 未保存的修改落成草稿：切到别的分区会卸载本组件，回来（或刷新）时按草稿恢复。
  useEffect(() => {
    // 首次挂载、rows 还是空的：此时写草稿会把真草稿覆盖成 []，必须等数据落地后再记
    if (!data || !hydrated) return
    if (signature(rows) === signature(data)) {
      sessionStorage.removeItem(DRAFT_KEY)
      return
    }
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(rows))
  }, [rows, data, hydrated])

  useEffect(() => {
    if (!data || restoredDraft.current) return
    restoredDraft.current = true
    const raw = sessionStorage.getItem(DRAFT_KEY)
    if (!raw) return
    try {
      const draft = JSON.parse(raw) as EditableRow[]
      if (!Array.isArray(draft) || draft.length === 0 || signature(draft) === signature(data)) return
      setRows(draft.map((r) => ({ ...r, rowId: r.rowId || nextId() })))
      toast.info(t('language.restoredDraft'))
    } catch {
      sessionStorage.removeItem(DRAFT_KEY)
    }
  }, [data, t])

  useEffect(() => {
    if (!data || signature(rows) === signature(data)) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [rows, data])

  const baseline = useMemo(() => signature(data ?? []), [data])
  const dirty = signature(rows) !== baseline

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    // 触屏长按 200ms 起拖，避免与页面滚动冲突
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const patch = (i: number, next: Partial<Omit<EditableRow, 'rowId'>>) =>
    setRows((prev) => prev.map((r, k) => (k === i ? { ...r, ...next } : r)))
  const setDefault = (i: number) =>
    setRows((prev) => prev.map((r, k) => ({ ...r, default: k === i, prefix: k === i ? '' : r.prefix, enabled: k === i ? true : r.enabled })))

  // 新增行：追加后聚焦代码输入框；dir 留空由代码变化推导（见 RTL_BASE），保存时与服务端推导同结果
  const addRow = () => {
    const row = emptyRow()
    setRows((prev) => [...prev, row])
    setFocusRow({ rowId: row.rowId, field: 'code' })
  }

  const remove = async (i: number) => {
    const row = rows[i]
    const ok = await confirm({
      destructive: true,
      description: t('language.removeConfirm', { name: row.name || row.code || '—' }),
    })
    if (ok) setRows((prev) => prev.filter((_, k) => k !== i))
  }

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over } = e
    if (!over || active.id === over.id) return
    setRows((prev) => {
      const from = prev.findIndex((r) => r.rowId === active.id)
      const to = prev.findIndex((r) => r.rowId === over.id)
      return from < 0 || to < 0 ? prev : arrayMove(prev, from, to)
    })
  }

  const firstError = useMemo(() => {
    for (let i = 0; i < rows.length; i++) {
      const e = rowError(rows[i], rows, i, t('language.codeDup'), t('language.codeInvalid'), t('language.prefixInvalid'), t('language.prefixReserved'))
      if (e) return { index: i, ...e }
    }
    return null
  }, [rows, t])

  const submit = async () => {
    if (firstError) {
      toast.error(firstError.message)
      // 报错不说完就完：把视口滚到出错的那颗输入框（长列表里错误卡片可能在好几屏外）
      const row = rows[firstError.index]
      if (row) setFocusRow({ rowId: row.rowId, field: firstError.kind })
      return
    }
    try {
      const res = await save.mutateAsync({ languages: rows, base: baseRef.current })
      const saved = res.languages ?? rows
      baseRef.current = saved.map((r) => r.code).sort().join(',')
      serverSig.current = signature(saved)
      setRows(saved.map((r) => ({ ...r, rowId: nextId() })))
      sessionStorage.removeItem(DRAFT_KEY)
      // 语言清单变了立即刷新顶部语言切换器缓存，不用刷新整页。
      invalidateLanguagesCache()
      void queryClient.invalidateQueries({ queryKey: ['i18n', 'languages'] })
      toast.success(res.needRestart ? t('language.savedRestart') : t('language.saved'))
    } catch (e) {
      // 乐观锁拒绝（409）：明确告诉用户刷新，而不是一句笼统的「操作失败」
      if (e instanceof ApiError && e.status === 409) {
        toast.error(t('language.conflict'), { id: 'language-conflict' })
        return
      }
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  if (isLoading) return <Skeleton className="h-64 w-full" />

  const canEdit = rows.length > 1

  return (
    <div className="flex flex-col gap-3">
      <PlatformNotice />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('language.desc')}</p>
        <Can perm="language:update">
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={addRow}>
              <Plus aria-hidden="true" />
              {t('language.add')}
            </Button>
            <Button type="button" onClick={() => void submit()} disabled={!isPlatform || save.isPending || !dirty}>
              {save.isPending ? t('common.loading') : t('common.save')}
            </Button>
          </div>
        </Can>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={rows.map((r) => r.rowId)} strategy={verticalListSortingStrategy}>
          <div className="flex flex-col gap-3">
            {rows.map((row, i) => {
              const err = rowError(row, rows, i, t('language.codeDup'), t('language.codeInvalid'), t('language.prefixInvalid'), t('language.prefixReserved'))
              const codeErr = err?.kind === 'code' ? err.message : undefined
              const prefixErr = err?.kind === 'prefix' ? err.message : undefined
              return (
                <SortableCard key={row.rowId} id={row.rowId} label={t('language.reorder')} disabled={!canEdit}>
                  {(handle) => (
                    <Card className="flex flex-col gap-3 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          {handle}
                          <span className="truncate font-mono text-sm font-medium">{row.code || '…'}</span>
                          {row.default ? <Badge variant="success">{t('language.defaultTag')}</Badge> : null}
                          {row.enabled === false ? <Badge variant="warning">{t('language.disabledTag')}</Badge> : null}
                        </div>
                        <Can perm="language:update">
                          <div className="flex items-center gap-2">
                            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                              <Checkbox
                                checked={row.enabled !== false}
                                disabled={row.default}
                                onCheckedChange={(v) => patch(i, { enabled: v === true })}
                                aria-label={t('language.fields.enabled')}
                              />
                              {t('language.fields.enabled')}
                            </label>
                            {row.default ? null : (
                              <Button type="button" variant="ghost" size="sm" onClick={() => setDefault(i)}>
                                {t('language.setDefault')}
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={row.default ? t('language.removeDefaultBlocked') : t('language.remove')}
                              disabled={row.default}
                              onClick={() => void remove(i)}
                            >
                              <Trash2 aria-hidden="true" className="text-destructive" />
                            </Button>
                          </div>
                        </Can>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <Field label={t('language.fields.code')} error={codeErr}>
                          <Input
                            value={row.code}
                            className="font-mono"
                            placeholder="ja-JP"
                            aria-invalid={!!codeErr}
                            ref={(el) => {
                              if (el) fieldInputs.current.set(`${row.rowId}:code`, el)
                              else fieldInputs.current.delete(`${row.rowId}:code`)
                            }}
                            onChange={(e) =>
                              patch(i, {
                                code: e.target.value,
                                // 新增行且用户没动过方向：跟着代码推导（阿拉伯语系自动 RTL）
                                ...(row.dirTouched === false ? { dir: deriveDir(e.target.value) } : {}),
                              })
                            }
                          />
                        </Field>
                        <Field label={t('language.fields.name')}>
                          <Input value={row.name} placeholder="日本語" onChange={(e) => patch(i, { name: e.target.value })} />
                        </Field>
                        <Field label={t('language.fields.dir')} hint={t('language.fields.dirHint')}>
                          <Select
                            value={row.dir || deriveDir(row.code)}
                            onValueChange={(v) => patch(i, { dir: v as 'ltr' | 'rtl', dirTouched: true })}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ltr">{t('language.dirLtr')}</SelectItem>
                              <SelectItem value="rtl">{t('language.dirRtl')}</SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label={t('language.fields.prefix')} hint={row.default ? t('language.prefixRoot') : t('language.prefixHint')}>
                          <Input
                            value={row.prefix ?? ''}
                            className="font-mono"
                            placeholder={row.default ? '' : 'ja'}
                            disabled={row.default}
                            aria-invalid={!!prefixErr}
                            ref={(el) => {
                              if (el) fieldInputs.current.set(`${row.rowId}:prefix`, el)
                              else fieldInputs.current.delete(`${row.rowId}:prefix`)
                            }}
                            onChange={(e) => patch(i, { prefix: e.target.value })}
                          />
                        </Field>
                      </div>

                      {/* 派生字段：留空自动推导，平时不用动 */}
                      <details className="group rounded-md border border-border/60 px-3 py-2">
                        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs text-muted-foreground [&::-webkit-details-marker]:hidden">
                          <ChevronDown aria-hidden="true" className="size-3.5 transition-transform group-open:rotate-180" />
                          {t('language.advanced')}
                        </summary>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          <Field label={t('language.fields.htmlLang')} hint={t('language.derivedHint')}>
                            <Input value={row.htmlLang ?? ''} className="font-mono" placeholder={row.code} onChange={(e) => patch(i, { htmlLang: e.target.value })} />
                          </Field>
                          <Field label={t('language.fields.ogLocale')} hint={t('language.derivedHint')}>
                            <Input value={row.ogLocale ?? ''} className="font-mono" placeholder={row.code?.replace('-', '_')} onChange={(e) => patch(i, { ogLocale: e.target.value })} />
                          </Field>
                          <Field label={t('language.fields.dateFormat')} hint={t('language.dateFormatHint')}>
                            <Input value={row.dateFormat ?? ''} className="font-mono" placeholder="2006-01-02" onChange={(e) => patch(i, { dateFormat: e.target.value })} />
                          </Field>
                        </div>
                      </details>
                    </Card>
                  )}
                </SortableCard>
              )
            })}
          </div>
        </SortableContext>
      </DndContext>

      {/* 底部那组只在有未保存修改时出现：卡片多时改到底部不用滚回顶部找保存。
          平时不渲染——常驻两套「添加语言/保存」看着像重复缺陷（实测有人问「为啥两套」）。 */}
      {dirty && rows.length > 0 ? (
        <Can perm="language:update">
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={addRow}>
              <Plus aria-hidden="true" />
              {t('language.add')}
            </Button>
            <Button type="button" onClick={() => void submit()} disabled={!isPlatform || save.isPending || !dirty}>
              {save.isPending ? t('common.loading') : t('common.save')}
            </Button>
          </div>
        </Can>
      ) : null}

      <p className="text-xs text-muted-foreground">{t('language.hint')}</p>
      <p className="text-xs text-muted-foreground">{t('language.configHint')}</p>

      {/* 与 i18n-editor 插件的桥接：语言生命周期在这里管，词条级翻译在那里管——给个入口别让人找。 */}
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2.5 text-sm">
        <span className="font-medium">{t('language.i18nEditor')}</span>
        <span className="text-xs text-muted-foreground">{t('language.i18nEditorHint')}</span>
        <Button asChild variant="outline" size="sm" className="ms-auto">
          <a href="/admin/system/i18n-editor">
            {t('language.i18nEditorCta')}
            <ChevronRight className="ms-1 size-4" aria-hidden="true" />
          </a>
        </Button>
      </div>
    </div>
  )
}

/** 可拖拽的卡片外壳：把手由调用方放到标题行里，键盘（Tab 到把手后空格+方向键）也能排序。 */
function SortableCard({ id, label, disabled, children }: { id: string; label: string; disabled?: boolean; children: (handle: ReactNode) => ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled })
  const handle = (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      className={cn(
        'inline-flex size-7 shrink-0 touch-none items-center justify-center rounded text-muted-foreground',
        disabled ? 'cursor-default opacity-40' : 'cursor-grab hover:bg-muted hover:text-foreground active:cursor-grabbing',
      )}
      {...attributes}
      {...listeners}
    >
      <GripVertical aria-hidden="true" className="size-4" />
    </button>
  )
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cn(isDragging && 'relative z-10 opacity-90')}>
      {children(handle)}
    </div>
  )
}

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1 text-xs')}>
      <span className="text-muted-foreground">{label}</span>
      {children}
      {error ? <span className="text-destructive">{error}</span> : hint ? <span className="text-[11px] text-muted-foreground">{hint}</span> : null}
    </label>
  )
}
