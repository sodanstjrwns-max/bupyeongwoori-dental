import { CLINIC, SEO_DEFAULT } from '../lib/constants'

export type HeadProps = {
  title?: string
  /** 완성된 <title> 그대로 쓸 때 (병원명 접미어 자동 추가 안 함) — 예: "부평 임플란트 | … — 부평우리치과" */
  fullTitle?: string
  description?: string
  keywords?: string
  ogImage?: string
  /** og:image:alt — 없으면 페이지 제목 */
  ogImageAlt?: string
  /** og 이미지 실제 크기. 생략 시 사이트 기본/카드 이미지(1200×630)일 때만 출력, 그 외(/media 업로드 등 크기 미상)는 생략 */
  ogImageSize?: { w: number; h: number }
  canonical?: string
  jsonLd?: Record<string, unknown> | Array<Record<string, unknown> | null | undefined | false>

  noindex?: boolean
  /** true 면 Microsoft Clarity(화면 녹화)를 넣지 않음 — 관리자 화면(/admin, /admin/*)용 (2026-12-06, 상담 내역 녹화 방지) */
  noTracking?: boolean
  /** OG type: 'website' (default for index pages) | 'article' (for blog/BA/notice detail) */
  ogType?: 'website' | 'article'
  /** Article 전용 메타 (ogType='article'일 때만 사용) */
  articleMeta?: {
    publishedTime?: string
    modifiedTime?: string
    author?: string
    section?: string
    tags?: string[]
  }
}

// SNS 크롤러(Facebook/Kakao/Naver)는 상대경로를 못 읽기 때문에 절대 URL로 변환
function toAbsoluteUrl(path: string): string {
  if (!path) return ''
  if (path.startsWith('http://') || path.startsWith('https://')) return path
  const base = `https://${CLINIC.domain}`
  return path.startsWith('/') ? `${base}${path}` : `${base}/${path}`
}

export const Head = (props: HeadProps) => {
  const title = props.fullTitle
    ? props.fullTitle
    : props.title
    ? `${props.title} | ${CLINIC.name}`
    : SEO_DEFAULT.title
  const description = props.description ?? SEO_DEFAULT.description
  const keywords = props.keywords ?? SEO_DEFAULT.keywords
  const ogImagePath = props.ogImage ?? SEO_DEFAULT.ogImage
  const ogImage = toAbsoluteUrl(ogImagePath)
  // 사이트 기본 og·카드 og(public/static/img/cards/*-1200x630.jpg)는 1200×630 고정
  const ogSize = props.ogImageSize ?? (/\/static\/img\/cards\/[^?]*-1200x630\.jpg/.test(ogImagePath) ? { w: 1200, h: 630 } : null)
  const canonical = props.canonical ?? ''
  const ogType = props.ogType ?? 'website'
  const articleMeta = props.articleMeta

  // null/undefined/false 필터링 — AggregateRating 같은 조건부 스키마 안전 처리
  const jsonLdsRaw = Array.isArray(props.jsonLd)
    ? props.jsonLd
    : props.jsonLd ? [props.jsonLd] : []
  const jsonLds = jsonLdsRaw.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')

  return (
    <>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <meta name="theme-color" content="#6DBBB9" />

      {/* Search Console Verification */}
      <meta name="google-site-verification" content="Fg6QZAkw-0h_r3Uh0r2PT5_mmyfc10ZZKV1Eu9gEZYU" />
      <meta name="naver-site-verification" content="0684e6a6e84fd7041c19b72c18d1f17176a3c6ed" />

      <title>{title}</title>
      <meta name="description" content={description} />
      <meta name="keywords" content={keywords} />
      {props.noindex ? (
        <meta name="robots" content="noindex,nofollow" />
      ) : (
        <meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1" />
      )}
      {canonical ? <link rel="canonical" href={canonical} /> : null}

      {/* OpenGraph */}
      <meta property="og:type" content={ogType} />
      <meta property="og:site_name" content={CLINIC.name} />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:image" content={ogImage} />
      {ogSize ? <meta property="og:image:width" content={String(ogSize.w)} /> : null}
      {ogSize ? <meta property="og:image:height" content={String(ogSize.h)} /> : null}
      <meta property="og:image:alt" content={props.ogImageAlt ?? title} />
      <meta property="og:locale" content="ko_KR" />
      {canonical ? <meta property="og:url" content={canonical} /> : null}

      {/* Article 전용 메타 (ogType='article'일 때만 출력) */}
      {ogType === 'article' && articleMeta ? (
        <>
          {articleMeta.publishedTime ? <meta property="article:published_time" content={articleMeta.publishedTime} /> : null}
          {articleMeta.modifiedTime ? <meta property="article:modified_time" content={articleMeta.modifiedTime} /> : null}
          {articleMeta.author ? <meta property="article:author" content={articleMeta.author} /> : null}
          {articleMeta.section ? <meta property="article:section" content={articleMeta.section} /> : null}
          {(articleMeta.tags ?? []).map((t, i) => (
            <meta key={i} property="article:tag" content={t} />
          ))}
        </>
      ) : null}

      {/* Twitter */}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={ogImage} />

      {/* Icons - 2026-10-14 승인 파비콘 (tools/favicons/out/bupyeongwoori-dental) */}
      <link rel="icon" href="/favicon.ico?v=fav20261014" sizes="any" />
      <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png?v=fav20261014" />
      <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96.png?v=fav20261014" />
      <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png?v=fav20261014" />
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=fav20261014" />
      <link rel="manifest" href="/manifest.webmanifest" />

      {/* Phase 4-8: RSS autodiscovery — 피드리더/뉴스 크롤러가 자동 발견 */}
      <link rel="alternate" type="application/rss+xml" title={`${CLINIC.name} 블로그`} href={`https://${CLINIC.domain}/rss.xml`} />

      {/* Fonts — 비디치과(bdbddc.com)와 완전히 동일: Pretendard static 단독 */}
      {/* CWV 튜닝: dns-prefetch + preconnect + 자체 CSS preload (LCP/FCP 개선 → 랭킹 시그널) */}
      <link rel="dns-prefetch" href="https://cdn.jsdelivr.net" />
      <link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin="anonymous" />
      <link rel="preload" href="/static/style.css?v=20261031f" as="style" />
      <link
        rel="stylesheet"
        href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"
      />
      <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" media="print" onload="this.media='all'" />
      <noscript>
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" />
      </noscript>
      <link rel="stylesheet" href="/static/style.css?v=20261031f" />

      {/* Structured data */}
      {jsonLds.map((ld, i) => (
        <script
          key={i}
          type="application/ld+json"
          // @ts-ignore
          dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }}
        />
      ))}
      {/* GA4 */}
      <script async src="https://www.googletagmanager.com/gtag/js?id=G-75WDFE71VL"></script>
      <script dangerouslySetInnerHTML={{ __html: "window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-75WDFE71VL',{anonymize_ip:true});" }} />
      {!props.noTracking && <script dangerouslySetInnerHTML={{ __html: '(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","yc7uta5pvy");' }} />}
      <script defer src="https://pf-dashboard-2nt.pages.dev/beacon.js"></script>
    </>
  )
}
