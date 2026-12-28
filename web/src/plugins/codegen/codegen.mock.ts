import { defineMock, genId, mockError } from '@/framework/request/mock'
import type { ColumnConfig, ColumnInfo, FieldDef, FieldKind, GenFile, GenOutput, GenRequest, Kind, SaveConfigReq, SavedGenConfig, TableDef, TableSchema } from './api'

// 与服务端一致的白名单与保留名（简化版）
const IDENT = /^[a-z][a-z0-9_]{0,47}$/
const MODULE = /^[a-z][a-z0-9_]{0,30}$/
const NAME = /^[a-z][a-z0-9_]{0,47}$/
const RESERVED_MODULES = new Set(['user', 'role', 'menu', 'dept', 'post', 'dict', 'config', 'core', 'pkg', 'main', 'service', 'handler', 'form', 'view'])
const FRAMEWORK = (n: string) => n.startsWith('sys_') || n.startsWith('plg_') || n === 'schema_migrations'
const SYSTEM_FIELDS = new Set(['id', 'tenant_id', 'created_at', 'updated_at', 'deleted_at'])

type Def = [name: string, type: string, kind: Kind, opts?: { pk?: boolean; nullable?: boolean; comment?: string; length?: number; def?: boolean; dict?: string }]

const TABLES: Record<string, Def[]> = {
  biz_article: [
    ['id', 'bigint', 'int', { pk: true }],
    ['tenant_id', 'bigint', 'id'],
    ['title', 'varchar', 'string', { comment: '标题', length: 120 }],
    ['summary', 'text', 'text', { comment: '摘要', nullable: true }],
    ['author', 'varchar', 'string', { comment: '作者', length: 50 }],
    ['views', 'int', 'int', { comment: '浏览量' }],
    ['is_top', 'tinyint', 'bool', { comment: '是否置顶' }],
    ['status', 'varchar', 'string', { comment: '状态', length: 64, def: true, dict: 'article_status' }],
    ['published_at', 'datetime', 'datetime', { comment: '发布时间', nullable: true }],
    ['cover', 'blob', '', { nullable: true }],
    ['created_at', 'datetime', 'datetime'],
    ['updated_at', 'datetime', 'datetime'],
  ],
  biz_contact: [
    ['id', 'bigint', 'int', { pk: true }],
    ['name', 'varchar', 'string', { comment: '姓名', length: 60 }],
    ['phone', 'varchar', 'string', { comment: '电话', length: 30 }],
    ['birthday', 'date', 'date', { comment: '生日', nullable: true }],
    ['owner_id', 'bigint', 'id', { comment: '负责人' }],
    ['remark', 'text', 'text', { nullable: true }],
    ['deleted_at', 'datetime', 'datetime', { nullable: true }],
  ],
}

const CONTROLS: Record<string, ColumnConfig['control'][]> = {
  string: ['input', 'textarea', 'dict'], text: ['textarea', 'input'], int: ['number', 'input'], float: ['number', 'input'], decimal: ['number', 'input'],
  id: ['input'], bool: ['switch'], date: ['date'], datetime: ['datetime'],
}

// 已保存配置：mock 里两条示例，覆盖「已有表」与「新建表」两种来源。
// ID 用 19 位数字串（与后端 idgen 雪花同形状）：批量删的 ?ids= 校验按后端口径只收正整数，
// 这里若用 cfg-1 这种非数字 ID，前端一删就 400，接不上。
let savedConfigs: SavedGenConfig[] = [
  {
    id: '7440000000000000001', name: '文章模块（示例）', module: 'article', goModule: '',
    table: 'biz_article',
    columns: [],
    updatedAt: '2026-12-20T08:00:00.000Z',
  },
  {
    id: '7440000000000000002', name: '联系人模块（示例）', module: 'contact', goModule: '',
    table: 'biz_contact',
    columns: [],
    updatedAt: '2026-12-21T08:00:00.000Z',
  },
]

const REQUIRABLE_KINDS: Kind[] = ['string', 'text', 'decimal', 'date', 'datetime']

const moduleName = (table: string) => {
  const base = table.replace(/^biz_/, '').replace(/_/g, '')
  const full = table.replace(/_/g, '')
  for (const m of [base, full]) {
    const cut = m.slice(0, 31)
    if (MODULE.test(cut)) return cut
  }
  return ''
}

function toSchema(table: string, defs: Def[]): TableSchema {
  const tenant = defs.some((d) => d[0] === 'tenant_id')
  const stamps = defs.some((d) => d[0] === 'created_at') && defs.some((d) => d[0] === 'updated_at')
  let lists = 0
  let queries = 0
  let strQueries = 0
  const columns: ColumnInfo[] = defs.map(([name, type, kind, o = {}], idx) => {
    const supported = kind !== ''
    const system = name === 'id' || name === 'tenant_id' || (stamps && (name === 'created_at' || name === 'updated_at')) || name === 'deleted_at'
    const cfg: ColumnConfig = { name, list: false, query: false, form: false, required: false, control: '', sort: idx + 1 }
    if (supported && !system) {
      cfg.control = CONTROLS[kind][0]
      if (o.dict) {
        cfg.control = 'dict'
        cfg.dict = o.dict
      }
      cfg.form = true
      cfg.required = REQUIRABLE_KINDS.includes(kind) && !o.nullable && !o.def
      if (kind !== 'text' && lists < 8) {
        cfg.list = true
        lists++
      }
      const stateName = ['status', 'state', 'type', 'kind'].some((s) => name === s || name.endsWith(`_${s}`))
      if (queries < 4) {
        if (kind === 'string' && strQueries < 2) {
          cfg.query = true
          strQueries++
          queries++
        } else if (kind === 'bool' || (stateName && (kind === 'int' || kind === 'string'))) {
          cfg.query = true
          queries++
        }
        if (cfg.query) cfg.queryOp = kind === 'string' ? 'like' : 'eq'
      }
    }
    return {
      name, type, kind, nullable: !!o.nullable, primaryKey: !!o.pk, comment: o.comment ?? '', system, supported,
      reason: supported ? undefined : 'unsupported column type', length: o.length, dict: o.dict, config: cfg,
    }
  })
  return { table, shape: tenant ? (stamps ? 'tenant' : 'plain') : stamps ? 'platform' : 'plain', tenant, tree: false, suggestedModule: moduleName(table), columns }
}

function schemaOf(table: string): TableSchema {
  const defs = TABLES[table]
  if (!defs) mockError(404, 'table not found')
  return toSchema(table, defs)
}

const RAW_TYPE: Record<FieldKind, string> = {
  string: 'varchar', text: 'text', int: 'int', float: 'double', bool: 'bool', date: 'date', datetime: 'datetime', id: 'bigint',
}

function schemaOfDef(def: TableDef): TableSchema {
  const base = (def.name ?? '').trim().replace(/^biz_/, '')
  if (!NAME.test(base)) mockError(400, 'invalid table name')
  const fields = def.fields ?? []
  if (fields.length === 0) mockError(400, 'no fields')
  const seen = new Set<string>()
  const defs: Def[] = [['id', 'bigint', 'int', { pk: true }]]
  if (def.tenant) defs.push(['tenant_id', 'bigint', 'id'])
  for (const f of fields) {
    if (!IDENT.test(f.name) || SYSTEM_FIELDS.has(f.name) || seen.has(f.name)) mockError(400, `invalid field ${f.name}`)
    seen.add(f.name)
    if (!(f.kind in RAW_TYPE)) mockError(400, `invalid kind ${f.kind}`)
    const requirable = REQUIRABLE_KINDS.includes(f.kind)
    if (f.required && !requirable) mockError(400, `field ${f.name} cannot be required`)
    if (f.kind === 'id' && !f.name.endsWith('_id')) mockError(400, `field ${f.name} must end with _id`)
    defs.push([f.name, RAW_TYPE[f.kind], f.kind, {
      nullable: requirable ? !f.required : false,
      def: !requirable && f.kind !== 'id',
      comment: f.comment,
      length: f.kind === 'string' ? (f.dict ? 64 : f.length || 255) : undefined,
      dict: f.dict,
    }])
  }
  defs.push(['created_at', 'datetime', 'datetime'], ['updated_at', 'datetime', 'datetime'])
  if (def.softDelete) defs.push(['deleted_at', 'datetime', 'datetime', { nullable: true }])
  return toSchema(`biz_${base}`, defs)
}

const pascal = (s: string) => s.split('_').map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('')
const camel = (s: string) => {
  const p = pascal(s)
  return p.charAt(0).toLowerCase() + p.slice(1)
}
const goType = (k: Kind) =>
  ({ int: 'int64', float: 'float64', bool: 'bool', id: 'idgen.ID', date: '*time.Time', datetime: '*time.Time' })[k as string] ?? 'string'
const tsType = (k: Kind) =>
  ({ int: 'number', float: 'number', bool: 'boolean', date: 'string | null', datetime: 'string | null' })[k as string] ?? 'string'

function migrationNumber(raw?: string): string {
  const n = (raw ?? '').trim() || '001'
  if (!/^\d{1,4}$/.test(n) || Number(n) === 0) mockError(400, 'invalid migration number')
  return String(Number(n)).padStart(3, '0')
}

function sqlType(f: FieldDef, engine: 'mysql' | 'mariadb' | 'postgres'): string {
  const pg = engine === 'postgres'
  switch (f.kind) {
    case 'string':
      return `VARCHAR(${f.length || 255}) ${f.required ? 'NOT NULL' : 'NULL'}`
    case 'text':
      return `TEXT ${f.required ? 'NOT NULL' : 'NULL'}`
    case 'int':
      return pg ? 'INTEGER NOT NULL DEFAULT 0' : 'INT NOT NULL DEFAULT 0'
    case 'float':
      return pg ? 'DOUBLE PRECISION NOT NULL DEFAULT 0' : 'DOUBLE NOT NULL DEFAULT 0'
    case 'bool':
      return pg ? 'BOOLEAN NOT NULL DEFAULT FALSE' : 'TINYINT(1) NOT NULL DEFAULT 0'
    case 'date':
      return f.required ? 'DATE NOT NULL' : 'DATE NULL'
    case 'id':
      return 'BIGINT NOT NULL'
    default:
      return `${pg ? 'TIMESTAMP(3)' : 'DATETIME(3)'} ${f.required ? 'NOT NULL' : 'NULL'}`
  }
}

function migrations(def: TableDef, table: string): GenFile[] {
  const num = migrationNumber(def.migration)
  return (['mysql', 'mariadb', 'postgres'] as const).map((engine) => {
    const ts = engine === 'postgres' ? 'TIMESTAMP(3)' : 'DATETIME(3)'
    const lines = [
      `-- 业务表 ${table}（codegen 生成）；迁移里只建表，不写数据。`,
      `CREATE TABLE ${table} (`,
      '  id BIGINT NOT NULL,',
      ...(def.tenant ? ['  tenant_id BIGINT NOT NULL,'] : []),
      ...def.fields.map((f) => `  ${f.name} ${sqlType(f, engine)},`),
      `  created_at ${ts} NOT NULL,`,
      `  updated_at ${ts} NOT NULL,`,
      ...(def.softDelete ? [`  deleted_at ${ts} NULL,`] : []),
      '  PRIMARY KEY (id)',
      ');',
      ...(def.tenant ? [`CREATE INDEX idx_${table}_tenant ON ${table} (tenant_id);`] : []),
    ]
    return { path: `migrations/business/${engine}/${num}_${table}.sql`, lang: 'sql', content: `${lines.join('\n')}\n` }
  })
}

function generate(req: GenRequest): GenOutput {
  let sc: TableSchema
  if (req.define) {
    sc = schemaOfDef(req.define)
  } else {
    const table = req.table ?? ''
    if (!IDENT.test(table) || FRAMEWORK(table)) mockError(400, 'invalid table')
    sc = schemaOf(table)
  }
  if (!MODULE.test(req.module) || RESERVED_MODULES.has(req.module)) mockError(400, 'invalid module name')
  const profile = req.profile ?? 'full'
  if (!['full', 'backend', 'frontend'].includes(profile)) mockError(400, 'invalid generation profile')
  const hasBackend = profile !== 'frontend'
  const hasFrontend = profile !== 'backend'
  const cfgBy = new Map(req.columns.map((c) => [c.name, c]))
  for (const n of cfgBy.keys()) if (!sc.columns.some((c) => c.name === n)) mockError(400, `column ${n} does not exist`)
  const cols = sc.columns
    .filter((c) => c.supported && !c.system)
    .map((c) => ({ ...c, config: cfgBy.get(c.name) ?? c.config }))
  const P = pascal(req.module)
  const be = `internal/modules/${req.module}`
  const fe = `web/src/pages/${req.module}`
  const form = cols.filter((c) => c.config.form)
  let files: GenFile[] = [
    {
      path: `${be}/model.go`, lang: 'go',
      content: `package ${req.module}\n\ntype ${P} struct {\n\tdatabase.TenantModel\n${req.define?.softDelete ? '\tDeletedAt gorm.DeletedAt\n' : ''}${cols.map((c) => `\t${pascal(c.name)} ${goType(c.kind)} \`gorm:"column:${c.name}"\``).join('\n')}\n}\n\nfunc (${P}) TableName() string { return "${sc.table}" }\n`,
    },
    { path: `${be}/service.go`, lang: 'go', content: `package ${req.module}\n\n// Service: list / get / save / delete for ${sc.table}\n` },
    { path: `${be}/handler.go`, lang: 'go', content: `package ${req.module}\n\nimport (\n\t"strconv"\n\t"strings"\n\n\t"github.com/gin-gonic/gin"\n\n\t"nexadmin/core/response"\n)\n\n// Handler 是 HTTP 层，只做参数解析和响应。\ntype Handler struct{ svc *Service }\n\nfunc NewHandler(svc *Service) *Handler { return &Handler{svc: svc} }\n\nfunc (h *Handler) list(c *gin.Context) {\n\tpage, _ := strconv.Atoi(c.DefaultQuery("page", "1"))\n\titems, total, err := h.svc.List(c.Request.Context(), page, 20)\n\tif err != nil {\n\t\tresponse.Fail(c, err)\n\t\treturn\n\t}\n\tresponse.OK(c, map[string]any{"items": items, "total": total})\n}\n\nfunc (h *Handler) save(c *gin.Context) {\n\tif strings.TrimSpace(c.Param("id")) == "" {\n\t\tresponse.Fail(c, response.BadRequest("error.bad_request"))\n\t\treturn\n\t}\n\tresponse.OK(c, nil)\n}\n` },
    {
      path: `${be}/module.go`, lang: 'go',
      content: `package ${req.module}\n\nfunc init() { core.RegisterBuiltin(module{}) }\n\n// routes guarded by core.Perm("${req.module}:list|edit|delete")\n`,
    },
    { path: `${be}/seed.go`, lang: 'go', content: `package ${req.module}\n\n// seedMenus: menu ${req.module}:list + buttons edit / delete\n` },
    {
      path: `${fe}/route.tsx`, lang: 'tsx',
      content: `export const routes = [{ path: '${req.module}', perm: '${req.module}:list' }]\n`,
    },
    {
      path: `${fe}/api.ts`, lang: 'ts',
      content: `export interface ${P} {\n  id: string\n${cols.map((c) => `  ${camel(c.name)}: ${tsType(c.kind)}`).join('\n')}\n}\n`,
    },
    { path: `${fe}/${req.module}.mock.ts`, lang: 'ts', content: `// mock data for /${req.module}s\n` },
    { path: `${fe}/${P}Page.tsx`, lang: 'tsx', content: `import { useState } from 'react'\nimport { Plus } from 'lucide-react'\nimport { useTranslation } from 'react-i18next'\nimport { DataTable, type Column } from '@/framework/components/DataTable'\nimport { PageHeader } from '@/framework/components/PageHeader'\nimport { Button } from '@/framework/ui/button'\nimport { use${P}List, type ${P} } from './api'\n\nexport function ${P}Page() {\n  const { t } = useTranslation()\n  const [page, setPage] = useState(1)\n  const list = use${P}List({ page })\n\n  const columns: Column<${P}>[] = [\n    { key: 'id', title: t('${req.module}.field.id'), mobile: 'title' },\n    { key: 'createdAt', title: t('${req.module}.field.createdAt') },\n  ]\n\n  return (\n    <div className="flex flex-col gap-4">\n      <PageHeader\n        title={t('${req.module}.title')}\n        action={\n          <Button>\n            <Plus aria-hidden="true" />\n            {t('common.create')}\n          </Button>\n        }\n      />\n      <DataTable columns={columns} data={list.data?.items ?? []} rowKey="id" loading={list.isPending} />\n    </div>\n  )\n}\n` },
    {
      path: `${fe}/${P}FormDialog.tsx`, lang: 'tsx',
      content: `// form dialog: ResponsiveDialog + FormLayout (${form.length} fields)\nconst defaults = {\n${form.map((c) => {
        const value = c.config.defaultValue?.trim()
        const empty = value ? (c.kind === 'bool' ? (value === 'true' ? 'true' : 'false') : JSON.stringify(value)) : c.kind === 'bool' ? 'false' : "''"
        return `  ${camel(c.name)}: ${empty},`
      }).join('\n')}\n}\n\n${form.map((c) => `// ${camel(c.name)} placeholder=${JSON.stringify(c.config.placeholder?.trim() || c.config.label?.trim() || c.comment || c.name)}`).join('\n')}\n`,
    },
    {
      path: `${fe}/locales/zh-CN.json`, lang: 'json',
      content: JSON.stringify({
        [req.module]: {
          menu: req.module,
          field: Object.fromEntries(cols.map((c) => [camel(c.name), c.config.label?.trim() || c.comment || c.name])),
          validation: Object.fromEntries(form.flatMap((c) => {
            const key = camel(c.name)
            const label = c.config.label?.trim() || c.comment || c.name
            const entries: [string, string][] = []
            if (c.config.required && c.kind !== 'bool') entries.push([`${key}Required`, `${label}不能为空`])
            if (c.config.minLength || c.config.maxLength || c.config.pattern) entries.push([`${key}Invalid`, `${label}格式不正确`])
            return entries
          })),
        },
      }, null, 2) + '\n',
    },
    {
      path: `${fe}/locales/en-US.json`, lang: 'json',
      content: JSON.stringify({
        [req.module]: {
          menu: req.module,
          field: Object.fromEntries(cols.map((c) => [camel(c.name), c.config.label?.trim() || pascal(c.name)])),
          validation: Object.fromEntries(form.flatMap((c) => {
            const key = camel(c.name)
            const label = c.config.label?.trim() || pascal(c.name)
            const entries: [string, string][] = []
            if (c.config.required && c.kind !== 'bool') entries.push([`${key}Required`, `${label} is required`])
            if (c.config.minLength || c.config.maxLength || c.config.pattern) entries.push([`${key}Invalid`, `${label} is invalid`])
            return entries
          })),
        },
      }, null, 2) + '\n',
    },
  ]
  if (!hasBackend) files = files.filter((f) => f.lang !== 'go' && f.lang !== 'sql')
  if (!hasFrontend) files = files.filter((f) => f.lang === 'go')
  if (req.define && hasBackend) files.push(...migrations(req.define, sc.table))
  if (req.sub?.define && hasBackend) {
    const subDef = req.sub.define
    files.push(...migrations(subDef, `biz_${subDef.name.trim().replace(/^biz_/, '')}`))
  }
  files.sort((a, b) => a.path.localeCompare(b.path))
  const notes: GenOutput['notes'] = []
  if (hasBackend) notes.push({ code: 'import_line', value: `_ "${req.goModule || 'nexadmin'}/internal/modules/${req.module}"` })
  notes.push({ code: 'api_prefix', value: `/api/v1/${req.module}s` })
  if (hasBackend) {
    if (req.define) {
      notes.push({ code: 'migration', value: `migrations/business/mysql/${migrationNumber(req.define.migration)}_${sc.table}.sql` })
    } else {
      notes.push({ code: 'null_zero', value: '' })
    }
  }
  return {
    files,
    notes,
    validation: {
      ok: true,
      checkedAt: new Date().toISOString(),
      checks: [
        ...(hasBackend ? [{ code: 'go_build', status: 'passed' as const }] : []),
        ...(hasFrontend ? [{ code: 'typescript', status: 'passed' as const }] : []),
        ...(hasBackend ? [
          { code: 'sql', status: 'passed' as const },
          { code: 'migrations', status: 'passed' as const },
        ] : []),
      ],
      issues: [],
    },
  }
}

defineMock([
  {
    method: 'GET',
    url: '/plugins/codegen/meta',
    handler: () => ({ installEnabled: true, nextMigration: '002' }),
  },
  {
    method: 'GET',
    url: '/plugins/codegen/tables',
    handler: () => Object.keys(TABLES).sort().map((name) => ({ name })),
  },
  { method: 'GET', url: '/plugins/codegen/tables/:name/columns', handler: ({ params }) => schemaOf(params.name) },
  {
    method: 'POST',
    url: '/plugins/codegen/schema',
    handler: ({ body }) => {
      const req = body as { table?: string; define?: TableDef }
      if (req.define) return schemaOfDef(req.define)
      if (!req.table || !IDENT.test(req.table) || FRAMEWORK(req.table)) mockError(400, 'invalid table')
      return schemaOf(req.table)
    },
  },
  { method: 'POST', url: '/plugins/codegen/preview', handler: ({ body }) => generate(body as GenRequest) },
  { method: 'POST', url: '/plugins/codegen/download', handler: ({ body }) => generate(body as GenRequest) },
  {
    method: 'POST',
    url: '/plugins/codegen/install/plan',
    handler: ({ body }) => {
      const req = body as GenRequest & { register?: boolean }
      const out = generate(req)
      return {
        root: '(mock)',
        canInstall: true,
        validation: out.validation,
        files: [
          ...out.files.map((f) => ({ path: f.path, action: 'new', generatedHash: f.path })),
          ...(req.register && req.profile !== 'frontend' ? [{
            path: 'internal/modules/modules.go',
            action: 'register',
            generatedHash: 'mock',
            diff: '--- a/internal/modules/modules.go\n+++ b/internal/modules/modules.go\n@@ -4,3 +4,4 @@\n import (\n // nexadmin:modules:begin\n+\t_ "example.com/app/internal/modules/' + req.module + '"\n // nexadmin:modules:end\n )',
          }] : []),
        ],
      }
    },
  },
  {
    method: 'POST',
    url: '/plugins/codegen/install',
    handler: ({ body }) => {
      const out = generate(body as GenRequest)
      const req = body as GenRequest & { register?: boolean }
      // mock 模式没有真实磁盘：全部算写入、模拟注册成功，给界面走通回执链路。
      return { root: '(mock)', written: out.files.map((f) => f.path), skipped: [], overwritten: [], backupDir: '(mock)', registered: !!req.register && req.profile !== 'frontend', validation: out.validation }
    },
  },
  {
    method: 'POST',
    url: '/plugins/codegen/install/rollback',
    handler: ({ body }) => {
      const dir = (body as { backupDir?: string }).backupDir ?? ''
      if (!dir || !dir.startsWith('/')) mockError(400, 'invalid backup dir')
      // mock 没有真实磁盘：直接返回空回执，让界面走通回滚链路。
      return { restored: [], removed: [], skipped: [] }
    },
  },
  { method: 'GET', url: '/plugins/codegen/configs', handler: () => savedConfigs },
  {
    method: 'POST',
    url: '/plugins/codegen/configs',
    handler: ({ body }) => {
      const req = body as SaveConfigReq
      if (!req.name?.trim() || !req.module) mockError(400, 'bad request')
      const existing = savedConfigs.find((c) => c.name === req.name.trim())
      const row: SavedGenConfig = {
        id: existing?.id ?? genId(),
        name: req.name.trim(),
        module: req.module,
        goModule: req.goModule ?? '',
        profile: req.profile,
        table: req.table ?? '',
        define: req.define,
        columns: req.columns ?? [],
        sub: req.sub,
        updatedAt: new Date().toISOString(),
      }
      savedConfigs = existing ? savedConfigs.map((c) => (c.id === existing.id ? row : c)) : [...savedConfigs, row]
      return row
    },
  },
  {
    method: 'PUT',
    url: '/plugins/codegen/configs/:id',
    handler: ({ params, body }) => {
      const name = ((body as { name?: string }).name ?? '').trim()
      if (!name) mockError(400, 'bad request')
      const cur = savedConfigs.find((c) => c.id === params.id)
      if (!cur) mockError(404, 'Not found')
      if (savedConfigs.some((c) => c.id !== params.id && c.name === name)) mockError(409, 'name exists')
      const row: SavedGenConfig = { ...cur, name, updatedAt: new Date().toISOString() }
      savedConfigs = savedConfigs.map((c) => (c.id === params.id ? row : c))
      return row
    },
  },
  {
    method: 'DELETE',
    url: '/plugins/codegen/configs/:id',
    handler: ({ params }) => {
      savedConfigs = savedConfigs.filter((c) => c.id !== params.id)
      return { ok: true }
    },
  },
  {
    // 批量删除：与后端 DELETE /plugins/codegen/configs?ids= 同口径（service.DeleteConfigs 一条 DELETE 走完）。
    // ids 缺失 / 整体为空 / 任一项不是正整数（含 0）一律 400，绝不退化成「清空所有配置」；
    // 只真删点名的那几条，返回实删条数 deleted；一条都没命中 404，不静默返回 deleted=0。
    method: 'DELETE',
    url: '/plugins/codegen/configs',
    handler: ({ query }) => {
      const parts = String(query.ids ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      if (parts.length === 0 || parts.some((s) => !/^\d+$/.test(s) || /^0+$/.test(s))) mockError(400, 'Bad request')
      const ids = new Set(parts)
      const before = savedConfigs.length
      savedConfigs = savedConfigs.filter((c) => !ids.has(c.id))
      const deleted = before - savedConfigs.length
      if (deleted === 0) mockError(404, 'Not found')
      return { deleted }
    },
  },
])
