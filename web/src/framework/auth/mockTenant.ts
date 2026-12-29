/** 单租户 mock 常量：多租户配额与套餐由可选的 tenant 插件提供，未安装时无策略限制。 */
export const DEMO_TENANT_ID = '7500000000010000001'

export function aiPolicyOf(_tenantId: string): { disabled: boolean; dailyQuota: number } | null {
  return null
}
