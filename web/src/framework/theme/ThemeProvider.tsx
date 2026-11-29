import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'

export type ThemeMode = 'light' | 'dark' | 'system'
export type ThemePreset = 'default' | 'tangerine' | 'soft-pop'
/** 自定义品牌主色：#rgb / #rrggbb 十六进制；null = 跟随预设色板 */
export type ThemeAccent = string
type Resolved = 'light' | 'dark'

interface ThemeContextValue {
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
  resolved: Resolved
  preset: ThemePreset
  setPreset: (preset: ThemePreset) => void
  accent: ThemeAccent | null
  setAccent: (accent: ThemeAccent | null) => void
}

const STORAGE_KEY = 'nex-theme'
const PRESET_KEY = 'nex-theme-preset'
const ACCENT_KEY = 'nex-theme-accent'

/** 主题预设色板：tokens.css 里 [data-preset='…'] 块的取值；default 不写块 = 内置靛蓝/neutral */
const PRESETS: ThemePreset[] = ['default', 'tangerine', 'soft-pop']

const ThemeContext = createContext<ThemeContextValue | null>(null)

function readMode(): ThemeMode {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch {
    /* ignore */
  }
  return 'system'
}

function readPreset(): ThemePreset {
  try {
    const v = localStorage.getItem(PRESET_KEY) as ThemePreset | null
    if (v && PRESETS.includes(v)) return v
  } catch {
    /* ignore */
  }
  return 'default'
}

function readAccent(): ThemeAccent | null {
  try {
    const v = localStorage.getItem(ACCENT_KEY)
    if (v && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) return v.toLowerCase()
  } catch {
    /* ignore */
  }
  return null
}

function systemResolved(): Resolved {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function applyTheme(resolved: Resolved) {
  const root = document.documentElement
  root.classList.toggle('dark', resolved === 'dark')
  root.style.colorScheme = resolved
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  const bg = getComputedStyle(root).getPropertyValue('--background').trim()
  meta.content = bg ? `hsl(${bg})` : resolved === 'dark' ? 'black' : 'white'
}

/** #rgb/#rrggbb → HSL 三元组串（tokens.css 的 'H S% L%' 口径）+ 前景色（按亮度取黑/白）。非法输入回 null。 */
function hexToHsl(hex: ThemeAccent): { hsl: string; fg: string } | null {
  let r = 0
  let g = 0
  let b = 0
  if (hex.length === 4) {
    r = parseInt(hex[1] + hex[1], 16)
    g = parseInt(hex[2] + hex[2], 16)
    b = parseInt(hex[3] + hex[3], 16)
  } else if (hex.length === 7) {
    r = parseInt(hex.slice(1, 3), 16)
    g = parseInt(hex.slice(3, 5), 16)
    b = parseInt(hex.slice(5, 7), 16)
  } else {
    return null
  }
  if ([r, g, b].some((v) => Number.isNaN(v))) return null
  const [rn, gn, bn] = [r, g, b].map((v) => v / 255)
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1))
    if (max === rn) h = 60 * (((gn - bn) / d) % 6)
    else if (max === gn) h = 60 * ((bn - rn) / d + 2)
    else h = 60 * ((rn - gn) / d + 4)
    if (h < 0) h += 360
  }
  // WCAG 相对亮度：前景在中间调上容易发灰，0.45 的阈值让白字用于中深色、黑字用于浅色
  const lum = 0.2126 * rn + 0.7152 * gn + 0.0722 * bn
  return { hsl: `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`, fg: lum >= 0.45 ? '0 0% 9%' : '0 0% 100%' }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readMode)
  const [preset, setPresetState] = useState<ThemePreset>(readPreset)
  const [accent, setAccentState] = useState<ThemeAccent | null>(readAccent)
  const [system, setSystem] = useState<Resolved>(systemResolved)

  const resolved: Resolved = mode === 'system' ? system : mode

  useEffect(() => {
    const mql = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setSystem(mql.matches ? 'dark' : 'light')
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    applyTheme(resolved)
  }, [resolved])

  // 预设写进 <html data-preset>，tokens.css 的属性选择器接管换肤；default 移除属性回到内置色板
  useEffect(() => {
    const root = document.documentElement
    if (preset === 'default') root.removeAttribute('data-preset')
    else root.setAttribute('data-preset', preset)
  }, [preset])

  // 自定义品牌主色走内联样式：内联优先级高于 [data-preset] 与 .dark 的规则，深浅两套同时生效；
  // 取消自定义时移除内联属性，回到预设色板。
  useEffect(() => {
    const root = document.documentElement
    const vars = ['--primary', '--primary-foreground', '--ring', '--brand-from'] as const
    if (!accent) {
      for (const v of vars) root.style.removeProperty(v)
      return
    }
    const parsed = hexToHsl(accent)
    if (!parsed) return
    root.style.setProperty('--primary', parsed.hsl)
    root.style.setProperty('--primary-foreground', parsed.fg)
    root.style.setProperty('--ring', parsed.hsl)
    root.style.setProperty('--brand-from', parsed.hsl)
  }, [accent])

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      /* ignore */
    }
  }, [])

  const setPreset = useCallback((next: ThemePreset) => {
    setPresetState(next)
    try {
      localStorage.setItem(PRESET_KEY, next)
    } catch {
      /* ignore */
    }
  }, [])

  const setAccent = useCallback((next: ThemeAccent | null) => {
    setAccentState(next)
    try {
      if (next) localStorage.setItem(ACCENT_KEY, next)
      else localStorage.removeItem(ACCENT_KEY)
    } catch {
      /* ignore */
    }
  }, [])

  const value = useMemo(
    () => ({ mode, setMode, resolved, preset, setPreset, accent, setAccent }),
    [mode, setMode, resolved, preset, setPreset, accent, setAccent],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider')
  return ctx
}
