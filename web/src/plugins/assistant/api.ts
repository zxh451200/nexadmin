import { api, tokenStore } from '@/framework/request/http'

export interface Session {
  messages: { role: 'user' | 'assistant'; content: string }[]
  status: string
  runId: string
  tokens: number
  rounds: number
  confirmation?: { confirmationId: string; confirmationUrl: string; expiresAt: string }
}
export interface Snapshot { session: Session; gateway: { enabled: boolean; model: string } }
export interface Conversation { id: string; name: string; createdAt: string; updatedAt: string }
const base = '/plugins/assistant'
// Explicit real transport, including when the host runs in mock mode.
const config = { adapter: 'xhr' as const, silent: true }
const selected = (id: string) => id ? `?conversationId=${encodeURIComponent(id)}` : ''
export const assistantApi = {
  conversations: () => api.get<Conversation[]>(`${base}/conversations`, undefined, config),
  create: (name: string) => api.post<Conversation>(`${base}/conversations`, { name }, config),
  rename: (id: string, name: string) => api.put(`${base}/conversations/${encodeURIComponent(id)}`, { name }, config),
  remove: (id: string) => api.del(`${base}/conversations/${encodeURIComponent(id)}`, undefined, config),
  session: (id = '') => api.get<Snapshot>(`${base}/session${selected(id)}`, undefined, config),
  run: (text: string, id = '') => api.post<Session>(`${base}/run${selected(id)}`, { text }, { ...config, timeout: 100000 }),
  continue: (id = '') => api.post<Session>(`${base}/continue${selected(id)}`, {}, { ...config, timeout: 100000 }),
  cancel: (runId: string, id = '') => api.post(`${base}/cancel${selected(id)}`, { runId }, config),
  clear: (id = '') => api.del(`${base}/session${selected(id)}`, undefined, config),
}

export interface StreamHandlers {
  onStart?: (runId: string) => void
  onDelta: (text: string) => void
}

interface StreamFrame { type: 'start' | 'delta' | 'done' | 'error'; runId?: string; text?: string; session?: Session; code?: number; message?: string }

/**
 * POST /run/stream（SSE）：增量正文实时回调 onDelta，结束时返回最终 session。
 * EventSource 不能带 Authorization 头，所以用 fetch + ReadableStream 读取。
 * 后端没按事件流响应（网关缓冲、降级部署）时抛错，调用方退回非流式 run()。
 * done/error 之后服务端结束响应；主动中断由调用方 AbortController 或 POST /cancel 负责。
 */
export async function runStream(text: string, id: string, h: StreamHandlers): Promise<Session> {
  const apiBase = import.meta.env.VITE_API_BASE || '/api/v1'
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream' }
  const token = tokenStore.access
  if (token) headers.Authorization = `Bearer ${token}`
  const lang = localStorage.getItem('nex-lang')
  if (lang) headers['Accept-Language'] = lang
  const res = await fetch(`${apiBase}${base}/run${selected(id)}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text }),
  })
  if (!res.ok || !res.body) throw new Error(`stream ${res.status}`)
  if (!/text\/event-stream/.test(res.headers.get('Content-Type') ?? '')) throw new Error('stream not event-stream')

  // 解析 SSE 事件块：与 use-message-stream 同一套切块规则（空行分块，注释行忽略）。
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  let session: Session | undefined
  let streamError: { code: number; message: string } | undefined
  let closed = false
  const consume = (block: string) => {
    const data: string[] = []
    for (const line of block.split('\n')) {
      // 帧类型走 data 内的 type 字段；event: 行与注释行（心跳）直接忽略
      if (line.startsWith(':') || line.startsWith('event:')) continue
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
    }
    if (!data.length) return
    let frame: StreamFrame
    try { frame = JSON.parse(data.join('\n')) as StreamFrame } catch { return }
    if (frame.type === 'start') h.onStart?.(frame.runId ?? '')
    else if (frame.type === 'delta' && frame.text) h.onDelta(frame.text)
    else if (frame.type === 'done' && frame.session) session = frame.session
    else if (frame.type === 'error') streamError = { code: frame.code ?? 0, message: frame.message ?? '' }
  }
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
        let idx: number
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          consume(buf.slice(0, idx))
          buf = buf.slice(idx + 2)
        }
      }
      if (buf.trim()) consume(buf)
    } catch {
      // 连接被中断：已收到的 delta 保留，结果以调用方超时/取消逻辑收尾
    } finally {
      closed = true
    }
  })()

  // 事件循环在后台跑；这里等 done/error/流结束——done 未到而流先断时按失败处理。
  await new Promise<void>(resolve => {
    const timer = window.setInterval(() => {
      if (session || streamError || closed) { window.clearInterval(timer); resolve() }
    }, 120)
    window.setTimeout(() => { if (!session && !streamError) { window.clearInterval(timer); resolve() } }, 120000)
  })
  try { reader.cancel().catch(() => {}) } catch { /* already closed */ }
  if (session) return session
  if (streamError) throw Object.assign(new Error(streamError.message || 'stream error'), { status: streamError.code })
  throw new Error('stream ended without result')
}
