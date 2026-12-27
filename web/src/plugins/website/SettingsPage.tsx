import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, CircleAlert, ExternalLink, GripVertical, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { DndContext, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { DragCursorHost, pointerFirstCollision, restrictToVertical, useSortableSensors } from '@/framework/components/table/use-sortable-sensors'
import {
  LocaleFormActions,
  LocaleFormProvider,
  LocalizedField,
  LocaleSwitcher,
  SharedFieldShell,
  useLocaleForm,
  useSharedField,
  type TranslateBatch,
} from '@/framework/components/i18n'
import { FieldHint } from '@/framework/components/FieldHint'
import { ConstantPicker } from '@/framework/components/ConstantPicker'
import { LocationField } from '@/framework/map/LocationField'
import '@/plugins/maps/map-provider'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { usePersistedSet } from '@/framework/hooks/use-persisted-set'
import { ImageUrlField } from '@/framework/components/ImageUrlField'
import { SwitchRow } from '@/framework/components/SwitchField'
import { Skeleton } from '@/framework/ui/skeleton'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { Textarea } from '@/framework/ui/textarea'
import { cn } from '@/lib/utils'
import {
  translateContent,
  useI18nSchema,
  useLanguages,
  usePages,
  useThemes,
  useSeedThemeDemo,
  useWebsiteLimits,
  useSaveSettings,
  useFetchCurrencyRates,
  useSettings,
  type FriendLink,
  type WebsiteLimits,
  type SiteSettingsForm,
  type SocialLink,
  type SocialPlatform,
  type WebsiteOffice,
} from './api'
import { ThemeCapNote, useThemeCap } from './ThemeCapNotice'

/** 不随语言变化的字段：留在页面本地 state，译文态下置灰。 */
type SharedTextKey =
  | 'siteName' | 'siteOrigin' | 'logoUrl' | 'faviconUrl' | 'ogImageUrl' | 'headCode' | 'titleSuffix' | 'homeSlug' | 'homeCtaHref' | 'contactEmail'
  | 'messageRecipientEmail' | 'heroImageUrl' | 'heroImageDarkUrl' | 'robotsTxt'
  | 'contactPhone' | 'qrCodeUrl' | 'qrCodeCaption' | 'icp' | 'contactConsentUrl' | 'theme' | 'defaultLang'
  | 'defaultCurrency' | 'currencyRates'
  | 'staffCount' | 'annualRevenue' | 'mainMarkets' | 'responseTime'
type SharedSettings = Pick<SiteSettingsForm, SharedTextKey | 'marketEnabled' | 'purchaseEnabled' | 'chatEnabled' | 'messageNotifyEmail' | 'contactConsent' | 'establishedYear'> & {
  socials: SocialLink[]
  friendLinks: FriendLink[]
  offices: WebsiteOffice[]
}

/** 社交平台下拉的顺序与文案；值集合与后端 socialPlatforms 一致。 */
const SOCIAL_PLATFORMS: SocialPlatform[] = [
  'github',
  'x',
  'linkedin',
  'youtube',
  'instagram',
  'facebook',
  'discord',
  'telegram',
  'whatsapp',
  'reddit',
  'tiktok',
  'twitch',
  'mastodon',
  'wechat',
  'weibo',
  'bilibili',
  'rss',
  'mail',
]

/** 可翻译字段：归 LocaleFormProvider，与后端 setting schema 同源。 */
type LocalizedKey = 'siteDesc' | 'homeTitle' | 'homeSubtitle' | 'homeCtaLabel' | 'seoKeywords' | 'footerNote'

/** 汇率表 JSON 的键集合（默认币种下拉的选项源）：USD 置顶，其余按码排序；
    解析失败返回空数组——前端不拦，真正的结构校验在后端保存时做。 */
function currencyRatesKeys(raw: string): string[] {
  try {
    const obj = JSON.parse(raw) as Record<string, number>
    const keys = Object.keys(obj)
    if (keys.length > 0 && !keys.includes('USD')) keys.push('USD')
    return keys.sort((a, b) => (a === 'USD' ? -1 : b === 'USD' ? 1 : a.localeCompare(b)))
  } catch {
    return []
  }
}

/** 汇率行：编辑态把 JSON 文本摊成「币种码 + 兑美元汇率」两列，保存时再拼回去。 */
interface RateRow {
  code: string
  rate: string
}

/** 宽松解析：JSON 坏了当空表（编辑器里重新录入），USD 恒为基准 1 且置顶。 */
function parseRateRows(raw: string): RateRow[] {
  let obj: Record<string, number> = {}
  try {
    obj = JSON.parse(raw) as Record<string, number>
  } catch {
    return []
  }
  return Object.entries(obj)
    .sort((a, b) => (a[0] === 'USD' ? -1 : b[0] === 'USD' ? 1 : a[0].localeCompare(b[0])))
    .map(([code, rate]) => ({ code, rate: String(rate) }))
}

function serializeRateRows(rows: RateRow[]): string {
  const out: Record<string, number> = {}
  for (const r of rows) {
    const code = r.code.trim().toUpperCase()
    if (!/^[A-Z]{3}$/.test(code)) continue
    if (code === 'USD') {
      out.USD = 1
      continue
    }
    const rate = Number(r.rate)
    if (!Number.isFinite(rate) || rate <= 0) continue
    out[code] = rate
  }
  return Object.keys(out).length ? JSON.stringify(out) : ''
}

const RATES_MAX = 24

/** 单行汇率的合法性：币种码需 3 位字母（USD 基准行豁免）、非 USD 行的汇率需 > 0。
    只填了一半的行（有汇率没币种码 / 有币种码没汇率）也算不合法——它们序列化时会被静默丢掉，
    与其丢数据不如就地标红并拦住保存。全空行（刚点「添加币种」）不报错，保存时自然丢弃。 */
function rateRowProblem(r: RateRow): 'code' | 'rate' | null {
  const code = r.code.trim().toUpperCase()
  const rate = r.rate.trim()
  if (code === '') return rate === '' ? null : 'code'
  if (!/^[A-Z]{3}$/.test(code)) return 'code'
  if (code === 'USD') return null
  return rate === '' || !(Number(rate) > 0) ? 'rate' : null
}

/** 行内列表（汇率 / 办公地点 / 社交 / 友链）的删除按钮统一口径：与输入框等高
    （手机 h-9、桌面 h-8），手机端留足 44px 宽的触摸区。 */
const ROW_DELETE = 'h-9 w-11 shrink-0 md:size-8'

/** 校验失败时用来定位字段的 DOM id：各控件上的 id 与这里同一套命名。 */
const fieldDomId = (key: string) => `set-${key}`

/** 滚到元素并聚焦；元素不在 DOM 里返回 false，由调用方兜底（如分区还没渲染出来）。 */
function focusElement(id: string): boolean {
  const el = document.getElementById(id)
  if (!el) return false
  el.scrollIntoView({ block: 'center' })
  el.focus({ preventScroll: true })
  return true
}

/** 自定义 <head> 代码校验：后端原样以 template.HTML 注入页面 head，写坏一个未闭合的
    <script>/<style> 整站都会挂。只拦会破坏文档结构的写法——标签配对与文档级标签，
    不做完整 HTML 解析（管理员可信输入，统计脚本片段的合法形态有限）。 */
function headCodeInvalid(raw: string): 'script' | 'style' | 'docTag' | null {
  const v = raw.toLowerCase()
  if ((v.match(/<script\b/g) ?? []).length !== (v.match(/<\/script>/g) ?? []).length) return 'script'
  if ((v.match(/<style\b/g) ?? []).length !== (v.match(/<\/style>/g) ?? []).length) return 'style'
  if (/<\/?(head|body|html)\b/i.test(raw)) return 'docTag'
  return null
}

/** 员工规模 / 年营收 / 平均响应 / 主要市场的惯用档位（对标阿里店铺实力档案）。
    存量自由文本不在档位里时由 ConstantPicker 自动补进选项，不会丢显示。 */
const STAFF_COUNT_OPTIONS = ['1-50', '51-100', '101-500', '501-1000', '1000+']
const ANNUAL_REVENUE_OPTIONS = ['US$1M-10M', 'US$10M-50M', 'US$50M-100M', 'US$100M+']
const RESPONSE_TIME_OPTIONS = ['≤1h', '≤4h', '≤8h', '≤24h', '>24h']
const MAIN_MARKET_OPTIONS = ['欧洲', '北美', '南美', '东南亚', '中东', '非洲', '大洋洲', '东亚', '中亚', '全球']

/** 汇率表编辑器：替代手写 JSON——USD 是基准（恒 1、不可删改），其余币种行可增删改。
    序列化口径与后端 parseCurrencyRates 一致（^[A-Z]{3}$、rate>0、USD=1、最多 24 个）；
    行内非法的币种码/汇率不进序列化结果并就地标红，保存前由页面统一拦（见 rateRowProblem）。
    行状态（rows）上提到表单主体：切分区会卸载本组件，没填完的行不能跟着丢，
    保存前校验也要看得见「有非法行」。 */
function CurrencyRatesEditor({
  value, rows, onCommit, disabled,
}: {
  /** 已提交的序列化结果：一键拉取时作为请求体 */
  value: string
  rows: RateRow[]
  onCommit: (next: RateRow[]) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const fetchRates = useFetchCurrencyRates()
  const edit = (i: number, patch: Partial<RateRow>) => {
    onCommit(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  }
  const invalidCount = rows.filter((r) => rateRowProblem(r) !== null).length
  // 有可拉取的币种代码（至少一个已填完整的币种行）；只有空行/半截行时序列化结果为空，
  // 后端只会回「汇率表为空」，不如在前端直接说清楚该先填什么。
  const hasFetchableCode = rows.some((r) => rateRowProblem(r) === null && r.code.trim() !== '')
  // 一键拉取：只回填编辑器（走 onCommit 保证 value 同步），不写库——管理员确认后随设置一起保存。
  const handleFetch = () => {
    if (invalidCount > 0) {
      toast.error(t('plugin_website.rates.invalidRows', { count: invalidCount }))
      return
    }
    if (!hasFetchableCode) {
      toast.error(t('plugin_website.rates.needCode'))
      return
    }
    fetchRates.mutate(value, {
      onSuccess: (res) => {
        onCommit(parseRateRows(res.rates))
        toast.success(t('plugin_website.rates.fetchSuccess', { count: res.updated, source: res.source }))
      },
      // 后端已按原因区分空表 / 汇率表格式 / 拉取源失败，直接用它的本地化文案
      onError: (err) =>
        toast.error(err instanceof Error && err.message ? err.message : t('plugin_website.rates.fetchFailed')),
    })
  }
  return (
    <div id={fieldDomId('currencyRates')} tabIndex={-1} className="flex flex-col gap-2 focus:outline-hidden">
      {rows.length === 0 ? <p className="text-xs text-muted-foreground">{t('plugin_website.rates.empty')}</p> : null}
      <div className="flex flex-col gap-1.5">
        {rows.map((r, i) => {
          const isBase = r.code.trim().toUpperCase() === 'USD'
          const problem = rateRowProblem(r)
          return (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Input
                value={r.code}
                maxLength={3}
                disabled={disabled || isBase}
                aria-label={t('plugin_website.rates.codeLabel', { index: i + 1 })}
                className={cn('w-24 flex-1 font-mono uppercase sm:flex-none', problem === 'code' && 'border-destructive')}
                onChange={(e) => edit(i, { code: e.target.value.toUpperCase() })}
                placeholder={t('plugin_website.rates.codePlaceholder')}
              />
              <Input
                value={isBase ? '1' : r.rate}
                disabled={disabled || isBase}
                inputMode="decimal"
                aria-label={t('plugin_website.rates.rateLabel', { index: i + 1 })}
                className={cn('w-32 flex-1 sm:flex-none', problem === 'rate' && 'border-destructive')}
                onChange={(e) => edit(i, { rate: e.target.value })}
                placeholder={t('plugin_website.rates.ratePlaceholder')}
              />
              {isBase ? (
                <span className="shrink-0 text-xs text-muted-foreground">{t('plugin_website.rates.baseNote')}</span>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={ROW_DELETE}
                  disabled={disabled}
                  aria-label={t('plugin_website.rates.deleteAria', { index: i + 1 })}
                  onClick={() => onCommit(rows.filter((_, j) => j !== i))}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              )}
            </div>
          )
        })}
      </div>
      {invalidCount > 0 ? (
        <p className="text-xs text-destructive">{t('plugin_website.rates.invalidRows', { count: invalidCount })}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 w-fit md:h-9"
          disabled={disabled || fetchRates.isPending || rows.length === 0}
          onClick={handleFetch}
        >
          <RefreshCw aria-hidden="true" className={cn(fetchRates.isPending && 'animate-spin')} />
          {fetchRates.isPending ? t('plugin_website.rates.fetching') : t('plugin_website.rates.fetch')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 w-fit md:h-9"
          disabled={disabled || rows.length >= RATES_MAX}
          onClick={() => onCommit([...rows, { code: '', rate: '' }])}
        >
          <Plus aria-hidden="true" />
          {t('plugin_website.rates.add')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('plugin_website.rates.hint', { max: RATES_MAX })}</p>
    </div>
  )
}

/**
 * 分区导航：按「谁在什么时候改它」切组，形态与平台「系统设置」一致
 * （左栏分区 + ?tab= 深链，只渲染当前分区）。整份表单仍是一次保存。
 */
const TABS = ['brand', 'home', 'seo', 'contact', 'footer', 'regional', 'features'] as const
type TabKey = (typeof TABS)[number]
const LOCALIZED_TABS: TabKey[] = ['brand', 'home', 'seo', 'footer']

/** 左栏分组：7 个分区平铺太长，按「基础 → 页面 → 技术与功能」三段收拢（组名只影响桌面端左栏，
    移动端 Select 仍是一层平铺，顺序跟这里一致）。?tab= 取值与 TABS 完全不变。 */
const NAV_GROUPS: { key: string; labelKey: string; tabs: TabKey[] }[] = [
  { key: 'basic', labelKey: 'plugin_website.settings.navGroup.basic', tabs: ['brand', 'regional'] },
  { key: 'pages', labelKey: 'plugin_website.settings.navGroup.pages', tabs: ['home', 'contact', 'footer'] },
  { key: 'advanced', labelKey: 'plugin_website.settings.navGroup.advanced', tabs: ['seo', 'features'] },
]
/** 导航顺序（= 出错时「首个出错分区」的判定顺序）。 */
const NAV_ORDER: TabKey[] = NAV_GROUPS.flatMap((g) => g.tabs)

/** 校验结论：出错分区 + 可聚焦字段 + 一句文案。
    左侧导航红点、提交前拦截、字段下方红字共用同一份结论——不再出现「按钮能点但点了没反应」，
    也不会「报错的分区当前根本没显示」。 */
interface FieldIssue {
  tab: TabKey
  /** 出错字段的 DOM id（见 fieldDomId）：跳转后滚到这里并聚焦 */
  fieldId: string
  message: string
}

/** 办公地点的可排序行：手柄拖拽 + 键盘（空格拿起、方向键移动）；条目之间只用分隔线，
    不再给每条套卡片框——「外层框 + 分组框 + 条目框」三层嵌套太重。 */
function SortableOfficeRow({
  index, disabled, onRemove, children,
}: {
  index: number
  disabled?: boolean
  onRemove: () => void
  children: ReactNode
}) {
  const { t } = useTranslation()
  const sortable = !disabled
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: String(index), disabled: !sortable })
  // 被拖行自身不做补间，跟手
  const style = { transform: CSS.Transform.toString(transform), transition: isDragging ? undefined : transition }
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'flex gap-2 border-b border-border/60 py-3 first:pt-0 last:border-b-0 last:pb-0',
        isDragging && 'relative z-20 rounded-md bg-card/95 shadow-md',
      )}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        aria-label={t('plugin_website.settings.officeDrag', { index: index + 1 })}
        disabled={!sortable}
        className={cn(
          'mt-0.5 flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing',
          !sortable && 'pointer-events-none opacity-0',
        )}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-4" aria-hidden="true" />
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={ROW_DELETE}
        disabled={disabled}
        aria-label={t('plugin_website.settings.officeDeleteAria', { index: index + 1 })}
        onClick={onRemove}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  )
}

/**
 * 表单主体：整份表单只有一套，切语言换的是数据源。
 * 可翻译字段交给 LocaleFormProvider，站点名/logo/联系方式等共用字段留在本地 state。
 */
function SettingsFormBody({
  shared, onSharedChange, limits, savedUpdatedAt,
}: {
  shared: SharedSettings
  onSharedChange: (next: SharedSettings) => void
  limits: WebsiteLimits
  savedUpdatedAt: string
}) {
  const { t } = useTranslation()
  const save = useSaveSettings()
  const lf = useLocaleForm()
  const { disabled: localeSharedDisabled } = useSharedField()
  // 分区深链：?tab= 与平台「系统设置」同一手法，切分区不重载页面。
  const [params, setParams] = useSearchParams()
  const wanted = params.get('tab')
  const tab: TabKey = TABS.find((k) => k === wanted) ?? 'brand'
  const showLocaleTools = LOCALIZED_TABS.includes(tab)
  const sharedDisabled = showLocaleTools && localeSharedDisabled
  const go = (k: TabKey) => setParams({ tab: k }, { replace: true })
  // 语言清单：官网默认语言下拉的候选（与翻译表单同一来源，不再多拉一份）。
  const { data: languages = [] } = useLanguages()
  // 「设为首页」候选：全量页面（含草稿，草稿选了也不报错，发布后首页即生效）。
  const { data: pagesData } = usePages({ page: 1, pageSize: 200 })
  // 主题清单与演示内容导入：主题插件注册进来的模板包，保存设置后公开站生效。
  const { data: themesData } = useThemes()
  const seed = useSeedThemeDemo()
  // 分享图与封面同一套规则：https:// 或 / 开头，别的拦住——og:image 跟着指向它
  const ogInvalid = shared.ogImageUrl.trim() !== '' && !/^(https?:\/\/|\/)/i.test(shared.ogImageUrl.trim())
  // 成立年份：非空时必须在 1900 ~ 明年之间——手输年份挡手滑（0 = 留空不展示）。
  // 输满 4 位才判范围：半截输入（「20」→ 2015 的路上）不该闪错误。
  const estYearInvalid =
    shared.establishedYear > 0 &&
    String(shared.establishedYear).length >= 4 &&
    (shared.establishedYear < 1900 || shared.establishedYear > new Date().getFullYear() + 1)

  // 提示文案与「添加」按钮的上限都按后端下发的生效值渲染，同一组数值不再前后各抄一份。
  const mediaHint = { types: limits.media.labels.join(' / '), max: `${limits.media.maxMb}MB` }
  const socialMaxed = shared.socials.length >= limits.socialMax
  const friendMaxed = shared.friendLinks.length >= limits.friendMax

  const set = (key: SharedTextKey, v: string) => onSharedChange({ ...shared, [key]: v })

  // 汇率增删后旧默认值可能失效；就地修正，避免其他分区保存被隐藏字段拦住。
  useEffect(() => {
    const codes = currencyRatesKeys(shared.currencyRates)
    const current = shared.defaultCurrency.trim().toUpperCase()
    if (codes.length === 0) {
      if (current) onSharedChange({ ...shared, defaultCurrency: '' })
    } else if (current && !codes.includes(current)) {
      onSharedChange({ ...shared, defaultCurrency: codes[0] })
    }
  }, [shared, onSharedChange])

  // 当前选中主题（'' = default）：决定是否显示「导入演示内容」按钮。
  const selectedTheme = themesData?.items.find((x) => x.id === (shared.theme || 'default'))
  // 主题能力：填了也不会渲染的设置项要给提示，别让人以为保存坏了。
  // 传 shared.theme 而不是已保存值：表单里切主题后提示立刻跟着变。
  const { capOk, themeLabel } = useThemeCap(shared.theme)
  const capNote = (what: string) => t('plugin_website.settings.capUnsupported', { theme: themeLabel, what })
  const confirm = useConfirm()
  const importDemo = async () => {
    if (!selectedTheme) return
    if (
      !(await confirm({
        title: t('plugin_website.settings.demoImport'),
        description: t('plugin_website.settings.demoImportWarn'),
      }))
    ) {
      return
    }
    try {
      const rep = await seed.mutateAsync(selectedTheme.id)
      const total =
        rep.settings + rep.navs + rep.features + rep.categories + rep.pages + rep.posts + rep.productCategories + rep.products
      toast.success(t('plugin_website.settings.demoImported', { total, skipped: rep.skipped }))
    } catch {
      // 失败原因由 http 拦截器统一弹出，不再叠第二条通用 toast
    }
  }

  const patchSocial = (i: number, patch: Partial<SocialLink>) =>
    onSharedChange({ ...shared, socials: shared.socials.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) })
  const addSocial = () => onSharedChange({ ...shared, socials: [...shared.socials, { platform: 'github', url: '' }] })
  const removeSocial = (i: number) =>
    onSharedChange({ ...shared, socials: shared.socials.filter((_, idx) => idx !== i) })

  const patchFriend = (i: number, patch: Partial<FriendLink>) =>
    onSharedChange({ ...shared, friendLinks: shared.friendLinks.map((l, idx) => (idx === i ? { ...l, ...patch } : l)) })
  const addFriend = () => onSharedChange({ ...shared, friendLinks: [...shared.friendLinks, { name: '', url: '' }] })
  const removeFriend = (i: number) =>
    onSharedChange({ ...shared, friendLinks: shared.friendLinks.filter((_, idx) => idx !== i) })

  const patchOffice = (i: number, patch: Partial<WebsiteOffice>) =>
    onSharedChange({ ...shared, offices: shared.offices.map((o, idx) => (idx === i ? { ...o, ...patch } : o)) })

  // 地点拖拽排序：官网联系页地点卡按数组顺序渲染，这里的顺序就是展示顺序。
  const officeSensors = useSortableSensors()
  const onOfficeDragEnd = (e: DragEndEvent) => {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const from = Number(active.id)
    const to = Number(over.id)
    if (Number.isNaN(from) || Number.isNaN(to)) return
    onSharedChange({ ...shared, offices: arrayMove(shared.offices, from, to) })
  }

  // 邮箱格式校验：设置侧此前没有（投稿侧有）；留空合法——联系邮箱选填
  const emailInvalid = shared.contactEmail.trim() !== '' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(shared.contactEmail.trim())
  const messageRecipientInvalid = shared.messageRecipientEmail.trim() !== '' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(shared.messageRecipientEmail.trim())
  // 留言同意开着时政策地址必填，格式与后端 footerURLValid 同规则：站内路径/锚点或完整 http(s) 地址。
  const consentInvalid = shared.contactConsent && !/^(https?:\/\/[^\s/]+|[#/])/i.test(shared.contactConsentUrl.trim())
  // 自定义 <head> 代码：拦截未闭合的 script/style 与文档级标签（校验规则见 headCodeInvalid）
  const headInvalid = headCodeInvalid(shared.headCode)
  // 三种 <head> 写法的提示只在这里拼一次：字段下方红字与保存前的 toast 用同一句。
  const headMessage = !headInvalid
    ? ''
    : headInvalid === 'script'
      ? t('plugin_website.settings.headInvalidScript')
      : headInvalid === 'style'
        ? t('plugin_website.settings.headInvalidStyle')
        : t('plugin_website.settings.headInvalidDocTag')

  // 汇率行状态上提到这里：切分区会卸载编辑器，没填完的行不能跟着丢；保存前也要看得见非法行。
  const [rateRows, setRateRows] = useState<RateRow[]>(() => parseRateRows(shared.currencyRates))
  const lastSerialized = useRef(serializeRateRows(rateRows))
  useEffect(() => {
    // 只在「外部变更」（保存后重取 / 主题导入）且不等于本地最近一次序列化结果时重同步：
    // 每敲一键都拿 value 重挂载会把未填完的行清掉。
    if (shared.currencyRates === lastSerialized.current) return
    const next = parseRateRows(shared.currencyRates)
    lastSerialized.current = serializeRateRows(next)
    setRateRows(next)
  }, [shared.currencyRates])
  const commitRates = (next: RateRow[]) => {
    setRateRows(next)
    const s = serializeRateRows(next)
    lastSerialized.current = s
    onSharedChange({ ...shared, currencyRates: s })
  }
  const invalidRateRows = rateRows.filter((r) => rateRowProblem(r) !== null).length

  // 全部校验规则汇总成一份结论：提交前拦截、左栏红点、跳转定位都从这一份取，不再各判一遍。
  // 按左栏顺序排，第一个出错的字段就是「跳到哪儿」。
  const issues: FieldIssue[] = []
  if (invalidRateRows > 0) {
    issues.push({
      tab: 'regional',
      fieldId: fieldDomId('currencyRates'),
      message: t('plugin_website.rates.invalidRows', { count: invalidRateRows }),
    })
  }
  if (emailInvalid) {
    issues.push({ tab: 'contact', fieldId: fieldDomId('contactEmail'), message: t('plugin_website.settings.emailInvalid') })
  }
  if (messageRecipientInvalid) {
    issues.push({
      tab: 'contact',
      fieldId: fieldDomId('messageRecipientEmail'),
      message: t('plugin_website.settings.messageRecipientInvalid'),
    })
  }
  if (estYearInvalid) {
    issues.push({
      tab: 'contact',
      fieldId: fieldDomId('establishedYear'),
      message: t('plugin_website.settings.establishedYearInvalid'),
    })
  }
  if (headInvalid) {
    issues.push({ tab: 'seo', fieldId: fieldDomId('headCode'), message: headMessage })
  }
  if (consentInvalid) {
    issues.push({
      tab: 'features',
      fieldId: fieldDomId('contactConsentUrl'),
      message: t('plugin_website.settings.consentUrlInvalid'),
    })
  }
  issues.sort((a, b) => NAV_ORDER.indexOf(a.tab) - NAV_ORDER.indexOf(b.tab))
  // 分区 → 该分区第一个错误（左栏红点与读屏文案用）
  const issueByTab = new Map<TabKey, FieldIssue>()
  for (const issue of issues) if (!issueByTab.has(issue.tab)) issueByTab.set(issue.tab, issue)
  // 未保存提示：shared 相对「载入/上次保存」的快照有变化即脏；刷新与关窗由浏览器原生拦截。
  // 多语言字段的改动在 Provider 内部（lf.dirty），必须一并计入——否则只改了「首页标题」
  // 这类可翻译字段时页面不脏，关标签页连提示都没有，改动直接丢。
  const savedRef = useRef<SharedSettings | null>(null)
  const [sharedDirty, setSharedDirty] = useState(false)
  useEffect(() => {
    if (shared && !savedRef.current) savedRef.current = shared
  }, [shared])
  useEffect(() => {
    if (shared && savedRef.current) setSharedDirty(JSON.stringify(shared) !== JSON.stringify(savedRef.current))
  }, [shared])
  const dirty = sharedDirty || lf.dirty
  // 左栏分组折叠：记忆收起的组（默认全展开），切到某分区时自动展开它所在的组
  const { has: isFolded, toggle: toggleGroup, remove: unfold } = usePersistedSet('nex-website-settings-groups-folded')
  const isGroupOpen = (key: string) => !isFolded(key)
  useEffect(() => {
    const owner = NAV_GROUPS.find((g) => g.tabs.includes(tab))
    if (owner) unfold(owner.key)
  }, [tab, unfold])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  // 分区切换：滚到顶并把焦点交给分区标题（读屏会念出当前分区名）——路由没变，
  // AppLayout 不会重置滚动位置，长分区切短分区会停在空白处。
  // 校验失败跳转（pendingFocus 有值）时改为滚到并聚焦出错字段，不跟标题抢焦点。
  const headingRef = useRef<HTMLHeadingElement>(null)
  const pendingFocus = useRef<string | null>(null)
  const mountedTab = useRef<TabKey | null>(null)
  useEffect(() => {
    const firstRender = mountedTab.current === null
    mountedTab.current = tab
    const focusId = pendingFocus.current
    pendingFocus.current = null
    if (focusId && focusElement(focusId)) return
    if (firstRender) return
    document.getElementById('main-content')?.scrollTo({ top: 0 })
    headingRef.current?.focus({ preventScroll: true })
  }, [tab])

  const submit = async () => {
    // 校验不通过：提示 + 跳到出错分区，滚到字段并聚焦（同分区就直接定位）。
    // 保存按钮不再因为校验失败而禁用——禁用态只会让人不知道为什么点不动。
    const first = issues[0]
    if (first) {
      toast.error(first.message)
      if (first.tab === tab) {
        focusElement(first.fieldId)
      } else {
        pendingFocus.current = first.fieldId
        go(first.tab)
      }
      return
    }
    const base = lf.baseValues()
    try {
      await save.mutateAsync({
        ...shared,
        // 带上加载时看到的 updatedAt：并发保存时后端返回 409，避免静默覆盖别人的改动
        updatedAt: savedUpdatedAt,
        // 行上的裸列永远存原文；setting 不可按语言发布，只回传 i18nJson
        siteDesc: base.siteDesc ?? '',
        homeTitle: base.homeTitle ?? '',
        homeSubtitle: base.homeSubtitle ?? '',
        homeCtaLabel: base.homeCtaLabel ?? '',
        seoKeywords: base.seoKeywords ?? '',
        footerNote: base.footerNote ?? '',
        i18nJson: lf.serialize().i18nJson,
      })
      savedRef.current = shared
      setSharedDirty(false)
      // Provider 内部的脏标记也要清：不然保存完还会一直弹「未保存」提示
      lf.markSaved()
      toast.success(t('common.operateSuccess'))
    } catch {
      // 失败原因由 http 拦截器统一弹出，这里只做本地状态收尾
    }
  }

  // 放弃未保存的修改：共用字段回到上次保存快照，多语言字段让 Provider 按已保存值重建。
  // 汇率行由上面的同步 effect 跟着 shared.currencyRates 回落，不需要单独处理。
  const resetAll = () => {
    const saved = savedRef.current
    if (!saved) return
    onSharedChange(saved)
    setSharedDirty(false)
    lf.reset()
  }

  const sharedInput = (key: SharedTextKey, error?: string, hint?: string) => (
    <SharedFieldShell key={key} labelKey={`plugin_website.fields.${key}`} hint={hint}>
      <Input
        id={fieldDomId(key)}
        value={shared[key]}
        disabled={sharedDisabled}
        aria-label={t(`plugin_website.fields.${key}`)}
        aria-invalid={!!error}
        onChange={(e) => set(key, e.target.value)}
        placeholder={t(`plugin_website.placeholder.${key}`, { defaultValue: '' })}
      />
      {error ? <span className="text-xs text-destructive">{error}</span> : null}
    </SharedFieldShell>
  )

  const localizedField = (key: LocalizedKey, hint?: string) => (
    <LocalizedField
      key={key}
      fieldKey={key}
      hint={hint}
      placeholder={t(`plugin_website.placeholder.${key}`, { defaultValue: '' })}
    />
  )

  return (
    <div className="grid gap-6 md:grid-cols-[180px_minmax(0,1fr)]">
      <div className="md:hidden">
        <Select value={tab} onValueChange={(v) => go(v as TabKey)}>
          <SelectTrigger aria-label={t('plugin_website.settings.sectionNav')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {NAV_ORDER.map((k) => (
              <SelectItem key={k} value={k}>
                {t(`plugin_website.settings.tab.${k}`)}
                {issueByTab.has(k) ? (
                  <span className="ms-1.5 inline-block size-1.5 rounded-full bg-destructive align-middle" aria-hidden="true" />
                ) : null}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <nav aria-label={t('plugin_website.settings.sectionNav')} className="hidden flex-col gap-4 md:flex">
        {NAV_GROUPS.map((group) => {
          const open = isGroupOpen(group.key)
          return (
            <div key={group.key} className="flex flex-col gap-1">
              {/* 组标题可折叠且记忆（与平台系统设置同构）：分区多时左栏不会无限变长 */}
              <button
                type="button"
                aria-expanded={open}
                aria-controls={`settings-nav-group-${group.key}`}
                onClick={() => toggleGroup(group.key)}
                className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>{t(group.labelKey)}</span>
                <ChevronDown aria-hidden="true" className={cn('size-3.5 transition-transform', !open && '-rotate-90')} />
              </button>
              {open ? (
                <div id={`settings-nav-group-${group.key}`} className="ms-3 flex flex-col gap-1 border-s border-border ps-2">
                  {group.tabs.map((k) => {
                    const hasIssue = issueByTab.has(k)
                    return (
                      <button
                        key={k}
                        type="button"
                        aria-current={tab === k ? 'page' : undefined}
                        onClick={() => go(k)}
                        className={cn(
                          'flex items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm transition-colors',
                          tab === k
                            ? 'bg-primary/10 font-medium text-primary'
                            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">{t(`plugin_website.settings.tab.${k}`)}</span>
                        {hasIssue ? (
                          <>
                            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-destructive" />
                            <span className="sr-only">{t('plugin_website.settings.sectionHasError')}</span>
                          </>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              ) : null}
            </div>
          )
        })}
      </nav>
      <div className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-4">
        {showLocaleTools ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <LocaleSwitcher />
            <span className="text-xs text-muted-foreground">{t('plugin_website.i18n.switchHint')}</span>
          </div>
        ) : null}
        <section
          aria-labelledby="settings-section-title"
          className="flex flex-col gap-4 rounded-lg border bg-card p-4 sm:p-5"
        >
          {/* 分区标题：左栏在移动端是平铺下拉，没有它看不出当前在改哪一段；
              tabIndex=-1 让切分区后能把焦点交给标题（见上面的 tab 副作用）。 */}
          <h2
            id="settings-section-title"
            ref={headingRef}
            tabIndex={-1}
            className="text-base font-semibold text-foreground focus:outline-hidden"
          >
            {t(`plugin_website.settings.tab.${tab}`)}
          </h2>
          {tab === 'brand' ? (
            <>
              <SharedFieldShell labelKey="plugin_website.fields.theme" hint={t('plugin_website.hint.theme')}>
                {/* 默认主题在存储里的合法值是空串（后端 themeRegistered("") = true、
                    themeActive 以「非空且已注册」判品牌主题激活）。/themes 清单把默认主题
                    作为 id:"default" 的选项下发，选中后必须折回空串——原样存 "default" 会被
                    后端 website.theme_not_found 拒掉，且语义上等于激活了一个不存在的品牌主题 */}
                <Select
                  value={shared.theme || 'default'}
                  disabled={sharedDisabled}
                  onValueChange={(v) => set('theme', v === 'default' ? '' : v)}
                >
                  <SelectTrigger aria-label={t('plugin_website.fields.theme')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(themesData?.items ?? [{ id: 'default', label: t('plugin_website.settings.defaultTheme'), version: '', hasDemo: false, active: true }]).map(
                      (th) => (
                        <SelectItem key={th.id} value={th.id}>
                          {th.label}
                          {th.version ? ` · ${th.version}` : ''}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </SharedFieldShell>
              {selectedTheme?.hasDemo ? (
                // 会整体替换品牌门面内容：单独一条警示色提示带，别让破坏性动作和「选个主题」同级
                <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                  <p className="flex items-start gap-2 text-xs text-muted-foreground">
                    <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
                    <span>{t('plugin_website.hint.demoImport')}</span>
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 w-full shrink-0 border-warning/50 text-warning hover:bg-warning/10 hover:text-warning sm:w-auto"
                    disabled={seed.isPending}
                    onClick={() => void importDemo()}
                  >
                    {t('plugin_website.settings.demoImport')}
                  </Button>
                </div>
              ) : null}
              {sharedInput('siteName')}
              {localizedField('siteDesc')}
              {/* 图片字段统一走 ImageUrlField（上传 + 地址输入 + 从文件库选择，与产品管理同款入口）；
                  裁剪规格照旧：分享图 1200×630，其余自由裁剪 */}
              <SharedFieldShell labelKey="plugin_website.fields.logoUrl" hint={t('plugin_website.hint.logoUrl', mediaHint)}>
                <ImageUrlField
                  value={shared.logoUrl}
                  onChange={(v) => set('logoUrl', v)}
                  title={t('plugin_website.fields.logoUrl')}
                  crop="free"
                  disabled={sharedDisabled}
                  placeholder={t('plugin_website.placeholder.logoUrl', { defaultValue: '' })}
                  previewBelow
                  aria-label={t('plugin_website.fields.logoUrl')}
                />
              </SharedFieldShell>
              <SharedFieldShell labelKey="plugin_website.fields.faviconUrl" hint={t('plugin_website.hint.faviconUrl', mediaHint)}>
                <ImageUrlField
                  value={shared.faviconUrl}
                  onChange={(v) => set('faviconUrl', v)}
                  title={t('plugin_website.fields.faviconUrl')}
                  crop="free"
                  disabled={sharedDisabled}
                  placeholder={t('plugin_website.placeholder.faviconUrl', { defaultValue: '' })}
                  previewBelow
                  aria-label={t('plugin_website.fields.faviconUrl')}
                />
              </SharedFieldShell>
            </>
          ) : null}
          {tab === 'home' ? (
            <>
              {localizedField('homeTitle', t('plugin_website.hint.homeTitle'))}
              {localizedField('homeSubtitle')}
              <div className="grid gap-4 md:grid-cols-2">
                {localizedField('homeCtaLabel')}
                {sharedInput('homeCtaHref')}
              </div>
              {/* 所有主题共用默认主视觉；深色模式双图仅默认主题支持，品牌主题下不展示无效字段。 */}
              <SharedFieldShell labelKey="plugin_website.fields.heroImageUrl" hint={t('plugin_website.hint.heroImageUrl', mediaHint)}>
                <ImageUrlField
                  value={shared.heroImageUrl}
                  onChange={(v) => set('heroImageUrl', v)}
                  title={t('plugin_website.fields.heroImageUrl')}
                  crop="free"
                  disabled={sharedDisabled}
                  placeholder={t('plugin_website.placeholder.heroImageUrl', { defaultValue: '' })}
                  previewBelow
                  aria-label={t('plugin_website.fields.heroImageUrl')}
                />
              </SharedFieldShell>
              {!shared.theme ? (
                <SharedFieldShell labelKey="plugin_website.fields.heroImageDarkUrl" hint={t('plugin_website.hint.heroImageDarkUrl', mediaHint)}>
                  <ImageUrlField
                    value={shared.heroImageDarkUrl}
                    onChange={(v) => set('heroImageDarkUrl', v)}
                    title={t('plugin_website.fields.heroImageDarkUrl')}
                    crop="free"
                    disabled={sharedDisabled}
                    placeholder={t('plugin_website.placeholder.heroImageDarkUrl', { defaultValue: '' })}
                    previewBelow
                    aria-label={t('plugin_website.fields.heroImageDarkUrl')}
                  />
                </SharedFieldShell>
              ) : null}
              {/* 设为首页：把某张自定义单页顶到 / 上；空 = 内置 Hero 页。Radix Select 不收空串值，用哨兵。 */}
              <SharedFieldShell labelKey="plugin_website.fields.homeSlug" hint={t('plugin_website.hint.homeSlug')}>
                <Select
                  value={shared.homeSlug || '__builtin'}
                  disabled={sharedDisabled}
                  onValueChange={(v) => set('homeSlug', v === '__builtin' ? '' : v)}
                >
                  <SelectTrigger aria-label={t('plugin_website.fields.homeSlug')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__builtin">{t('plugin_website.settings.homeBuiltin')}</SelectItem>
                    {(pagesData?.list ?? []).map((p) => (
                      <SelectItem key={p.id} value={p.slug}>
                        {p.title}
                        {!p.published ? `（${t('plugin_website.publishedOff')}）` : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </SharedFieldShell>
            </>
          ) : null}
          {tab === 'seo' ? (
            <>
              {sharedInput('siteOrigin', undefined, t('plugin_website.hint.siteOrigin'))}
              {localizedField('seoKeywords')}
              {sharedInput('titleSuffix', undefined, t('plugin_website.hint.titleSuffix'))}
              <SharedFieldShell labelKey="plugin_website.fields.ogImageUrl" hint={t('plugin_website.hint.ogImageUrl')}>
                <ImageUrlField
                  value={shared.ogImageUrl}
                  onChange={(v) => set('ogImageUrl', v)}
                  title={t('plugin_website.fields.ogImageUrl')}
                  crop={{ width: 1200, height: 630 }}
                  disabled={sharedDisabled}
                  placeholder={t('plugin_website.placeholder.ogImageUrl', { defaultValue: '' })}
                  previewBelow
                  aria-label={t('plugin_website.fields.ogImageUrl')}
                />
                {ogInvalid ? <span className="text-xs text-destructive">{t('plugin_website.fields.coverInvalid')}</span> : null}
              </SharedFieldShell>
              <SharedFieldShell labelKey="plugin_website.fields.headCode" hint={t('plugin_website.hint.headCode')}>
                {/* 等宽：这里写的是标签与属性，比例字体会把 <script> 读成难以核对的字符串 */}
                <Textarea
                  id={fieldDomId('headCode')}
                  rows={4}
                  className="font-mono"
                  value={shared.headCode}
                  disabled={sharedDisabled}
                  maxLength={5000}
                  aria-label={t('plugin_website.fields.headCode')}
                  aria-invalid={!!headInvalid}
                  onChange={(e) => set('headCode', e.target.value)}
                  placeholder={t('plugin_website.placeholder.headCode', { defaultValue: '' })}
                />
                {headMessage ? <span className="text-xs text-destructive">{headMessage}</span> : null}
              </SharedFieldShell>
              <SharedFieldShell labelKey="plugin_website.fields.robotsTxt" hint={t('plugin_website.hint.robotsTxt')}>
                <Textarea
                  id={fieldDomId('robotsTxt')}
                  rows={5}
                  className="font-mono"
                  value={shared.robotsTxt}
                  disabled={sharedDisabled}
                  maxLength={5000}
                  aria-label={t('plugin_website.fields.robotsTxt')}
                  onChange={(e) => set('robotsTxt', e.target.value)}
                  placeholder={t('plugin_website.placeholder.robotsTxt', { defaultValue: '' })}
                />
              </SharedFieldShell>
            </>
          ) : null}
          {tab === 'regional' ? (
            <>
              <div className="flex flex-col gap-3">
                <SharedFieldShell
                  labelKey="plugin_website.fields.defaultLang"
                  hint={t('plugin_website.hint.defaultLang')}
                  // 公开站路由在启动期注册：这一项改完必须重启，别让人以为保存完就生效了
                  badge={<Badge variant="warning">{t('plugin_website.settings.restartRequired')}</Badge>}
                >
                  <Select
                    value={shared.defaultLang || 'auto'}
                    disabled={sharedDisabled}
                    onValueChange={(v) => set('defaultLang', v === 'auto' ? '' : v)}
                  >
                    <SelectTrigger aria-label={t('plugin_website.fields.defaultLang')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">{t('plugin_website.settings.defaultLangAuto')}</SelectItem>
                      {languages.map((l) => (
                        <SelectItem key={l.code} value={l.code}>
                          {l.label}
                          {l.default ? `（${t('plugin_website.settings.defaultLangSource')}）` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </SharedFieldShell>
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {t('plugin_website.languages.manageShort')}
                  <FieldHint text={t('plugin_website.languages.manageHint')} />
                </p>
              </div>
              <div className="flex flex-col gap-3 border-t border-border pt-4">
                {capOk('currency') ? null : <ThemeCapNote text={capNote(t('plugin_website.settings.capCurrency'))} />}
                <SharedFieldShell labelKey="plugin_website.fields.currencyRates" hint={t('plugin_website.hint.currencyRates')}>
                  <CurrencyRatesEditor
                    value={shared.currencyRates}
                    rows={rateRows}
                    onCommit={commitRates}
                    disabled={sharedDisabled}
                  />
                </SharedFieldShell>
                {shared.currencyRates.trim() ? (
                  <SharedFieldShell labelKey="plugin_website.fields.defaultCurrency" hint={t('plugin_website.hint.defaultCurrency')}>
                    <Select
                      value={shared.defaultCurrency || 'off'}
                      disabled={sharedDisabled}
                      onValueChange={(v) => set('defaultCurrency', v === 'off' ? '' : v)}
                    >
                      <SelectTrigger aria-label={t('plugin_website.fields.defaultCurrency')}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">{t('plugin_website.settings.defaultCurrencyOff')}</SelectItem>
                        {currencyRatesKeys(shared.currencyRates).map((code) => (
                          <SelectItem key={code} value={code}>{code}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </SharedFieldShell>
                ) : null}
              </div>
            </>
          ) : null}
          {tab === 'contact' ? (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                {sharedInput('contactEmail', emailInvalid ? t('plugin_website.settings.emailInvalid') : undefined)}
                {sharedInput('messageRecipientEmail', messageRecipientInvalid ? t('plugin_website.settings.messageRecipientInvalid') : undefined, t('plugin_website.hint.messageRecipientEmail'))}
              </div>
              {sharedInput('contactPhone')}
              {/* 供应商实力档案：商详左栏供应商卡的五行数据，对齐阿里的「店铺实力」；
                  全空就不展示那一块，所以这里不设必填。
                  两层分组（实力档案 / 办公地点）都降级成「标题 + 分隔线」：section 卡已经是
                  一层框，再套两个带边框的内框就是三层嵌套，只剩边框噪音。 */}
              <div className="flex flex-col gap-3 border-t border-border pt-4">
                <div className="flex flex-col gap-0.5">
                  <h3 className="text-sm font-medium">{t('plugin_website.settings.supplierProfile')}</h3>
                  <span className="text-xs text-muted-foreground">{t('plugin_website.settings.supplierProfileHint')}</span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <SharedFieldShell labelKey="plugin_website.fields.establishedYear" hint={t('plugin_website.hint.establishedYear')}>
                    {/* 年份 = 精确数字，走输入框而不是 57 项下拉（同组字段口径：留空即隐藏，
                        「不展示」不再做成哨兵选项——那是给离散选项用的，年份是连续值） */}
                    <Input
                      id={fieldDomId('establishedYear')}
                      value={shared.establishedYear > 0 ? String(shared.establishedYear) : ''}
                      inputMode="numeric"
                      disabled={sharedDisabled}
                      placeholder={t('plugin_website.placeholder.establishedYear', { defaultValue: '' })}
                      aria-label={t('plugin_website.fields.establishedYear')}
                      aria-invalid={estYearInvalid}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '').slice(0, 4)
                        onSharedChange({ ...shared, establishedYear: digits === '' ? 0 : Number(digits) })
                      }}
                    />
                    {estYearInvalid ? <span className="text-xs text-destructive">{t('plugin_website.settings.establishedYearInvalid')}</span> : null}
                  </SharedFieldShell>
                  <SharedFieldShell labelKey="plugin_website.fields.staffCount">
                    <ConstantPicker
                      value={shared.staffCount}
                      onChange={(v) => set('staffCount', v)}
                      disabled={sharedDisabled}
                      allowCustom
                      placeholder={t('plugin_website.placeholder.staffCount', { defaultValue: '' })}
                      aria-label={t('plugin_website.fields.staffCount')}
                      options={STAFF_COUNT_OPTIONS.map((v) => ({ value: v, label: v }))}
                    />
                  </SharedFieldShell>
                  <SharedFieldShell labelKey="plugin_website.fields.annualRevenue">
                    <ConstantPicker
                      value={shared.annualRevenue}
                      onChange={(v) => set('annualRevenue', v)}
                      disabled={sharedDisabled}
                      allowCustom
                      placeholder={t('plugin_website.placeholder.annualRevenue', { defaultValue: '' })}
                      aria-label={t('plugin_website.fields.annualRevenue')}
                      options={ANNUAL_REVENUE_OPTIONS.map((v) => ({ value: v, label: v }))}
                    />
                  </SharedFieldShell>
                  <SharedFieldShell labelKey="plugin_website.fields.responseTime">
                    <ConstantPicker
                      value={shared.responseTime}
                      onChange={(v) => set('responseTime', v)}
                      disabled={sharedDisabled}
                      allowCustom
                      placeholder={t('plugin_website.placeholder.responseTime', { defaultValue: '' })}
                      aria-label={t('plugin_website.fields.responseTime')}
                      options={RESPONSE_TIME_OPTIONS.map((v) => ({ value: v, label: v }))}
                    />
                  </SharedFieldShell>
                  {/* 多选、内容也最长，占满整行——两列排的话最后一行会剩一个洞 */}
                  <SharedFieldShell labelKey="plugin_website.fields.mainMarkets" className="sm:col-span-2">
                    <ConstantPicker
                      value={shared.mainMarkets}
                      onChange={(v) => set('mainMarkets', v)}
                      disabled={sharedDisabled}
                      allowCustom
                      multiple
                      placeholder={t('plugin_website.placeholder.mainMarkets', { defaultValue: '' })}
                      aria-label={t('plugin_website.fields.mainMarkets')}
                      options={MAIN_MARKET_OPTIONS.map((v) => ({ value: v, label: v }))}
                    />
                  </SharedFieldShell>
                </div>
                {/* 办公地点：联系页地点卡 + 地图打点（厂商按访客语言判定，Key 在「系统设置 → 地图服务」）。
                    坐标用地图插件的位置字段选点，没装插件也能手填经纬度。
                    条目不再各自套卡片框（三层框太重）：外框已被 section 卡承担，条目间只用分隔线；
                    顺序支持拖拽（官网联系页地点卡按数组顺序渲染）。 */}
                <div className="flex flex-col gap-1 border-t border-border pt-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex flex-col gap-0.5">
                      <h3 className="text-sm font-medium">{t('plugin_website.settings.offices')}</h3>
                      <span className="text-xs text-muted-foreground">{t('plugin_website.settings.officesHint')}</span>
                      {capOk('offices') ? null : <ThemeCapNote text={capNote(t('plugin_website.settings.offices'))} />}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-9 w-full shrink-0 sm:h-9 sm:w-auto"
                      disabled={sharedDisabled || shared.offices.length >= 10}
                      onClick={() => onSharedChange({ ...shared, offices: [...shared.offices, { name: '', address: '', lng: 0, lat: 0 }] })}
                    >
                      <Plus aria-hidden="true" />
                      {t('plugin_website.settings.officeAdd')}
                    </Button>
                  </div>
                  {shared.offices.length > 0 ? (
                    <DndContext
                      sensors={officeSensors}
                      collisionDetection={pointerFirstCollision}
                      modifiers={[restrictToVertical]}
                      autoScroll={false}
                      onDragEnd={onOfficeDragEnd}
                    >
                      <DragCursorHost />
                      <SortableContext items={shared.offices.map((_, i) => String(i))} strategy={verticalListSortingStrategy}>
                        <div className="flex flex-col">
                          {shared.offices.map((o, i) => (
                            <SortableOfficeRow key={i} index={i} disabled={sharedDisabled} onRemove={() => onSharedChange({ ...shared, offices: shared.offices.filter((_, j) => j !== i) })}>
                              <Input
                                value={o.name}
                                disabled={sharedDisabled}
                                maxLength={100}
                                placeholder={t('plugin_website.placeholder.officeName', { defaultValue: '' })}
                                aria-label={t('plugin_website.settings.officeNameAria', { index: i + 1 })}
                                onChange={(e) => patchOffice(i, { name: e.target.value })}
                              />
                              <LocationField
                                value={{ lng: o.lng, lat: o.lat, address: o.address }}
                                onChange={(p) => patchOffice(i, { lng: p.lng, lat: p.lat, address: p.address ?? '' })}
                                disabled={sharedDisabled}
                              />
                            </SortableOfficeRow>
                          ))}
                        </div>
                      </SortableContext>
                    </DndContext>
                  ) : (
                    <p className="py-2 text-xs text-muted-foreground">{t('plugin_website.settings.officesEmpty')}</p>
                  )}
                </div>
              </div>
            </>
          ) : null}
          {tab === 'footer' ? (
            <>
              <SharedFieldShell labelKey="plugin_website.fields.qrCodeUrl" hint={t('plugin_website.hint.qrCodeUrl', mediaHint)}>
                <ImageUrlField
                  value={shared.qrCodeUrl}
                  onChange={(v) => set('qrCodeUrl', v)}
                  title={t('plugin_website.fields.qrCodeUrl')}
                  crop="free"
                  disabled={sharedDisabled}
                  placeholder={t('plugin_website.placeholder.qrCodeUrl', { defaultValue: '' })}
                  previewClassName="bg-background"
                  previewBelow
                  aria-label={t('plugin_website.fields.qrCodeUrl')}
                />
              </SharedFieldShell>
              <div className="grid gap-4 md:grid-cols-2">
                {sharedInput('qrCodeCaption')}
                {sharedInput('icp')}
              </div>
              {localizedField('footerNote')}
              <div className="flex flex-col gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-medium">
                  {t('plugin_website.settings.socials')}
                  <FieldHint text={t('plugin_website.hint.socials', { max: limits.socialMax })} />
                </span>
                {shared.socials.map((s, i) => (
                  <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <Select
                      value={s.platform}
                      disabled={sharedDisabled}
                      onValueChange={(v) => patchSocial(i, { platform: v as SocialPlatform })}
                    >
                      <SelectTrigger className="w-full sm:w-32 sm:shrink-0" aria-label={t('plugin_website.settings.socialPlatform')}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SOCIAL_PLATFORMS.map((p) => (
                          <SelectItem key={p} value={p}>{t(`plugin_website.social.${p}`)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      className="w-full sm:flex-1"
                      value={s.url}
                      disabled={sharedDisabled}
                      onChange={(e) => patchSocial(i, { url: e.target.value })}
                      placeholder={t('plugin_website.placeholder.socialUrl', { defaultValue: '' })}
                      aria-label={t(`plugin_website.social.${s.platform}`)}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={cn(ROW_DELETE, 'self-end sm:self-auto')}
                      disabled={sharedDisabled}
                      aria-label={t('common.delete')}
                      onClick={() => removeSocial(i)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" className="h-9 w-fit md:h-9" disabled={sharedDisabled || socialMaxed} onClick={addSocial}>
                  <Plus className="size-4" aria-hidden="true" />
                  {t('plugin_website.settings.addSocial')}
                </Button>
              </div>
              <div className="flex flex-col gap-2">
                <span className="inline-flex items-center gap-1.5 text-sm font-medium">
                  {t('plugin_website.settings.friendLinks')}
                  <FieldHint text={t('plugin_website.hint.friendLinks', { max: limits.friendMax })} />
                </span>
                {capOk('friendLinks') ? null : <ThemeCapNote text={capNote(t('plugin_website.settings.friendLinks'))} />}
                {shared.friendLinks.map((l, i) => (
                  <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <Input
                      className="w-full sm:w-40 sm:shrink-0"
                      value={l.name}
                      disabled={sharedDisabled}
                      onChange={(e) => patchFriend(i, { name: e.target.value })}
                      placeholder={t('plugin_website.placeholder.friendName', { defaultValue: '' })}
                      aria-label={t('plugin_website.settings.friendName')}
                    />
                    <Input
                      className="w-full sm:flex-1"
                      value={l.url}
                      disabled={sharedDisabled}
                      onChange={(e) => patchFriend(i, { url: e.target.value })}
                      placeholder={t('plugin_website.placeholder.friendUrl', { defaultValue: '' })}
                      aria-label={t('plugin_website.settings.friendUrl')}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className={cn(ROW_DELETE, 'self-end sm:self-auto')}
                      disabled={sharedDisabled}
                      aria-label={t('common.delete')}
                      onClick={() => removeFriend(i)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                <Button type="button" variant="outline" size="sm" className="h-9 w-fit md:h-9" disabled={sharedDisabled || friendMaxed} onClick={addFriend}>
                  <Plus className="size-4" aria-hidden="true" />
                  {t('plugin_website.settings.addFriendLink')}
                </Button>
              </div>
            </>
          ) : null}
          {tab === 'features' ? (
            // 开关收进一个带分隔线的组（bare 行，与产品/文章发布卡片同一套语言），
            // 不再是卡片里一条开关套一个边框的「盒中盒」。
            <div className="divide-y divide-border rounded-lg border border-border">
              <SwitchRow
                bare
                className="px-3 py-2.5"
                label={t('plugin_website.chat.enabled')}
                description={t('plugin_website.chat.enabledHint')}
                checked={shared.chatEnabled}
                disabled={sharedDisabled}
                onCheckedChange={(v) => onSharedChange({ ...shared, chatEnabled: v })}
              />
              <SwitchRow
                bare
                className="px-3 py-2.5"
                label={t('plugin_website.message.notifyEmail')}
                description={t('plugin_website.message.notifyEmailHint')}
                checked={shared.messageNotifyEmail}
                disabled={sharedDisabled}
                onCheckedChange={(v) => onSharedChange({ ...shared, messageNotifyEmail: v })}
              />
              <div className="flex flex-col gap-3 px-3 py-2.5">
                <SwitchRow
                  bare
                  label={t('plugin_website.message.consent')}
                  description={t('plugin_website.message.consentHint')}
                  checked={shared.contactConsent}
                  disabled={sharedDisabled}
                  onCheckedChange={(v) => onSharedChange({ ...shared, contactConsent: v })}
                />
                {/* 政策地址只在开启后出现：关着时摆一个必填框只会让人以为现在就在拦投稿。
                    缩进挂在开关下面，不另起一格，避免分隔线把它和开关拆开。 */}
                {shared.contactConsent ? (
                  <div className="ps-5">
                    {sharedInput('contactConsentUrl', consentInvalid ? t('plugin_website.settings.consentUrlInvalid') : undefined)}
                  </div>
                ) : null}
              </div>
              <SwitchRow
                bare
                className="px-3 py-2.5"
                label={t('plugin_website.market.enabled')}
                description={
                  <>
                    {t('plugin_website.market.enabledHint')}
                    {capOk('market') ? null : <span className="mt-1 block text-warning">{capNote(t('plugin_website.market.enabled'))}</span>}
                  </>
                }
                checked={shared.marketEnabled}
                disabled={sharedDisabled}
                onCheckedChange={(v) => onSharedChange({ ...shared, marketEnabled: v })}
              />
              <SwitchRow
                bare
                className="px-3 py-2.5"
                label={t('plugin_website.purchase.enabled')}
                description={t('plugin_website.purchase.enabledHint')}
                checked={shared.purchaseEnabled}
                disabled={sharedDisabled}
                onCheckedChange={(v) => onSharedChange({ ...shared, purchaseEnabled: v })}
              />
            </div>
          ) : null}
        </section>
        {showLocaleTools ? <LocaleFormActions /> : null}
        {/* 保存条与上方卡片左右对齐（不再用负边距向外撑），sticky 吸底 + 安全区内边距保留。
            左侧的「有未保存的修改」只在脏了之后出现——页面切走再回来也看得见。 */}
        <div className="sticky bottom-0 z-20 mt-1 flex items-center justify-between gap-3 border-t border-border bg-background/95 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            {dirty ? (
              <>
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
                <span className="truncate">{t('plugin_website.settings.unsaved')}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 shrink-0 px-2 text-xs"
                  onClick={resetAll}
                >
                  {t('common.reset')}
                </Button>
              </>
            ) : null}
          </span>
          {/* 只有提交中才禁用：校验失败时按钮照常可点，点了给提示并跳到出错字段 */}
          <Button className="min-w-20" onClick={() => void submit()} disabled={save.isPending}>{t('common.save')}</Button>
        </div>
      </div>
    </div>
  )
}

export default function SettingsPage() {
  const { t } = useTranslation()
  const { data, isLoading } = useSettings()
  const { data: languages = [] } = useLanguages()
  const { data: schema } = useI18nSchema('setting')
  const { data: limits } = useWebsiteLimits()
  const defaultLocale = languages.find((l) => l.default)?.code ?? ''
  const translate = useCallback<TranslateBatch>(
    (texts, to, format) => translateContent('setting', texts, defaultLocale, to, format),
    [defaultLocale],
  )
  const [shared, setShared] = useState<SharedSettings | null>(null)

  useEffect(() => {
    if (data && !shared) {
      setShared({
        siteName: data.siteName,
        logoUrl: data.logoUrl,
        faviconUrl: data.faviconUrl ?? '',
        ogImageUrl: data.ogImageUrl ?? '',
        headCode: data.headCode ?? '',
        titleSuffix: data.titleSuffix ?? '',
        heroImageUrl: data.heroImageUrl ?? '',
        heroImageDarkUrl: data.heroImageDarkUrl ?? '',
        robotsTxt: data.robotsTxt ?? '',
        homeSlug: data.homeSlug ?? '',
        siteOrigin: data.siteOrigin ?? '',
        homeCtaHref: data.homeCtaHref,
        theme: data.theme ?? '',
        defaultLang: data.defaultLang ?? '',
        defaultCurrency: data.defaultCurrency ?? '',
        currencyRates: data.currencyRates ?? '',
        contactEmail: data.contactEmail,
        contactPhone: data.contactPhone,
        qrCodeUrl: data.qrCodeUrl,
        qrCodeCaption: data.qrCodeCaption,
        icp: data.icp,
        marketEnabled: data.marketEnabled,
        purchaseEnabled: data.purchaseEnabled ?? false,
        messageNotifyEmail: data.messageNotifyEmail,
        messageRecipientEmail: data.messageRecipientEmail ?? '',
        chatEnabled: data.chatEnabled,
        contactConsent: data.contactConsent,
        contactConsentUrl: data.contactConsentUrl ?? '',
        establishedYear: data.establishedYear ?? 0,
        staffCount: data.staffCount ?? '',
        annualRevenue: data.annualRevenue ?? '',
        mainMarkets: data.mainMarkets ?? '',
        responseTime: data.responseTime ?? '',
        socials: data.socials ?? [],
        friendLinks: data.friendLinks ?? [],
        offices: data.offices ?? [],
      })
    }
  }, [data, shared])

  // schema、语言清单、设置与生效上限都是表单的前提，没到货前只出骨架屏——否则会闪出一个没有字段的空表单。
  if (isLoading || !data || !shared || !schema || !defaultLocale || !limits) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full max-w-2xl" />
      </div>
    )
  }

  return (
    <PageContainer>
      <PageHeader
        title={t('plugin_website.settings.title')}
        description={t('plugin_website.settings.desc')}
        actions={
          // 改完就地跳去看：配了规范域名（siteOrigin）就用它，否则按同源根路径打开官网
          <Button asChild variant="outline" size="sm">
            <a href={shared.siteOrigin.trim() || '/'} target="_blank" rel="noreferrer">
              <ExternalLink aria-hidden="true" />
              {t('plugin_website.viewSite')}
            </a>
          </Button>
        }
      />
      <div className="flex w-full flex-col gap-4">
        <LocaleFormProvider
          schema={schema}
          locales={languages}
          defaultLocale={defaultLocale}
          base={{
            siteDesc: data.siteDesc,
            homeTitle: data.homeTitle,
            homeSubtitle: data.homeSubtitle,
            homeCtaLabel: data.homeCtaLabel,
            seoKeywords: data.seoKeywords,
            footerNote: data.footerNote,
          }}
          i18nJson={data.i18nJson}
          translate={translate}
        >
          <SettingsFormBody shared={shared} onSharedChange={setShared} limits={limits} savedUpdatedAt={data.updatedAt} />
        </LocaleFormProvider>
      </div>
    </PageContainer>
  )
}
