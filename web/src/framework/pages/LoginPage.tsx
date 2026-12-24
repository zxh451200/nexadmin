import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Fingerprint, Hexagon, Languages, Sparkles, Users } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { loginPanels, resumeLoginContinuation, useAuth } from '@/framework/auth/useAuth'
import { passkeySupported } from '@/framework/auth/webauthn'
import { toast } from 'sonner'
import type { LoginContinuation } from '@/framework/auth/useAuth'
import type { AuthMethods, LoginChallenge } from '@/framework/auth/types'
import { BrandMark } from '@/framework/components/BrandMark'
import { useDemoAccount, useDemoMode } from '@/framework/hooks/use-demo-mode'
import { LanguageSwitch } from '@/framework/i18n/LanguageSwitch'
import '@/framework/i18n/zod'
import { ApiError, api } from '@/framework/request/http'
import { ThemeToggle } from '@/framework/theme/ThemeToggle'
import { Badge } from '@/framework/ui/badge'
import { Button } from '@/framework/ui/button'
import { Skeleton } from '@/framework/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/framework/ui/tabs'
import { ForgotPasswordDialog } from './login/ForgotPasswordDialog'
import { PasswordForm } from './login/PasswordForm'
import { PhoneForm } from './login/PhoneForm'
import { RegisterForm } from './login/RegisterForm'
import { SecondFactorDialog } from './login/SecondFactorDialog'
import { SocialLogin } from './login/SocialLogin'

const FALLBACK: AuthMethods = { methods: ['password'], providers: [] }

interface PublicSettings {
  siteName?: string
  logoUrl?: string
  copyright?: string
}

const DEFAULT_NAME = 'NexAdmin'

// 记住上次选的登录方式（账号 / 手机号），刷新后回到同一个 tab；不可用（被设置页关掉）时回落第一个。
const METHOD_KEY = 'nex-login-method'
function readPreferredMethod(): string | null {
  try {
    return localStorage.getItem(METHOD_KEY)
  } catch {
    return null
  }
}

const features: { icon: LucideIcon; title: string; desc: string }[] = [
  { icon: Users, title: 'loginPage.featureTenantTitle', desc: 'loginPage.featureTenantDesc' },
  { icon: Languages, title: 'loginPage.featureI18nTitle', desc: 'loginPage.featureI18nDesc' },
  { icon: Sparkles, title: 'loginPage.featureAiTitle', desc: 'loginPage.featureAiDesc' },
]

// 装饰动画的关键帧；减弱动态偏好下由 motion-reduce:animate-none 关闭
const keyframes = `
@keyframes login-float { 0%,100% { transform: translate3d(0,0,0) rotate(0deg); } 50% { transform: translate3d(0,-18px,0) rotate(8deg); } }
@keyframes login-float-slow { 0%,100% { transform: translate3d(0,0,0) rotate(0deg); } 50% { transform: translate3d(14px,12px,0) rotate(-10deg); } }
@keyframes login-orbit { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
`

function BrandPanel({ name, logoUrl, copyright }: { name: string; logoUrl?: string; copyright: string }) {
  const { t } = useTranslation()
  const mask = 'radial-gradient(ellipse at 30% 40%, hsl(var(--foreground)) 20%, transparent 75%)'
  return (
    <div className="relative hidden lg:block lg:w-1/2">
      {/* 斜线底衬：与面板同形状再垫一层纯品牌色。裁剪边缘的抗锯齿像素从
          “半透明渐变 × 页面背景”变成“半透明渐变 × 品牌色”，两层叠加后边缘不透明度
          接近 1，消除缩放到非整数比例时斜线上出现的深色镶边（阴影线）。
          深色下面板不自涂色（.dark .login-brand-underlay 透明），由整页渐变供色。 */}
      <div className="login-brand-underlay absolute inset-0 bg-primary" style={{ clipPath: 'url(#login-brand-s)' }} aria-hidden="true" />
      <aside
        className="login-brand relative h-full overflow-hidden text-primary-foreground lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16"
        style={{ clipPath: 'url(#login-brand-s)' }}
      >
      <style>{keyframes}</style>
      {/* 右缘斜线裁剪（参考 gin-vue-admin 的斜切分栏）：objectBoundingBox 单位随面板尺寸自适应 */}
      <svg width="0" height="0" className="absolute" aria-hidden="true" focusable="false">
        <defs>
          <clipPath id="login-brand-s" clipPathUnits="objectBoundingBox">
            <path d="M0,0 L1,0 L0.85,1 L0,1 Z" />
          </clipPath>
        </defs>
      </svg>
      <div className="dot-grid-light absolute inset-0" style={{ maskImage: mask, WebkitMaskImage: mask }} aria-hidden="true" />
      <div className="pointer-events-none absolute -inset-s-24 -top-24 size-96 rounded-full bg-primary-foreground/20 blur-3xl" aria-hidden="true" />
      <div className="pointer-events-none absolute -bottom-32 inset-e-0 size-112 rounded-full bg-accent/30 dark:bg-accent/15 blur-3xl" aria-hidden="true" />
      <div className="pointer-events-none absolute inset-s-1/4 top-[38%] size-64 rounded-full bg-primary-foreground/10 blur-3xl" aria-hidden="true" />

      {/* 几何装饰：双层六边形（呼应品牌 logo）+ 轨道环 + 实心小点缀；克制的透明度，保持大留白 */}
      <div
        className="pointer-events-none absolute inset-e-8 top-14 size-36 animate-[login-float_14s_ease-in-out_infinite] motion-reduce:animate-none"
        aria-hidden="true"
      >
        <Hexagon className="absolute inset-0 text-primary-foreground/20" strokeWidth={0.6} />
        <Hexagon className="absolute inset-0 m-auto size-24 text-primary-foreground/13" strokeWidth={0.6} />
      </div>
      <Hexagon
        className="pointer-events-none absolute inset-e-44 top-56 size-5 animate-[login-float-slow_18s_ease-in-out_infinite] fill-primary-foreground/20 text-transparent motion-reduce:animate-none"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute bottom-44 inset-e-40 size-20 animate-[login-orbit_20s_linear_infinite] motion-reduce:animate-none"
        aria-hidden="true"
      >
        <div className="absolute inset-0 rounded-full border border-primary-foreground/22" />
        <div className="absolute top-[-3px] start-1/2 size-1.5 -translate-x-1/2 rounded-full bg-primary-foreground/60" />
      </div>
      <div
        className="pointer-events-none absolute bottom-28 inset-s-[46%] size-2.5 animate-[login-float_12s_ease-in-out_infinite] rounded-full bg-primary-foreground/35 motion-reduce:animate-none"
        aria-hidden="true"
      />

      <div className="relative flex items-center gap-3">
        <BrandMark name={name} logoUrl={logoUrl} className="size-10 rounded-xl" iconClassName="size-5" />
        <span className="text-lg font-semibold">{name}</span>
      </div>

      <div className="relative max-w-[480px]">
        <h2 className="text-5xl font-bold tracking-tight xl:text-6xl">{name}</h2>
        <p className="mt-4 text-2xl font-medium">{t('loginPage.slogan')}</p>
        <p className="mt-2 text-base opacity-80">{t('loginPage.sloganDesc')}</p>
        <ul className="mt-12 space-y-6">
          {features.map(({ icon: Icon, title, desc }) => (
            <li key={title} className="flex items-start gap-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 dark:bg-primary-foreground/20">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <div>
                <p className="font-semibold">{t(title)}</p>
                <p className="mt-0.5 text-sm opacity-80 dark:opacity-90">{t(desc)}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <p className="relative text-sm opacity-70">{copyright}</p>
      </aside>
    </div>
  )
}

export default function LoginPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const token = useAuth((s) => s.token)
  const loginWithPasskey = useAuth((s) => s.loginWithPasskey)
  const [forgotOpen, setForgotOpen] = useState(false)
  // 服务端要求二次验证时才会有值；没有注册二次验证的部署永远为 null，界面不变
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null)
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  const [passwordChallenging, setPasswordChallenging] = useState(false)
  const onPasswordChallengeChange = useCallback((challenging: boolean) => setPasswordChallenging(challenging), [])
  const [continuing, setContinuing] = useState(true)
  const [continuationError, setContinuationError] = useState<{ message: string } | null>(null)
  const [continuationNext, setContinuationNext] = useState<string | null>(null)
  const continuation = useRef<Promise<LoginContinuation> | null | undefined>(undefined)
  // 注册模式（auth.allow_register 开启时登录页提供注册入口）；注册即登录，成功直接进系统
  const [registering, setRegistering] = useState(false)
  // 上次选中的登录方式；null = 没选过，按服务端返回的第一个
  const [preferredMethod, setPreferredMethod] = useState<string | null>(readPreferredMethod)

  useEffect(() => {
    let active = true
    // StrictMode 重跑 effect 时复用兑换请求，一次性 code 不能重复提交。
    try {
      if (continuation.current === undefined) continuation.current = resumeLoginContinuation()
      const pending = continuation.current
      if (!pending) {
        setContinuing(false)
        return
      }
      void pending.then((res) => {
        if (!active) return
        setContinuationNext(res.next)
        setChallenge(res.challenge)
      }).catch((err: unknown) => {
        if (active) setContinuationError({ message: err instanceof Error ? err.message : '' })
      }).finally(() => {
        if (active) setContinuing(false)
      })
    } catch {
      setContinuing(false)
      setContinuationError({ message: '' })
    }
    return () => { active = false }
  }, [])

  const raw = continuationNext ?? params.get('returnTo') ?? params.get('redirect') ?? '/'
  // 只允许站内相对路径，防开放重定向
  const redirect = raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/login') && !/[\\\u0000-\u0020\u007f]/.test(raw) ? raw : '/'

  // /auth/methods 失败不能再 catch 成 FALLBACK：一次网络抖动会被当成「成功拿到结果」，
  // react-query 因此不再重试；而 FALLBACK 里没有 captchaEnabled，首屏既不报错也不出验证码区，
  // 用户只能把密码交给服务端回一句「验证码错误或已过期」。失败要露出来，并给重试的入口。
  // 查询没落定（pending）与失败（isError）都不渲染可提交的表单：登录方式未知时，
  // 「用户名/密码/登录」这一副样子会让用户以为表单是完整的、只是不需要验证码。
  const {
    data = FALLBACK,
    isPending: methodsPending,
    isError: methodsFailed,
    refetch: refetchMethods,
  } = useQuery({
    queryKey: ['auth', 'methods'],
    queryFn: () => api.get<AuthMethods>('/auth/methods', undefined, { silent: true }),
    staleTime: 60_000,
  })
  // 服务端返回的列表就是权威结果：设置页可以把账号密码 / 手机号都关掉、只留第三方登录，
  // 此时 methods 为空是合法状态，不能再回退成密码表单（那会把已关闭的登录方式又摆出来）。
  const methods = data.methods
  // 记住的选择只在该方式仍可用时生效，否则回到第一个可用方式
  const activeMethod = preferredMethod && methods.some((m) => m === preferredMethod) ? preferredMethod : methods[0]
  // 验证码总开关缺省按开启处理：与服务端 fail-closed 一致，旧后端没这个字段时宁可多要一次验证码
  const captchaEnabled = data.captchaEnabled !== false

  const { data: site } = useQuery({
    queryKey: ['settings', 'public'],
    queryFn: () => api.get<PublicSettings>('/settings/public', undefined, { silent: true }).catch(() => ({}) as PublicSettings),
    staleTime: 5 * 60_000,
  })
  const name = site?.siteName || DEFAULT_NAME
  const logoUrl = site?.logoUrl || undefined
  const copyright = site?.copyright || t('loginPage.defaultCopyright', { year: new Date().getFullYear(), name })
  const demo = useDemoMode()
  const demoAccount = useDemoAccount()
  // 「填入演示账号」按钮的计数：变化时让 PasswordForm 重新预填（用户清空后再填回去）
  const [demoFill, setDemoFill] = useState(0)

  if (token && !continuing && !challenge && !continuationError) return <Navigate to={redirect} replace />

  const done = () => navigate(redirect, { replace: true })
  const onForgot = data.forgotEnabled ? () => setForgotOpen(true) : undefined
  const passkeyButton = data.passkeyEnabled === true && passkeySupported() ? (
    <Button
      type="button"
      variant="outline"
      className="mt-4 w-full"
      disabled={passkeyBusy}
      onClick={() => {
        setPasskeyBusy(true)
        loginWithPasskey()
          .then((step) => {
            if ('challenge' in step) setChallenge(step.challenge)
            else {
              setChallenge(null)
              done()
            }
          })
          .catch((error: unknown) => {
            toast.error(error instanceof ApiError && error.message ? error.message : t('login.passkeyFailed'))
          })
          .finally(() => setPasskeyBusy(false))
      }}
    >
      <Fingerprint aria-hidden="true" />
      {passkeyBusy ? t('login.passkeyBusy') : t('login.passkeyButton')}
    </Button>
  ) : null

  return (
    <div className="relative flex min-h-dvh flex-col bg-background lg:h-dvh lg:flex-row lg:overflow-hidden">
      {/* 深色：整页铺同一族品牌渐变，斜切线两侧同色（亮色不渲染，保持蓝色斜切面板）。
          定位元素按 DOM 顺序绘制，后续 BrandPanel 与右栏都带 relative 才能盖住这层。 */}
      <div className="login-page-bg absolute inset-0 hidden lg:dark:block" aria-hidden="true" />
      {/* 深色右栏层次：表单侧淡点阵 + 右下冷光晕，让右半区不再是一整块死黑。
          与 .login-page-bg 同作用域（仅 lg 深色），亮色不渲染；inset-e-/end- 在 RTL 下自动翻到表单侧。 */}
      <div className="pointer-events-none absolute inset-0 hidden lg:dark:block" aria-hidden="true">
        <div className="login-depth-dots absolute inset-e-0 top-0 h-full w-1/2" />
        <div className="login-depth-glow absolute -bottom-40 -end-40 size-148 rounded-full" />
      </div>
      <BrandPanel name={name} logoUrl={logoUrl} copyright={copyright} />

      <div className="relative flex flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 px-5 pt-5 lg:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark name={name} logoUrl={logoUrl} className="size-10 shrink-0 rounded-xl" iconClassName="size-5" />
            <span className="truncate text-lg font-semibold text-foreground">{name}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <LanguageSwitch />
            <ThemeToggle />
          </div>
        </header>

        <div className="hidden items-center justify-end gap-1 px-4 pt-5 lg:flex">
          <LanguageSwitch />
          <ThemeToggle />
        </div>

        {/* lg 起右栏钉在视口内自己滚动（切滑块验证把表单撑高时左侧品牌面板不动）：
            滚动容器里 items-center 会把超高内容顶部裁到够不着，改 items-start + 内容 my-auto */}
        <main className="flex flex-1 items-center justify-center px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-4 lg:min-h-0 lg:overflow-y-auto lg:items-start lg:pb-12">
          <div className="w-full max-w-sm lg:my-auto">
            <BrandMark name={name} logoUrl={logoUrl} className="mb-8 hidden size-10 rounded-xl lg:flex" iconClassName="size-5" />
            <div className="mb-8">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-3xl font-bold tracking-tight text-foreground">
                  {registering ? t('login.register.title') : t('loginPage.welcome')}
                </h1>
                {demo && <Badge variant="warning">{t('loginPage.demoBadge')}</Badge>}
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                {registering ? t('login.register.welcomeHint') : t('loginPage.welcomeHint')}
              </p>
            </div>
            {continuationError && <p role="alert" className="mb-4 text-sm text-destructive">{continuationError.message || t('login.otpFailed')}</p>}

            {registering ? (
              <RegisterForm
                onSuccess={done}
                onLogin={() => setRegistering(false)}
                onChallenge={setChallenge}
                captchaEnabled={captchaEnabled}
                social={<SocialLogin providers={data.registerProviders ?? []} redirect={redirect} intent="register" />}
              />
            ) : methodsPending ? (
              // 登录方式还没落到手里：给骨架，不给一副看起来可以直接提交、又没有验证码的表单
              <div className="space-y-5" role="status" aria-busy="true">
                <span className="sr-only">{t('login.methodsLoading')}</span>
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            ) : methodsFailed ? (
              <div role="alert" className="space-y-4">
                <p className="text-sm text-destructive">{t('login.methodsFailed')}</p>
                <Button variant="outline" className="w-full" onClick={() => void refetchMethods()}>
                  {t('login.methodsRetry')}
                </Button>
              </div>
            ) : (
              <>
                {demoAccount && (
                  <div className="mb-6 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
                    <p className="text-muted-foreground">{t('loginPage.demoAccountHint')}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <code className="text-xs font-semibold text-foreground">{demoAccount.account} / {demoAccount.password}</code>
                      <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setDemoFill((n) => n + 1)}>
                        {t('loginPage.demoFill')}
                      </Button>
                    </div>
                  </div>
                )}
                {/* min-w-0：fieldset 的 UA 默认 min-width:min-content 会被滑块组件
                    固定 384px 的图片宽撑破（手机窄屏整页横向溢出），放开让它随容器收缩 */}
                <fieldset disabled={continuing || challenge !== null} className="min-w-0">
                {methods.length > 1 ? (
                  <Tabs
                    value={activeMethod}
                    className="grid"
                    onValueChange={(v) => {
                      setPreferredMethod(v)
                      try {
                        localStorage.setItem(METHOD_KEY, v)
                      } catch {
                        // 隐私模式 / 存储被禁用：只在本次页面内记住
                      }
                    }}
                  >
                    {/* 两个面板 forceMount 常驻并叠进同一个 grid 格：容器高度恒等于较高的那个表单，
                        切换 tab 时下面的通行密钥/社交登录/注册入口不上下跳，已输入的内容也得以保留。
                        inactive 用 invisible 而不是 hidden——display:none 不占位，高度稳定性就没了 */}
                    <TabsList className="grid w-full grid-cols-2 [grid-area:1/1]">
                      {methods.map((m) => (
                        <TabsTrigger key={m} value={m} className="min-h-9 md:min-h-0">
                          {t(m === 'password' ? 'login.tabPassword' : 'login.tabPhone')}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                    <TabsContent value="password" forceMount className="mt-6 [grid-area:2/1] data-[state=inactive]:invisible">
                      <PasswordForm onSuccess={done} onChallengeChange={onPasswordChallengeChange} onChallenge={setChallenge} demoCredentials={demoAccount} fillNonce={demoFill} />
                    </TabsContent>
                    <TabsContent value="phone" forceMount className="mt-6 [grid-area:2/1] data-[state=inactive]:invisible">
                      <PhoneForm onSuccess={done} onChallenge={setChallenge} captchaEnabled={captchaEnabled} />
                    </TabsContent>
                  </Tabs>
                ) : methods[0] === 'phone' ? (
                  <PhoneForm onSuccess={done} onChallenge={setChallenge} captchaEnabled={captchaEnabled} />
                ) : methods[0] === 'password' ? (
                  <PasswordForm onSuccess={done} onChallengeChange={onPasswordChallengeChange} onChallenge={setChallenge} demoCredentials={demoAccount} fillNonce={demoFill} />
                ) : null}

                {passkeyButton}
                {onForgot && (
                  <div className={`mt-2 flex justify-end ${activeMethod === 'password' && !passwordChallenging ? '' : 'invisible'}`}>
                    <Button type="button" variant="link" className="h-auto p-0" onClick={onForgot}>
                      {t('login.forgotPassword')}
                    </Button>
                  </div>
                )}
                <SocialLogin providers={data.providers} redirect={redirect} />
                {loginPanels.map((Panel, i) => (
                  <Panel key={i} />
                ))}
                {data.registerEnabled ? (
                  <p className="mt-6 text-center text-sm text-muted-foreground">
                    {t('login.register.noAccount')}{' '}
                    <button
                      type="button"
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      onClick={() => { setRegistering(true); setForgotOpen(false) }}
                    >
                      {t('login.register.toRegister')}
                    </button>
                  </p>
                ) : null}
              </fieldset>
              </>
            )}

            <p className="mt-8 text-center text-xs text-muted-foreground lg:hidden">{copyright}</p>
          </div>
        </main>
      </div>

      <ForgotPasswordDialog open={forgotOpen} onOpenChange={setForgotOpen} channels={data.forgotChannels} />
      <SecondFactorDialog challenge={challenge} onChallenge={setChallenge} onVerified={() => { setChallenge(null); done() }} onCancel={() => {
        setChallenge(null)
        setContinuationNext(null)
      }} />
    </div>
  )
}
