import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { type Option } from '@/framework/components/pickers/OptionList'
import { useDictItems } from '@/framework/components/pickers/useDictItems'
import { CURRENCIES, PAYMENT_TERMS, PORTS } from './constants'
import { type ProductCategoryNode, type ProductSpec } from './api'

export const ALL = '__all'

/** 图集上限，与后端 maxImagesPerProduct 同值：界面先挡住，别等保存才报错。 */
export const IMAGES_MAX = 10

/** 关键词个数上限，与后端 maxKeywordsPerProduct 同值：预览与提示都以它为准。 */
export const maxKeywords = 3

/** 平铺类目按 parentId 组树并标注深度，供表单的复选框缩进展示。 */
export interface CatNode extends ProductCategoryNode {
  depth: number
  children?: CatNode[]
}

export function buildCatTree(rows: ProductCategoryNode[]): CatNode[] {
  const byId = new Map<string, CatNode>()
  for (const row of rows) byId.set(row.id, { ...row, depth: 1 })
  const roots: CatNode[] = []
  for (const node of byId.values()) {
    const parent = node.parentId && node.parentId !== '0' ? byId.get(node.parentId) : undefined
    if (parent) (parent.children ??= []).push(node)
    else roots.push(node)
  }
  const walk = (nodes: CatNode[], depth: number) => {
    for (const n of nodes) {
      n.depth = depth
      walk(n.children ?? [], depth + 1)
    }
  }
  walk(roots, 1)
  return roots
}

export function flattenCatTree(nodes: CatNode[], out: CatNode[] = []): CatNode[] {
  for (const n of nodes) {
    out.push(n)
    flattenCatTree(n.children ?? [], out)
  }
  return out
}

/** 价格数字输入的取值：空串归 0，负数归 0（服务端同口径，输入端先归一避免闪红）。 */
export function parseNum(v: string): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** 币种选项：代码 + Intl 现算的本地化名称（USD · 美元），随界面语言变。 */
export function useCurrencyOptions(): Option[] {
  const { i18n } = useTranslation()
  return useMemo(() => {
    let dn: Intl.DisplayNames | undefined
    try {
      dn = new Intl.DisplayNames([i18n.language], { type: 'currency' })
    } catch {
      dn = undefined
    }
    return CURRENCIES.map((c) => ({ value: c, label: `${c} · ${dn?.of(c) ?? c}` }))
  }, [i18n.language])
}

/**
 * 贸易字段选项：value 存的永远是行业通用英文（落库 + 官网展示都用它），
 * 界面文案在译文里给了中文名时显示「value · 中文名」，随界面语言变。
 * 译文缺失或与值相同（英文界面）就只显示英文值，不会出现「T/T · T/T」。
 */
function useEnumOptions(values: readonly string[], keyPrefix: 'plugin_website.port' | 'plugin_website.payment'): Option[] {
  const { t, i18n } = useTranslation()
  return useMemo(
    () =>
      values.map((v) => {
        const local = keyPrefix === 'plugin_website.port'
          ? t(`plugin_website.port.${v}`, { defaultValue: v })
          : t(`plugin_website.payment.${v}`, { defaultValue: v })
        return { value: v, label: local && local !== v ? `${v} · ${local}` : v }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- values/keyPrefix 是模块级常量，t 随语言变化已覆盖重算时机
    [t, i18n.language, keyPrefix, values],
  )
}

export const usePortOptions = () => useEnumOptions(PORTS, 'plugin_website.port')

export const usePaymentTermOptions = () => useEnumOptions(PAYMENT_TERMS, 'plugin_website.payment')

/** 计量单位下拉：数据源是后台字典 unit，不再用前端常量。
 *  value 与官网详情页 unit.* 文案、存量商品（piece / set / m²）同一套词表；
 *  运营在「系统 → 字典」里加「柜」「托」这类单位，商品表单立刻可选，不用发版。
 *  展示成「set · 套」：左边是写进库、发给平台的原值，右边是给人看的译名。 */
export function useUnitOptions(): Option[] {
  const { data = [] } = useDictItems('unit')
  return useMemo(
    () => data.map((d) => ({ value: d.value, label: d.label && d.label !== d.value ? `${d.value} · ${d.label}` : d.value })),
    [data],
  )
}

export function safeParseArray(raw?: string): string[] {
  if (!raw) return []
  try {
    const out = JSON.parse(raw)
    return Array.isArray(out) ? out.map(String) : []
  } catch {
    return []
  }
}

/** 认证清单在库里是 JSON 数组文本，表单里编成一个逗号分隔的输入框；坏数据原样显示。 */
export function parseCertifications(raw?: string): string {
  if (!raw) return ''
  try {
    const out = JSON.parse(raw)
    return Array.isArray(out) ? out.map((x) => String(x)).join(', ') : ''
  } catch {
    return raw
  }
}

/** 认证资质的拆分口径：逗号（中英文）、顿号、分号都算，与服务端 normalizeCertifications 同源。
 *  空格不算——认证名自带空格（UL 1973、ISO 9001），拆了就碎。 */
export const CERT_SEPARATORS = /[,，、;；]+/

export function splitCertifications(v: string): string[] {
  return v.split(CERT_SEPARATORS).map((s) => s.trim()).filter(Boolean)
}

export function safeParseSpecs(raw?: string): ProductSpec[] {
  if (!raw) return []
  try {
    const out = JSON.parse(raw)
    if (!Array.isArray(out)) return []
    return out
      .filter((x): x is ProductSpec => !!x && typeof x === 'object')
      .map((x) => ({ label: String(x.label ?? ''), value: String(x.value ?? '') }))
  } catch {
    return []
  }
}
