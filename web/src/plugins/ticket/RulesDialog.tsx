import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import { Input } from '@/framework/ui/input'
import { Textarea } from '@/framework/ui/textarea'
import {
  useBizTypes,
  useCreateRule,
  useDeleteRule,
  useGroups,
  useRules,
  useTicketTags,
  useUpdateRule,
  type TicketRule,
} from './api'
import { PRIORITIES, ANY, NONE, emptyRuleForm, groupLabel } from './shared'
import { TagMultiSelect } from './TagMultiSelect'
import { Field } from './TicketFormFields'

export function RulesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  // 这几张表没有 tenant_id，后端写入口只认平台调用方；写按钮置灰并给一行说明，读与队列操作照常。
  const { isPlatform } = usePermission()

  const [ruleForm, setRuleForm] = useState(emptyRuleForm)

  // 打开弹窗时回到「新建规则」
  useEffect(() => {
    if (!open) return
    setRuleForm(emptyRuleForm)
  }, [open])

  const groups = useGroups()
  const rules = useRules()
  const bizTypes = useBizTypes()
  const createRule = useCreateRule()
  const updateRule = useUpdateRule()
  const deleteRule = useDeleteRule()
  const allTags = useTicketTags()

  const editRule = (r: TicketRule) => {
    setRuleForm({
      id: r.id,
      name: r.name,
      enabled: r.enabled,
      sort: r.sort,
      matchPriority: r.matchPriority,
      matchBizType: r.matchBizType,
      matchKeyword: r.matchKeyword,
      matchTags: [...(r.matchTags ?? [])],
      setPriority: r.setPriority,
      setGroupId: r.setGroupId && r.setGroupId !== '0' ? r.setGroupId : '0',
      note: r.note,
      addTags: [...(r.addTags ?? [])],
    })
  }

  /** 与后端 normalizeTags 同一口径：不含逗号、每个 ≤20 字、总量 ≤10；不合规则当场拦住 */
  const tagsValid = (tags: string[]) =>
    tags.length <= 10 && tags.every((tag) => tag.trim() && !tag.includes(',') && [...tag.trim()].length <= 20)

  const submitRule = async () => {
    // addTags 也是动作：只打标的规则同样合法（与后端 normalize 一致）
    const hasAction =
      Boolean(ruleForm.setPriority || (ruleForm.setGroupId && ruleForm.setGroupId !== '0') || ruleForm.note.trim()) ||
      ruleForm.addTags.length > 0
    if (!ruleForm.name.trim() || !hasAction) {
      toast.error(t('plugin_ticket.rules.invalid'))
      return
    }
    if (!tagsValid(ruleForm.matchTags) || !tagsValid(ruleForm.addTags)) {
      toast.error(t('plugin_ticket.tags.invalid'))
      return
    }
    try {
      const input = {
        name: ruleForm.name.trim(),
        enabled: ruleForm.enabled,
        sort: ruleForm.sort,
        matchPriority: ruleForm.matchPriority,
        matchBizType: ruleForm.matchBizType.trim(),
        matchKeyword: ruleForm.matchKeyword.trim(),
        matchTags: ruleForm.matchTags,
        setPriority: ruleForm.setPriority,
        // 群组 ID 是雪花，保持字符串；空串 = 不改派分组
        setGroupId: ruleForm.setGroupId ? String(ruleForm.setGroupId) : '',
        note: ruleForm.note.trim(),
        addTags: ruleForm.addTags,
      }
      if (ruleForm.id) await updateRule.mutateAsync({ id: ruleForm.id, ...input })
      else await createRule.mutateAsync(input)
      setRuleForm(emptyRuleForm)
      toast.success(t('common.operateSuccess'))
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : t('common.operateFailed'))
    }
  }

  const removeRule = async (r: TicketRule) => {
    if (!(await confirm({ description: t('plugin_ticket.rules.deleteConfirm', { name: r.name }) }))) return
    try {
      await deleteRule.mutateAsync(r.id)
      if (ruleForm.id === r.id) setRuleForm(emptyRuleForm)
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const ruleSummary = (r: TicketRule): string => {
    const condition = [
      r.matchPriority ? t(`plugin_ticket.priority.${r.matchPriority}`) : t('plugin_ticket.rules.any'),
      r.matchBizType || '-',
      r.matchKeyword || '-',
      // 标签条件是 AND，摘要里把「全部命中」写出来，别让人猜
      r.matchTags?.length ? `${t('plugin_ticket.rules.matchTags')}: ${r.matchTags.map((x) => `#${x}`).join(' + ')}` : '-',
    ].join(' · ')
    const action = [
      r.setPriority ? t(`plugin_ticket.priority.${r.setPriority}`) : '',
      r.setGroupId && r.setGroupId !== '0'
        ? (groups.data?.find((g) => g.id === r.setGroupId)?.name ?? `#${r.setGroupId}`)
        : '',
      r.note,
      r.addTags?.length ? `${t('plugin_ticket.rules.addTags')}: ${r.addTags.map((x) => `#${x}`).join(' ')}` : '',
    ]
      .filter(Boolean)
      .join(' / ')
    return `${condition} → ${action}`
  }

  // 业务类型填错只会静默不命中，所以把已有值摆出来点选；仍允许输入新的类型
  const ruleBizTypeHints = (bizTypes.data ?? []).filter((v) => v && v !== ruleForm.matchBizType).slice(0, 6)
  const ruleBizTypePlaceholder = ruleBizTypeHints[0] ?? ''

  return (
    // 自动化规则：新建工单时按条件改优先级/转组/加内部备注
    <ResponsiveDialog side="right"
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_ticket.rules.manage')}
      size="lg"
      footer={
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t('common.close')}
        </Button>
      }
    >
      <div className="space-y-4">
        <PlatformNotice />
        <div className="space-y-2">
          {rules.data?.length ? (
            rules.data.map((r) => (
              <div key={r.id} className="flex items-start gap-2 rounded-md border p-2">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {r.name}
                    {!r.enabled ? <Badge variant="secondary">{t('plugin_ticket.rules.disabled')}</Badge> : null}
                  </p>
                  <p className="line-clamp-2 text-xs text-muted-foreground">{ruleSummary(r)}</p>
                </div>
                <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => editRule(r)}>
                  {t('common.edit')}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('common.delete')}
                  className="text-destructive"
                  disabled={!isPlatform}
                  onClick={() => void removeRule(r)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">{t('plugin_ticket.rules.empty')}</p>
          )}
        </div>
        <div className="space-y-3 rounded-md bg-muted/50 p-3">
          <p className="text-sm font-medium">
            {ruleForm.id ? t('plugin_ticket.rules.edit') : t('plugin_ticket.rules.add')}
          </p>
          <Field label={t('plugin_ticket.rules.name')} required>
            <Input
              value={ruleForm.name}
              maxLength={64}
              onChange={(e) => setRuleForm((f) => ({ ...f, name: e.target.value }))}
            />
          </Field>
          <p className="border-t pt-3 text-sm font-medium text-foreground">{t('plugin_ticket.rules.match')}</p>
          <div className="grid grid-cols-1 gap-3">
            <Field label={t('plugin_ticket.rules.matchPriority')}>
              <SimpleSelect
                aria-label={t('plugin_ticket.rules.matchPriority')}
                value={ruleForm.matchPriority || ANY}
                onChange={(v) => setRuleForm((f) => ({ ...f, matchPriority: v === ANY ? '' : v }))}
                options={[
                  { value: ANY, label: t('plugin_ticket.rules.any') },
                  ...PRIORITIES.map((p) => ({ value: p, label: t(`plugin_ticket.priority.${p}`) })),
                ]}
              />
            </Field>
            <Field label={t('plugin_ticket.rules.matchBizType')}>
              <div className="space-y-1.5">
                <Input
                  value={ruleForm.matchBizType}
                  maxLength={32}
                  placeholder={ruleBizTypePlaceholder}
                  onChange={(e) => setRuleForm((f) => ({ ...f, matchBizType: e.target.value }))}
                />
                {ruleBizTypeHints.length ? (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-muted-foreground">{t('plugin_ticket.rules.bizTypesHint')}</span>
                    {ruleBizTypeHints.map((v) => (
                      <Button
                        key={v}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        onClick={() => setRuleForm((f) => ({ ...f, matchBizType: v }))}
                      >
                        {v}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            </Field>
            <Field label={t('plugin_ticket.rules.matchKeyword')}>
              <Input
                value={ruleForm.matchKeyword}
                maxLength={64}
                onChange={(e) => setRuleForm((f) => ({ ...f, matchKeyword: e.target.value }))}
              />
            </Field>
          </div>
          {/* 标签条件：用 div 而不是 Field，避免 label 里套可点击控件 */}
          <div className="space-y-1">
            <span className="text-xs font-medium text-foreground">{t('plugin_ticket.rules.matchTags')}</span>
            <TagMultiSelect
              value={ruleForm.matchTags}
              onChange={(tags) => setRuleForm((f) => ({ ...f, matchTags: tags }))}
              options={allTags.data ?? []}
              hint={allTags.data?.length ? t('plugin_ticket.rules.matchTagsHint') : undefined}
            />
          </div>
          {/* 组必填：四个动作至少要配一个，提交前 hasAction 把关 */}
          <p className="flex items-center gap-1 border-t pt-3 text-sm font-medium text-foreground">
            {t('plugin_ticket.rules.action')}
            <RequiredMark />
          </p>
          <div className="grid grid-cols-1 gap-3">
            <Field label={t('plugin_ticket.rules.setPriority')}>
              <SimpleSelect
                aria-label={t('plugin_ticket.rules.setPriority')}
                value={ruleForm.setPriority || NONE}
                onChange={(v) => setRuleForm((f) => ({ ...f, setPriority: v === NONE ? '' : v }))}
                options={[
                  { value: NONE, label: t('plugin_ticket.rules.none') },
                  ...PRIORITIES.map((p) => ({ value: p, label: t(`plugin_ticket.priority.${p}`) })),
                ]}
              />
            </Field>
            <Field label={t('plugin_ticket.rules.setGroup')}>
              <SimpleSelect
                aria-label={t('plugin_ticket.rules.setGroup')}
                value={ruleForm.setGroupId}
                onChange={(v) => setRuleForm((f) => ({ ...f, setGroupId: v }))}
                options={[
                  { value: '0', label: t('plugin_ticket.rules.none') },
                  // 后端已拒绝指向停用组，这里只列启用的（当前值例外，避免编辑时被迫改）
                  ...(groups.data ?? [])
                    .filter((g) => g.enabled || g.id === ruleForm.setGroupId)
                    .map((g) => ({ value: g.id, label: groupLabel(g, t) })),
                ]}
              />
            </Field>
          </div>
          <Field label={t('plugin_ticket.rules.note')}>
            <Textarea
              rows={2}
              maxLength={500}
              value={ruleForm.note}
              onChange={(e) => setRuleForm((f) => ({ ...f, note: e.target.value }))}
            />
          </Field>
          <div className="space-y-1">
            <span className="text-xs font-medium text-foreground">{t('plugin_ticket.rules.addTags')}</span>
            <TagMultiSelect
              value={ruleForm.addTags}
              onChange={(tags) => setRuleForm((f) => ({ ...f, addTags: tags }))}
              options={allTags.data ?? []}
              allowCreate
              hint={allTags.data?.length ? t('plugin_ticket.rules.addTagsHint') : undefined}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-1.5 text-sm">
                <Checkbox
                  checked={ruleForm.enabled}
                  onCheckedChange={(v) => setRuleForm((f) => ({ ...f, enabled: v === true }))}
                />
                {t('plugin_ticket.rules.enabled')}
              </label>
              <label className="flex items-center gap-1.5 text-sm">
                {t('plugin_ticket.rules.sort')}
                <Input
                  type="number"
                  min={0}
                  className="w-20"
                  value={String(ruleForm.sort)}
                  onChange={(e) => setRuleForm((f) => ({ ...f, sort: Math.max(0, Number(e.target.value) || 0) }))}
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              {ruleForm.id ? (
                <Button variant="ghost" onClick={() => setRuleForm(emptyRuleForm)}>
                  {t('common.cancel')}
                </Button>
              ) : null}
              <Button
                disabled={!isPlatform || !ruleForm.name.trim() || createRule.isPending || updateRule.isPending}
                onClick={() => void submitRule()}
              >
                {t('plugin_ticket.rules.save')}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </ResponsiveDialog>
  )
}
