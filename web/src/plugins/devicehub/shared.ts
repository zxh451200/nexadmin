import { type AlarmLevel, type AlarmOp, type AlarmStatus, type DeviceProtocol, type PointDataType } from './api'

export const PROTOCOLS: DeviceProtocol[] = ['modbus-tcp', 'modbus-rtu', 'mqtt', 's7', 'opcua']

export const DATA_TYPES: PointDataType[] = ['bool', 'int16', 'uint16', 'int32', 'float32']

export const OPS: AlarmOp[] = ['gt', 'lt', 'ge', 'le', 'eq', 'ne']

export const LEVELS: AlarmLevel[] = ['info', 'warn', 'critical']

export function statusVariant(s: string): 'success' | 'secondary' | 'destructive' | 'outline' {
  if (s === 'online') return 'success'
  if (s === 'offline') return 'secondary'
  return 'outline'
}

export function levelVariant(l: string): 'warning' | 'destructive' | 'info' {
  if (l === 'critical') return 'destructive'
  if (l === 'warn') return 'warning'
  return 'info'
}

export function alarmStatusVariant(s: AlarmStatus): 'warning' | 'info' | 'secondary' {
  if (s === 'active') return 'warning'
  if (s === 'ack') return 'info'
  return 'secondary'
}

export function fmtNum(v?: number | null): string {
  if (v === null || v === undefined) return '—'
  return Math.abs(v - Math.trunc(v)) < 1e-9 ? String(Math.trunc(v)) : String(Math.round(v * 1000) / 1000)
}

export function opSymbol(op: AlarmOp): string {
  return { gt: '>', lt: '<', ge: '>=', le: '<=', eq: '=', ne: '≠' }[op]
}
