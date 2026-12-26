import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { CountrySelect } from '@/framework/components/CountrySelect'
import { DatePicker } from '@/framework/components/DatePicker'
import { FieldHint } from '@/framework/components/FieldHint'
import { FormSection } from '@/framework/components/FormLayout'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Label } from '@/framework/ui/label'
import { RadioGroup, RadioGroupItem } from '@/framework/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { Skeleton } from '@/framework/ui/skeleton'
import { Switch } from '@/framework/ui/switch'
import { Textarea } from '@/framework/ui/textarea'
import { useSaveCustomer, useCustomerFields, type CrmCustomer, type CrmCustomerForm, type CustomerType } from './api'
import { ALL, NO_LEVEL, NO_ID_TYPE, SOURCES, LEVELS, TYPES, ID_TYPES } from './shared'

export function CustomerFormDialog({
  open,
  onOpenChange,
  editing,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  editing: CrmCustomer | null
}) {
  const { t } = useTranslation()
  const save = useSaveCustomer()
  const isNew = !editing
  // 由父组件按 id 重挂载，初始值直接取自编辑对象。
  const [draft, setDraft] = useState<Partial<CrmCustomerForm>>(() =>
    editing
      ? {
          name: editing.name,
          type: editing.type ?? 'person',
          code: editing.code,
          level: editing.level,
          status: editing.status,
          externalSource: editing.externalSource ?? '',
          externalNo: editing.externalNo ?? '',
          owner: editing.owner,
          phone: editing.phone,
          email: editing.email,
          country: editing.country,
          nationality: editing.nationality,
          idType: editing.idType,
          idNo: editing.idNo,
          taxNo: editing.taxNo,
          industry: editing.industry,
          address: editing.address,
          remark: editing.remark,
          custom: (editing.customValues ?? {}) as CrmCustomerForm['custom'],
        }
      : { type: 'person' },
  )

  const value = draft
  const isCompany = (value.type ?? 'person') === 'company'

  const set = (patch: Partial<CrmCustomerForm>) => setDraft((d) => ({ ...d, ...patch }))

  // 行内校验提示：提交未过时点亮，行内小字按当前值定位（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const nameMissing = !(value.name ?? '').trim()
  const externalNoMissing = !!value.externalSource && !(value.externalNo ?? '').trim()
  const idPairBroken = !!value.idType?.trim() !== !!value.idNo?.trim()

  // 换类型就清掉另一组字段：企业客户背着一条护照号，列表、导出和入住核验都会说假话。
  const setType = (next: CustomerType) =>
    setDraft((d) =>
      next === 'company'
        ? { ...d, type: next, nationality: '', idType: '', idNo: '' }
        : { ...d, type: next, taxNo: '', industry: '', address: '' },
    )

  const levelOptions: string[] =
    value.level && !LEVELS.includes(value.level as (typeof LEVELS)[number])
      ? [...LEVELS, value.level]
      : [...LEVELS]

  const submit = async () => {
    const data = { ...value, name: (value.name ?? '').trim() } as CrmCustomerForm
    if (!data.name) {
      setShowErrors(true)
      toast.error(t('plugin_crm.nameRequired'))
      return
    }
    if (data.externalSource && !data.externalNo?.trim()) {
      setShowErrors(true)
      toast.error(t('plugin_crm.externalNoRequired'))
      return
    }
    if (!!data.idType?.trim() !== !!data.idNo?.trim()) {
      setShowErrors(true)
      toast.error(t('plugin_crm.idPairRequired'))
      return
    }
    setShowErrors(false)
    try {
      await save.mutateAsync({ id: editing?.id, data })
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
    } catch {
      // 失败原因已由请求层统一提示。
    }
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={isNew ? t('plugin_crm.customer.create') : t('plugin_crm.customer.edit')}
      side="right"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={save.isPending} onClick={() => void submit()}>
            {save.isPending ? t('common.loading') : t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5 text-sm">
        <FormSection title={t('plugin_crm.customer.section.basic')}>
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1.5">
              <Label id="crm-customer-type">{t('plugin_crm.fields.type')}</Label>
              <FieldHint
                text={t(isCompany ? 'plugin_crm.customer.typeHintCompany' : 'plugin_crm.customer.typeHintPerson')}
              />
            </span>
            <RadioGroup
              aria-labelledby="crm-customer-type"
              value={value.type ?? 'person'}
              onValueChange={(v) => setType(v as CustomerType)}
              className="flex flex-wrap gap-x-6"
            >
              {TYPES.map((tp) => (
                <Label
                  key={tp}
                  htmlFor={`crm-customer-type-${tp}`}
                  className="flex min-h-9 cursor-pointer items-center gap-2 text-sm font-normal md:min-h-9"
                >
                  <RadioGroupItem id={`crm-customer-type-${tp}`} value={tp} />
                  {t(`plugin_crm.type.${tp}`)}
                </Label>
              ))}
            </RadioGroup>
          </div>
          <label className="flex flex-col gap-1">
            <span>
              {t(isCompany ? 'plugin_crm.fields.nameCompany' : 'plugin_crm.fields.namePerson')}
              <RequiredMark />
            </span>
            <Input
              value={value.name ?? ''}
              aria-invalid={showErrors && nameMissing}
              placeholder={t(`plugin_crm.customer.namePlaceholder.${isCompany ? 'company' : 'person'}`)}
              onChange={(e) => set({ name: e.target.value })}
            />
            {showErrors && nameMissing ? <span className="text-xs text-destructive">{t('plugin_crm.nameRequired')}</span> : null}
          </label>
          {isCompany ? (
            <>
              <label className="flex flex-col gap-1">
                {t('plugin_crm.fields.taxNo')}
                <Input
                  maxLength={32}
                  value={value.taxNo ?? ''}
                  placeholder={t('plugin_crm.customer.taxNoPlaceholder')}
                  onChange={(e) => set({ taxNo: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                {t('plugin_crm.fields.industry')}
                <Input
                  maxLength={64}
                  value={value.industry ?? ''}
                  placeholder={t('plugin_crm.customer.industryPlaceholder')}
                  onChange={(e) => set({ industry: e.target.value })}
                />
              </label>
            </>
          ) : (
            <>
              {/* 个人只收法定国籍（配证件做实名）。「国家/地区」是企业侧的所在地、跟着注册地址走，
                  个人表单不再放第二个同款国家下拉——并排看就是重复字段（历史/导入数据仍照常展示）。 */}
              <label className="flex flex-col gap-1">
                <span className="flex items-center gap-1.5">
                  {t('plugin_crm.fields.nationality')}
                  <FieldHint text={t('plugin_crm.customer.nationalityHint')} />
                </span>
                <CountrySelect
                  value={value.nationality}
                  onChange={(v) => set({ nationality: v })}
                  placeholder={t('plugin_crm.picker.nationality')}
                />
              </label>
              <label className="flex flex-col gap-1">
                {t('plugin_crm.fields.idType')}
                <Select value={value.idType || NO_ID_TYPE} onValueChange={(v) => set({ idType: v === NO_ID_TYPE ? '' : v })}>
                  <SelectTrigger aria-label={t('plugin_crm.fields.idType')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_ID_TYPE}>{t('plugin_crm.idType.none')}</SelectItem>
                    {ID_TYPES.map((it) => (
                      <SelectItem key={it} value={it}>
                        {t(`plugin_crm.idType.${it}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label className="flex flex-col gap-1">
                {t('plugin_crm.fields.idNo')}
                <Input
                  maxLength={64}
                  value={value.idNo ?? ''}
                  aria-invalid={showErrors && idPairBroken}
                  onChange={(e) => set({ idNo: e.target.value })}
                />
                {showErrors && idPairBroken ? (
                  <span className="text-xs text-destructive">{t('plugin_crm.idPairRequired')}</span>
                ) : null}
              </label>
            </>
          )}
        </FormSection>

        {isCompany ? (
          <FormSection title={t('plugin_crm.customer.section.location')}>
            <label className="flex flex-col gap-1">
              <span className="flex items-center gap-1.5">
                {t('plugin_crm.fields.country')}
                <FieldHint text={t('plugin_crm.customer.countryHint')} />
              </span>
              <CountrySelect
                value={value.country}
                onChange={(v) => set({ country: v })}
                placeholder={t('plugin_crm.picker.country')}
              />
            </label>
            <label className="flex flex-col gap-1">
              {t('plugin_crm.fields.address')}
              <Input
                maxLength={200}
                value={value.address ?? ''}
                placeholder={t('plugin_crm.customer.addressPlaceholder')}
                onChange={(e) => set({ address: e.target.value })}
              />
            </label>
          </FormSection>
        ) : null}

        <FormSection title={t('plugin_crm.customer.section.classify')}>
          <label className="flex flex-col gap-1">
            <span className="flex items-center gap-1.5">
              {t('plugin_crm.fields.code')}
              <FieldHint text={t('plugin_crm.customer.codeHint')} />
            </span>
            <Input
              maxLength={64}
              value={value.code ?? ''}
              placeholder={t('plugin_crm.customer.codePlaceholder')}
              onChange={(e) => set({ code: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="flex items-center gap-1.5">
              {t('plugin_crm.fields.level')}
              <FieldHint text={t('plugin_crm.customer.levelHint')} />
            </span>
            <Select value={value.level || NO_LEVEL} onValueChange={(v) => set({ level: v === NO_LEVEL ? '' : v })}>
              <SelectTrigger aria-label={t('plugin_crm.fields.level')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_LEVEL}>{t('plugin_crm.level.none')}</SelectItem>
                {levelOptions.map((lv) => (
                  <SelectItem key={lv} value={lv}>
                    {t(`plugin_crm.level.${lv}`, { defaultValue: lv })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="flex flex-col gap-1">
            {t('plugin_crm.fields.status')}
            <Select value={value.status ?? 'active'} onValueChange={(v) => set({ status: v as CrmCustomerForm['status'] })}>
              <SelectTrigger aria-label={t('plugin_crm.fields.status')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">{t('plugin_crm.status.active')}</SelectItem>
                <SelectItem value="inactive">{t('plugin_crm.status.inactive')}</SelectItem>
              </SelectContent>
            </Select>
          </label>
        </FormSection>

        <FormSection title={t('plugin_crm.customer.section.external')}>
          <label className="flex flex-col gap-1">
            <span className="flex items-center gap-1.5">
              {t('plugin_crm.fields.externalSource')}
              <FieldHint text={t('plugin_crm.customer.anchorHint')} />
            </span>
            <Select
              value={value.externalSource ?? ALL}
              onValueChange={(v) =>
                set(v === ALL ? { externalSource: undefined, externalNo: '' } : { externalSource: v, externalNo: value.externalNo })
              }
              disabled={!isNew}
            >
              <SelectTrigger aria-label={t('plugin_crm.fields.externalSource')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t('plugin_crm.customer.noAnchor')}</SelectItem>
                {SOURCES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {t(`plugin_crm.source.${s}`, { defaultValue: s })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="flex flex-col gap-1">
            <span>
              {t('plugin_crm.fields.externalNo')}
              {value.externalSource ? <RequiredMark /> : null}
            </span>
            <Input
              value={value.externalNo ?? ''}
              aria-invalid={showErrors && externalNoMissing}
              disabled={!isNew || !value.externalSource}
              onChange={(e) => set({ externalNo: e.target.value })}
            />
            {showErrors && externalNoMissing ? (
              <span className="text-xs text-destructive">{t('plugin_crm.externalNoRequired')}</span>
            ) : null}
          </label>
        </FormSection>

        <FormSection title={t('plugin_crm.customer.section.contact')}>
          <label className="flex flex-col gap-1">
            {t('plugin_crm.fields.owner')}
            <Input value={value.owner ?? ''} onChange={(e) => set({ owner: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1">
            {t(isCompany ? 'plugin_crm.fields.switchboard' : 'plugin_crm.fields.mobile')}
            <Input value={value.phone ?? ''} onChange={(e) => set({ phone: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1">
            {t('plugin_crm.fields.email')}
            <Input value={value.email ?? ''} onChange={(e) => set({ email: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1">
            {t('plugin_crm.fields.remark')}
            <Textarea rows={3} maxLength={500} value={value.remark ?? ''} onChange={(e) => set({ remark: e.target.value })} />
          </label>
        </FormSection>

        <CustomFieldsEditor
          values={(value.custom ?? {}) as Record<string, unknown>}
          onChange={(custom) => set({ custom: custom as CrmCustomerForm['custom'] })}
        />
      </div>
    </ResponsiveDialog>
  )
}

/**
 * 自定义字段的表单渲染：按启用中的字段定义逐个出控件（text=Input / number=Input /
 * select=Select / date=DatePicker / bool=Switch）。值随手改、随表单一起整份提交，
 * 必填/类型校验由后端在保存时把关（crm.field_required / crm.field_value_invalid）。
 */
function CustomFieldsEditor({
  values,
  onChange,
}: {
  values: Record<string, unknown>
  onChange: (values: Record<string, unknown>) => void
}) {
  const { t } = useTranslation()
  const { data: fields, isLoading } = useCustomerFields(true)
  if (isLoading) return <Skeleton className="h-20 w-full" />
  if (!fields?.length) return null
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border/60 p-3">
      <div className="text-xs font-medium text-muted-foreground">{t('plugin_crm.fields.custom')}</div>
      {fields.map((f) => (
        <label key={f.code} className="flex flex-col gap-1">
          <span>
            {f.label}
            {f.required ? <RequiredMark /> : null}
          </span>
          {f.type === 'select' ? (
            <Select
              value={typeof values[f.code] === 'string' ? (values[f.code] as string) : ''}
              onValueChange={(v) => onChange({ ...values, [f.code]: v || undefined })}
            >
              <SelectTrigger aria-label={f.label}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">{t('common.clear')}</SelectItem>
                {f.options.map((opt) => (
                  <SelectItem key={opt} value={opt}>
                    {opt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : f.type === 'date' ? (
            <DatePicker
              value={typeof values[f.code] === 'string' ? (values[f.code] as string) : null}
              onChange={(v) => onChange({ ...values, [f.code]: v || undefined })}
              ariaLabel={f.label}
            />
          ) : f.type === 'bool' ? (
            <Switch
              checked={values[f.code] === true}
              onCheckedChange={(v) => onChange({ ...values, [f.code]: v })}
              aria-label={f.label}
            />
          ) : (
            <Input
              value={values[f.code] == null ? '' : String(values[f.code])}
              inputMode={f.type === 'number' ? 'decimal' : 'text'}
              aria-label={f.label}
              onChange={(e) => {
                const raw = e.target.value
                if (f.type === 'number') {
                  onChange({ ...values, [f.code]: raw === '' ? undefined : Number(raw) })
                } else {
                  onChange({ ...values, [f.code]: raw === '' ? undefined : raw })
                }
              }}
            />
          )}
        </label>
      ))}
    </div>
  )
}
