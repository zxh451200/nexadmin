import { type ReactNode } from 'react'
import {
  type SLASetting,
  type TicketActivity,
  type TicketFieldType,
  type TicketGroup,
  type TicketPriority,
  type TicketReply,
} from './api'

export const ALL = '__all'

/** 线程里的一条：客户/坐席说的话，或系统里发生的事。 */
export type ThreadItem =
  | { kind: 'reply'; at: string; reply: TicketReply }
  | { kind: 'act'; at: string; act: TicketActivity }

export const PAGE_SIZE = 20

export const STATUSES = ['open', 'processing', 'pending', 'resolved', 'closed'] as const

/** 详情头部的主按钮只摆这一步，其余合法流转收进「更多」。 */
export const NEXT_STATUS: Record<string, string> = { open: 'processing', processing: 'resolved', pending: 'processing', resolved: 'closed' }

/** 当前状态下的一次状态流转候选。 */
export type StatusMove = { to: string; label: string; icon?: ReactNode; destructive?: boolean; confirm?: string }

export const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const

// 与后端 listSortCols 的键一一对应（service.go）。加一列要两边同时加，否则前端选了也退回默认序。
export const SORT_KEYS = ['lastReply', 'createdAt', 'priority', 'dueAt'] as const

export type AssigneeFilter = 'all' | 'unassigned' | 'mine'

export const emptyCreateForm = {
  title: '',
  content: '',
  priority: 'normal' as TicketPriority,
  reporterName: '',
  reporterId: '',
  reporterEmail: '',
  bizType: '',
  bizNo: '',
}

export const defaultSLA: SLASetting = {
  workdays: [1, 2, 3, 4, 5, 6, 7],
  startMinute: 0,
  endMinute: 1440,
  targets: {
    urgent: { firstMinutes: 120, resolutionMinutes: 480 },
    high: { firstMinutes: 480, resolutionMinutes: 1440 },
    normal: { firstMinutes: 1440, resolutionMinutes: 4320 },
    low: { firstMinutes: 4320, resolutionMinutes: 10080 },
  },
}

export const cloneSLA = (v: SLASetting): SLASetting => ({
  code: v.code ?? '',
  label: v.label ?? '',
  workdays: [...v.workdays],
  startMinute: v.startMinute,
  endMinute: v.endMinute,
  holidays: [...(v.holidays ?? [])],
  targets: Object.fromEntries(Object.entries(v.targets).map(([k, t]) => [k, { ...t }])),
})

export const minutesToHours = (m: number) => String(Math.round((m / 60) * 100) / 100)

export const hoursToMinutes = (v: string) => Math.max(1, Math.round(Number(v || 0) * 60))

export const emptyGroupForm = {
  id: undefined as string | undefined,
  name: '',
  description: '',
  autoAssign: false,
  enabled: true,
  sort: 0,
  slaCode: '',
  userIds: [] as string[],
}

// 停用组里可能还有存量工单：筛选保留并标注；转组只列启用的，当前所在的停用组除外。
export const groupLabel = (g: TicketGroup, t: (k: string) => string) =>
  g.enabled ? g.name : `${g.name} · ${t('plugin_ticket.groups.disabled')}`

export const ANY = '__any'

export const NONE = '__none'

export const FIELD_TYPES: TicketFieldType[] = ['text', 'number', 'select', 'date', 'bool']

export const emptyFieldForm = {
  id: undefined as string | undefined,
  code: '',
  label: '',
  type: 'text' as TicketFieldType,
  // 候选项按行/逗号输入都可以（存进后端是数组），编辑态用整段文本最省事。
  optionsText: '',
  required: false,
  enabled: true,
  sort: 0,
}

/** 自定义字段的只读显示形态：未填、布尔与其余类型各走各的词。 */
export const fieldValueText = (type: TicketFieldType, v: unknown, unset: string, yes: string, no: string) => {
  if (v === undefined || v === null || v === '') return unset
  if (type === 'bool') return v === true ? yes : no
  return String(v)
}

export const emptyRuleForm = {
  id: undefined as string | undefined,
  name: '',
  enabled: true,
  sort: 0,
  matchPriority: '',
  matchBizType: '',
  matchKeyword: '',
  matchTags: [] as string[],
  setPriority: '',
  setGroupId: '0',
  note: '',
  addTags: [] as string[],
}
