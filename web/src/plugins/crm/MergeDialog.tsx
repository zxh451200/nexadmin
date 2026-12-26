import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { useCustomers, useMergeCustomers, useMergePreview } from './api'

// 合并预览里「将补空的字段」的列名 → 展示名（与 fields.* 同一份文案，不造第二套）
function MergeFieldLabel({ col }: { col: string }) {
  const { t } = useTranslation()
  const labels: Record<string, string> = {
    level: t('plugin_crm.fields.level'),
    owner: t('plugin_crm.fields.owner'),
    phone: t('plugin_crm.fields.phone'),
    email: t('plugin_crm.fields.email'),
    remark: t('plugin_crm.fields.remark'),
    nationality: t('plugin_crm.fields.nationality'),
    id_type: t('plugin_crm.fields.idType'),
    id_no: t('plugin_crm.fields.idNo'),
    tax_no: t('plugin_crm.fields.taxNo'),
    industry: t('plugin_crm.fields.industry'),
    address: t('plugin_crm.fields.address'),
    country: t('plugin_crm.fields.country'),
    external_source: t('plugin_crm.fields.externalSource'),
    external_no: t('plugin_crm.fields.externalNo'),
    tags: t('plugin_crm.fields.tags'),
  }
  return <>{labels[col] ?? col}</>
}

// 合并客户里用的客户搜索选择器：按关键词取候选，Radix Select 不收空串值，占位用哨兵。
function CustomerPicker({
  value,
  onChange,
  excludeId,
  ariaLabel,
}: {
  value: string
  onChange: (id: string) => void
  excludeId?: string
  ariaLabel: string
}) {
  const { t } = useTranslation()
  const [kw, setKw] = useState('')
  const { data } = useCustomers({ keyword: kw || undefined, page: 1, pageSize: 20 })
  const candidates = (data?.list ?? []).filter((c) => c.id !== excludeId)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Input
        value={kw}
        onChange={(e) => setKw(e.target.value)}
        placeholder={t('plugin_crm.customer.mergeSearch')}
        aria-label={ariaLabel}
      />
      <Select value={value || '__pick'} onValueChange={onChange}>
        <SelectTrigger aria-label={ariaLabel}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__pick" disabled>
            {t('plugin_crm.customer.mergePick')}
          </SelectItem>
          {candidates.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.name}
              <span className="ms-2 text-xs text-muted-foreground">{c.code || c.phone}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function MergeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const merge = useMergeCustomers()
  const [targetId, setTargetId] = useState('')
  const [sourceId, setSourceId] = useState('')
  const canMerge = !!targetId && !!sourceId && targetId !== sourceId
  // 选定两边就拉预览：确认前看到「带走什么、补上什么」——预览与合并是同一份规则的两个投影
  const { data: preview, isLoading: previewLoading } = useMergePreview(open ? targetId : undefined, open ? sourceId : undefined)

  const submit = async () => {
    if (!canMerge) return
    if (!(await confirm({ description: t('plugin_crm.customer.mergeConfirm') }))) return
    try {
      await merge.mutateAsync({ targetId, sourceId })
      toast.success(t('common.operateSuccess'))
      onOpenChange(false)
      setTargetId('')
      setSourceId('')
    } catch {
      // 失败原因已由请求层统一提示。
    }
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_crm.customer.mergeTitle')}
      description={t('plugin_crm.customer.mergeHint')}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!canMerge || merge.isPending} onClick={() => void submit()}>
            {t('plugin_crm.customer.mergeTitle')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1">
            <span className="font-medium text-foreground">{t('plugin_crm.customer.mergeTarget')}</span>
            <CustomerPicker
              value={targetId}
              onChange={setTargetId}
              excludeId={sourceId || undefined}
              ariaLabel={t('plugin_crm.customer.mergeTarget')}
            />
            <p className="text-xs text-muted-foreground">{t('plugin_crm.customer.mergeTargetHint')}</p>
          </div>
          <div className="flex flex-col gap-1">
            <span className="font-medium text-foreground">{t('plugin_crm.customer.mergeSource')}</span>
            <CustomerPicker
              value={sourceId}
              onChange={setSourceId}
              excludeId={targetId || undefined}
              ariaLabel={t('plugin_crm.customer.mergeSource')}
            />
            <p className="text-xs text-muted-foreground">{t('plugin_crm.customer.mergeSourceHint')}</p>
          </div>
        </div>
        {canMerge ? (
          <div className="rounded-md border border-border p-3">
            <div className="mb-2 text-xs font-medium text-foreground">{t('plugin_crm.customer.merge.previewTitle')}</div>
            {previewLoading || !preview ? (
              <p className="text-xs text-muted-foreground">{t('common.loading')}</p>
            ) : (
              <div className="space-y-2 text-xs">
                <p>
                  {t('plugin_crm.customer.merge.migrateSummary', {
                    contacts: preview.contacts,
                    opportunities: preview.opportunities,
                    activities: preview.activities,
                  })}
                </p>
                {preview.fillFields.length ? (
                  <div>
                    <span className="text-muted-foreground">{t('plugin_crm.customer.merge.fillTitle')}：</span>
                    <ul className="mt-1 space-y-0.5">
                      {preview.fillFields.map((f) => (
                        <li key={f.column} className="flex gap-2">
                          <span className="text-muted-foreground"><MergeFieldLabel col={f.column} /></span>
                          <span className="num truncate">← {f.value}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-muted-foreground">{t('plugin_crm.customer.merge.noFill')}</p>
                )}
                {preview.newTags.length ? (
                  <p>
                    <span className="text-muted-foreground">{t('plugin_crm.customer.merge.tagsTitle')}：</span>
                    {preview.newTags.join(t('common.listSeparator'))}
                  </p>
                ) : null}
                {preview.newCustomFields.length ? (
                  <div>
                    <span className="text-muted-foreground">{t('plugin_crm.customer.merge.customTitle')}：</span>
                    <ul className="mt-1 space-y-0.5">
                      {preview.newCustomFields.map((f) => (
                        <li key={f.code} className="flex gap-2">
                          <span className="text-muted-foreground">{f.label}</span>
                          <span className="num truncate">← {f.value}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </ResponsiveDialog>
  )
}
