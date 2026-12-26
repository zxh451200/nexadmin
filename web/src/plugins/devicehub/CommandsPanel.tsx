import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { CircleCheck, CircleX, Loader2, User } from 'lucide-react'
import { Can } from '@/framework/auth/Can'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { SimpleSelect } from '@/framework/components/SimpleSelect'
import { Button } from '@/framework/ui/button'
import { Input } from '@/framework/ui/input'
import { formatTime } from './format'
import { useCommands, useCreateCommand, type CommandRow, type Point } from './api'
import { fmtNum } from './shared'

// ---- 指令下发 ----

export function CommandsPanel({ deviceNo, points }: { deviceNo: string; points: Point[] }) {
  const { t } = useTranslation()
  const writable = points.filter((p) => p.rw === 'rw')
  const create = useCreateCommand(deviceNo)
  const commands = useCommands(deviceNo)
  const [pickedId, setPickedId] = useState(writable[0]?.id ?? '')
  // 同 HistoryPanel：换设备后按当前设备的可写测点校验，不能沿用上一台的 pointId
  const pointId = writable.some((p) => p.id === pickedId) ? pickedId : (writable[0]?.id ?? '')
  const target = writable.find((x) => x.id === pointId)
  const [value, setValue] = useState('')
  // 行内校验提示：提交未过时点亮，行内小字按当前值定位（toast 仍是快捷反馈）
  const [showErrors, setShowErrors] = useState(false)
  const valueMissing = value === ''
  const valueNotBool = target?.dataType === 'bool' && value !== '0' && value !== '1'

  const submit = async () => {
    if (!pointId || value === '') {
      setShowErrors(true)
      toast.error(t('plugin_devicehub.command.required'))
      return
    }
    const p = writable.find((x) => x.id === pointId)
    // bool 测点只接受 0/1
    if (p?.dataType === 'bool' && value !== '0' && value !== '1') {
      setShowErrors(true)
      toast.error(t('plugin_devicehub.command.boolOnly'))
      return
    }
    setShowErrors(false)
    try {
      await create.mutateAsync({ pointId, value: Number(value) })
      toast.success(t('plugin_devicehub.command.sent'))
      setValue('')
    } catch {
      // 失败原因由 http 拦截器统一弹出
    }
  }

  return (
    <div className="space-y-3">
      <Can perm="devicehub:control">
        {/* items-start：两列按标签顶部对齐。原来 items-end 让底边对齐，而左列多一行「当前值」、
            右列出错时多一行校验提示，两列高度不等，控件与「下发」按钮就被顶成错位的一排。 */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
          <div className="shrink-0 space-y-1">
            <span className="block text-xs font-medium text-foreground">{t('plugin_devicehub.command.point')}</span>
            <SimpleSelect
              className="w-56"
              aria-label={t('plugin_devicehub.command.point')}
              value={pointId}
              onChange={setPickedId}
              options={writable.map((p) => ({ value: p.id, label: p.name }))}
            />
            {/* 下达前得看见「现在是多少」：否则只能凭记忆填一个数，填错就是一台设备跑飞。
                min-h 占位，切换测点时整块高度不跳动 */}
            <span className="block min-h-4 text-[11px] text-muted-foreground">
              {target
                ? t('plugin_devicehub.command.current', {
                    value: target.lastTs
                      ? `${target.lastValueStr !== '' && target.lastValueStr !== undefined ? target.lastValueStr : fmtNum(target.lastValueNum)}${target.unit ? ` ${target.unit}` : ''}`
                      : t('plugin_devicehub.point.never'),
                  })
                : null}
            </span>
          </div>
          <div className="shrink-0 space-y-1">
            <span className="block text-xs font-medium text-foreground">
              {t('plugin_devicehub.command.value')}
              <RequiredMark />
            </span>
            {/* 按钮与输入框同排：按钮跟着控件走，不会被下方的校验提示顶偏 */}
            <div className="flex items-center gap-2">
              {target?.dataType === 'bool' ? (
                // 开关量不给自由输入：只能填 0/1，让用户手打纯属制造一次报错
                <SimpleSelect
                  className="w-32"
                  aria-label={t('plugin_devicehub.command.value')}
                  value={value}
                  onChange={setValue}
                  options={[
                    { value: '1', label: '1 · ON' },
                    { value: '0', label: '0 · OFF' },
                  ]}
                />
              ) : (
                <Input
                  className="w-32"
                  aria-label={t('plugin_devicehub.command.value')}
                  value={value}
                  aria-invalid={showErrors && (valueMissing || valueNotBool)}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder={t('plugin_devicehub.command.valuePlaceholder')}
                />
              )}
              <Button onClick={() => void submit()} disabled={create.isPending}>
                {t('plugin_devicehub.command.send')}
              </Button>
            </div>
            {showErrors && valueMissing ? <span className="block text-xs text-destructive">{t('plugin_devicehub.command.required')}</span> : null}
            {showErrors && valueNotBool ? <span className="block text-xs text-destructive">{t('plugin_devicehub.command.boolOnly')}</span> : null}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t('plugin_devicehub.command.hint')}</p>
      </Can>
      {commands.data?.length ? (
        <div className="divide-y divide-border rounded-lg border border-border">
          {(commands.data as CommandRow[]).map((cmd) => (
            <div key={cmd.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="font-mono text-xs text-muted-foreground">#{cmd.id}</span>
              {cmd.status === 'done' ? (
                <CircleCheck aria-hidden="true" className="size-4 text-success" />
              ) : cmd.status === 'queued' ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none" />
              ) : (
                <CircleX aria-hidden="true" className="size-4 text-destructive" />
              )}
              <span className="text-xs">{t(`plugin_devicehub.command.status.${cmd.status}`)}</span>
              <span className="font-mono text-xs">{cmd.rawValue}</span>
              {cmd.result ? <span className="text-xs text-muted-foreground">{cmd.result}</span> : null}
              {/* 下发人与回执时间都由后端落库带回：审计不进弹窗也能对账（谁、何时下发、何时执行成功） */}
              {cmd.operatorName ? (
                <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground" title={t('plugin_devicehub.command.operator')}>
                  <User aria-hidden="true" className="size-3" />
                  {cmd.operatorName}
                </span>
              ) : null}
              {cmd.status === 'done' && cmd.doneAt ? (
                <span className="text-xs text-muted-foreground">{t('plugin_devicehub.command.receipt', { time: formatTime(cmd.doneAt) })}</span>
              ) : null}
              <span className="ms-auto text-xs text-muted-foreground">{formatTime(cmd.createdAt)}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
