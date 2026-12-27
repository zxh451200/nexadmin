import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { matchesSearch } from '@/framework/lib/pinyin-search'
import { PickerShell } from './pickers/PickerShell'
import { PickerTrigger } from './pickers/PickerTrigger'
import { OptionList, type Option } from './pickers/OptionList'

export interface TimezoneSelectProps {
  /** IANA 时区名，如 Asia/Shanghai */
  value?: string | null
  onChange?: (value: string) => void
  allowClear?: boolean
  placeholder?: string
  disabled?: boolean
  className?: string
  id?: string
}

const FALLBACK = [
  'UTC',
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
]

/** 全部 IANA 时区取自浏览器内置的 Intl，不增加数据文件；不支持时退化为常用列表 */
function allZones(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone')
    if (list && list.length) return list.includes('UTC') ? list : ['UTC', ...list]
  } catch {
    // 退化为常用列表
  }
  return FALLBACK
}

function offsetMinutes(zone: string, at: Date): number {
  try {
    const opts = { timeZone: zone, timeZoneName: 'longOffset' } as Intl.DateTimeFormatOptions
    const text = new Intl.DateTimeFormat('en-US', opts).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
    const m = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/.exec(text)
    if (!m) return 0
    return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0))
  } catch {
    return 0
  }
}

function formatOffset(min: number) {
  const abs = Math.abs(min)
  return `UTC${min < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

/** 语言包里的城市名补充与城市别名（只用于搜索） */
interface ZoneText {
  cities: Record<string, string>
  aliases: Record<string, string>
}

type I18nInstance = ReturnType<typeof useTranslation>['i18n']

function zoneText(i18n: I18nInstance, locale: string): ZoneText {
  const tz = (i18n.getDataByLanguage(locale)?.translation as { timezone?: Partial<ZoneText> } | undefined)?.timezone
  return { cities: tz?.cities ?? {}, aliases: tz?.aliases ?? {} }
}

/** CLDR 的短通用名去掉「时间 / Time」后缀，得到本地化城市/地区名（如「中途岛时间」→「中途岛」） */
function cldrCity(zone: string, locale: string): string | undefined {
  try {
    const name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'shortGeneric' })
      .formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? ''
    return name.replace(/(?:\s*Time|时间)$/, '').trim() || undefined
  } catch {
    return undefined
  }
}

/** 国际惯例：主标签用城市名而非 CLDR 通用名（如 Shanghai / 上海，而非「中国时间」），避免跨区重名 */
function cityName(zone: string, locale: string, text: ZoneText): string {
  if (zone === 'UTC') return 'UTC'
  const fromPack = text.cities[zone]
  if (fromPack) return fromPack
  // 中文等 CLDR 有完整本地化名的语言：去后缀后全中文（418 个 IANA 时区零遗漏、零重名）
  if (/^zh/i.test(locale)) {
    const cldr = cldrCity(zone, locale)
    if (cldr && !/[A-Za-z]/.test(cldr)) return cldr
  }
  // 渐进增强：浏览器支持 Intl.DisplayNames('city') 时直接用 CLDR 本地化城市名
  try {
    const dn = new (Intl as unknown as {
      DisplayNames: new (locales: string[], opts: { type: string }) => { of: (v: string) => string | undefined }
    }).DisplayNames([locale], { type: 'city' })
    const name = dn.of(zone)
    if (name) return name
  } catch {
    // 不支持则退回 IANA 城市段
  }
  return zone.split('/').pop()!.replace(/_/g, ' ')
}

interface ZoneOption {
  value: string
  label: string
  /** 搜索用：标签 + IANA 名 + 城市别名，已转小写 */
  search: string
  min: number
}

function zoneLabel(zone: string, locale: string, at: Date, text: ZoneText): string {
  const min = offsetMinutes(zone, at)
  return `(${formatOffset(min)}) ${cityName(zone, locale, text)}`
}

let cachedKey = ''
let cachedList: ZoneOption[] = []

function zoneOptions(locale: string, text: ZoneText): ZoneOption[] {
  const at = new Date()
  // 偏移随夏令时变化，按天失效；名字与语言绑定，单独缓存
  const key = `${locale}|${at.toISOString().slice(0, 10)}`
  if (key === cachedKey) return cachedList
  cachedKey = key
  const list = allZones().map((zone) => {
    const min = offsetMinutes(zone, at)
    return { value: zone, label: zoneLabel(zone, locale, at, text), search: '', min }
  })
  // 极少数跨 Area 的同名城市用 IANA 全名消歧
  const counts = new Map<string, number>()
  for (const o of list) counts.set(o.label, (counts.get(o.label) ?? 0) + 1)
  for (const o of list) {
    if ((counts.get(o.label) ?? 0) > 1) o.label += ` · ${o.value}`
  }
  for (const o of list) o.search = `${o.label} ${o.value.replace(/_/g, ' ')} ${text.aliases[o.value] ?? ''}`.toLowerCase()
  cachedList = list.sort((a, b) => a.min - b.min || a.value.localeCompare(b.value))
  return cachedList
}

/** 带搜索的时区选择：按 UTC 偏移排序，可输入城市名或偏移搜索；手机上是底部抽屉 */
export function TimezoneSelect({ value, onChange, allowClear = false, placeholder, disabled, className, id }: TimezoneSelectProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.resolvedLanguage || i18n.language
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')

  const text = useMemo(() => zoneText(i18n, locale), [i18n, locale])
  const all = useMemo(() => zoneOptions(locale, text), [locale, text])

  const labelOf = (zone: string) => all.find((o) => o.value === zone)?.label ?? zoneLabel(zone, locale, new Date(), text)
  const kw = search.trim().toLowerCase()
  const options: Option[] = (kw ? all.filter((o) => o.search.includes(kw) || matchesSearch(o.label, kw)) : all).map((o) => ({
    value: o.value,
    label: o.label,
  }))
  const shown = options.map((o) => ({ ...o, node: <span>{o.label}</span> }))
  const title = placeholder ?? t('timezone.select')

  return (
    <PickerShell
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
      title={title}
      trigger={
        <PickerTrigger
          id={id}
          className={className}
          disabled={disabled}
          placeholder={title}
          hasValue={!!value}
          allowClear={allowClear}
          onClear={() => onChange?.('')}
          display={value ? labelOf(value) : ''}
        />
      }
    >
      <OptionList
        options={shown}
        value={value ? [value] : []}
        onSelect={(v) => {
          onChange?.(v)
          setOpen(false)
          setSearch('')
        }}
        search={search}
        onSearchChange={setSearch}
      />
    </PickerShell>
  )
}
