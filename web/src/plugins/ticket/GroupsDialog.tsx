import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { PlatformNotice } from '@/framework/components/PlatformNotice'
import { usePermission } from '@/framework/auth/usePermission'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { RemoteSelect } from '@/framework/components/RemoteSelect'
import { ResponsiveDialog } from '@/framework/components/ResponsiveDialog'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Checkbox } from '@/framework/ui/checkbox'
import { Input } from '@/framework/ui/input'
import {
  useCreateGroup,
  useDeleteGroup,
  useGroups,
  useSLAPolicies,
  useSetGroupMembers,
  useUpdateGroup,
  type TicketGroup,
} from './api'
import { emptyGroupForm, NONE } from './shared'
import { Field } from './TicketFormFields'

export function GroupsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const confirm = useConfirm()
  // 这几张表没有 tenant_id，后端写入口只认平台调用方；写按钮置灰并给一行说明，读与队列操作照常。
  const { isPlatform } = usePermission()

  const [groupForm, setGroupForm] = useState(emptyGroupForm)
  const [groupMemberOptions, setGroupMemberOptions] = useState<{ value: string; label: string }[]>([])

  // 打开弹窗时回到「新建分组」
  useEffect(() => {
    if (!open) return
    setGroupForm(emptyGroupForm)
    setGroupMemberOptions([])
  }, [open])

  const groups = useGroups()
  const createGroup = useCreateGroup()
  const updateGroup = useUpdateGroup()
  const deleteGroup = useDeleteGroup()
  const setGroupMembers = useSetGroupMembers()
  const slaPolicies = useSLAPolicies()

  const editGroup = (g: TicketGroup) => {
    setGroupForm({
      id: g.id,
      name: g.name,
      description: g.description,
      autoAssign: g.autoAssign,
      enabled: g.enabled,
      sort: g.sort,
      slaCode: g.slaCode ?? '',
      userIds: (g.members ?? []).map((m) => m.userId),
    })
    // 组员回显用接口返回的姓名，避免不在用户列表首页的成员显示成数字 ID
    setGroupMemberOptions((g.members ?? []).map((m) => ({ value: m.userId, label: m.userName || m.userId })))
  }

  const submitGroup = async () => {
    if (!groupForm.name.trim()) {
      toast.error(t('plugin_ticket.groups.invalid'))
      return
    }
    try {
      const input = {
        name: groupForm.name.trim(),
        description: groupForm.description.trim(),
        autoAssign: groupForm.autoAssign,
        enabled: groupForm.enabled,
        sort: groupForm.sort,
        slaCode: groupForm.slaCode,
      }
      const saved = groupForm.id
        ? await updateGroup.mutateAsync({ id: groupForm.id, ...input })
        : await createGroup.mutateAsync(input)
      await setGroupMembers.mutateAsync({ id: saved.id, userIds: groupForm.userIds })
      setGroupForm(emptyGroupForm)
      setGroupMemberOptions([])
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  const removeGroup = async (g: TicketGroup) => {
    if (!(await confirm({ description: t('plugin_ticket.groups.deleteConfirm', { name: g.name }) }))) return
    try {
      await deleteGroup.mutateAsync(g.id)
      if (groupForm.id === g.id) {
        setGroupForm(emptyGroupForm)
        setGroupMemberOptions([])
      }
      toast.success(t('common.operateSuccess'))
    } catch {
      toast.error(t('common.operateFailed'))
    }
  }

  return (
    // 分组管理：组队列 + 组员 + 自动分派开关
    <ResponsiveDialog side="right"
      open={open}
      onOpenChange={onOpenChange}
      title={t('plugin_ticket.groups.manage')}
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
          {groups.data?.length ? (
            groups.data.map((g) => (
              <div key={g.id} className="flex items-start gap-2 rounded-md border p-2">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {g.name}
                    {g.autoAssign ? <Badge variant="info">{t('plugin_ticket.groups.autoShort')}</Badge> : null}
                    {!g.enabled ? <Badge variant="secondary">{t('plugin_ticket.groups.disabled')}</Badge> : null}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {g.description || '-'} · {t('plugin_ticket.groups.memberCount', { count: g.members?.length ?? 0 })}
                  </p>
                </div>
                <Button variant="ghost" size="sm" disabled={!isPlatform} onClick={() => editGroup(g)}>
                  {t('common.edit')}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('common.delete')}
                  className="text-destructive"
                  disabled={!isPlatform}
                  onClick={() => void removeGroup(g)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">{t('plugin_ticket.groups.empty')}</p>
          )}
        </div>
        <div className="space-y-2 rounded-md bg-muted/50 p-3">
          <p className="text-xs font-medium">
            {groupForm.id ? t('plugin_ticket.groups.edit') : t('plugin_ticket.groups.add')}
          </p>
          <Field label={t('plugin_ticket.groups.name')} required>
            <Input
              value={groupForm.name}
              maxLength={64}
              onChange={(e) => setGroupForm((f) => ({ ...f, name: e.target.value }))}
            />
          </Field>
          <Field label={t('plugin_ticket.groups.description')}>
            <Input
              value={groupForm.description}
              maxLength={200}
              onChange={(e) => setGroupForm((f) => ({ ...f, description: e.target.value }))}
            />
          </Field>
          <div className="grid grid-cols-1 gap-3">
            <Field label={t('plugin_ticket.groups.sort')}>
              <Input
                type="number"
                min={0}
                value={String(groupForm.sort)}
                onChange={(e) => setGroupForm((f) => ({ ...f, sort: Math.max(0, Number(e.target.value) || 0) }))}
              />
            </Field>
            <Field label={t('plugin_ticket.groups.members')}>
              <RemoteSelect
                url="/users"
                labelKey="nickname"
                multiple
                value={groupForm.userIds}
                onChange={(v) => setGroupForm((f) => ({ ...f, userIds: Array.isArray(v) ? v : [] }))}
                initialOptions={groupMemberOptions}
                placeholder={t('plugin_ticket.groups.membersPlaceholder')}
              />
            </Field>
          </div>
          <Field label={t('plugin_ticket.groups.slaPolicy')}>
            <SimpleSelect
              aria-label={t('plugin_ticket.groups.slaPolicy')}
              value={groupForm.slaCode || NONE}
              onChange={(v) => setGroupForm((f) => ({ ...f, slaCode: v === NONE ? '' : v }))}
              options={[
                { value: NONE, label: t('plugin_ticket.sla.policyDefault') },
                ...(slaPolicies.data ?? [])
                  .filter((p) => p.code)
                  .map((p) => ({ value: p.code ?? '', label: p.label || (p.code ?? '') })),
              ]}
            />
            <p className="mt-1 text-xs text-muted-foreground">{t('plugin_ticket.groups.slaPolicyHint')}</p>
          </Field>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-1.5 text-sm">
              <Checkbox
                checked={groupForm.autoAssign}
                onCheckedChange={(v) => setGroupForm((f) => ({ ...f, autoAssign: v === true }))}
              />
              {t('plugin_ticket.groups.autoAssign')}
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <Checkbox
                checked={groupForm.enabled}
                onCheckedChange={(v) => setGroupForm((f) => ({ ...f, enabled: v === true }))}
              />
              {t('plugin_ticket.groups.enabled')}
            </label>
          </div>
          <div className="flex justify-end gap-2">
            {groupForm.id ? (
              <Button variant="ghost" onClick={() => setGroupForm(emptyGroupForm)}>
                {t('common.cancel')}
              </Button>
            ) : null}
            <Button
              disabled={
                !isPlatform ||
                !groupForm.name.trim() ||
                createGroup.isPending ||
                updateGroup.isPending ||
                setGroupMembers.isPending
              }
              onClick={() => void submitGroup()}
            >
              {t('plugin_ticket.groups.save')}
            </Button>
          </div>
        </div>
      </div>
    </ResponsiveDialog>
  )
}
