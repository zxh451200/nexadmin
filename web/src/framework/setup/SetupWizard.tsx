import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useForm, useFormState, useWatch, type FieldErrors } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { zodResolver } from '@hookform/resolvers/zod'
import { CheckCircle2, Circle, Eye, EyeOff, Loader2, TriangleAlert, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { BrandMark } from '@/framework/components/BrandMark'
import { useConfirm } from '@/framework/components/ConfirmDialog'
import { MOCK_ENABLED } from '@/framework/env'
import { LanguageSwitch } from '@/framework/i18n/LanguageSwitch'
import { Alert, AlertDescription, AlertTitle } from '@/framework/ui/alert'
import { Form } from '@/framework/ui/form'
import { Input } from '@/framework/ui/input'
import { Label } from '@/framework/ui/label'
import { ThemeToggle } from '@/framework/theme/ThemeToggle'
import { Button } from '@/framework/ui/button'
import { Progress } from '@/framework/ui/progress'
import { cn } from '@/lib/utils'
import { buildSchema, defaultValues, STEP_FIELDS, type SetupValues } from './schema'
import { AdminStep, ConfirmSummary, OptionalStep } from './steps/ConfigSteps'
import { CacheStep, DbStep, EnvStep } from './steps/ConnectionSteps'
import { executeSetup, SetupTokenContext, StepTestContext, type SetupStepResult } from './request'
import { StepBlockProvider } from './step-block'

const STEPS = ['env', 'db', 'cache', 'admin', 'optional', 'confirm'] as const
const EXEC_STEPS = ['writeConfig', 'migrate', 'seed', 'createAdmin', 'writeMark'] as const
const LAST_STEP = STEPS.length - 1

function hasFieldError(errors: FieldErrors, path: string): boolean {
  let node: unknown = errors
  for (const seg of path.split('.')) {
    if (!node || typeof node !== 'object') return false
    node = (node as Record<string, unknown>)[seg]
  }
  return Boolean(node && typeof node === 'object' && 'message' in node)
}

type ExecStatus = 'pending' | 'running' | 'done' | 'failed'
type Phase = 'idle' | 'running' | 'done' | 'failed'

function ExecutionProgress({ statuses, error }: { statuses: Record<string, ExecStatus>; error?: string }) {
  const { t } = useTranslation()
  const done = EXEC_STEPS.filter((k) => statuses[k] === 'done').length
  return (
    <div className="space-y-4" aria-live="polite">
      <Progress value={(done / EXEC_STEPS.length) * 100} />
      <ul className="divide-y divide-border rounded-lg border border-border">
        {EXEC_STEPS.map((k) => {
          const s = statuses[k] ?? 'pending'
          return (
            <li key={k} className="flex min-h-9 items-center gap-3 px-3 py-2 text-sm">
              {s === 'done' && <CheckCircle2 className="size-4 text-success" aria-hidden="true" />}
              {s === 'running' && <Loader2 className="size-4 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />}
              {s === 'failed' && <XCircle className="size-4 text-destructive" aria-hidden="true" />}
              {s === 'pending' && <Circle className="size-4 text-muted-foreground" aria-hidden="true" />}
              <span className={cn(s === 'pending' && 'text-muted-foreground')}>{t(`setup.exec.${k}`)}</span>
            </li>
          )
        })}
      </ul>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

export default function SetupWizard() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [step, setStep] = useState(0)
  const [maxVisitedStep, setMaxVisitedStep] = useState(0)
  const [completedSteps, setCompletedSteps] = useState<number[]>([])
  const stepRef = useRef(0)
  stepRef.current = step
  const [phase, setPhase] = useState<Phase>('idle')
  // 步骤条可跳到任何曾到达过的步骤；退回前面的步骤后仍可点回来。
  const goToStep = useCallback((target: number) => {
    setPhase('idle')
    setStep(target)
    setMaxVisitedStep((max) => Math.max(max, target))
  }, [])
  const [statuses, setStatuses] = useState<Record<string, ExecStatus>>({})
  const [error, setError] = useState<string>()
  const [setupToken, setSetupToken] = useState('')
  const [showToken, setShowToken] = useState(false)
  const executing = useRef(false)
  const confirm = useConfirm()
  // 校验没过时只在这里记一笔，提示交给下面的 effect 在提交之后弹：行内红字随表单状态异步渲染，
  // 提示却是同步刷新的，两处同时发会有一瞬「提示在、红字还没出来」。
  const [invalidTick, setInvalidTick] = useState(0)
  const notifiedInvalid = useRef(0)
  useEffect(() => {
    if (invalidTick === notifiedInvalid.current) return
    notifiedInvalid.current = invalidTick
    toast.warning(t('setup.validation.incomplete'))
  }, [invalidTick, t])

  const schema = useMemo(() => buildSchema(t), [t])
  const form = useForm<SetupValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultValues(i18n.language),
    mode: 'onTouched',
  })
  const { errors } = useFormState({ control: form.control })
  // 子步骤内部状态（环境检查未过/连接测试未通过或未测/可选探测失败）按实例上报，只约束当前所在步；
  // 每个实例附带的提示文案用于告诉用户具体该做什么。
  const [stepBlocks, setStepBlocks] = useState<Record<string, string>>({})
  const reportBlock = useCallback((sourceId: string, blocked: boolean, hint?: string) => {
    // 子步骤被阻塞（如改了连接配置后测试失效）时同步撤销该步的完成标记，避免颜色仍显示「已完成」
    if (blocked) setCompletedSteps((prev) => prev.filter((s) => s !== stepRef.current))
    setStepBlocks((prev) => {
      if (!blocked) {
        if (!(sourceId in prev)) return prev
        const next = { ...prev }
        delete next[sourceId]
        return next
      }
      const text = hint ?? ''
      if (prev[sourceId] === text) return prev
      return { ...prev, [sourceId]: text }
    })
  }, [])
  const stepBlockRegistry = useMemo(() => ({ report: reportBlock }), [reportBlock])
  const testRunnerRef = useRef<(() => Promise<boolean>) | null>(null)
  const registerTest = useCallback((fn: (() => Promise<boolean>) | null) => { testRunnerRef.current = fn }, [])
  const stepTestRegistry = useMemo(() => ({ register: registerTest }), [registerTest])

  const locked = phase === 'running' || phase === 'done'
  // 实时值校验（不等 blur、也不提前刷行内红字）：刚清空账号还没移开光标时也必须立即禁用下一步。
  const watchedValues = useWatch({ control: form.control }) as SetupValues
  const currentFieldsSchemaInvalid = useMemo(() => {
    const fields = STEP_FIELDS[step]
    if (!fields.length) return false
    const parsed = schema.safeParse(watchedValues)
    if (parsed.success) return false
    return parsed.error.issues.some((issue) => {
      const p = issue.path.join('.')
      return fields.some((f) => p === f || p.startsWith(`${f}.`))
    })
  }, [schema, step, watchedValues])
  const blockHints = Object.values(stepBlocks).filter(Boolean)
  const currentStepBlocked = Object.keys(stepBlocks).length > 0
  const nextHint = currentStepBlocked && blockHints.length > 0 ? blockHints[0] : t('setup.stepBlockedHint')
  const currentFieldsInvalid = STEP_FIELDS[step].some((field) => hasFieldError(errors, field)) || currentFieldsSchemaInvalid
  const nextBlockedByIssue = currentStepBlocked || currentFieldsInvalid
  const nextDisabled = locked || nextBlockedByIssue

  const validateAndAdvance = async (target = Math.min(step + 1, LAST_STEP), skipBlockCheck = false) => {
    // 当前步已有可见错误或未完成的检查：按钮禁用，此处兜底拦截程序化调用。
    if (!skipBlockCheck && nextDisabled) {
      if (currentFieldsInvalid) setInvalidTick((n) => n + 1)
      return
    }
    const fields = STEP_FIELDS[step]
    if (fields.length) {
      // shouldFocus 把视口带到第一个出错字段：手机上红字可能在按钮上方看不见，只靠行内提示像是「点了没反应」。
      const ok = await form.trigger(fields as never[], { shouldFocus: true })
      if (!ok) {
        setInvalidTick((n) => n + 1)
        return
      }
    }
    // 数据库和缓存密码都允许为空（本地库常有不设密码的账号），但「忘填」和「真没有密码」在界面上长得一样，留空时当场确认一次。
    const emptyPassword =
      STEPS[step] === 'db' && !form.getValues('db.password')
        ? 'db'
        : STEPS[step] === 'cache' && form.getValues('cache.type') === 'valkey' && !form.getValues('cache.password')
          ? 'cache'
          : null
    if (emptyPassword) {
      const proceed = await confirm({
        title: t(`setup.${emptyPassword}.passwordEmptyTitle`),
        description: t(`setup.${emptyPassword}.passwordEmptyDesc`),
        confirmText: t('setup.passwordEmptyContinue'),
        cancelText: t('setup.passwordEmptyBack'),
      })
      // 选「返回填写」就把光标放进密码框
      if (!proceed) {
        form.setFocus(`${emptyPassword}.password`)
        return
      }
    }
    setCompletedSteps((prev) => (prev.includes(step) ? prev : [...prev, step]))
    goToStep(target)
  }

  // 点步骤条往前跳时，当前步若带「测试连接」就自动测一次：成功放行，失败由测试组件直接显示原因。
  const advanceTo = async (target: number) => {
    if (testRunnerRef.current) {
      if (!(await testRunnerRef.current())) return
      await validateAndAdvance(target, true)
      return
    }
    await validateAndAdvance(target)
  }

  const execute = async () => {
    if (executing.current) return
    const parsed = schema.safeParse(form.getValues())
    if (!parsed.success) {
      await form.trigger()
      const invalid = parsed.error.issues[0]?.path.join('.') ?? ''
      const target = STEP_FIELDS.findIndex((fields) => fields.some((field) => invalid === field || invalid.startsWith(`${field}.`)))
      if (target >= 0) goToStep(target)
      setInvalidTick((n) => n + 1)
      setPhase('idle')
      return
    }
    const values = parsed.data
    const admin: Partial<typeof values.admin> = { ...values.admin }
    delete admin.confirm
    setError(undefined)
    setPhase('running')
    executing.current = true
    setStatuses(Object.fromEntries(EXEC_STEPS.map((k) => [k, 'pending'])))
    try {
      const onStep = (result: SetupStepResult) => {
        if (EXEC_STEPS.some((key) => key === result.key)) {
          setStatuses((s) => ({ ...s, [result.key]: result.status }))
        }
      }
      const results = await executeSetup({ ...values, admin }, setupToken, onStep)
      results.forEach(onStep)
      const failed = results.find((result) => result.status === 'failed')
      if (failed) throw new Error(failed.message || t('error.unknown'))
      if (!EXEC_STEPS.every((key) => results.some((r) => r.key === key && r.status === 'done'))) {
        throw new Error(t('setup.streamIncomplete'))
      }
      const activationWarning = results.find((result) => result.message)
      if (activationWarning) setError(t('setup.restartRequired'))
      setSetupToken('')
      setPhase('done')
    } catch (e) {
      setStatuses((s) => {
        const running = EXEC_STEPS.find((k) => s[k] === 'running')
        return running ? { ...s, [running]: 'failed' } : s
      })
      setError(e instanceof Error ? e.message : t('error.unknown'))
      setPhase('failed')
    } finally {
      executing.current = false
    }
  }

  const finish = () => {
    qc.setQueryData(['system', 'status'], { initialized: true })
    navigate('/login', { replace: true })
  }

  return (
    <div className="tech-grid relative min-h-dvh bg-background px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-16 lg:py-8">
      <div className="absolute inset-e-4 top-4 flex items-center gap-1">
        <LanguageSwitch />
        <ThemeToggle />
      </div>
      <main className="glass mx-auto w-full max-w-3xl rounded-xl border border-border p-4 md:p-8">
        <header className="mb-6 flex items-center gap-3">
          <BrandMark className="size-10 rounded-xl" iconClassName="size-5" />
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">{t('setup.title')}</h1>
            <p className="text-sm text-muted-foreground">{t('setup.subtitle')}</p>
          </div>
        </header>

        {MOCK_ENABLED && (
          <Alert variant="warning" className="mb-6">
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>{t('setup.mockTitle')}</AlertTitle>
            <AlertDescription>{t('setup.mockNotice')}</AlertDescription>
          </Alert>
        )}

        <ol className="mb-6 hidden items-center gap-2 md:flex" aria-label={t('setup.steps')}>
          {STEPS.map((k, i) => {
            const done = completedSteps.includes(i) && i !== step
            const active = i === step
            const clickable = i <= maxVisitedStep && i !== step && !locked
            const label = t(`setup.step.${k}`)
            const content = (
              <>
                <span
                  className={cn(
                    'num flex size-7 shrink-0 items-center justify-center rounded-full border text-xs',
                    done && 'border-primary bg-primary text-primary-foreground',
                    active && 'border-primary text-primary',
                    !done && !active && 'border-border text-muted-foreground',
                  )}
                >
                  {i + 1}
                </span>
                <span className={cn('truncate text-xs group-hover:text-foreground', active ? 'font-medium text-foreground' : 'text-muted-foreground')}>{label}</span>
              </>
            )
            return (
              <li key={k} className="flex flex-1 items-center gap-2" aria-current={active ? 'step' : undefined}>
                {clickable ? (
                  <button
                    type="button"
                    onClick={() => { if (i < step) goToStep(i); else void advanceTo(i) }}
                    className="group flex min-w-0 items-center gap-2 rounded-sm text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {content}
                  </button>
                ) : (
                  <div className="flex min-w-0 items-center gap-2">{content}</div>
                )}
              </li>
            )
          })}
        </ol>
        <div className="mb-6 space-y-2 md:hidden">
          <p className="num text-sm text-muted-foreground">
            {step + 1} / {STEPS.length} · <span className="text-foreground">{t(`setup.step.${STEPS[step]}`)}</span>
          </p>
          <Progress value={((step + 1) / STEPS.length) * 100} className="h-1.5" />
        </div>

        <SetupTokenContext.Provider value={setupToken}>
        <StepTestContext.Provider value={stepTestRegistry}>
        <StepBlockProvider value={stepBlockRegistry}>
        <Form {...form}>
          <form
            onSubmit={(e) => {
              // 回车等同点击当前步主按钮：输入框里按 Enter 不会因为 preventDefault 而无反应。
              // textarea 内回车不会触发表单提交，原生行为保持不变。
              e.preventDefault()
              if (phase === 'running') return
              if (step < LAST_STEP) {
                if (!nextDisabled) void validateAndAdvance()
                return
              }
              if (phase === 'done') finish()
              else void execute()
            }}
            noValidate
            className="space-y-6 [&_input]:text-base md:[&_input]:text-sm"
          >
            {/* 只在需要令牌的步骤展示：第 1 步（本机可留空），以及第 5 步启用 S3/AI 探测（探测必须有令牌） */}
            {phase !== 'done' && (step === 0 || (step === 4 && (watchedValues.optional.aiEnabled || watchedValues.optional.storage === 's3'))) && (
              <div className="space-y-2">
                <Label htmlFor="setup-token">{t('setup.tokenLabel')}</Label>
                <div className="relative">
                  <Input id="setup-token" type={showToken ? 'text' : 'password'} autoComplete="off" spellCheck={false}
                    value={setupToken} disabled={locked} onChange={(e) => setSetupToken(e.target.value.trim())}
                    aria-describedby="setup-token-hint" className="pe-12" />
                  <button
                    type="button"
                    onClick={() => setShowToken((s) => !s)}
                    aria-label={showToken ? t('setup.hidePassword') : t('setup.showPassword')}
                    className="absolute inset-y-0 inset-e-0 flex w-11 items-center justify-center text-muted-foreground hover:text-foreground md:w-9"
                  >
                    {showToken ? <Eye className="size-4" aria-hidden="true" /> : <EyeOff className="size-4" aria-hidden="true" />}
                  </button>
                </div>
                <p id="setup-token-hint" className="text-xs text-muted-foreground">{t('setup.tokenHint')}</p>
              </div>
            )}
            <section>
              {step === 0 && <EnvStep />}
              {step === 1 && <DbStep />}
              {step === 2 && <CacheStep />}
              {step === 3 && <AdminStep />}
              {step === 4 && <OptionalStep />}
              {step === LAST_STEP && (phase === 'idle' ? <ConfirmSummary /> : <ExecutionProgress statuses={statuses} error={error} />)}
            </section>

            <div className="space-y-3 border-t border-border pt-4">
              {step < LAST_STEP && nextBlockedByIssue && (
                <p role="status" className="text-xs text-destructive sm:text-end">{nextHint}</p>
              )}
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
                <Button type="button" variant="outline" disabled={step === 0 || locked} onClick={() => goToStep(step - 1)}>
                  {t('common.prev')}
                </Button>
                <div className="flex flex-col-reverse gap-3 sm:flex-row">
                  {step < LAST_STEP && (
                    <Button type="button" disabled={nextDisabled} onClick={() => void validateAndAdvance()}>
                      {t('common.next')}
                    </Button>
                  )}
                  {step === LAST_STEP && phase !== 'done' && (
                    <Button type="button" onClick={execute} disabled={phase === 'running'}>
                      {phase === 'running' && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                      {phase === 'failed' ? t('setup.retry') : t('setup.execute')}
                    </Button>
                  )}
                  {phase === 'done' && (
                    <Button type="button" onClick={finish}>
                      {t('setup.goLogin')}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </form>
        </Form>
        </StepBlockProvider>
        </StepTestContext.Provider>
        </SetupTokenContext.Provider>
      </main>
    </div>
  )
}
