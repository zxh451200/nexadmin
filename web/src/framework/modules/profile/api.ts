import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { startOAuthBind } from '@/framework/auth/oauth'
import { useAuth } from '@/framework/auth/useAuth'
import { collectAllPages } from '@/framework/components/export/ExportCsvButton'
import { creationOptionsToNative, serializeCreation } from '@/framework/auth/webauthn'
import { api, tokenStore } from '@/framework/request/http'

export interface Profile {
  id: string
  username: string
  nickname: string
  avatar?: string
  gender: '0' | '1' | '2'
  phone?: string
  email?: string
  province?: string
  city?: string
  district?: string
  address?: string
  bio?: string
}

export type ProfileInput = Omit<Profile, 'id' | 'username' | 'phone'>

export interface ProviderBinding {
  key: 'wecom' | 'dingtalk' | 'feishu' | 'google' | 'github'
  name: string
  bound: boolean
  externalName?: string
  boundAt?: string
}

export interface Bindings {
  phone?: string
  email?: string
  providers: ProviderBinding[]
}

export interface LoginSession {
  id: string
  device: 'web' | 'mobile' | 'tablet' | 'other'
  browser?: string
  os?: string
  ip: string
  location?: string
  loginAt: string
  lastActiveAt: string
  current: boolean
}

export function useProfile() {
  return useQuery({ queryKey: ['profile', 'me'], queryFn: () => api.get<Profile>('/profile') })
}

export function useUpdateProfile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: ProfileInput) => api.put<Profile>('/profile', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profile', 'me'] })
      void useAuth.getState().fetchMe().catch(() => undefined)
    },
  })
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (body: { oldPassword: string; newPassword: string }) =>
      api.put<{ accessToken: string; refreshToken: string }>('/profile/password', body),
    onSuccess: (pair) => {
      tokenStore.set(pair.accessToken, pair.refreshToken)
      useAuth.setState({ token: pair.accessToken })
    },
  })
}

export function useBindings() {
  return useQuery({ queryKey: ['profile', 'bindings'], queryFn: () => api.get<Bindings>('/profile/bindings') })
}

export function useSendSmsCode() {
  return useMutation({ mutationFn: (phone: string) => api.post<null>('/auth/sms-code', { phone }) })
}

export function useBindPhone() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { phone: string; code: string }) => api.post<null>('/profile/bindings/phone', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profile'] })
    },
  })
}

export function useSendEmailCode() {
  return useMutation({ mutationFn: (email: string) => api.post<{ cooldown: number }>('/auth/email-code', { email }, { silent: true }) })
}

export function useBindEmail() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { email: string; code: string }) => api.post<null>('/profile/bindings/email', body, { silent: true }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profile'] })
    },
  })
}

export function useUnbindEmail() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.del('/profile/bindings/email'),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['profile'] })
    },
  })
}

/** 发起第三方绑定：服务端返回授权地址，调用方整页跳转；授权回来后由 /login/oauth/:provider 页完成绑定 */
export function useBindProvider() {
  return useMutation({ mutationFn: (key: string) => startOAuthBind(key) })
}

/** key 为 'phone' 或第三方 provider key */
export function useUnbind() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (key: string) => api.del<null>(`/profile/bindings/${key}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profile'] }),
  })
}

export function useSessions() {
  return useQuery({ queryKey: ['profile', 'sessions'], queryFn: () => api.get<LoginSession[]>('/profile/sessions') })
}

export function useKickSession() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.del<null>(`/profile/sessions/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profile', 'sessions'] }),
  })
}

export type TokenScope = 'read' | 'write'

export interface AccessToken {
  id: string
  name: string
  scope: TokenScope
  /** 如 nxp_ab12，仅用于识别 */
  prefix: string
  /** 窗口内最大请求数；0 = 不限流 */
  rateLimit: number
  rateWindowSec: number
  lastUsedAt?: string | null
  /** 空 = 永不过期 */
  expiresAt?: string | null
  createdAt: string
}

/** 创建成功时额外返回 token 明文，只显示一次 */
export type AccessTokenCreated = AccessToken & { token: string }

export interface AccessTokenInput {
  name: string
  scope: TokenScope
  expiresAt?: string
  /** 窗口内最大请求数；0 = 不限流 */
  rateLimit?: number
  /** 限流窗口（秒），默认 60 */
  rateWindowSec?: number
}

export function useAccessTokens() {
  return useQuery({ queryKey: ['profile', 'tokens'], queryFn: () => api.get<AccessToken[]>('/profile/tokens') })
}

export function useCreateAccessToken() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: AccessTokenInput) => api.post<AccessTokenCreated>('/profile/tokens', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profile', 'tokens'] }),
  })
}

export function useRevokeAccessToken() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.del<null>(`/profile/tokens/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profile', 'tokens'] }),
  })
}

export function useRevokeAccessTokens() {
  const qc = useQueryClient()
  return useMutation({
    // 路径写静态字面量：contract_check 靠静态解析这里的第一个实参对照后端路由
    mutationFn: (ids: string[]) => api.del<{ deleted: number }>('/profile/tokens', { ids: ids.join(',') }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profile', 'tokens'] }),
  })
}

/** 导出用：令牌列表接口本身不分页（一次返回自己的全部令牌），
 *  这里照样走 collectAllPages —— 把裸数组归一成信封后第一页就到底，
 *  既不新增后端端点，也不新增权限码（作用域仍是「自己的令牌」）。 */
export const fetchAllAccessTokens = () =>
  collectAllPages<AccessToken>(async (page, pageSize) => {
    const res = await api.get<AccessToken[]>('/profile/tokens', { page, pageSize })
    const list = res ?? []
    return { list, total: list.length }
  })

// ---- 两步验证（TOTP 插件：/plugins/totp/*，登录即可，自己的数据自己读写）----

export interface TotpStatus {
  enrolled: boolean
  enabled: boolean
  recoveryLeft: number
}

export interface TotpConfirmResult {
  recoveryCodes: string[]
}

export function useTotpStatus() {
  return useQuery({ queryKey: ['profile', 'twofactor'], queryFn: () => api.get<TotpStatus>('/plugins/totp/status') })
}

export function useTotpEnroll() {
  return useMutation({
    mutationFn: () => api.post<{ secret: string; uri: string }>('/plugins/totp/enroll', {}),
  })
}

export function useTotpConfirm() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (code: string) => api.post<TotpConfirmResult>('/plugins/totp/confirm', { code }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profile', 'twofactor'] }),
  })
}

export function useTotpRegenRecovery() {
  return useMutation({
    mutationFn: () => api.post<TotpConfirmResult>('/plugins/totp/recovery-codes', {}),
  })
}

export function useTotpDisable() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { code: string; password: string }) => api.post<null>('/plugins/totp/disable', body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['profile', 'twofactor'] }),
  })
}

// ---- 通行密钥（passkey / WebAuthn）----

export interface PasskeyCredential {
  id: string
  name: string
  lastUsedAt?: string | null
  createdAt: string
}

const WA_KEY = ['profile', 'webauthn'] as const

export function useWebAuthnCredentials() {
  return useQuery({ queryKey: WA_KEY, queryFn: () => api.get<PasskeyCredential[]>('/auth/webauthn/credentials', undefined, { silent: true }) })
}

/** begin → 弹通行密钥注册（resident key）→ finish；失败时错误已由请求层静音，调用方就地提示 */
export function useRegisterPasskey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (name: string) => {
      const begin = await api.post<{ challengeId: string; options: { publicKey: Parameters<typeof creationOptionsToNative>[0] } }>(
        '/auth/webauthn/register/begin', undefined, { silent: true },
      )
      const credential = (await navigator.credentials.create({ publicKey: creationOptionsToNative(begin.options.publicKey) })) as PublicKeyCredential | null
      if (!credential) throw new Error('passkey aborted')
      return api.post<PasskeyCredential>(
        '/auth/webauthn/register/finish',
        { challengeId: begin.challengeId, name, credential: serializeCreation(credential) },
        { silent: true },
      )
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: WA_KEY }),
  })
}

export function useDeletePasskey() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.del(`/auth/webauthn/credentials/${encodeURIComponent(id)}`, undefined, { silent: true }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: WA_KEY }),
  })
}
