// ============================================================
// 검색 설명문 길이 맞춤 + 본문 제목 단계 보정 (2026-12-09 구조 정리)
// ============================================================

/**
 * 설명문을 80~150자 안으로 맞춘다.
 * parts[0] 이 기본 문장이고, 80자에 못 미치면 뒤의 조각(그 페이지 고유의 사실)을 차례로 붙인다.
 * 150자를 넘으면 낱말 경계에서 자르고 … 을 붙인다.
 */
export function fitDescription(parts: Array<string | null | undefined | false>, min = 80, max = 150): string {
  const list = parts.map((p) => (p ? String(p).replace(/\s+/g, ' ').trim() : '')).filter(Boolean)
  let out = list.shift() ?? ''
  while (out.length < min && list.length) {
    const next = list.shift()!
    if ((out + ' ' + next).length > max && out.length >= 70) break
    out = `${out} ${next}`
  }
  if (out.length > max) {
    const cut = out.slice(0, max - 1)
    const sp = cut.lastIndexOf(' ')
    out = (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,·—-]+$/, '') + '…'
  }
  return out
}

/**
 * 본문(관리자 편집기 HTML)에 h2 없이 h3 만 있으면 h1 → h3 로 단계가 건너뛴다.
 * 그런 글만 h3 를 h2 로 올리고, 모양은 그대로 두기 위해 class="prose-h3" 를 붙인다(style.css).
 */
export function promoteBodyHeadings(html: string): string {
  if (!html || /<h2[\s>]/i.test(html) || !/<h3[\s>]/i.test(html)) return html
  return html
    .replace(/<h3(\s[^>]*)?>/gi, (_m, attrs: string | undefined) => {
      const a = attrs ?? ''
      if (/\sclass\s*=\s*"/i.test(a)) return `<h2${a.replace(/(\sclass\s*=\s*")/i, '$1prose-h3 ')}>`
      return `<h2 class="prose-h3"${a}>`
    })
    .replace(/<\/h3>/gi, '</h2>')
}
