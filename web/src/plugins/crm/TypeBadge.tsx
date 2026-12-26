import { useTranslation } from 'react-i18next'
import { Badge } from '@/framework/ui/badge'
import { type CustomerType } from './api'

// 类型徽标：客户是个人还是单位，列表、详情、商机三处都要一眼分得清。
export function TypeBadge({ type }: { type?: CustomerType }) {
  const { t } = useTranslation()
  return (
    <Badge variant={type === 'company' ? 'info' : 'outline'}>{t(`plugin_crm.type.${type ?? 'person'}`)}</Badge>
  )
}
