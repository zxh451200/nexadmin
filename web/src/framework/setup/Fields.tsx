import { useState } from 'react'
import { useFormContext } from 'react-hook-form'
import type { ReactNode } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@/framework/ui/form'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { TimezoneSelect } from '@/framework/components/TimezoneSelect'
import { SwitchField as SharedSwitchField } from '@/framework/components/SwitchField'

export function TimezoneField({ name, label, required }: { name: string; label: string; required?: boolean }) {
  const { control } = useFormContext()
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem required={required}>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <TimezoneSelect value={field.value} onChange={field.onChange} />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

interface TextFieldProps {
  name: string
  label: string
  type?: string
  placeholder?: string
  autoComplete?: string
  inputMode?: 'text' | 'numeric' | 'url'
  description?: string
  required?: boolean
}

export function TextField({ name, label, type = 'text', placeholder, autoComplete = 'off', inputMode, description, required }: TextFieldProps) {
  const { control } = useFormContext()
  const { t } = useTranslation()
  const [show, setShow] = useState(false)
  const isPassword = type === 'password'
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem required={required}>
          <FormLabel>{label}</FormLabel>
          {isPassword ? (
            // 与登录页密码框同款交互：眼睛开关切换明文/密文
            <div className="relative">
              <FormControl>
                <Input
                  {...field}
                  type={show ? 'text' : 'password'}
                  placeholder={placeholder}
                  autoComplete={autoComplete}
                  inputMode={inputMode}
                  className="pe-12"
                />
              </FormControl>
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? t('setup.hidePassword') : t('setup.showPassword')}
                className="absolute inset-y-0 inset-e-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground md:w-9"
              >
                {show ? <Eye className="size-4" aria-hidden="true" /> : <EyeOff className="size-4" aria-hidden="true" />}
              </button>
            </div>
          ) : (
            <FormControl>
              <Input {...field} type={type} placeholder={placeholder} autoComplete={autoComplete} inputMode={inputMode} />
            </FormControl>
          )}
          {description && <FormDescription>{description}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  )
}

export function SwitchField({ name, label, description }: { name: string; label: string; description?: string }) {
  const { control } = useFormContext()
  return <SharedSwitchField control={control} name={name} label={label} description={description} />
}

interface SelectFieldProps {
  name: string
  label: string
  options: { value: string; label: ReactNode }[]
  onValueChange?: (v: string) => void
  required?: boolean
}

export function SelectField({ name, label, options, onValueChange, required }: SelectFieldProps) {
  const { control } = useFormContext()
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem required={required}>
          <FormLabel>{label}</FormLabel>
          <Select
            value={field.value}
            onValueChange={(v) => {
              field.onChange(v)
              onValueChange?.(v)
            }}
          >
            <FormControl>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
            </FormControl>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}
