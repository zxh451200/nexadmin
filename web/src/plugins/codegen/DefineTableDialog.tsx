import { useEffect, useState, type ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import { Input } from '@/framework/ui/input'
import { Label } from '@/framework/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { REQUIRABLE, useMeta, type FieldDef, type FieldKind, type TableDef } from './api'

// 表名与列名走同一条标识符规则：与后端 plugins/codegen/ident.go 的 identRe 一字不差，
// 前端不再自己收紧成 44 位（那会让 45–48 位的合法表名在这里被拒）。
const IDENT_RE = /^[a-z][a-z0-9_]{0,47}$/
const MIGRATION_RE = /^\d{1,4}$/
const RESERVED = new Set(['id', 'tenant_id', 'created_at', 'updated_at', 'deleted_at'])
const KINDS: FieldKind[] = ['string', 'text', 'int', 'float', 'bool', 'date', 'datetime', 'id']

let seq = 0

interface Row {
  id: number
  name: string
  kind: FieldKind
  length: string
  required: boolean
  comment: string
  dict: string
}

function blankRow(): Row {
  seq += 1
  return { id: seq, name: '', kind: 'string', length: '255', required: false, comment: '', dict: '' }
}

/** 字段行的一列：手机上在控件上方显示列名，桌面上只是网格单元 */
function Col({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-muted-foreground md:hidden">{label}</span>
      {children}
    </div>
  )
}

interface Props {
  open: boolean
  onOpenChange: (v: boolean) => void
  pending: boolean
  onSubmit: (def: TableDef) => void
}

/** 新建业务表：只定义结构，zip 里附带三引擎迁移，插件不写库。 */
export function DefineTableDialog({ open, onOpenChange, pending, onSubmit }: Props) {
  const { t } = useTranslation()
  const meta = useMeta()
  const [name, setName] = useState('')
  const [tenant, setTenant] = useState(true)
  const [softDelete, setSoftDelete] = useState(false)
  const [migration, setMigration] = useState('001')
  const [rows, setRows] = useState<Row[]>([blankRow()])
  const [error, setError] = useState<string>()

  // 打开时自动填入项目里下一个可用迁移编号（来自 /meta），用户仍可改。
  useEffect(() => {
    if (!open) return
    setName('')
    setTenant(true)
    setSoftDelete(false)
    setMigration(meta.data?.nextMigration ?? '001')
    setRows([blankRow()])
    setError(undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const patch = (id: number, p: Partial<Row>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...p } : r)))
  const remove = (id: number) => setRows((cur) => (cur.length <= 1 ? cur : cur.filter((r) => r.id !== id)))

  const submit = () => {
    const base = name.trim().replace(/^biz_/, '')
    if (!IDENT_RE.test(base)) return setError('errName')
    if (!MIGRATION_RE.test(migration.trim()) || Number(migration) === 0) return setError('errMigration')
    if (rows.length === 0) return setError('errFields')
    const seen = new Set<string>()
    for (const r of rows) {
      const n = r.name.trim()
      if (!IDENT_RE.test(n)) return setError('errFieldName')
      if (RESERVED.has(n)) return setError('errReserved')
      if (seen.has(n)) return setError('errFieldDup')
      if (r.kind === 'id' && !n.endsWith('_id')) return setError('errIdName')
      seen.add(n)
      if (r.kind === 'string') {
        if (r.dict.trim() && !IDENT_RE.test(r.dict.trim())) return setError('errDict')
        const len = Number(r.length)
        if (!Number.isInteger(len) || len < 1 || len > 4000) return setError('errLength')
      }
    }
    const fields: FieldDef[] = rows.map((r) => {
      const dict = r.kind === 'string' ? r.dict.trim() : ''
      return {
        name: r.name.trim(),
        kind: r.kind,
        required: r.required && REQUIRABLE.includes(r.kind),
        // 字典列固定 VARCHAR(64)，长度由后端定，不透传用户填的长度
        length: dict ? 64 : r.kind === 'string' ? Number(r.length) : 0,
        comment: r.comment.trim() || undefined,
        dict: dict || undefined,
      }
    })
    setError(undefined)
    onSubmit({ name: base, tenant, softDelete, migration: migration.trim(), fields })
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      size="xl"
      side="right"
      title={t('plugin_codegen.define.title')}
      description={t('plugin_codegen.define.description')}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            {t('plugin_codegen.define.cancel')}
          </Button>
          <Button onClick={submit} disabled={pending}>
            {t('plugin_codegen.define.submit')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid items-start gap-3 md:grid-cols-[minmax(0,1fr)_12rem]">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="codegen-def-name">
              {t('plugin_codegen.define.name')}
              <RequiredMark />
            </Label>
            <div className="flex h-10 items-center rounded-md border border-input bg-background ps-3 shadow-xs transition-[color,box-shadow,border-color] focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/40 md:h-9">
              <span className="me-1.5 border-e border-input pe-2 font-mono text-sm text-muted-foreground">biz_</span>
              <Input
                id="codegen-def-name"
                aria-invalid={error === 'errName'}
                value={name}
                onChange={(e) => setName(e.target.value.trim().toLowerCase())}
                placeholder="product"
                maxLength={48}
                autoComplete="off"
                className="h-full flex-1 rounded-none border-0 bg-transparent px-1.5 shadow-none focus-visible:ring-0"
              />
            </div>
            <p className="text-xs text-muted-foreground">{t('plugin_codegen.define.nameHint')}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="codegen-def-migration">
              {t('plugin_codegen.define.migration')}
              <RequiredMark />
            </Label>
            <Input
              id="codegen-def-migration"
              aria-invalid={error === 'errMigration'}
              value={migration}
              onChange={(e) => setMigration(e.target.value.trim())}
              placeholder="001"
              inputMode="numeric"
              maxLength={4}
            />
            <p className="text-xs text-muted-foreground">
              {meta.data ? t('plugin_codegen.define.migrationAuto', { n: meta.data.nextMigration }) : t('plugin_codegen.define.migrationHint')}
            </p>
          </div>
        </div>

        <section className="flex flex-col gap-2">
          <Label>{t('plugin_codegen.define.fields')}</Label>
          {/* 不再给字段表套一层带边框的盒子：弹窗本身已是容器，再套一层就是三层面板叠在一起。
              分隔靠 divide-y 和一条列头底线，和框架里的内嵌表格同一种做法。 */}
          <div className="flex flex-col">
            {/* 表级选项放进表格标题带：附加系统列本质就是给这张表加列，和列头一起读更顺 */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b pb-2.5">
              <span className="text-xs font-medium text-muted-foreground">{t('plugin_codegen.define.options')}</span>
              <label className="flex min-h-6 cursor-pointer flex-wrap items-center gap-2">
                <Checkbox id="codegen-def-tenant" checked={tenant} onCheckedChange={(v) => setTenant(v === true)} />
                <span className="text-sm text-foreground">{t('plugin_codegen.define.tenant')}</span>
                <span className="text-xs text-muted-foreground">{t('plugin_codegen.define.tenantHint')}</span>
              </label>
              <label className="flex min-h-6 cursor-pointer flex-wrap items-center gap-2">
                <Checkbox id="codegen-def-soft-delete" checked={softDelete} onCheckedChange={(v) => setSoftDelete(v === true)} />
                <span className="text-sm text-foreground">{t('plugin_codegen.define.softDelete')}</span>
                <span className="text-xs text-muted-foreground">{t('plugin_codegen.define.softDeleteHint')}</span>
              </label>
            </div>
            <div className="hidden gap-2 border-b py-2 text-xs font-medium text-muted-foreground md:grid md:grid-cols-[minmax(0,1fr)_7rem_5rem_8.5rem_minmax(0,1fr)_4rem_2.25rem]">
              <span>
                {t('plugin_codegen.define.fieldName')}
                <RequiredMark />
              </span>
              <span>{t('plugin_codegen.define.fieldType')}</span>
              <span>{t('plugin_codegen.define.fieldLength')}</span>
              <span>{t('plugin_codegen.define.fieldDict')}</span>
              <span>{t('plugin_codegen.define.fieldComment')}</span>
              <span className="text-center">{t('plugin_codegen.define.fieldRequired')}</span>
              <span />
            </div>
            <div className="divide-y divide-border">
              {rows.map((r) => (
                <div
                  key={r.id}
                  className="grid gap-2 py-2.5 transition-colors hover:bg-accent/40 md:grid-cols-[minmax(0,1fr)_7rem_5rem_8.5rem_minmax(0,1fr)_4rem_2.25rem] md:items-center"
                >
                  <Col label={<>{t('plugin_codegen.define.fieldName')}<RequiredMark /></>}>
                    <Input
                      value={r.name}
                      onChange={(e) => patch(r.id, { name: e.target.value.trim().toLowerCase() })}
                      aria-label={t('plugin_codegen.define.fieldName')}
                      aria-invalid={error === 'errFieldName' || error === 'errReserved' || error === 'errFieldDup'}
                      maxLength={48}
                      autoComplete="off"
                    />
                  </Col>
                  <Col label={t('plugin_codegen.define.fieldType')}>
                    <Select
                      value={r.kind}
                      onValueChange={(v) =>
                        patch(r.id, {
                          kind: v as FieldKind,
                          required: REQUIRABLE.includes(v as FieldKind) ? r.required : false,
                          length: v === 'string' ? r.length || '255' : '',
                          dict: v === 'string' ? r.dict : '',
                        })
                      }
                    >
                      <SelectTrigger aria-label={t('plugin_codegen.define.fieldType')}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {KINDS.map((k) => (
                          <SelectItem key={k} value={k}>
                            {t(`plugin_codegen.define.kinds.${k}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Col>
                  <Col label={t('plugin_codegen.define.fieldLength')}>
                    <Input
                      type="number"
                      value={r.length}
                      onChange={(e) => patch(r.id, { length: e.target.value })}
                      placeholder="255"
                      aria-label={t('plugin_codegen.define.fieldLength')}
                      aria-invalid={error === 'errLength'}
                      disabled={r.kind !== 'string'}
                      min={1}
                      max={4000}
                    />
                  </Col>
                  <Col label={t('plugin_codegen.define.fieldDict')}>
                    <Input
                      value={r.dict}
                      onChange={(e) => patch(r.id, { dict: e.target.value.trim().toLowerCase() })}
                      placeholder="sys_status"
                      aria-label={t('plugin_codegen.define.fieldDict')}
                      aria-invalid={error === 'errDict'}
                      maxLength={48}
                      disabled={r.kind !== 'string'}
                      className="font-mono"
                      autoComplete="off"
                    />
                  </Col>
                  <Col label={t('plugin_codegen.define.fieldComment')}>
                    <Input
                      value={r.comment}
                      onChange={(e) => patch(r.id, { comment: e.target.value })}
                      aria-label={t('plugin_codegen.define.fieldComment')}
                      maxLength={200}
                    />
                  </Col>
                  <div className="flex items-center gap-2 md:justify-center">
                    <Checkbox
                      checked={r.required}
                      disabled={!REQUIRABLE.includes(r.kind)}
                      onCheckedChange={(v) => patch(r.id, { required: v === true })}
                      aria-label={t('plugin_codegen.define.fieldRequired')}
                    />
                    <span className="text-xs text-muted-foreground md:hidden">{t('plugin_codegen.define.fieldRequired')}</span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => remove(r.id)}
                    disabled={rows.length <= 1}
                    aria-label={t('plugin_codegen.define.removeField')}
                    title={t('plugin_codegen.define.removeField')}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setRows((cur) => [...cur, blankRow()])}
              className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
            >
              <Plus className="size-4" aria-hidden="true" />
              {t('plugin_codegen.define.addField')}
            </button>
          </div>
        </section>

        {error ? <p className="text-sm text-destructive">{t(`plugin_codegen.define.${error}`)}</p> : null}
      </div>
    </ResponsiveDialog>
  )
}
