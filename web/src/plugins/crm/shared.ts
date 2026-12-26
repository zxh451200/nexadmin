import { type CrmCustomer, type CustomerType } from './api'

export const ALL = '__all'

export const MINE = '__mine'

export const POOL = '__pool'

export const NO_LEVEL = '__none'

export const NO_ID_TYPE = '__none'

export const SOURCES = ['hotel', 'mall', 'order', 'manual'] as const

export const STATUSES = ['active', 'inactive'] as const

// 等级是收口过的三档；历史/导入数据里的其它值在编辑时仍原样保留。
export const LEVELS = ['A', 'B', 'C'] as const

// 表头排序字段与后端 customerSortCols 同一套键；不在白名单里的值后端回退默认 id DESC
export const SORT_KEYS = ['created_at', 'name', 'code', 'level', 'owner'] as const

// 客户类型与证件类型：与后端 TypeSet / IdTypeSet 同一套码。
export const TYPES: CustomerType[] = ['person', 'company']

export const ID_TYPES = ['id_card', 'passport', 'officer_card', 'hmt_permit', 'other'] as const

export const isLinked = (cu: CrmCustomer) => !!cu.externalSource && !!cu.externalNo
