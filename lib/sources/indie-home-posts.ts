import { Parser } from 'htmlparser2'
import robotsParser from 'robots-parser'
import { z } from 'zod'
import { indexed } from './discovery'
import { bodyText, cleanPosts, remote, type NormalizedPost } from './shared'

const origin = 'https://www.indiehackers.com'
const headers = { 'User-Agent': 'LeadToClient/1.0 (community RSS reader)' }
const metadata = z.object({
  '@type': z.literal('BlogPosting'),
  mainEntityOfPage: z.object({ '@id': z.string() }),
  headline: z.string().min(1), datePublished: z.iso.datetime({ offset: true }),
  author: z.array(z.object({ name: z.string() })).min(1),
})

// The index discovers URLs. Only the canonical publisher page establishes who
// wrote the request, what they said and when the post first appeared.
export function originalIndiePost(html: string, url: string, since: Date) {
  let canonical = '', json = '', bodyDepth = 0, ignoredDepth = 0, readingJson = false, noIndex = false
  const body: string[] = []
  const schemas: unknown[] = []
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (tag === 'link' && attrs.rel === 'canonical') canonical = attrs.href
      if (tag === 'meta' && /^(robots|googlebot)$/i.test(attrs.name) && /\b(?:noindex|none|nosnippet)\b/i.test(attrs.content)) noIndex = true
      if (tag === 'script' && attrs.type === 'application/ld+json') { readingJson = true; json = '' }
      if (ignoredDepth || (bodyDepth && ['blockquote', 'aside', 'script', 'style', 'q'].includes(tag))) ignoredDepth++
      else if (bodyDepth || attrs.class?.split(/\s+/).includes('post-page__body')) bodyDepth++
    },
    ontext(text) {
      if (readingJson) json += text
      else if (bodyDepth && !ignoredDepth) body.push(text)
    },
    onclosetag(tag) {
      if (tag === 'script' && readingJson) {
        readingJson = false
        try { schemas.push(JSON.parse(json)) } catch { /* Unrelated schema blocks can be malformed. */ }
      }
      if (ignoredDepth) ignoredDepth--
      else if (bodyDepth) bodyDepth--
    },
  })
  parser.end(html)
  if (noIndex || canonical !== url || !body.length) return []
  for (const schema of schemas) {
    const parsed = metadata.safeParse(schema)
    if (!parsed.success || parsed.data.mainEntityOfPage['@id'] !== url) continue
    return cleanPosts([{ source: 'indiehackers', url, title: parsed.data.headline,
      author: parsed.data.author[0].name, posted_at: parsed.data.datePublished, body: body.join(' ') }], since)
  }
  return []
}

export async function readIndieHiringPosts(since: Date) {
  const robotsUrl = origin + '/robots.txt'
  const response = await remote(robotsUrl, { headers, next: { revalidate: 3600 } })
  const rules = robotsParser(robotsUrl, await bodyText(response, 300_000))
  const leads = await indexed('indiehackers').search('freelance developers, designers, editors or agencies', since)
  const urls = new Set<string>()
  for (const lead of leads) {
    const url = new URL(lead.url)
    if (!['www.indiehackers.com', 'indiehackers.com'].includes(url.hostname) || !/^\/post\/[a-z\d-]+\/?$/i.test(url.pathname)) continue
    urls.add(origin + url.pathname.replace(/\/$/, ''))
  }
  const permitted = [...urls].filter(url => rules.isAllowed(url, 'LeadToClient') === true)
  const posts: NormalizedPost[] = []
  let failures = 0
  const crawlDelay = rules.getCrawlDelay('LeadToClient') ?? 0
  // A single original-page read per cached search accommodates publisher crawl delays.
  const limit = crawlDelay > 0 ? 1 : 3
  for (const url of permitted.slice(0, limit)) {
    try {
      const source = await remote(url, { headers, next: { revalidate: Math.max(3600, crawlDelay) } })
      if (/\b(?:noindex|none|nosnippet)\b/i.test(source.headers.get('x-robots-tag') ?? '')) continue
      posts.push(...originalIndiePost(await bodyText(source, 1_500_000), url, since))
    } catch (error) {
      if (!(error instanceof Error && /^Source returned HTTP (404|410)$/.test(error.message))) throw error
      failures++
    }
  }
  return { posts, partial: failures > 0 || urls.size > Math.min(permitted.length, limit),
    restricted: urls.size > 0 && !permitted.length }
}
