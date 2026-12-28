/* eslint-disable -- 下方色板是供用户选择的「可选数据值」，不是界面样式令牌 */
import { useEffect, useState, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { PickerShell } from './pickers/PickerShell'

/** 精选品牌主色：与 tokens.css 的三套预设主色同值，另补常用色相 */
export const ACCENT_SWATCHES: string[] = [
  // 前三色与 tokens.css 三套预设 --primary 同值
  '#2e34ea', '#e17833', '#712ce8', '#1c7ed6', '#0ca678',
  '#f76707', '#e03131', '#c2255c', '#6741d9', '#4263eb',
  '#1098ad', '#2f9e44', '#f08c00', '#ae3ec9', '#495057',
]

const HEX_RE = /^#[0-9a-fA-F]{6}$/

export interface ColorPickerProps {
  value?: string | null
  onChange: (hex: string) => void
  /** 手机抽屉标题与触发器无障碍名 */
  title: string
  swatches?: string[]
  disabled?: boolean
  /** 自定义触发器（必须能接收 ref 与点击，见 PickerShell） */
  trigger: ReactNode
}

/** 站内的颜色选择弹层：桌面 Popover / 手机底部抽屉，色板 + HEX 输入，不弹出浏览器原生取色器 */
export function ColorPicker({ value, onChange, title, swatches = ACCENT_SWATCHES, disabled, trigger }: ColorPickerProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(value ?? '')
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    if (open) {
      setDraft(value ?? '')
      setInvalid(false)
    }
  }, [open, value])

  const current = value?.toLowerCase() ?? ''
  const valid = HEX_RE.test(draft.trim())

  const apply = () => {
    if (!valid) {
      setInvalid(true)
      return
    }
    onChange(draft.trim().toLowerCase())
    setOpen(false)
  }

  return (
    <PickerShell
      open={open}
      onOpenChange={setOpen}
      disabled={disabled}
      title={title}
      contentClassName="w-64"
      trigger={trigger}
    >
      <div className="p-3">
        <div className="grid grid-cols-5 gap-2">
          {swatches.map((hex) => {
            const selected = current === hex.toLowerCase()
            return (
              <button
                key={hex}
                type="button"
                aria-label={hex}
                aria-pressed={selected}
                title={hex}
                onClick={() => {
                  onChange(hex)
                  setOpen(false)
                }}
                className="relative flex size-9 items-center justify-center rounded-full border border-border transition-transform hover:scale-105 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                style={{ backgroundColor: hex }}
              >
                {selected ? <Check className="size-4 text-white mix-blend-difference" aria-hidden="true" /> : null}
              </button>
            )
          })}
        </div>
        <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
          <span className="text-xs font-medium text-muted-foreground">HEX</span>
          <Input
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setInvalid(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') apply()
            }}
            aria-label={t('picker.selectColor')}
            aria-invalid={invalid}
            placeholder="#2e34ea"
            maxLength={7}
            className="min-w-0 flex-1 font-mono uppercase"
          />
          <Button type="button" size="sm" disabled={!valid} onClick={apply}>
            {t('common.confirm')}
          </Button>
        </div>
        {invalid ? <p className="mt-1.5 text-xs text-destructive">{t('picker.invalidColor')}</p> : null}
      </div>
    </PickerShell>
  )
}
