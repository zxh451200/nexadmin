import { useState } from 'react'
import { Banknote, CheckCircle2, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Can } from '@/framework/auth/Can'
import { DataTable, type Column } from '@/framework/components/DataTable'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { usePayouts, type PayPayoutBatch } from './api'
import { CapabilityNote } from './CapabilityControls'
import { capabilitiesOfChannel, supportsAction, useCapabilityIndex, useChannelDirectory } from './capabilities'
import { formatMoney, formatTime } from './format'
import { ALL } from './shared'
import { PayoutItemsDialog, ChannelPayDialog, CreatePayoutDialog, MarkPaidDialog } from './PayoutDialogs'

const PAYOUT_STATUSES = ['draft', 'partial', 'failed', 'paid'] as const

function payoutVariant(s: string): 'success' | 'destructive' | 'info' | 'warning' {
  if (s === 'paid') return 'success'
  if (s === 'partial') return 'warning'
  if (s === 'failed') return 'destructive'
  return 'info'
}

export function PayoutsPanel() {
  const { t, i18n } = useTranslation()
  const [status, setStatus] = useState<string | undefined>(undefined)
  const [createOpen, setCreateOpen] = useState(false)
  const [paying, setPaying] = useState<PayPayoutBatch | null>(null)
  const [channelPaying, setChannelPaying] = useState<PayPayoutBatch | null>(null)
  // 代付批次必须能下钻到「哪几笔失败、为什么失败」，partial 不是终点
  const [itemsOf, setItemsOf] = useState<PayPayoutBatch | null>(null)
  const { data = [], isLoading, isFetching, isError, refetch } = usePayouts({ status })
  const index = useCapabilityIndex()
  const { channels, providerOf } = useChannelDirectory()
  // 支持代付的渠道实例：一个都没有时按钮置灰并在面板里说明原因（后端也会拒）
  const payoutChannels = channels.filter((c) => supportsAction(capabilitiesOfChannel(index, providerOf, c.code), 'payout'))
  const noPayoutChannel = index.known && payoutChannels.length === 0

  const columns: Column<PayPayoutBatch>[] = [
    { key: 'batchNo', title: t('plugin_pay.fields.batchNo'), mobile: 'title', render: (r) => <span className="block truncate font-medium text-foreground">{r.batchNo}</span> },
    {
      key: 'status',
      title: t('plugin_pay.fields.status'),
      mobile: 'sub',
      // 渠道代付会出现 partial/failed：一笔失败不拖垮整批，所以徽章必须分得清
      // 「全成功 / 部分失败 / 全失败」，不能只剩 paid / 非 paid 两档。
      render: (r) => (
        <Badge variant={payoutVariant(r.status)}>{t(`plugin_pay.payoutStatus.${r.status}`)}</Badge>
      ),
    },
    { key: 'total', title: t('plugin_pay.fields.amount'), align: 'end', render: (r) => <span className="num">{formatMoney(r.totalMinor, r.currency)}</span> },
    { key: 'count', title: t('plugin_pay.settle.settlementCount'), align: 'end', mobile: 'hidden', render: (r) => <span className="num">{r.settlementCount}</span> },
    { key: 'method', title: t('plugin_pay.settle.payoutMethod'), mobile: 'hidden', render: (r) => r.method || '-' },
    {
      // 两条打款路径要分得清：渠道代付有渠道批次号，人工回执只有回执号
      key: 'path',
      title: t('plugin_pay.settle.payoutPathColumn'),
      render: (r) => (
        <div className="min-w-0 text-xs">
          <Badge variant={r.channelCode ? 'info' : 'outline'}>
            {t(r.channelCode ? 'plugin_pay.settle.payoutPath.channel' : 'plugin_pay.settle.payoutPath.manual')}
          </Badge>
          {r.channelCode ? <div className="break-all text-muted-foreground">{r.channelCode}</div> : null}
          {r.channelBatchNo ? <div className="num break-all text-muted-foreground">{r.channelBatchNo}</div> : null}
          {r.receiptNo ? <div className="num break-all text-muted-foreground">{t('plugin_pay.settle.receiptNo')}: {r.receiptNo}</div> : null}
          {r.failReason ? <div className="wrap-break-word text-destructive">{r.failReason}</div> : null}
        </div>
      ),
    },
    {
      key: 'createdAt',
      title: t('plugin_pay.fields.createdAt'),
      mobile: 'hidden',
      render: (r) => <span className="num text-xs text-muted-foreground">{formatTime(r.createdAt, i18n.language)}</span>,
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={status ?? ALL} onValueChange={(v) => setStatus(v === ALL ? undefined : v)}>
          <SelectTrigger className="w-40" aria-label={t('plugin_pay.fields.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('plugin_pay.filter.allStatuses')}</SelectItem>
            {PAYOUT_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`plugin_pay.payoutStatus.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5 rounded-lg border border-border p-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">{t('plugin_pay.settle.payoutPathsTitle')}</p>
        <p>{t('plugin_pay.settle.payoutPathManualHint')}</p>
        <p>{t('plugin_pay.settle.payoutPathChannelHint')}</p>
        {noPayoutChannel ? <CapabilityNote tone="warn">{t('plugin_pay.settle.noPayoutChannel')}</CapabilityNote> : null}
      </div>
      <DataTable
        columns={columns}
        data={data}
        rowKey="id"
        loading={isLoading}
        isError={isError}
        onRetry={() => void refetch()}
        retrying={isFetching}
        hasFilters={!!status}
        columnSettingsKey="plugin-pay-payouts"
        emptyText={t('plugin_pay.empty')}
        toolbar={
          <Can perm="pay:settle">
            <Button onClick={() => setCreateOpen(true)}>
              <Plus aria-hidden="true" />
              {t('plugin_pay.settle.payoutCreate')}
            </Button>
          </Can>
        }
        onRowClick={(r) => {
          if (r.channelCode) setItemsOf(r)
        }}
        rowActions={(r) =>
          r.status === 'draft' ? (
            <Can perm="pay:settle">
              <div className="flex items-center">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('plugin_pay.settle.payViaChannel')}
                  title={t('plugin_pay.settle.payViaChannel')}
                  disabled={noPayoutChannel}
                  onClick={() => setChannelPaying(r)}
                >
                  <Banknote aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('plugin_pay.settle.markPaid')}
                  title={t('plugin_pay.settle.markPaid')}
                  onClick={() => setPaying(r)}
                >
                  <CheckCircle2 aria-hidden="true" />
                </Button>
              </div>
            </Can>
          ) : null
        }
      />
      {createOpen ? <CreatePayoutDialog onClose={() => setCreateOpen(false)} /> : null}
      {paying ? <MarkPaidDialog batch={paying} onClose={() => setPaying(null)} /> : null}
      {channelPaying ? <ChannelPayDialog batch={channelPaying} channels={payoutChannels} onClose={() => setChannelPaying(null)} /> : null}
      {itemsOf ? <PayoutItemsDialog batch={itemsOf} onClose={() => setItemsOf(null)} /> : null}
    </div>
  )
}
