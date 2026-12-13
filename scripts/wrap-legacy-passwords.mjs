// 예전 형식(소금 없는 SHA-256) 회원 비밀번호를 로그인 없이 한꺼번에 강한 형식으로 감싼다.
// 원래 비밀번호는 알 수 없고 알 필요도 없다. 회원은 쓰던 비밀번호로 그대로 로그인한다.
//
//   node scripts/wrap-legacy-passwords.mjs --remote           대상 수만 확인(바꾸지 않음)
//   node scripts/wrap-legacy-passwords.mjs --remote --apply   실제 전환
//   (로컬 검사용: --local --persist-to <폴더>)
//
// 주의: verifyPassword 가 들어간 버전이 운영에 배포된 뒤에만 --remote --apply 한다.
//       그 전 버전은 감싼 값을 읽지 못해 로그인이 막힌다.
import { execFileSync } from 'node:child_process'
import { pbkdf2Sync, randomBytes } from 'node:crypto'
import { mkdtempSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const apply = argv.includes('--apply')
const where = argv.filter((a) => a !== '--apply')
if (where[0] !== '--remote' && where[0] !== '--local') {
  console.error('--remote 또는 --local 을 지정하세요')
  process.exit(2)
}
const ITERATIONS = 100_000 // src/lib/auth.ts 의 PBKDF2_ITERATIONS 와 같은 값

const d1 = (...args) =>
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'bupyeongwoori-production', ...where, '--json', '--yes', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
// --remote --file 은 --json 이어도 진행 표시가 섞여 나오므로 조회(--command) 결과만 JSON 으로 읽는다
const query = (sql) => JSON.parse(d1('--command', sql))[0].results
const LEGACY = `length(password_hash) = 64 AND password_hash NOT GLOB '*[^0-9a-f]*'`

const rows = query(`SELECT id, password_hash FROM users WHERE ${LEGACY}`)
console.log(`예전 형식 ${rows.length}명`)
if (!apply || !rows.length) process.exit(0)

// 사이에 본인이 로그인해 이미 바뀐 회원은 건드리지 않도록 예전 값이 그대로일 때만 바꾼다
const statements = rows.map(({ id, password_hash }) => {
  const salt = randomBytes(16)
  const value = `pbkdf2-sha256$${ITERATIONS}$${salt.toString('hex')}$${pbkdf2Sync(password_hash, salt, ITERATIONS, 32, 'sha256').toString('hex')}`
  return `UPDATE users SET password_hash = '${value}' WHERE id = ${Number(id)} AND password_hash = '${password_hash}';`
})
const file = join(mkdtempSync(join(tmpdir(), 'woori-wrap-')), 'wrap.sql')
writeFileSync(file, statements.join('\n'), { mode: 0o600 })
try {
  d1('--file', file)
} finally {
  unlinkSync(file)
}
console.log(`전환 뒤 예전 형식 ${query(`SELECT COUNT(*) AS n FROM users WHERE ${LEGACY}`)[0].n}명`)
