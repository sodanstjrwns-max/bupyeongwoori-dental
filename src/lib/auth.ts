// =============================================================
// 인증 유틸 (Cloudflare Workers, Web Crypto API 사용)
// =============================================================
import type { Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'

export type Bindings = {
  DB: D1Database
  R2?: R2Bucket
  KV?: KVNamespace
  ADMIN_EMAIL?: string
  ADMIN_PASSWORD?: string
}

const toHex = (buf: ArrayBuffer | Uint8Array) =>
  Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('')

const fromHex = (hex: string) => new Uint8Array((hex.match(/../g) ?? []).map((h) => parseInt(h, 16)))

// SHA-256 — 관리자 쿠키 서명과 예전 회원 비밀번호 확인에만 쓴다. 새 비밀번호 저장에는 쓰지 않는다.
export async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
}

// 상수시간 문자열 비교 (타이밍 공격 방어)
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

// -------------------------------------------------------------
// 회원 비밀번호 저장 형식 (users.password_hash)
//   pbkdf2$반복$소금$값         지금 형식
//   pbkdf2-sha256$반복$소금$값  예전 값(SHA-256)을 비밀번호 없이 한 번 더 감싼 것
//   64자리 16진수               예전 형식 (2026-12 이전, 소금 없는 SHA-256)
// 뒤의 두 형식은 로그인에 성공할 때 지금 형식으로 바꿔 저장한다.
// -------------------------------------------------------------
const PBKDF2_ITERATIONS = 100_000 // Cloudflare Workers 가 허용하는 최댓값

async function pbkdf2Hex(text: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(text), 'PBKDF2', false, ['deriveBits'])
  return toHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256))
}

// 새 비밀번호 저장 값
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${await pbkdf2Hex(password, salt, PBKDF2_ITERATIONS)}`
}

// 저장 값과 대조. outdated 면 비밀번호는 맞지만 지금 형식으로 바꿔 저장해야 한다.
export async function verifyPassword(
  password: string,
  stored: string | null | undefined
): Promise<{ ok: boolean; outdated: boolean }> {
  const value = stored ?? ''
  const m = /^(pbkdf2|pbkdf2-sha256)\$([1-9]\d{0,5})\$([0-9a-f]{32})\$([0-9a-f]{64})$/.exec(value)
  if (m && Number(m[2]) <= PBKDF2_ITERATIONS) {
    const wrapped = m[1] === 'pbkdf2-sha256'
    const input = wrapped ? await sha256Hex(password) : password
    const ok = timingSafeEqual(await pbkdf2Hex(input, fromHex(m[3]), Number(m[2])), m[4])
    return { ok, outdated: ok && (wrapped || Number(m[2]) < PBKDF2_ITERATIONS) }
  }
  if (/^[0-9a-f]{64}$/.test(value) && timingSafeEqual(await sha256Hex(password), value)) {
    return { ok: true, outdated: true }
  }
  // 없는 계정·틀린 비밀번호: 응답 시간으로 가입 여부가 드러나지 않게 같은 만큼 계산한 뒤 거절한다
  await pbkdf2Hex(password, new Uint8Array(16), PBKDF2_ITERATIONS)
  return { ok: false, outdated: false }
}

// 랜덤 토큰 (세션용)
export function generateToken(bytes: number = 32): string {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

// 세션 토큰 → 사용자
export async function getUserFromSession(c: Context<{ Bindings: Bindings }>) {
  const token = getCookie(c, 'session')
  if (!token) return null
  try {
    const row = await c.env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.phone, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > datetime('now')
       LIMIT 1`
    )
      .bind(token)
      .first<{ id: number; email: string; name: string; phone: string; role: string }>()
    return row ?? null
  } catch (e) {
    return null
  }
}

// 세션 생성
export async function createSession(
  c: Context<{ Bindings: Bindings }>,
  userId: number
): Promise<string> {
  const token = generateToken()
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30) // 30일
  await c.env.DB.prepare(
    `INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)`
  )
    .bind(token, userId, expiresAt.toISOString().replace('T', ' ').slice(0, 19))
    .run()
  setCookie(c, 'session', token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
    secure: true,
  })
  return token
}

// 세션 제거
export async function destroySession(c: Context<{ Bindings: Bindings }>) {
  const token = getCookie(c, 'session')
  if (token) {
    try {
      await c.env.DB.prepare(`DELETE FROM sessions WHERE token = ?`).bind(token).run()
    } catch {}
  }
  deleteCookie(c, 'session', { path: '/' })
}

// 관리자 체크
export async function requireAdmin(c: Context<{ Bindings: Bindings }>) {
  const user = await getUserFromSession(c)
  if (!user || user.role !== 'admin') return null
  return user
}

// 이메일 형식
export function isValidEmail(e: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)
}

// 전화번호 정규화 (숫자만)
export function normalizePhone(p: string): string {
  return p.replace(/[^0-9]/g, '')
}

// 전화 형식 (010-0000-0000)
export function formatPhone(p: string): string {
  const n = normalizePhone(p)
  if (n.length === 11) return `${n.slice(0, 3)}-${n.slice(3, 7)}-${n.slice(7)}`
  if (n.length === 10) return `${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6)}`
  return p
}
