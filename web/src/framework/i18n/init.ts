import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import type { TFunction } from 'i18next'
import { api } from '@/framework/request/http'
import type { LanguageInfo } from '@/framework/request/types'
import { startResourceLoaders } from './dynamic'

type Dict = Record<string, unknown>
type LocaleLoader = () => Promise<Dict>

const LANG_KEY = 'nex-lang'
const DEFAULT_KEY = 'nex-default-lang'
const RTL = /^(ar|he|fa|ur)/
const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function isObject(v: unknown): v is Dict {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function deepMerge(target: Dict, source: Dict): Dict {
  for (const [k, v] of Object.entries(source)) {
    if (UNSAFE_KEYS.has(k)) continue
    target[k] = isObject(v) && isObject(target[k]) ? deepMerge(target[k] as Dict, v) : v
  }
  return target
}

/** 合并顺序：框架 → 插件 → 用户（src/locales、src/pages/**），后者同名 key 覆盖前者；与文件名字母序无关。 */
const localeRank = (p: string) => (p.startsWith('/src/framework/') ? 0 : p.startsWith('/src/plugins/') ? 1 : 2)

// 非 eager 的 import.meta.glob：每个语言包文件单独成异步 chunk，未启用的语言不占首屏 JS 体积。
const lazyFiles = import.meta.glob('/src/**/locales/*.json', { import: 'default' }) as Record<string, LocaleLoader>

// 预建「语言码 → 排好序的 loader 列表」索引：切换语言时只 import 目标语言对应的文件。
const sortedPaths = Object.keys(lazyFiles).sort((a, b) => localeRank(a) - localeRank(b) || a.localeCompare(b))
const loadersByCode = new Map<string, LocaleLoader[]>()
const lowerCodeMap = new Map<string, string>()
for (const path of sortedPaths) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const code = name.slice(0, -'.json'.length)
  const list = loadersByCode.get(code) ?? []
  list.push(lazyFiles[path])
  loadersByCode.set(code, list)
  lowerCodeMap.set(code.toLowerCase(), code)
}

function canonicalCode(code: string): string {
  if (loadersByCode.has(code)) return code
  return lowerCodeMap.get(code.toLowerCase()) ?? code
}

const loadedLangs = new Set<string>()
const inflight = new Map<string, Promise<void>>()
const compiledTrees = new Map<string, Dict>()
const compiledCatalogs = new Map<string, Record<string, string>>()

function flattenInto(obj: Dict, prefix: string, out: Record<string, string>) {
  for (const [k, v] of Object.entries(obj)) {
    if (UNSAFE_KEYS.has(k) || (!prefix && k.startsWith('_'))) continue
    const key = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'string') {
      out[key] = v
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      out[key] = String(v)
    } else if (isObject(v)) {
      flattenInto(v, key, out)
    }
  }
}

/** 加载并合并代码内置的某语言包（不触碰 i18next store，因此不会把在线发布覆盖层混进编译目录）。 */
function loadCompiled(code: string): Promise<{ canonical: string; tree: Dict; flat: Record<string, string> }> {
  const canonical = canonicalCode(code)
  const tree = compiledTrees.get(canonical)
  const flat = compiledCatalogs.get(canonical)
  if (tree && flat) return Promise.resolve({ canonical, tree, flat })
  const loaders = loadersByCode.get(canonical) ?? []
  return Promise.all(loaders.map((load) => load())).then((chunks) => {
    const merged: Dict = {}
    for (const chunk of chunks) deepMerge(merged, chunk)
    const catalog: Record<string, string> = {}
    flattenInto(merged, '', catalog)
    compiledTrees.set(canonical, merged)
    compiledCatalogs.set(canonical, catalog)
    return { canonical, tree: merged, flat: catalog }
  })
}

/**
 * 按需确保某语言的语言包已进入 i18next store（幂等，并发去重）。
 * 用 overwrite=false 深合并：已经存在于内存里的在线发布覆盖层不会被仓库包冲掉。
 */
export function ensureLanguageLoaded(code: string): Promise<void> {
  if (!code) return Promise.resolve()
  const canonical = canonicalCode(code)
  if (loadedLangs.has(canonical)) return Promise.resolve()
  const pending = inflight.get(canonical)
  if (pending) return pending
  const task = loadCompiled(canonical)
    .then(({ canonical: c, tree }) => {
      if (i18n.isInitialized) {
        i18n.addResourceBundle(c, 'translation', tree, true, false)
      }
      loadedLangs.add(c)
    })
    .finally(() => {
      inflight.delete(canonical)
    })
  inflight.set(canonical, task)
  return task
}

/** 代码内置词条目录（扁平 key → 文案），供在线编辑器做覆盖率统计与预填/机翻源；不含在线覆盖层。 */
export function getCompiledCatalog(code: string): Promise<Record<string, string>> {
  return loadCompiled(code).then((r) => r.flat)
}

function pickInitialLang(codes: string[], fallback: string) {
  const saved = localStorage.getItem(LANG_KEY)
  if (saved && codes.includes(saved)) return saved
  for (const nav of navigator.languages ?? [navigator.language]) {
    const hit = codes.find((c) => c.toLowerCase() === nav.toLowerCase()) ?? codes.find((c) => c.split('-')[0] === nav.split('-')[0])
    if (hit) return hit
  }
  return fallback
}

let languagesCache: LanguageInfo[] | null = null
let languagesPromise: Promise<LanguageInfo[]> | null = null

export function languageDir(code: string): 'ltr' | 'rtl' {
  const info = languagesCache?.find((l) => l.code === code)
  // dir 为空串表示未指定（保存时服务端推导），按语基落——用 || 而不是 ??，空串也要走推导
  return info?.dir || (RTL.test(code) ? 'rtl' : 'ltr')
}

function applyDocument(code: string) {
  document.documentElement.lang = code
  document.documentElement.dir = languageDir(code)
  localStorage.setItem(LANG_KEY, code)
}

function fallbackLanguageList(): LanguageInfo[] {
  return Array.from(loadersByCode.keys()).map((code) => ({ code, name: code, dir: languageDir(code), default: false }))
}

function applyLanguageList(list: LanguageInfo[]) {
  languagesCache = list
  const def = list.find((l) => l.default)?.code ?? list[0]?.code
  if (def) {
    localStorage.setItem(DEFAULT_KEY, def)
    // 回退链：当前语言 → 默认语言 → key
    i18n.options.fallbackLng = [def]
  }
}

/** 语言清单变更（后台保存语言后）清缓存，让 useLanguages 下次拉取最新启用清单。 */
export function invalidateLanguagesCache() {
  languagesCache = null
  languagesPromise = null
}

/** 拉取语言列表（带缓存）。失败时退化为本地已打包语言。 */
export function loadLanguages(): Promise<LanguageInfo[]> {
  if (languagesCache) return Promise.resolve(languagesCache)
  languagesPromise ??= api
    .get<LanguageInfo[]>('/i18n/languages', undefined, { silent: true })
    .catch(() => fallbackLanguageList())
    .then((list) => {
      applyLanguageList(list)
      if (i18n.isInitialized) {
        const def = list.find((l) => l.default)?.code ?? list[0]?.code
        const cur = i18n.resolvedLanguage || i18n.language
        const target = list.length && !list.some((l) => l.code === i18n.language) && def ? def : cur
        // 经包装后的 changeLanguage 会先确保目标语言包加载完成，再刷新解析层级（含默认回退）。
        if (target) void i18n.changeLanguage(target)
      }
      return list
    })
    .finally(() => {
      languagesPromise = null
    })
  return languagesPromise
}

export async function initI18n(): Promise<typeof i18n> {
  // 先拿服务端启用语言清单，保证「只在后台加的语言（没有本地 JSON）」也能作为当前/默认语言启动。
  const list = await api
    .get<LanguageInfo[]>('/i18n/languages', undefined, { silent: true })
    .catch(() => fallbackLanguageList())
  applyLanguageList(list)

  const enabledCodes = list.map((l) => l.code)
  const candidateCodes = enabledCodes.length ? enabledCodes : Array.from(loadersByCode.keys())
  const savedDef = localStorage.getItem(DEFAULT_KEY)
  const def =
    list.find((l) => l.default)?.code ??
    (savedDef && candidateCodes.includes(savedDef)
      ? savedDef
      : candidateCodes.includes('zh-CN')
        ? 'zh-CN'
        : candidateCodes[0]) ??
    'zh-CN'
  const lng = pickInitialLang(candidateCodes, def)

  // 首屏只拉取当前语言与默认回退语言对应的 JSON，首帧渲染前即就绪，不会出现先闪 key 再翻译。
  const bootLangs = Array.from(new Set([lng, def]))
  const loaded = await Promise.all(bootLangs.map((code) => loadCompiled(code)))
  const resources: Record<string, { translation: Dict }> = {}
  for (const item of loaded) {
    resources[item.canonical] = { translation: item.tree }
    loadedLangs.add(item.canonical)
  }
  const resolvedLng = resources[lng] ? lng : Object.keys(resources)[0]
  void i18n.use(initReactI18next).init({
    resources,
    lng: resolvedLng,
    fallbackLng: [def],
    interpolation: { escapeValue: false },
    react: { bindI18nStore: 'added removed' },
    initAsync: false,
  })
  i18n.on('languageChanged', applyDocument)
  applyDocument(resolvedLng)

  // 全局接管 changeLanguage：任何组件（LanguageSwitch、loadLanguages、业务页）调用都先按需加载语言包。
  const rawChangeLanguage = i18n.changeLanguage.bind(i18n)
  type ChangeLanguage = typeof i18n.changeLanguage
  i18n.changeLanguage = ((lng?: string, callback?: (err: unknown, t: TFunction) => void) => {
    const fallback = i18n.options.fallbackLng
    const fb = Array.isArray(fallback) ? fallback : typeof fallback === 'string' ? [fallback] : []
    const targetCode = lng || fb[0] || i18n.language
    const toLoad = Array.from(new Set([targetCode, ...fb].filter((c): c is string => !!c)))
    return Promise.all(toLoad.map((c) => ensureLanguageLoaded(c)))
      .then(() => rawChangeLanguage(lng, callback))
      .catch((err: unknown) => {
        callback?.(err, i18n.t)
        return i18n
      })
  }) as ChangeLanguage

  startResourceLoaders(i18n)
  return i18n
}

export default i18n
