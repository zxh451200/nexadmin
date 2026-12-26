import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Segmented } from '@/framework/components/Segmented'
import { type View } from './shared'
import { RulesPanel } from './RulesPanel'
import { SettlementsPanel } from './SettlementsPanel'
import { PayoutsPanel } from './PayoutsPanel'

export function SettlementTab() {
  const { t } = useTranslation()
  const [view, setView] = useState<View>('settlements')
  return (
    <div className="flex flex-col gap-4">
      <Segmented
        ariaLabel={t('plugin_pay.settle.viewLabel')}
        value={view}
        onChange={(v) => setView(v as View)}
        options={[
          { value: 'settlements', label: t('plugin_pay.settle.settlements') },
          { value: 'rules', label: t('plugin_pay.settle.rules') },
          { value: 'payouts', label: t('plugin_pay.settle.payouts') },
        ]}
      />
      {view === 'settlements' ? <SettlementsPanel /> : view === 'rules' ? <RulesPanel /> : <PayoutsPanel />}
    </div>
  )
}
