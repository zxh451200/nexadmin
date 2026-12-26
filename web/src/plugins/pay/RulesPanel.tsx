import { useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { useCommissionRules, useSaveCommissionRule, type PayCommissionRule } from './api'
import { formatBp, formatMoney } from './format'

export function RulesPanel() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<PayCommissionRule | null>(null)
  const { data = [], isLoading, isFetching, isError, refetch } = useCommissionRules()

  const columns: Column<PayCommissionRule>[] = [
    { key: 'subjectId', title: t('plugin_pay.fields.subject'), mobile: 'title', render: (r) => r.subjectId || t('plugin_pay.settle.defaultSubject') },
    { key: 'bizType', title: t('plugin_pay.fields.bizType'), mobile: 'sub', render: (r) => r.bizType },
    { key: 'rateBp', title: t('plugin_pay.fields.feeRateBp'), align: 'end', render: (r) => <span className="num">{formatBp(r.rateBp)}</span> },
    {
      key: 'fixed',
      title: t('plugin_pay.settle.fixedFee'),
      align: 'end',
      render: (r) => <span className="num">{formatMoney(r.fixedMinor, r.currency)}</span>,
    },
    { key: 'status', title: t('plugin_pay.fields.status'), render: (r) => <Badge variant={r.status === 'active' ? 'success' : 'secondary'}>{t(`plugin_pay.settle.ruleStatus.${r.status}`)}</Badge> },
  ]

  return (
    <div className="flex flex-col gap-4">
      <DataTable
        columns={columns}
        data={data}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => void refetch()}
        retrying={isFetching}
        columnSettingsKey="plugin-pay-commission-rules"
        emptyText={t('plugin_pay.empty')}
        toolbar={
          <Can perm="pay:settle">
            <Button
              onClick={() => {
                setEditing(null)
                setOpen(true)
              }}
            >
              <Plus aria-hidden="true" />
              {t('plugin_pay.settle.ruleCreate')}
            </Button>
          </Can>
        }
        rowActions={(r) => (
          <Can perm="pay:settle">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('common.edit')}
              onClick={() => {
                setEditing(r)
                setOpen(true)
              }}
            >
              <Pencil aria-hidden="true" />
            </Button>
          </Can>
        )}
      />
      {open ? <RuleDialog rule={editing} onClose={() => setOpen(false)} /> : null}
    </div>
  )
}

function RuleDialog({ rule, onClose }: { rule: PayCommissionRule | null; onClose: () => void }) {
  const { t } = useTranslation()
  const save = useSaveCommissionRule()
  const [subjectId, setSubjectId] = useState(rule?.subjectId ?? '')
  const [bizType, setBizType] = useState(rule?.bizType ?? '')
  const [rateBp, setRateBp] = useState(String(rule?.rateBp ?? 0))
  const [fixed, setFixed] = useState(((rule?.fixedMinor ?? 0) / 100).toFixed(2))
  const [currency, setCurrency] = useState(rule?.currency ?? 'CNY')
  const [status, setStatus] = useState(rule?.status ?? 'active')
  // 行内校验提示：提交未过时点亮（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const bizTypeMissing = !bizType.trim()

  const submit = async () => {
    if (!bizType.trim()) {
      setShowErrors(true)
      toast.error(t('plugin_pay.settle.invalidRule'))
      return
    }
    setShowErrors(false)
    try {
      await save.mutateAsync({
        subjectId: subjectId.trim(),
        bizType: bizType.trim(),
        rateBp: Number(rateBp) || 0,
        fixedMinor: Math.round((Number(fixed) || 0) * 100),
        currency,
        status,
      })
      toast.success(t('common.operateSuccess'))
      onClose()
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <ResponsiveDialog side="right"
      open
      onOpenChange={(v) => !v && onClose()}
      title={rule ? t('plugin_pay.settle.ruleEdit') : t('plugin_pay.settle.ruleCreate')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()} disabled={save.isPending}>
            {save.isPending ? t('common.loading') : t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <label className="flex flex-col gap-1">
          {t('plugin_pay.fields.subject')}
          <Input value={subjectId} onChange={(e) => setSubjectId(e.target.value)} placeholder={t('plugin_pay.settle.defaultSubject')} />
        </label>
        <div className="grid grid-cols-1 gap-3">
          <label className="flex flex-col gap-1">
            <span>
              {t('plugin_pay.fields.bizType')}
              <RequiredMark />
            </span>
            <Input
              value={bizType}
              aria-invalid={showErrors && bizTypeMissing}
              onChange={(e) => setBizType(e.target.value)}
            />
            {showErrors && bizTypeMissing ? <span className="text-xs text-destructive">{t('plugin_pay.settle.invalidRule')}</span> : null}
          </label>
          <label className="flex flex-col gap-1">
            {t('plugin_pay.fields.status')}
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger aria-label={t('plugin_pay.fields.status')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">{t('plugin_pay.settle.ruleStatus.active')}</SelectItem>
                <SelectItem value="disabled">{t('plugin_pay.settle.ruleStatus.disabled')}</SelectItem>
              </SelectContent>
            </Select>
          </label>
        </div>
        <div className="grid grid-cols-1 gap-3">
          <label className="flex flex-col gap-1">
            {t('plugin_pay.fields.feeRateBp')}
            <Input type="number" min="0" max="9999" value={rateBp} onChange={(e) => setRateBp(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            {t('plugin_pay.settle.fixedFee')}
            <Input type="number" min="0" step="0.01" value={fixed} onChange={(e) => setFixed(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            {t('plugin_pay.fields.currency')}
            <Input value={currency} maxLength={8} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
          </label>
        </div>
      </div>
    </ResponsiveDialog>
  )
}
