// 회원 비밀번호 저장 방식 검사 — 로컬 전용(운영 DB 를 쓰지 않는다)
//   npm run build && node tests/password.mjs
// 임시 폴더에 빈 D1 을 만들고 wrangler pages dev 를 띄워 실제 요청으로 확인한다.
import { spawn, execFileSync } from 'node:child_process'
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PORT = 8794
const BASE = `http://localhost:${PORT}`
const dir = mkdtempSync(join(tmpdir(), 'woori-pw-'))
const sha = (s) => createHash('sha256').update(s).digest('hex')
const adminPw = randomBytes(12).toString('hex')

let pass = 0
const fails = []
const ok = (name, cond, info = '') => {
  if (cond) pass++
  else fails.push(`${name} ${info}`)
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name}`)
}

const d1 = (...args) =>
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'bupyeongwoori-production', '--local', '--persist-to', dir, '--json', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
const sql = (q) => JSON.parse(d1('--command', q))[0].results
const stored = (email) => sql(`SELECT password_hash FROM users WHERE email = '${email}'`)[0]?.password_hash

const post = (path, body, cookie) =>
  fetch(BASE + path, {
    method: 'POST',
    body: new URLSearchParams(body),
    redirect: 'manual',
    headers: cookie ? { Cookie: cookie } : {},
  })
const cookieOf = (r) => (r.headers.get('set-cookie') ?? '').split(';')[0]
const login = (email, password) => post('/api/auth/login', { email, password })
const NEW = /^pbkdf2\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/
const matches = (value, password) => {
  const [, iter, salt, hash] = value.split('$')
  return pbkdf2Sync(password, Buffer.from(salt, 'hex'), Number(iter), 32, 'sha256').toString('hex') === hash
}

// ---------- 준비: 빈 DB + 예전 형식 회원 ----------
d1('--file', 'migrations/0001_initial_schema.sql')
const salt = randomBytes(16)
const wrapped = `pbkdf2-sha256$100000$${salt.toString('hex')}$${pbkdf2Sync(sha('wrapped-pass-1'), salt, 100000, 32, 'sha256').toString('hex')}`
const seed = [
  ['old@example.com', sha('old-pass-1234'), 'member'],
  ['oldadmin@example.com', sha('old-admin-1234'), 'admin'],
  ['change@example.com', sha('change-pass-1'), 'member'],
  ['wrapped@example.com', wrapped, 'member'],
  ['dormant@example.com', sha('dormant-pass-1'), 'member'],
  ['broken@example.com', 'pbkdf2$999999$00$00', 'member'],
  ['empty@example.com', '', 'member'],
]
const seedFile = join(dir, 'seed-test.sql')
writeFileSync(
  seedFile,
  seed.map(([e, h, r]) => `INSERT INTO users (email, phone, name, password_hash, role, agreed_privacy) VALUES ('${e}', '01000000000', '검사', '${h}', '${r}', 1);`).join('\n')
)
d1('--file', seedFile)

const server = spawn(
  'npx',
  ['wrangler', 'pages', 'dev', 'dist', '--port', String(PORT), '--persist-to', dir, '--binding', `ADMIN_PASSWORD=${adminPw}`],
  { stdio: 'ignore', detached: true }
)
try {
  let up = false
  for (let i = 0; i < 60 && !up; i++) {
    up = await fetch(BASE + '/login').then((r) => r.ok, () => false)
    if (!up) await new Promise((r) => setTimeout(r, 1000))
  }
  if (!up) throw new Error('로컬 서버가 뜨지 않음')

  // ---------- 새 가입 ----------
  const form = { name: '검사', phone: '010-0000-0000', agreed_privacy: '1' }
  let r = await post('/api/auth/signup', { ...form, email: 'new@example.com', password: 'same-pass-99' })
  ok('새 가입 200', r.status === 200 && (await r.json()).ok)
  r = await post('/api/auth/signup', { ...form, email: 'new2@example.com', password: 'same-pass-99' })
  const a = stored('new@example.com')
  const b = stored('new2@example.com')
  ok('새 가입은 새 형식으로 저장', NEW.test(a) && matches(a, 'same-pass-99'))
  ok('같은 비밀번호라도 저장 값이 다름', NEW.test(b) && a !== b)
  ok('새 회원 로그인', (await login('new@example.com', 'same-pass-99')).status === 200)
  ok('새 회원 틀린 비밀번호 401', (await login('new@example.com', 'same-pass-98')).status === 401)
  ok('로그인해도 새 형식 값은 그대로', stored('new@example.com') === a)
  ok('중복 가입 409', (await post('/api/auth/signup', { ...form, email: 'new@example.com', password: 'other-pass-1' })).status === 409)

  // ---------- 예전 형식 회원 ----------
  ok('예전 회원 틀린 비밀번호 401', (await login('old@example.com', 'old-pass-1235')).status === 401)
  ok('틀린 비밀번호로는 값이 안 바뀜', stored('old@example.com') === sha('old-pass-1234'))
  ok('저장된 해시 자체로는 로그인 불가', (await login('old@example.com', sha('old-pass-1234'))).status === 401)
  r = await login('old@example.com', 'old-pass-1234')
  ok('예전 회원 그대로 로그인', r.status === 200)
  const me = await fetch(BASE + '/api/auth/me', { headers: { Cookie: cookieOf(r) } }).then((x) => x.json())
  ok('로그인 상태 유지', me.logged === true && me.user.email === 'old@example.com')
  const up1 = stored('old@example.com')
  ok('로그인 뒤 새 형식으로 전환', NEW.test(up1) && matches(up1, 'old-pass-1234'))
  ok('전환 뒤 다시 로그인', (await login('old@example.com', 'old-pass-1234')).status === 200)
  ok('전환 뒤 틀린 비밀번호 401', (await login('old@example.com', 'old-pass-1235')).status === 401)
  ok('예전 관리자 권한 회원도 로그인', (await login('OldAdmin@example.com', 'old-admin-1234')).status === 200)
  ok('권한은 그대로', sql(`SELECT role FROM users WHERE email = 'oldadmin@example.com'`)[0].role === 'admin')

  // ---------- 감싼 형식 ----------
  ok('감싼 값 틀린 비밀번호 401', (await login('wrapped@example.com', 'wrapped-pass-2')).status === 401)
  ok('감싼 값 속 해시로는 로그인 불가', (await login('wrapped@example.com', sha('wrapped-pass-1'))).status === 401)
  ok('감싼 값 로그인', (await login('wrapped@example.com', 'wrapped-pass-1')).status === 200)
  ok('감싼 값도 새 형식으로 전환', NEW.test(stored('wrapped@example.com')))

  // ---------- 거절해야 하는 경우 ----------
  ok('없는 계정 401', (await login('nobody@example.com', 'whatever-123')).status === 401)
  ok('깨진 값 401', (await login('broken@example.com', 'whatever-123')).status === 401)
  ok('빈 값 401', (await login('empty@example.com', '')).status === 401)

  // ---------- 비밀번호 변경 (예전 형식 회원이 로그인 → 변경) ----------
  const session = cookieOf(await login('change@example.com', 'change-pass-1'))
  const change = (current, next, confirm = next) => post('/mypage/password', { current, next, confirm }, session)
  const note = (x) => decodeURIComponent(x.headers.get('location') ?? '')
  const before = stored('change@example.com')
  ok('현재 비밀번호가 틀리면 변경 거절', note(await change('wrong-pass-1', 'next-pass-22')).includes('현재 비밀번호가 올바르지'))
  ok('거절되면 값이 그대로', stored('change@example.com') === before)
  ok('비밀번호 변경', note(await change('change-pass-1', 'next-pass-22')).includes('변경되었습니다'))
  ok('변경 값도 새 형식', NEW.test(stored('change@example.com')) && matches(stored('change@example.com'), 'next-pass-22'))
  ok('새 비밀번호로 로그인', (await login('change@example.com', 'next-pass-22')).status === 200)
  ok('옛 비밀번호는 401', (await login('change@example.com', 'change-pass-1')).status === 401)

  // ---------- 한꺼번에 감싸기 (오래 로그인하지 않은 회원) ----------
  const wrapAll = (...args) => execFileSync('node', ['scripts/wrap-legacy-passwords.mjs', '--local', '--persist-to', dir, ...args], { encoding: 'utf8' })
  const others = stored('new@example.com')
  ok('확인만 할 때는 대상 1명·값 그대로', wrapAll().includes('예전 형식 1명') && stored('dormant@example.com') === sha('dormant-pass-1'))
  ok('전환 뒤 예전 형식 0명', wrapAll('--apply').includes('전환 뒤 예전 형식 0명'))
  ok('감싼 형식으로 저장', /^pbkdf2-sha256\$100000\$/.test(stored('dormant@example.com')))
  ok('다른 회원 값은 그대로', stored('new@example.com') === others)
  ok('감싼 회원 틀린 비밀번호 401', (await login('dormant@example.com', 'dormant-pass-2')).status === 401)
  ok('감싼 회원 쓰던 비밀번호로 로그인', (await login('dormant@example.com', 'dormant-pass-1')).status === 200)
  ok('감싼 회원도 로그인 뒤 새 형식', NEW.test(stored('dormant@example.com')))

  // ---------- 관리자: 쿠키 값이 예전과 같아야 이미 로그인한 관리자가 풀리지 않는다 ----------
  r = await post('/admin/login', { password: adminPw })
  const adminCookie = cookieOf(r)
  ok('관리자 로그인', r.status === 302 && r.headers.get('location') === '/admin')
  ok('관리자 쿠키 값이 예전 계산과 같음', adminCookie === `admin_token=${sha(adminPw + '|admin-cookie-v1')}`)
  r = await post('/admin/login', { password: adminPw + 'x' })
  ok('관리자 틀린 비밀번호 거절', note(r).includes('올바르지 않습니다') && !r.headers.get('set-cookie'))
  const admin = (cookie) => fetch(BASE + '/admin', { redirect: 'manual', headers: { Cookie: cookie } })
  ok('관리자 쿠키로 열림', (await admin(adminCookie)).status !== 302)
  ok('가짜 관리자 쿠키 거절', (await admin('admin_token=' + '0'.repeat(64))).status === 302)
} finally {
  try { process.kill(-server.pid) } catch {}
}

console.log(`\n통과 ${pass} / 실패 ${fails.length}`)
for (const f of fails) console.log(' -', f)
process.exit(fails.length ? 1 : 0)
