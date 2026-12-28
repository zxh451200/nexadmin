import { useState } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ColorPicker } from '@/framework/components/ColorPicker'
import { useLanguages } from '@/framework/i18n/useLanguages'
import { Label } from '@/framework/ui/label'
import { RadioGroup, RadioGroupItem } from '@/framework/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { TimezoneSelect } from '@/framework/components/TimezoneSelect'
import { Button } from '@/framework/ui/button'
import { useTheme, type ThemeAccent, type ThemeMode, type ThemePreset } from '@/framework/theme/ThemeProvider'

const TZ_KEY = 'nex-timezone'
const THEMES: ThemeMode[] = ['light', 'dark', 'system']

/** tokens.css 的 HSL 三元组（'H S% L%'）→ #rrggbb。
    色值在这里是数据不是样式，所以从 token 值运行时转换，不写死字面量。 */
function hslToHex(triple: string): string {
  const parts = triple.trim().split(/\s+/)
  const h = Number(parts[0])
  const s = Number(parts[1].replace('%', '')) / 100
  const l = Number(parts[2].replace('%', '')) / 100
  const c = (1 - Math.abs(2 * l - 1)) * s
  const hp = (((h % 360) + 360) % 360) / 60
  const x = c * (1 - Math.abs((hp % 2) - 1))
  const [r0, g0, b0] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x]
  const m = l - c / 2
  return '#' + [r0, g0, b0].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('')
}

/** 预设色板的代表色：与 tokens.css 各 [data-preset] 块的 --primary 同值，供色板按钮与自定义取色器底色 */
const ACCENT_PRESETS: { preset: ThemePreset; color: string }[] = [
  { preset: 'default', color: hslToHex('238 82% 55%') },
  { preset: 'tangerine', color: hslToHex('24 74% 54%') },
  { preset: 'soft-pop', color: hslToHex('262 80% 54%') },
]

function initialTimezone(): string {
  try {
    return localStorage.getItem(TZ_KEY) || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
  } catch {
    return 'Asia/Shanghai'
  }
}

export function PreferencesTab() {
  const { t } = useTranslation()
  const { languages, current, change } = useLanguages()
  const { mode, setMode, preset, setPreset, accent, setAccent } = useTheme()
  const [tz, setTz] = useState(initialTimezone)

  const onTz = (v: string) => {
    setTz(v)
    try {
      localStorage.setItem(TZ_KEY, v)
    } catch {
      // 存储不可用时仅本次生效
    }
    toast.success(t('profile.pref.saved'))
  }

  // 品牌主色：预设按钮切回色板并清掉自定义；自定义色走原生取色器，深浅两套主题同时生效
  const onAccentPreset = (p: ThemePreset) => {
    setPreset(p)
    setAccent(null)
    toast.success(t('profile.pref.saved'))
  }
  const onAccentCustom = (v: string) => {
    setAccent(v.toLowerCase() as ThemeAccent)
    toast.success(t('profile.pref.saved'))
  }

  return (
    <div className="flex max-w-md flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Label>{t('profile.pref.language')}</Label>
        <Select value={current} onValueChange={(v) => void change(v)}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {languages.map((l) => (
              <SelectItem key={l.code} value={l.code}>
                {l.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-3">
        <Label id="pref-theme">{t('profile.pref.theme')}</Label>
        <RadioGroup
          aria-labelledby="pref-theme"
          value={mode}
          onValueChange={(v) => setMode(v as ThemeMode)}
          className="grid-cols-1 gap-1 sm:grid-cols-3"
        >
          {THEMES.map((m) => (
            <Label
              key={m}
              htmlFor={`pref-theme-${m}`}
              className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 text-sm font-normal md:min-h-9"
            >
              <RadioGroupItem id={`pref-theme-${m}`} value={m} />
              {t(`profile.pref.${m}`)}
            </Label>
          ))}
        </RadioGroup>
      </div>
      <div className="flex flex-col gap-2">
        <Label>{t('profile.pref.timezone')}</Label>
        <TimezoneSelect value={tz} onChange={onTz} />
      </div>
      <div className="flex flex-col gap-2">
        <Label>{t('profile.pref.accent')}</Label>
        <div className="flex flex-wrap items-center gap-2">
          {ACCENT_PRESETS.map(({ preset: p, color }) => (
            <button
              key={p}
              type="button"
              aria-label={t(`profile.pref.preset.${p}`)}
              aria-pressed={accent === null && preset === p}
              title={t(`profile.pref.preset.${p}`)}
              onClick={() => onAccentPreset(p)}
              className="relative flex size-9 items-center justify-center rounded-full border border-border transition-shadow hover:ring-2 hover:ring-ring/40 aria-pressed:ring-2 aria-pressed:ring-ring"
            >
              <span className="size-6 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
              {accent === null && preset === p && <Check aria-hidden="true" className="absolute size-3.5 text-white mix-blend-difference" />}
            </button>
          ))}
          <ColorPicker
            value={accent ?? ACCENT_PRESETS.find((p) => p.preset === preset)?.color ?? ACCENT_PRESETS[0].color}
            onChange={onAccentCustom}
            title={t('profile.pref.accentCustom')}
            trigger={
              <button
                type="button"
                className="relative flex size-9 cursor-pointer items-center justify-center rounded-full border border-dashed border-border hover:ring-2 hover:ring-ring/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={t('profile.pref.accentCustom')}
                title={t('profile.pref.accentCustom')}
              >
                {/* 自定义色：圆钮即当前自定义色（无自定义时展示彩虹渐变占位） */}
                <span
                  className="size-6 rounded-full"
                  style={{ background: accent ?? 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}
                  aria-hidden="true"
                />
              </button>
            }
          />
          {accent && (
            <Button type="button" variant="ghost" size="sm" className="gap-1" onClick={() => onAccentPreset(preset)}>
              <RotateCcw aria-hidden="true" className="size-3.5" />
              {t('profile.pref.accentReset')}
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t('profile.pref.accentHint')}</p>
      </div>
    </div>
  )
}
