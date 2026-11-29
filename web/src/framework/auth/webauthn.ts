// 通行密钥（WebAuthn）浏览器端工具：base64url 编解码 + navigator.credentials 结果序列化。
// 后端（core/auth/webauthn.go）以 base64url 收发所有二进制字段；options 里的 publicKey
// 直接取自后端返回的 options.publicKey（协议库已按 WebAuthn L3 形状下发）。

export function passkeySupported(): boolean {
  if (typeof window === 'undefined' || !window.isSecureContext || !window.PublicKeyCredential) return false
  const host = window.location.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (!host || host.includes(':') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false
  return true
}

function pad(s: string): string {
  return s.length % 4 ? s + '='.repeat(4 - (s.length % 4)) : s
}

export function b64urlToBuffer(s: string): ArrayBuffer {
  const bin = atob(pad(s.replace(/-/g, '+').replace(/_/g, '/')))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}

export function bufToB64url(b: ArrayBuffer): string {
  const bytes = new Uint8Array(b)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

interface WebAuthnResponseMap {
  authenticatorData?: ArrayBuffer
  clientDataJSON: ArrayBuffer
  signature?: ArrayBuffer
  userHandle?: ArrayBuffer | null
  attestationObject?: ArrayBuffer
  transports?: string[]
}

interface SerializedCredential {
  id: string
  rawId: string
  type: string
  response: Record<string, string | string[] | null>
  clientExtensionResults?: Record<string, unknown>
  authenticatorAttachment?: string
}

function base(cred: PublicKeyCredential): SerializedCredential {
  const res = cred.response as WebAuthnResponseMap
  return {
    id: cred.id,
    rawId: bufToB64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: bufToB64url(res.clientDataJSON),
      userHandle: res.userHandle ? bufToB64url(res.userHandle) : null,
    },
  }
}

/** navigator.credentials.get() 的结果 → 后端 /auth/webauthn/login/finish 的 credential 载荷 */
export function serializeAssertion(cred: PublicKeyCredential): SerializedCredential {
  const res = cred.response as WebAuthnResponseMap
  const out = base(cred)
  out.response.authenticatorData = res.authenticatorData ? bufToB64url(res.authenticatorData) : ''
  out.response.signature = res.signature ? bufToB64url(res.signature) : ''
  return out
}

/** navigator.credentials.create() 的结果 → 后端 /auth/webauthn/register/finish 的 credential 载荷 */
export function serializeCreation(cred: PublicKeyCredential): SerializedCredential {
  const res = cred.response as WebAuthnResponseMap
  const out = base(cred)
  out.response.attestationObject = res.attestationObject ? bufToB64url(res.attestationObject) : ''
  out.response.transports = res.transports ?? []
  return out
}

interface SerializedOptions {
  publicKey: {
    challenge: string
    rp?: { id?: string; name?: string }
    user?: { id: string; name?: string; displayName?: string }
    excludeCredentials?: { id: string; transports?: string[] }[]
    pubKeyCredParams?: { type: string; alg: number }[]
    authenticatorSelection?: Record<string, unknown>
    attestation?: string
    timeout?: number
    userVerification?: string
    [k: string]: unknown
  }
}

/** 把后端下发的 publicKey 选项转成 navigator.credentials 需要的形状（b64url 字符串 → ArrayBuffer） */
export function assertionOptionsToNative(options: SerializedOptions['publicKey']): PublicKeyCredentialRequestOptions {
  return {
    challenge: b64urlToBuffer(options.challenge),
    rpId: typeof options.rpId === 'string' ? options.rpId : undefined,
    timeout: typeof options.timeout === 'number' ? options.timeout : undefined,
    userVerification: (options.userVerification as PublicKeyCredentialRequestOptions['userVerification']) ?? 'preferred',
  }
}

export function creationOptionsToNative(options: SerializedOptions['publicKey']): PublicKeyCredentialCreationOptions {
  return {
    challenge: b64urlToBuffer(options.challenge),
    rp: options.rp as PublicKeyCredentialCreationOptions['rp'],
    user: {
      id: b64urlToBuffer(options.user?.id ?? ''),
      name: options.user?.name ?? '',
      displayName: options.user?.displayName ?? '',
    },
    pubKeyCredParams: options.pubKeyCredParams as PublicKeyCredentialCreationOptions['pubKeyCredParams'],
    timeout: typeof options.timeout === 'number' ? options.timeout : undefined,
    excludeCredentials: (options.excludeCredentials ?? []).map((c) => ({
      type: 'public-key' as const,
      id: b64urlToBuffer(c.id),
      transports: c.transports as PublicKeyCredentialDescriptor['transports'],
    })),
    authenticatorSelection: options.authenticatorSelection as PublicKeyCredentialCreationOptions['authenticatorSelection'],
    attestation: (options.attestation as PublicKeyCredentialCreationOptions['attestation']) ?? 'none',
  }
}
