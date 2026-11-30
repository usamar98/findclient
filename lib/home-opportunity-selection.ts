import { createHash } from 'node:crypto'
import { qualifyLead, statedLeadPay } from './lead-qualification'
import { homeServices, type HomeOpportunity, type HomeService } from './home-opportunity-types'
import type { ResearchCandidate } from './research-catalog'
import { inPublicationWindow, maxJobAgeMs } from './research-windows'
import { originalPostUrl } from './sources/shared'

export type SourceOpportunity = HomeOpportunity & { fingerprint: string }

// An independent news account may republish an employer's job verbatim. A social
// preview should link to the buyer, so require the posting author to speak for them.
const firsthand = /\b(?:(?:we|i)(?:['’](?:re|m))?\s+(?:(?:are|am|would|currently|urgently|also)\s+){0,2}(?:hir(?:e|ing)|need|seek\w*|look\w*|want|love to commission)|our (?:team|agency|company|studio|client|store|business|site|website|project|shop)\b|(?:dm|message|email|send) (?:me|us)\b|(?:is|can|could|would|does) (?:anyone|somebody|someone) (?:here |please )?(?:recommend|refer)\b)/i

function publicTitle(text: string) {
  // Social titles can include the author's contact details. Readers can use the
  // original listing for those details; the public preview only needs the brief.
  const cleaned = text.replace(/https?:\/\/\S+|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '')
    .replace(/(?<![\d$£€])\+?\d[\d ()-]{7,}\d\b/g, '').replace(/\s+/g, ' ').trim()
  return cleaned.length <= 160 ? cleaned : cleaned.slice(0, 157).replace(/\s+\S*$/, '') + '…'
}

/** Inputs come exclusively from the public adapters, which verify each original
 * permalink against the provider's listing ID, domain or account identity. */
export function selectHomeOpportunities(posts: ResearchCandidate[], now: number) {
  const selected = new Map<string, SourceOpportunity>()
  for (const post of posts) {
    if (post.posted_precision === 'day' || !inPublicationWindow(post.posted_at, now - maxJobAgeMs, now)) continue
    const url = originalPostUrl(post.source, post.url)
    if (!url || selected.has(url)) continue
    if ((post.source === 'bluesky' || post.source === 'mastodon') && !firsthand.test(post.body)) continue
    const title = publicTitle(post.title)
    if (!title) continue
    const matched: Record<'A' | 'B', HomeService[]> = { A: [], B: [] }
    for (const service of homeServices) {
      const match = qualifyLead(post, service.query, { now })
      if (match.category !== 'A' && match.category !== 'B') continue
      matched[match.category].push(service.key)
    }
    const category = matched.A.length ? 'A' : 'B'
    const services = matched[category]
    if (!services.length) continue
    // Coalesce a publisher's cross-post only when the original substantive
    // description and title agree; separate same-title job openings still qualify.
    const bodyKey = post.body.toLowerCase().replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 1000)
    const fingerprint = bodyKey.length >= 80
      ? createHash('sha256').update(title.toLowerCase() + '\n' + bodyKey).digest('hex') : url
    selected.set(url, { source: post.source, title, url, postedAt: post.posted_at,
      category, pay: statedLeadPay(post) ?? null, services, fingerprint })
  }
  const sorted = [...selected.values()].sort((a, b) => a.category.localeCompare(b.category) ||
    Date.parse(b.postedAt) - Date.parse(a.postedAt) || a.url.localeCompare(b.url))
  // Keep enough cards for each service, even when one popular role fills most of the feed.
  const perService = new Map<HomeService, number>()
  return sorted.filter(post => {
    if (post.services.every(service => (perService.get(service) ?? 0) >= 6)) return false
    for (const service of post.services) perService.set(service, (perService.get(service) ?? 0) + 1)
    return true
  })
}

export function mergeHomeOpportunities(posts: SourceOpportunity[], now: number): HomeOpportunity[] {
  const seen = new Set<string>()
  const sorted = posts.filter(post => inPublicationWindow(post.postedAt, now - maxJobAgeMs, now))
    .sort((a, b) => a.category.localeCompare(b.category) || b.postedAt.localeCompare(a.postedAt) || a.url.localeCompare(b.url))
  return sorted.flatMap(({ fingerprint, ...post }) => {
    if (seen.has(fingerprint) || seen.has(post.url)) return []
    seen.add(fingerprint)
    seen.add(post.url)
    return [post]
  })
}
