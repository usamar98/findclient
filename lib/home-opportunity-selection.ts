import { createHash } from 'node:crypto'
import { qualifyLead, statedLeadPay } from './lead-qualification'
import { homeServices, type HomeOpportunity, type HomeService } from './home-opportunity-types'
import { researchSources, type ResearchCandidate } from './research-catalog'
import { redditHiringTag, requestedOccupation } from './research-matching'
import { inPublicationWindow, maxJobAgeMs } from './research-windows'
import { originalPostUrl } from './sources/shared'

export type SourceOpportunity = HomeOpportunity & { fingerprint: string; serviceFit: number }
const employerBoards = new Set(['weworkremotely', 'remoteok', 'jobicy', 'jobtech'])
const social = new Set(['bluesky', 'mastodon', 'reddit', 'x', 'indiehackers'])
// Prefer the site's digital and creative audience when filling spare cards.
// Employer-proven contracts in other fields can still represent their source.
const digitalWork = /\b(?:software|full[- ]?stack|frontend|backend|web|developer|designer|illustrator|copywriter|video|marketing|editorial|locali[sz]ation|QA|testing|ads quality|data science|AI train\w*|digital|UX|UI|SEO)\b/i

// An independent news account may republish an employer's job verbatim. A social
// preview should link to the buyer, so require the posting author to speak for them.
const firsthand = /\b(?:(?:we|i)(?:['’](?:re|m))?\s+(?:(?:are|am|would|currently|urgently|also)\s+){0,2}(?:hir(?:e|ing)|need|seek\w*|look\w*|want|love to commission)|(?:my|our) (?:shopify )?(?:team|agency|company|studio|client|store|storefront|checkout|theme|business|site|website|project|shop)\b|(?:dm|message|email|send) (?:me|us)\b|(?:is|can|could|would|does) (?:anyone|somebody|someone) (?:here |please )?(?:recommend|refer)\b)/i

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
    const structured = 'engagement' in post
    const words = post.title + '\n' + post.body
    if (!structured && social.has(post.source) && !firsthand.test(words) && !redditHiringTag(post) && !/^\s*\[hiring\]/i.test(post.title)) continue
    let title = publicTitle(post.title)
    if (!title) continue
    if (post.source === 'reddit' && post.title !== title) continue
    const matched: Record<'A' | 'B', HomeService[]> = { A: [], B: [] }
    for (const service of homeServices) {
      const match = qualifyLead(post, service.query, { now })
      if (match.category !== 'A' && match.category !== 'B') continue
      matched[match.category].push(service.key)
    }
    // Board readers already require evidence of contract work. An otherwise
    // qualified listing doesn't need to match the homepage's example services.
    const role = structured ? undefined : requestedOccupation(redditHiringTag(post) ? 'Hiring ' + words : words)
    const category = matched.A.length ? 'A' : matched.B.length ? 'B'
      : structured || role ? qualifyLead(post, role ?? '', { now }).category : undefined
    if (category !== 'A' && category !== 'B') continue
    const services = matched[category]
    if (post.source === 'x' || post.source === 'stackexchange') {
      const work = homeServices.find(service => services.includes(service.key))?.query ?? role
      title = (category === 'A' ? 'Hiring request' : 'Project inquiry') + (work ? ' · ' + work : '')
    }
    let attribution: string | undefined
    if (post.author && employerBoards.has(post.source)) attribution = publicTitle(post.author)
    if (post.author && ['x', 'reddit', 'stackexchange'].includes(post.source)) {
      const handle = post.source === 'x' ? '@' : post.source === 'reddit' ? 'u/' : ''
      attribution = 'Posted by ' + handle + post.author
    }
    // Coalesce a publisher's cross-post only when the original substantive
    // description and title agree; separate same-title job openings still qualify.
    const bodyKey = post.body.toLowerCase().replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim().slice(0, 1000)
    const fingerprint = bodyKey.length >= 80
      ? createHash('sha256').update(publicTitle(post.title).toLowerCase() + '\n' + bodyKey).digest('hex') : url
    const serviceFit = services.length ? 2 : Number(digitalWork.test([post.title, ...(post.tags ?? [])].join(' ')))
    selected.set(url, { source: post.source, title, url, postedAt: post.posted_at,
      category, pay: statedLeadPay(post) ?? null, services, fingerprint, serviceFit, ...(attribution && { attribution }) })
  }
  return [...selected.values()].sort(compareOpportunities)
}

function compareOpportunities(a: SourceOpportunity, b: SourceOpportunity) {
  return a.category.localeCompare(b.category) || b.serviceFit - a.serviceFit ||
    Date.parse(b.postedAt) - Date.parse(a.postedAt) || a.url.localeCompare(b.url)
}

export function mergeHomeOpportunities(posts: SourceOpportunity[], now: number): HomeOpportunity[] {
  const links = new Set<string>()
  const sorted = posts.filter(post => inPublicationWindow(post.postedAt, now - maxJobAgeMs, now)).sort(compareOpportunities)
    .filter(post => {
      if (links.has(post.url)) return false
      links.add(post.url)
      return true
    })
  const groups = new Map<string, SourceOpportunity[]>()
  for (const post of sorted) {
    const group = groups.get(post.source)
    if (group) group.push(post)
    else groups.set(post.source, [post])
  }
  // If a cross-post is one platform's only option, give the other platform its
  // next original. At most one slot per registered source needs to be reassigned.
  const featured = new Map<string, SourceOpportunity>()
  function reserve(group: SourceOpportunity[], visited: Set<string>): boolean {
    const free = group.find(post => !featured.has(post.fingerprint))
    if (free) {
      featured.set(free.fingerprint, free)
      return true
    }
    for (const post of group) {
      if (visited.has(post.fingerprint)) continue
      visited.add(post.fingerprint)
      const owner = featured.get(post.fingerprint)!
      if (reserve(groups.get(owner.source)!, visited)) {
        featured.set(post.fingerprint, post)
        return true
      }
    }
    return false
  }
  for (const group of [...groups.values()].sort((a, b) => a.length - b.length)) {
    reserve(group, new Set())
  }
  const cards = [...featured.values()].sort(compareOpportunities)
  const seen = new Set(featured.keys())
  for (const post of sorted) {
    if (cards.length >= researchSources.length) break
    if (!seen.has(post.fingerprint)) {
      cards.push(post)
      seen.add(post.fingerprint)
    }
  }
  return cards.map(({ source, title, url, postedAt, category, pay, services, attribution }) => ({
    source, title, url, postedAt, category, pay, services, ...(attribution && { attribution }),
  }))
}
