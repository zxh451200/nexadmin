import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/framework/auth/useAuth'
import { usePermission } from '@/framework/auth/usePermission'
import { ApiError } from '@/framework/request/http'
import { PageContainer, PageHeader } from '@/framework/components/PageHeader'
import { RequiredMark } from '@/framework/components/RequiredMark'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { MarkdownView } from '@/framework/components/MarkdownView'
import { Button } from '@/framework/ui/button'
import { Textarea } from '@/framework/ui/textarea'
import { Input } from '@/framework/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/framework/ui/select'
import { assistantApi, runStream, type Conversation, type Session, type Snapshot } from './api'

export default function AssistantPage() {
  const user = useAuth(s => s.user)
  return <Conversations key={`${user?.tenantId}:${user?.id}`} />
}

function Conversations() {
  const { t } = useTranslation()
  const confirm = useConfirm()
  const [rows, setRows] = useState<Conversation[]>([])
  const [selected, setSelected] = useState('')
  const [editing, setEditing] = useState<'create' | 'rename'>()
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)
  const alive = useRef(true)
  const busy = useRef(false)
  const refresh = async () => {
    try {
      const next = await assistantApi.conversations()
      if (alive.current) { setRows(next); setError(false) }
    } catch { if (alive.current) setError(true) }
  }
  useEffect(() => {
    alive.current = true
    void refresh()
    return () => { alive.current = false }
  }, [])
  const mutate = async (remove = false) => {
    if (busy.current || (!remove && !name.trim())) return
    if (remove && !(await confirm({ destructive: true, description: t('plugin_assistant.conversations.confirmDelete') }))) return
    busy.current = true
    setPending(true)
    try {
      if (remove) {
        await assistantApi.remove(selected)
        if (alive.current) setSelected('')
      } else if (editing === 'create') {
        const row = await assistantApi.create(name.trim())
        if (alive.current) { setRows(previous => [row, ...previous]); setSelected(row.id) }
      } else {
        await assistantApi.rename(selected, name.trim())
      }
      if (alive.current) { setEditing(undefined); setName(''); await refresh() }
    } catch { if (alive.current) setError(true) }
    finally { busy.current = false; if (alive.current) setPending(false) }
  }
  return <PageContainer>
    <PageHeader
      title={t('plugin_assistant.title')}
      description={
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-start gap-1.5 rounded-sm md:min-h-6 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1 line-clamp-2 group-open:line-clamp-none">{t('plugin_assistant.description')}</span>
            <ChevronDown aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 transition-transform group-open:rotate-180" />
          </summary>
        </details>
      }
    />
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div className="w-full min-w-0 sm:max-w-sm">
        <Select value={selected || 'legacy'} disabled={pending || !!editing} onValueChange={value => setSelected(value === 'legacy' ? '' : value)}>
          <SelectTrigger aria-label={t('plugin_assistant.conversations.select')}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="legacy">{t('plugin_assistant.conversations.legacy')}</SelectItem>
            {rows.map(row => <SelectItem key={row.id} value={row.id}>{row.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={pending || rows.length >= 30} onClick={() => { setEditing('create'); setName('') }}>{t('plugin_assistant.conversations.new')}</Button>
        <Button variant="outline" disabled={pending || !selected} onClick={() => { setEditing('rename'); setName(rows.find(row => row.id === selected)?.name ?? '') }}>{t('plugin_assistant.conversations.rename')}</Button>
        <Button variant="outline" disabled={pending || !selected} onClick={() => { void mutate(true) }}>{t('plugin_assistant.conversations.delete')}</Button>
        <Button variant="outline" disabled={pending} onClick={() => { void refresh() }}>{t('plugin_assistant.refresh')}</Button>
      </div>
    </div>
    {editing && <form className="flex flex-col gap-2 sm:flex-row sm:items-center" onSubmit={event => { event.preventDefault(); void mutate() }}>
      <label className="flex items-center gap-1 text-sm">
        <span>{t('plugin_assistant.conversations.name')}</span>
        <RequiredMark />
      </label>
      <Input autoFocus className="sm:max-w-xs" aria-label={t('plugin_assistant.conversations.name')} placeholder={t('plugin_assistant.conversations.name')} value={name} maxLength={80} disabled={pending} onChange={event => setName(event.target.value)} />
      <Button disabled={pending || !name.trim() || new TextEncoder().encode(name.trim()).length > 240}>{t('plugin_assistant.conversations.save')}</Button>
      <Button type="button" variant="outline" disabled={pending} onClick={() => setEditing(undefined)}>{t('plugin_assistant.conversations.dismiss')}</Button>
    </form>}
    {error && <p role="alert" className="text-destructive">{t('plugin_assistant.conversations.error')}</p>}
    <Chat key={selected} conversationId={selected} />
  </PageContainer>
}

function Chat({ conversationId }: { conversationId: string }) {
  const { t } = useTranslation()
  const { has } = usePermission()
  const confirm = useConfirm()
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)
  const [cancelRequested, setCancelRequested] = useState(false)
  const [confirmationPending, setConfirmationPending] = useState(false)
  // 流式通道：optimisticUser/streamText 在 SSE 期间即时展示，done 事件以服务端 transcript 为准
  const [streaming, setStreaming] = useState(false)
  const [optimisticUser, setOptimisticUser] = useState('')
  const [streamText, setStreamText] = useState('')
  const [liveRunId, setLiveRunId] = useState('')
  const [now, setNow] = useState(Date.now)
  const inFlight = useRef(false)
  const alive = useRef(true)
  const generation = useRef(0)
  const bottom = useRef<HTMLDivElement>(null)
  // 轮询回调要稳定：依赖会话 id 即可，否则 effect 每次渲染都会重建定时器。
  const refresh = useCallback(async () => {
    const version = generation.current
    try {
      const next = await assistantApi.session(conversationId)
      if (alive.current && version === generation.current) {
        setSnapshot(next)
        setError(false)
      }
    } catch {
      if (alive.current && version === generation.current) setError(true)
    }
  }, [conversationId])
  useEffect(() => {
    alive.current = true
    void refresh()
    // Sequential polling avoids accumulating requests on a slow connection.
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    const poll = async () => {
      await refresh()
      if (!stopped) timer = setTimeout(() => { void poll() }, 1500)
    }
    timer = setTimeout(() => { void poll() }, 1500)
    return () => { stopped = true; alive.current = false; clearTimeout(timer) }
  }, [refresh])
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }) }, [snapshot?.session.messages, streamText])
  const running = snapshot?.session.status === 'running'
  const busy = pending || running || streaming
  const awaitingConfirmation = snapshot?.session.status === 'awaiting_confirmation'
  const confirmation = snapshot?.session.confirmation
  const expiresAt = confirmation ? Date.parse(confirmation.expiresAt) : NaN
  // Accept only the exact internal route, bound to the supplied confirmation ID.
  const confirmationUrl = confirmation &&
    /^[a-f0-9]{64}$/.test(confirmation.confirmationId) &&
    confirmation.confirmationUrl === `/mcp/confirmations/${confirmation.confirmationId}`
    ? confirmation.confirmationUrl : undefined
  const validConfirmation = !!confirmationUrl && Number.isFinite(expiresAt)
  const expired = snapshot?.session.status === 'confirmation_expired' ||
    (awaitingConfirmation && Number.isFinite(expiresAt) && expiresAt <= now)
  const canConfirm = has('mcp:list')
  useEffect(() => {
    if (!awaitingConfirmation) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [awaitingConfirmation, confirmation?.expiresAt])
  const canContinue = awaitingConfirmation && validConfirmation && !expired &&
    canConfirm && !busy && !!snapshot?.gateway.enabled
  const bytes = new TextEncoder().encode(text).length
  // 事件帧带的状态码与 ApiError 统一取法：409（会话冲突）走确认挂起分支
  const statusOf = (cause: unknown): number | undefined =>
    cause instanceof ApiError ? cause.status : (cause as { status?: number } | undefined)?.status
  const execute = async (resume = false) => {
    if (inFlight.current) return
    if (resume) {
      if (!canContinue || expiresAt <= Date.now()) return
    } else if (busy || awaitingConfirmation || !text.trim() || bytes > 4096 || !snapshot?.gateway.enabled) return
    inFlight.current = true
    setPending(true)
    setCancelRequested(false)
    setConfirmationPending(false)
    setError(false)
    generation.current++
    try {
      let session: Session
      if (resume) {
        session = await assistantApi.continue(conversationId)
      } else {
        const draft = text.trim()
        let gotAny = false
        try {
          session = await runStream(draft, conversationId, {
            onStart: runId => { if (alive.current) setLiveRunId(runId) },
            onDelta: chunk => {
              gotAny = true
              if (alive.current) {
                setOptimisticUser(draft)
                setStreaming(true)
                setStreamText(previous => previous + chunk)
              }
            },
          })
        } catch (cause) {
          if (gotAny) throw cause // 流已开始又断：服务端可能仍在跑，不能重发同一句
          session = await assistantApi.run(draft, conversationId) // 端点不可用：退回非流式
        }
      }
      if (alive.current) {
        generation.current++
        setSnapshot(previous => previous ? { ...previous, session } : previous)
        if (session.status === 'completed') setText('')
      }
    } catch (cause) {
      if (alive.current) {
        const conflict = statusOf(cause) === 409
        setConfirmationPending(conflict)
        setError(!conflict)
      }
    } finally {
      inFlight.current = false
      if (alive.current) {
        setPending(false)
        setStreaming(false)
        setOptimisticUser('')
        setStreamText('')
        setLiveRunId('')
        generation.current++
        void refresh()
      }
    }
  }
  const clear = async () => {
    if (inFlight.current || busy || !(await confirm({ destructive: true, description: t('plugin_assistant.confirmClear') }))) return
    inFlight.current = true
    setPending(true)
    generation.current++
    try {
      await assistantApi.clear(conversationId)
      if (alive.current) { setText(''); setConfirmationPending(false); await refresh() }
    } catch {
      if (alive.current) setError(true)
    } finally {
      inFlight.current = false
      if (alive.current) setPending(false)
    }
  }
  const cancel = async () => {
    const runId = liveRunId || snapshot?.session.runId
    if (!runId) return
    try {
      await assistantApi.cancel(runId, conversationId)
      if (alive.current) setCancelRequested(true)
    } catch {
      if (alive.current) { setError(true); void refresh() }
    }
  }
  const status = snapshot?.session.status ?? 'idle'
  const knownStatuses = ['idle', 'running', 'awaiting_confirmation', 'confirmation_expired', 'completed', 'stopped', 'cancelled', 'timeout', 'output_limit', 'disabled', 'quota', 'rate_limited', 'budget']
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <span role="status">{t(`plugin_assistant.status.${knownStatuses.includes(status) ? status : 'stopped'}`)}</span>
      {snapshot && <span className="text-sm text-muted-foreground">{snapshot.gateway.model} · {t('plugin_assistant.usage', { tokens: snapshot.session.tokens, rounds: snapshot.session.rounds })}</span>}
      <Button variant="outline" disabled={busy || !snapshot} onClick={() => { void clear() }}>{t('plugin_assistant.clear')}</Button>
      <Button variant="outline" onClick={() => { void refresh() }}>{t('plugin_assistant.refresh')}</Button>
      {(running || streaming) && <Button variant="outline" disabled={cancelRequested} onClick={() => { void cancel() }}>{t(cancelRequested ? 'plugin_assistant.cancelling' : 'plugin_assistant.cancel')}</Button>}
    </div>
    {error && <p role="alert" className="text-destructive">{t('plugin_assistant.error')}</p>}
    {snapshot && !snapshot.gateway.enabled && <p role="alert">{t('plugin_assistant.disabled')}</p>}
    {confirmationPending && <p role="status">{t('plugin_assistant.confirmation.pending')}</p>}
    {(awaitingConfirmation || status === 'confirmation_expired') && <section aria-label={t('plugin_assistant.confirmation.title')} className="space-y-2 rounded-md border p-4">
      <p className="font-medium">{t('plugin_assistant.confirmation.title')}</p>
      <p>{t('plugin_assistant.confirmation.instructions')}</p>
      {Number.isFinite(expiresAt) && <p>{t('plugin_assistant.confirmation.expiry')} <time dateTime={confirmation?.expiresAt}>{new Date(expiresAt).toLocaleString()}</time></p>}
      {expired && <p role="status">{t('plugin_assistant.confirmation.expired')}</p>}
      {awaitingConfirmation && !validConfirmation && <p role="alert">{t('plugin_assistant.confirmation.invalid')}</p>}
      {!canConfirm && <p>{t('plugin_assistant.confirmation.permission')}</p>}
      {awaitingConfirmation && validConfirmation && !expired && canConfirm && <a className="inline-block text-primary underline" href={confirmationUrl} target="_blank" rel="noopener noreferrer">{t('plugin_assistant.confirmation.open')}</a>}
      <div><Button disabled={!canContinue} onClick={() => { void execute(true) }}>{t('plugin_assistant.confirmation.continue')}</Button></div>
    </section>}
    <div role="log" aria-label={t('plugin_assistant.title')} className="max-h-[55vh] min-h-64 space-y-4 overflow-y-auto rounded-md border p-4">
      {!snapshot?.session.messages.length && <p className="text-muted-foreground">{t('plugin_assistant.empty')}</p>}
      {snapshot?.session.messages.map((message, index) => <article key={index} className={`rounded-md border p-3 ${message.role === 'user' ? 'bg-muted' : ''}`}>
        <p className="mb-2 text-sm font-medium">{t(message.role === 'user' ? 'plugin_assistant.you' : 'plugin_assistant.title')}</p>
        {message.role === 'user'
          ? <p className="whitespace-pre-wrap wrap-break-word wrap-anywhere">{message.content}</p>
          : <MarkdownView content={message.content} />}
      </article>)}
      {streaming && <article className="rounded-md border bg-muted p-3">
        <p className="mb-2 text-sm font-medium">{t('plugin_assistant.you')}</p>
        <p className="whitespace-pre-wrap wrap-break-word wrap-anywhere">{optimisticUser}</p>
      </article>}
      {streaming && <article aria-busy="true" className="rounded-md border p-3">
        <p className="mb-2 text-sm font-medium">{t('plugin_assistant.title')}</p>
        {streamText
          ? <>
            <MarkdownView content={streamText} />
            <span aria-hidden="true" className="inline-block animate-pulse text-primary">▍</span>
          </>
          : <p className="text-sm text-muted-foreground">{t('plugin_assistant.thinking')}</p>}
      </article>}
      <div ref={bottom} />
    </div>
    <form className="space-y-2" onSubmit={event => { event.preventDefault(); void execute() }}>
      <Textarea aria-label={t('plugin_assistant.input')} placeholder={t('plugin_assistant.input')} value={text} maxLength={4096}
        disabled={busy || awaitingConfirmation} onChange={event => setText(event.target.value)} />
      <div className="flex items-center justify-between gap-3">
        <span className={bytes > 4096 ? 'text-destructive' : 'text-sm text-muted-foreground'}>{bytes}/4096 {t('plugin_assistant.bytes')}</span>
        <Button type="submit" disabled={busy || awaitingConfirmation || !snapshot?.gateway.enabled || !text.trim() || bytes > 4096}>{t('plugin_assistant.send')}</Button>
      </div>
    </form>
  </div>
}
