import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRightLeft, BellRing, CircleCheck, GitBranch, Undo2, UserPlus, XCircle, Forward, UserMinus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Can } from '@/framework/auth/Can'
import { useAuth } from '@/framework/auth/useAuth'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { EmptyState } from '@/framework/components/EmptyState'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { useInstance, useUrgeInstance, useWfAction } from './api'
import { formatTime, statusVariant } from './format'
import { ApproverPicker } from './ApproverPicker'
import { InstanceFlow } from './InstanceFlow'
import { useUserNames } from './shared'

// ---- 实例详情抽屉 ----

export function InstanceDrawer({ id, onClose }: { id?: string; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const confirm = useConfirm()
  const user = useAuth((s) => s.user)
  // Radix Select 选项值不能为空串：回退目标下拉的「未选择」用非空哨兵值。
  const NONE = '__none'
  const [comment, setComment] = useState('')
  const [countersignUsers, setCountersignUsers] = useState<string[]>([])
  const [countersignOpen, setCountersignOpen] = useState(false)
  const [transferTo, setTransferTo] = useState<string[]>([])
  const [transferOpen, setTransferOpen] = useState(false)
  const [delegateTo, setDelegateTo] = useState<string[]>([])
  const [delegateOpen, setDelegateOpen] = useState(false)
  const [reduceTargets, setReduceTargets] = useState<string[]>([])
  const [reduceOpen, setReduceOpen] = useState(false)
  const [rollbackTo, setRollbackTo] = useState('')
  const detail = useInstance(id)
  const action = useWfAction()
  const urge = useUrgeInstance()
  const inst = detail.data

  const names = useUserNames([inst?.submitter ?? '', ...(inst?.history.map((h) => h.actor) ?? [])])
  const approvalNodes = useMemo(
    () => (inst?.definition?.nodes ?? []).filter((n) => n.kind === 'approval'),
    [inst?.definition],
  )
  const myTask = inst?.pending?.some((p) => !p.assignee || p.assignee === user?.id) ?? false
  const canWithdraw = inst?.status === 'running' && !!user?.id && user.id === inst.submitter

  const onUrge = async () => {
    if (!inst) return
    try {
      await urge.mutateAsync(inst.id)
      toast.success(t('plugin_workflow.urgeDone'))
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  useEffect(() => {
    setComment('')
    setCountersignUsers([])
    setCountersignOpen(false)
    setTransferTo([])
    setTransferOpen(false)
    setDelegateTo([])
    setDelegateOpen(false)
    setReduceTargets([])
    setReduceOpen(false)
    setRollbackTo('')
  }, [id])

  // 抽屉是手写 overlay，没有 Radix 的焦点管理：Esc 关闭 + Tab 焦点圈定（首尾循环），
  // 键盘用户才不会被锁在页面里，也不会 Tab 到抽屉背后的元素上。
  const drawerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!id) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      if (e.key !== 'Tab' || !drawerRef.current) return
      const focusables = drawerRef.current.querySelectorAll<HTMLElement>(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [id, onClose])

  if (!id) return null

  const isRunning = inst?.status === 'running'

  const doAction = async (act: 'approve' | 'reject' | 'escalate' | 'withdraw' | 'rollback', confirmMsg?: string) => {
    if (!inst) return
    if (confirmMsg && !(await confirm({ destructive: act === 'withdraw' || act === 'reject', description: confirmMsg }))) return
    try {
      await action.mutateAsync({
        id: inst.id,
        action: act,
        body: act === 'rollback' ? { comment: comment.trim(), toNode: rollbackTo } : { comment: comment.trim() },
      })
      toast.success(t('common.operateSuccess'))
      setComment('')
      setRollbackTo('')
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const doCountersign = async () => {
    if (!inst || countersignUsers.length === 0) return
    try {
      for (const approver of countersignUsers) {
        await action.mutateAsync({ id: inst.id, action: 'countersign', body: { approver, comment: comment.trim() } })
      }
      toast.success(t('plugin_workflow.countersignDone', { count: countersignUsers.length }))
      setCountersignUsers([])
      setCountersignOpen(false)
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const doTransfer = async () => {
    if (!inst || transferTo.length === 0) return
    try {
      await action.mutateAsync({ id: inst.id, action: 'transfer', body: { to: transferTo[0], comment: comment.trim() } })
      toast.success(t('plugin_workflow.transferDone'))
      setTransferTo([])
      setTransferOpen(false)
      setComment('')
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  // 委派与减签各支持一次选多人：逐个提交；减签失败中断，已提交的保留并按实际成功数提示。
  const doDelegate = async () => {
    if (!inst || delegateTo.length === 0) return
    try {
      for (const to of delegateTo) {
        await action.mutateAsync({ id: inst.id, action: 'delegate', body: { to, comment: comment.trim() } })
      }
      toast.success(t('plugin_workflow.delegateDone', { count: delegateTo.length }))
      setDelegateTo([])
      setDelegateOpen(false)
      setComment('')
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  const doReduceSign = async () => {
    if (!inst || reduceTargets.length === 0) return
    let done = 0
    try {
      for (const target of reduceTargets) {
        await action.mutateAsync({ id: inst.id, action: 'reduce-sign', body: { target, comment: comment.trim() } })
        done++
      }
    } catch {
      // 失败原因由 http 拦截器统一弹出；部分成功按实际成功数提示
    }
    if (done > 0) {
      toast.success(t('plugin_workflow.reduceDone', { count: done }))
      setReduceTargets([])
      setReduceOpen(false)
      setComment('')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div
        ref={drawerRef}
        className="flex h-full w-full max-w-2xl flex-col border-l bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={inst?.title || t('plugin_workflow.title')}
      >
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-foreground">{inst?.title || inst?.defKey || '…'}</div>
            <div className="truncate text-xs text-muted-foreground">
              {inst
                ? `${t('plugin_workflow.submitter')}: ${names(inst.submitter) || t('plugin_workflow.unknownUser')} · ${t('plugin_workflow.defVersion')} v${inst.defVersion}`
                : ''}
            </div>
          </div>
          {inst ? <Badge variant={statusVariant(inst.status)}>{t(`plugin_workflow.status.${inst.status}`)}</Badge> : null}
          <Button variant="ghost" size="icon" aria-label={t('common.close')} onClick={onClose}>
            <XCircle aria-hidden="true" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {inst?.definition ? (
            <section className="space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">{t('plugin_workflow.flowTitle')}</h3>
              <InstanceFlow definition={inst.definition} current={inst.current} done={inst.done} />
            </section>
          ) : null}

          {inst && inst.pending.length > 0 ? (
            <section className="space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">{t('plugin_workflow.pendingTitle')}</h3>
              <div className="flex flex-wrap gap-1.5">
                {[...new Set(inst.pending.map((p) => `${p.nodeName}\u0000${p.assignee}`))].map((sig) => {
                  const [nodeName, assignee] = sig.split('\u0000')
                  return (
                    <Badge key={sig} variant="secondary">
                      {nodeName} · {assignee ? names(assignee) || t('plugin_workflow.unknownUser') : t('plugin_workflow.anyone')}
                    </Badge>
                  )
                })}
              </div>
            </section>
          ) : null}

          {/* 申请内容（流程变量）：看不到内容就批是盲批；空值变量不上屏 */}
          {inst && Object.entries(inst.vars ?? {}).some(([, v]) => (v ?? '') !== '') ? (
            <section className="space-y-2">
              <h3 className="text-xs font-medium text-muted-foreground">{t('plugin_workflow.varsTitle')}</h3>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(inst.vars)
                  .filter(([, v]) => (v ?? '') !== '')
                  .map(([k, v]) => (
                    <Badge key={k} variant="outline" className="max-w-full gap-1 font-normal">
                      <span className="shrink-0 text-muted-foreground">{k}</span>
                      <span className="truncate">{v}</span>
                    </Badge>
                  ))}
              </div>
            </section>
          ) : null}

          <section className="space-y-2">
            <h3 className="text-xs font-medium text-muted-foreground">{t('plugin_workflow.historyTitle')}</h3>
            {inst?.history.map((e, i) => (
              <div key={i} className="flex gap-2 text-sm">
                <div className="mt-1 size-2 shrink-0 rounded-full bg-muted-foreground/40" />
                <div className="min-w-0 flex-1">
                  <div className="text-foreground">
                    <span className="font-medium">{names(e.actor) || t('plugin_workflow.unknownUser')}</span>{' '}
                    <span className="text-muted-foreground">{t(`plugin_workflow.actions.${e.action}`, { defaultValue: e.action })}</span>
                    <span className="text-muted-foreground"> · {e.node}</span>
                  </div>
                  {e.comment ? <div className="text-xs text-muted-foreground">{e.comment}</div> : null}
                  <div className="text-[11px] text-muted-foreground">{formatTime(e.at, i18n.language)}</div>
                </div>
              </div>
            ))}
            {!detail.isLoading && (inst?.history.length ?? 0) === 0 ? (
              <EmptyState title={t('plugin_workflow.empty')} className="py-8" />
            ) : null}
          </section>
        </div>

        {inst && isRunning ? (
          <div className="border-t p-3">
            {/* 驳回时必填：星号常驻但随驳回可用性提示（「驳回需要填写意见」在下方） */}
            <label className="mb-2 flex flex-col gap-1">
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {t('plugin_workflow.commentPlaceholder')}
                <RequiredMark />
              </span>
              <Input
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={t('plugin_workflow.commentPlaceholder')}
                aria-label={t('plugin_workflow.commentPlaceholder')}
              />
            </label>
            <Can perm="workflow:approve">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={() => void doAction('approve')} disabled={action.isPending || !myTask}>
                  <CircleCheck aria-hidden="true" />
                  {t('plugin_workflow.approve')}
                </Button>
                {/* 驳回必须给理由：没填意见就不给点 */}
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive"
                  onClick={() => void doAction('reject', t('plugin_workflow.rejectConfirm'))}
                  disabled={action.isPending || !myTask || !comment.trim()}
                >
                  <XCircle aria-hidden="true" />
                  {t('plugin_workflow.reject')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setCountersignOpen((v) => !v)} disabled={action.isPending || !myTask}>
                  <UserPlus aria-hidden="true" />
                  {t('plugin_workflow.countersign')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setTransferOpen((v) => !v)} disabled={action.isPending || !myTask}>
                  <ArrowRightLeft aria-hidden="true" />
                  {t('plugin_workflow.transfer')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setDelegateOpen((v) => !v)} disabled={action.isPending || !myTask}>
                  <Forward aria-hidden="true" />
                  {t('plugin_workflow.delegate')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setReduceOpen((v) => !v)} disabled={action.isPending || !myTask}>
                  <UserMinus aria-hidden="true" />
                  {t('plugin_workflow.reduceSign')}
                </Button>
                <Button size="sm" variant="outline" onClick={() => void doAction('escalate', t('plugin_workflow.escalateConfirm'))} disabled={action.isPending || !myTask}>
                  <Undo2 aria-hidden="true" />
                  {t('plugin_workflow.escalate')}
                </Button>
                <div className="flex items-center gap-1">
                  <SimpleSelect
                    className="w-32"
                    aria-label={t('plugin_workflow.rollbackTo')}
                    value={rollbackTo || NONE}
                    onChange={(v) => setRollbackTo(v === NONE ? '' : v)}
                    options={[
                      { value: NONE, label: t('plugin_workflow.rollbackTo') },
                      ...approvalNodes.map((n) => ({ value: n.key, label: n.name || n.key })),
                    ]}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={action.isPending || !rollbackTo}
                    onClick={() => void doAction('rollback', t('plugin_workflow.rollbackConfirm'))}
                  >
                    {t('plugin_workflow.rollback')}
                  </Button>
                </div>
              </div>
              {!myTask ? <p className="mt-2 text-xs text-muted-foreground">{t('plugin_workflow.notMyTurn')}</p> : null}
              {myTask && !comment.trim() ? (
                <p className="mt-2 text-xs text-muted-foreground">{t('plugin_workflow.rejectNeedsComment')}</p>
              ) : null}
              {countersignOpen ? (
                <div className="mt-2 space-y-2 rounded border bg-muted/20 p-2">
                  {/* 会签/转办共用选人组件：「至少选一个」的组必填，星号标在选择器上方 */}
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    {t('plugin_workflow.countersign')}
                    <RequiredMark />
                  </p>
                  <ApproverPicker value={countersignUsers} onChange={setCountersignUsers} />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setCountersignOpen(false)}>
                      {t('common.cancel')}
                    </Button>
                    <Button size="sm" onClick={() => void doCountersign()} disabled={action.isPending || countersignUsers.length === 0}>
                      {t('plugin_workflow.countersignSubmit', { count: countersignUsers.length })}
                    </Button>
                  </div>
                </div>
              ) : null}
              {transferOpen ? (
                <div className="mt-2 space-y-2 rounded border bg-muted/20 p-2">
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    {t('plugin_workflow.transfer')}
                    <RequiredMark />
                  </p>
                  <ApproverPicker value={transferTo} onChange={(v) => setTransferTo(v.slice(0, 1))} />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setTransferOpen(false)}>
                      {t('common.cancel')}
                    </Button>
                    <Button size="sm" onClick={() => void doTransfer()} disabled={action.isPending || transferTo.length === 0}>
                      {t('plugin_workflow.transferSubmit')}
                    </Button>
                  </div>
                </div>
              ) : null}
              {delegateOpen ? (
                <div className="mt-2 space-y-2 rounded border bg-muted/20 p-2">
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    {t('plugin_workflow.delegate')}
                    <RequiredMark />
                  </p>
                  <p className="text-xs text-muted-foreground">{t('plugin_workflow.delegateHint')}</p>
                  <ApproverPicker value={delegateTo} onChange={setDelegateTo} />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setDelegateOpen(false)}>
                      {t('common.cancel')}
                    </Button>
                    <Button size="sm" onClick={() => void doDelegate()} disabled={action.isPending || delegateTo.length === 0}>
                      {t('plugin_workflow.delegateSubmit', { count: delegateTo.length })}
                    </Button>
                  </div>
                </div>
              ) : null}
              {reduceOpen ? (
                <div className="mt-2 space-y-2 rounded border bg-muted/20 p-2">
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    {t('plugin_workflow.reduceSign')}
                    <RequiredMark />
                  </p>
                  <p className="text-xs text-muted-foreground">{t('plugin_workflow.reduceHint')}</p>
                  <ApproverPicker value={reduceTargets} onChange={setReduceTargets} />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setReduceOpen(false)}>
                      {t('common.cancel')}
                    </Button>
                    <Button size="sm" onClick={() => void doReduceSign()} disabled={action.isPending || reduceTargets.length === 0}>
                      {t('plugin_workflow.reduceSubmit', { count: reduceTargets.length })}
                    </Button>
                  </div>
                </div>
              ) : null}
            </Can>
            {canWithdraw ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Can perm="workflow:start">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void onUrge()}
                    disabled={urge.isPending}
                  >
                    <BellRing aria-hidden="true" />
                    {t('plugin_workflow.urge')}
                  </Button>
                </Can>
                <Can perm="workflow:start">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => void doAction('withdraw', t('plugin_workflow.withdrawConfirm'))}
                    disabled={action.isPending}
                  >
                    <GitBranch aria-hidden="true" />
                    {t('plugin_workflow.withdraw')}
                  </Button>
                </Can>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
