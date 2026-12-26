import { type ImMessage, type SenderType } from './api'

export const ALL = '__all'

/** 会话队列每页条数：与工单列表同一档 */
export const CONV_PAGE_SIZE = 50

export const NOTIFY_KEY = 'nex_im_notify'

/** 与后端 recallWindow 一致：坐席只能撤回 2 分钟内发出的消息 */
export const RECALL_WINDOW_MS = 2 * 60 * 1000

type StreamEvent = { type?: string; senderType?: SenderType; seq?: number }

export function asStreamEvent(v: unknown): StreamEvent | null {
  return typeof v === 'object' && v !== null ? (v as StreamEvent) : null
}

export function isMessage(v: unknown): v is ImMessage {
  return typeof v === 'object' && v !== null && typeof (v as ImMessage).seq === 'number'
}

/** 本地日历日：跨天判定用，别用 UTC 的 toISOString（东八区凌晨会被算到前一天）。 */
export function dayOf(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

/** 提示音：短促双音，不依赖音频资源。 */
export function playBeep() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return
    const ctx = new Ctx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = 880
    gain.gain.value = 0.04
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.12)
    window.setTimeout(() => void ctx.close(), 400)
  } catch {
    // 浏览器策略可能拒绝自动播放，静默
  }
}

export function notifyDesktop(title: string, body: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  try {
    new Notification(title, { body })
  } catch {
    // 某些环境（如桌面壳）不支持构造，忽略
  }
}
