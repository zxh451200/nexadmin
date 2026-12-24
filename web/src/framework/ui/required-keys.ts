export type ResolverResult = { errors?: Record<string, unknown> }
export type ResolverLike = (values: unknown, ctx: unknown, options: unknown) => ResolverResult | Promise<ResolverResult>

const RESOLVER_OPTIONS = { fields: {}, shouldUseNativeValidation: false, criteriaMode: 'firstError' }

/** 空值＝「用户还没填」：字符串看内容、数组看长度；数字与布尔本身就是值，不算空 */
export function isEmptyValue(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  return value === undefined || value === null
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 把所有字符串与数组递归清空（含嵌套对象内字段），数字、布尔保持原值：
 * 用来问 schema「这些字段能空吗」。开关字段为字符串枚举时会被清空，条件必填由下方 current 兜底。
 */
export function clearedCopy(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string') out[key] = ''
    else if (Array.isArray(value)) out[key] = []
    else if (isPlainObject(value)) out[key] = clearedCopy(value)
    else out[key] = value
  }
  return out
}

/** 把嵌套值摊平成点路径（如 db.host）：跳过容器对象，数组保留元素（数组本身按 isEmptyValue 判定）。 */
function flattenValues(values: Record<string, unknown>, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(values)) {
    const path = prefix ? `${prefix}.${k}` : k
    if (isPlainObject(v)) Object.assign(out, flattenValues(v, path))
    else out[path] = v
  }
  return out
}

/** RHF resolver 返回的嵌套 errors（如 { db: { host: { message, type } } }）摊平成点路径键集合。 */
function errorPaths(errors: Record<string, unknown> | undefined, prefix = ''): string[] {
  if (!errors || typeof errors !== 'object') return []
  const paths: string[] = []
  for (const [k, v] of Object.entries(errors)) {
    if (!v || typeof v !== 'object') continue
    const path = prefix ? `${prefix}.${k}` : k
    const rec = v as Record<string, unknown>
    // 叶子错误对象（含 type/message）或带 root 的数组错误
    if ('type' in rec || 'message' in rec) {
      paths.push(path)
      if (rec.root && typeof rec.root === 'object') paths.push(...errorPaths({ root: rec.root }, path))
    } else {
      paths.push(...errorPaths(rec, path))
    }
  }
  return paths
}

/** 结构签名：包含嵌套对象内容，保证嵌套开关字段（如 optional.storage）切换时会触发必填重算。 */
export function valuesSignature(values: Record<string, unknown>): string {
  const ser = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(ser).join(',')}]`
    if (isPlainObject(v)) return `{${Object.keys(v).sort().map((k) => `${k}:${ser(v[k])}`).join(',')}}`
    return JSON.stringify(v) ?? String(v)
  }
  return ser(values)
}

/**
 * 推出必填字段，判据是「这个字段能不能空着」，而不是「它现在有没有错」：
 * 1. 全部清空后仍报错 → schema 无条件要求它（即使已经填对，星号也要保留）；
 * 2. 当前为空且正在报错 → 条件必填（如类型选「菜单」时路径才必填）。
 * 只看「当前报错」会把选填字段误标成必填：参数（JSON）一旦写进非法内容就冒出星号，
 * 而它明明允许留空。跨字段规则（如确认密码与密码一致）可能推不出来时，由 FormItem 显式传 required 指定。
 */
export async function computeRequiredKeys(
  resolver: ResolverLike,
  values: Record<string, unknown>,
): Promise<Set<string>> {
  const current = await resolver(values, undefined, RESOLVER_OPTIONS)
  const cleared = await resolver(clearedCopy(values), undefined, RESOLVER_OPTIONS)
  const currentErrors = new Set(errorPaths(current?.errors))
  const clearedErrors = new Set(errorPaths(cleared?.errors))
  const flatValues = flattenValues(values)
  const required = new Set<string>()
  for (const [key, value] of Object.entries(flatValues)) {
    if (clearedErrors.has(key) || (currentErrors.has(key) && isEmptyValue(value))) required.add(key)
  }
  return required
}
