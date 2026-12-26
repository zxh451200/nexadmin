import { useState, type ReactNode } from 'react'
import { Eye } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useCountryNames } from '@/framework/components/CountrySelect'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { useRevealIdNo, useBindExternal, useOpportunities, useCustomerFields, type CrmCustomer, type IdNoReveal } from './api'
import { ActivitiesSection, ContactsSection } from './CustomerProfile'
import { formatMoney, formatTime, stageVariant } from './format'
import { ALL, SOURCES, isLinked } from './shared'
import { TypeBadge } from './TypeBadge'

// 明文证件号是单独一次请求（权限点 realname:reveal，后端记操作日志）。
// key 绑在 customer.id 上：换客户查看时不会把上一个客户的明文留在屏幕上。
function IdNoRow({ customer }: { customer: CrmCustomer }) {
  const { t } = useTranslation()
  const reveal = useRevealIdNo()
  const [shown, setShown] = useState<IdNoReveal | null>(null)
  const detail = shown
    ? [
        shown.regionNames?.length ? shown.regionNames.join(' / ') : '',
        shown.birthday,
        shown.sex ? t(`plugin_crm.reveal.sex.${shown.sex}`, { defaultValue: shown.sex }) : '',
        typeof shown.age === 'number' ? `${shown.age}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : ''
  return (
    <div className="flex min-w-0 items-start justify-between gap-2">
      <div className="min-w-0">
        <DetailRow label={t('plugin_crm.fields.idNo')} value={shown?.idNo ?? customer.idNo} />
        {detail ? <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p> : null}
        {shown && shown.valid === false ? (
          <p className="mt-0.5 text-xs text-destructive">{t('plugin_crm.reveal.invalid')}</p>
        ) : null}
      </div>
      {customer.idNo ? (
        <Can perm="realname:reveal">
          <Button
            variant="ghost"
            size="icon"
            aria-label={shown ? t('plugin_crm.reveal.hide') : t('plugin_crm.reveal.show')}
            title={t('plugin_crm.reveal.show')}
            disabled={reveal.isPending}
            onClick={() => {
              if (shown) {
                setShown(null)
                return
              }
              reveal.mutate(customer.id, { onSuccess: setShown })
            }}
          >
            <Eye aria-hidden="true" />
          </Button>
        </Can>
      ) : null}
    </div>
  )
}

function DetailRow({ label, value }: { label: string; value?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 wrap-break-word text-sm text-foreground">{value || '-'}</dd>
    </div>
  )
}

export function CustomerDetailDialog({ customer, onClose }: { customer: CrmCustomer | null; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const nameOf = useCountryNames()
  const { data, isLoading } = useOpportunities(
    { customerId: customer?.id, page: 1, pageSize: 50 },
    !!customer,
  )
  const bind = useBindExternal()
  const [source, setSource] = useState('')
  const [externalNo, setExternalNo] = useState('')

  const sourceLabel = (cu: CrmCustomer) =>
    t(`plugin_crm.source.${cu.externalSource ?? ''}`, { defaultValue: cu.externalSource ?? '' })

  const canBind = !!customer && !isLinked(customer) && !!source && !!externalNo.trim()

  const doBind = async () => {
    if (!customer || !canBind) return
    try {
      await bind.mutateAsync({ customerId: customer.id, source, externalNo: externalNo.trim() })
      toast.success(t('common.operateSuccess'))
      onClose()
    } catch {
      // 失败原因已由请求层统一提示。
    }
  }

  return (
    <ResponsiveDialog
      open={!!customer}
      onOpenChange={(v) => !v && onClose()}
      title={`${t('common.detail')} · ${customer?.name ?? ''}`}
      description={customer?.code || undefined}
      size="lg"
      footer={
        <Button variant="outline" onClick={onClose}>
          {t('common.close')}
        </Button>
      }
    >
      {!customer ? null : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <TypeBadge type={customer.type} />
            {customer.status === 'active' ? (
              <Badge variant="success">{t('plugin_crm.status.active')}</Badge>
            ) : (
              <Badge variant="outline">{t('plugin_crm.status.inactive')}</Badge>
            )}
            {customer.level ? (
              <Badge variant="outline">
                {t(`plugin_crm.level.${customer.level}`, { defaultValue: customer.level })}
              </Badge>
            ) : null}
            {isLinked(customer) ? (
              <Badge variant="outline">
                {sourceLabel(customer)}/{customer.externalNo}
              </Badge>
            ) : null}
          </div>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DetailRow label={t('plugin_crm.fields.owner')} value={customer.owner} />
            <DetailRow
              label={t(customer.type === 'company' ? 'plugin_crm.fields.switchboard' : 'plugin_crm.fields.mobile')}
              value={customer.phone}
            />
            <DetailRow label={t('plugin_crm.fields.email')} value={customer.email} />
            <DetailRow label={t('plugin_crm.fields.country')} value={customer.country ? nameOf(customer.country) : ''} />
            {/* 身份字段按类型分组：个人看证件与国籍，企业看信用代码、行业与注册地址。 */}
            {customer.type === 'company' ? (
              <>
                <DetailRow label={t('plugin_crm.fields.taxNo')} value={customer.taxNo} />
                <DetailRow label={t('plugin_crm.fields.industry')} value={customer.industry} />
                <DetailRow label={t('plugin_crm.fields.address')} value={customer.address} />
              </>
            ) : (
              <>
                <DetailRow label={t('plugin_crm.fields.nationality')} value={customer.nationality ? nameOf(customer.nationality) : ''} />
                <DetailRow
                  label={t('plugin_crm.fields.idType')}
                  value={customer.idType ? t(`plugin_crm.idType.${customer.idType}`, { defaultValue: customer.idType }) : ''}
                />
                <IdNoRow key={customer.id} customer={customer} />
              </>
            )}
            <DetailRow
              label={t('plugin_crm.fields.externalAnchor')}
              value={isLinked(customer) ? `${sourceLabel(customer)} / ${customer.externalNo}` : t('plugin_crm.customer.notBound')}
            />
            <DetailRow label={t('plugin_crm.fields.createdAt')} value={formatTime(customer.createdAt, i18n.language)} />
          </dl>
          {customer.remark ? (
            <div>
              <div className="text-xs text-muted-foreground">{t('plugin_crm.fields.remark')}</div>
              <p className="mt-1 wrap-break-word whitespace-pre-wrap text-sm text-foreground">{customer.remark}</p>
            </div>
          ) : null}
          <CustomValuesDetail customer={customer} />
          {!isLinked(customer) ? (
            <Can perm="crm:edit">
              <div className="rounded-md border border-border p-3">
                <div className="text-sm font-medium text-foreground">{t('plugin_crm.customer.bind')}</div>
                <p className="mt-1 text-xs text-muted-foreground">{t('plugin_crm.customer.bindHint')}</p>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
                  <Select value={source || ALL} onValueChange={(v) => setSource(v === ALL ? '' : v)}>
                    <SelectTrigger aria-label={t('plugin_crm.fields.externalSource')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>{t('plugin_crm.customer.chooseSource')}</SelectItem>
                      {SOURCES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {t(`plugin_crm.source.${s}`, { defaultValue: s })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    value={externalNo}
                    onChange={(e) => setExternalNo(e.target.value)}
                    placeholder={t('plugin_crm.fields.externalNo')}
                    aria-label={t('plugin_crm.fields.externalNo')}
                  />
                  <Button type="button" disabled={!canBind || bind.isPending} onClick={() => void doBind()}>
                    {t('common.save')}
                  </Button>
                </div>
              </div>
            </Can>
          ) : null}
          {/* P0：联系人与跟进时间线——都继承客户的数据范围，读写走同一套可见性。 */}
          <ContactsSection customer={customer} />
          <ActivitiesSection customerId={customer.id} />
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-sm font-medium text-foreground">{t('plugin_crm.customer.opportunities')}</div>
              {data?.total ? <span className="num text-xs text-muted-foreground">{data.total}</span> : null}
            </div>
            {isLoading ? (
              <p className="text-xs text-muted-foreground">{t('common.loading')}</p>
            ) : (data?.list ?? []).length ? (
              (data?.list ?? []).map((o) => (
                <div key={o.id} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm text-foreground">{o.title}</div>
                    <div className="num mt-0.5 text-xs text-muted-foreground">{o.expectedAt || '-'}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge variant={stageVariant(o.stage)}>{t(`plugin_crm.stage.${o.stage}`)}</Badge>
                    {o.amountMinor > 0 ? <span className="num text-sm">{formatMoney(o.amountMinor, o.currency)}</span> : null}
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">{t('plugin_crm.customer.noOpportunity')}</p>
            )}
          </div>
        </div>
      )}
    </ResponsiveDialog>
  )
}

/**
 * 详情里的自定义字段展示：只显示有值的 code，名称按启用中的字段定义翻译；
 * 定义已停用/删除的旧值不显示（与工单同一口径），而不是显示一个没人认识的 code。
 */
function CustomValuesDetail({ customer }: { customer: CrmCustomer }) {
  const { t } = useTranslation()
  const entries = Object.entries(customer.customValues ?? {}).filter(([, v]) => v !== null && v !== '')
  const { data: fields } = useCustomerFields(entries.length > 0)
  if (!entries.length) return null
  const labelOf = (code: string) => fields?.find((f) => f.code === code)?.label ?? code
  const show = (v: unknown) => (typeof v === 'boolean' ? t(v ? 'common.yes' : 'common.no') : String(v))
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {entries.map(([code, v]) => (
        <DetailRow key={code} label={labelOf(code)} value={show(v)} />
      ))}
    </dl>
  )
}
