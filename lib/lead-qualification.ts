import { advertisedPay, excludedContract } from './contract-evidence'
import { type LeadCategory, type LeadQualification } from './lead-qualification-schema'
import type { ResearchCandidate } from './research-catalog'
import { commercialInquiry, matchJobListing, matchLeadTitle, matchResearchPost, requestedOccupation, researchMatchPlan } from './research-matching'
import { inPublicationWindow, maxJobAgeMs } from './research-windows'
import { posterWebsite } from './site-audit/target'

export * from './lead-qualification-schema'

const employerBoards = new Set(['weworkremotely', 'remoteok', 'jobicy', 'jobtech'])
const genericTerms = new Set('we i am are a an the to for our my need needs want wanted seeking looking hiring hire paid project work job contract opportunity please help someone freelance experienced with and expert agency'.split(' '))
const hiringRoundup = /^(?:ask hn:\s*)?(?:who is hiring|who wants to be hired|freelancer\?\s*seeking freelancer)\??\s*(?:\([^)]*\))?[?.!]*$/i
const disqualified = /\b(?:not|aren't|isn't) (?:currently )?(?:looking (?:for|to hire)|hiring|seeking)|\b(?:no openings|(?:budget|payment|pay) (?:is |of )?zero|can't pay|cannot pay|free help only|volunteers? only|(?:applications?|position|listing|job|offer|bounty|role) (?:has |have |is |are )?(?:now |already )?(?:expired|closed|claimed)|spam post|airdrop giveaway|repost(?:ing)? for reach|job roundup)\b/i
const business = /\b(?:my|our|client['’]s|i run (?:a|an)|we run (?:a|an)) (?:[\p{L}-]+ ){0,2}(?:business|store|agency|company|startup|shop|studio|saas|app|brand|e-?commerce site)\b/iu
const apply = /\b(?:(?:apply|submit (?:your|a|an) (?:application|proposal)) (?:at|via|here|through|to|using|by)|(?:dm|email|message|contact) (?:me|us|our team|your (?:portfolio|rate|proposal|resume))|(?:send|share|submit|email) (?:me |us )?(?:your|a|an) (?:portfolio|application|proposal|quote|rates?|cv|resume)|(?:open|submit) (?:an? |your )?pull request)\b/i
const termsRequested = /\b(?:happy|willing|prepared) to pay|\b(?:we|i) (?:will|can) pay|\b(?:share|send|submit) (?:me |us )?(?:a |your )?(?:rates?|quote|proposal)|\b(?:project )?budget (?:is )?(?:flexible|negotiable)\b/i
const namedBudget = /\b(?:budget|compensation|bounty|rate|pay|payment|fixed fee)\s*(?:is|of|:|=|up to|from|around)?\s*((?:[$£€₹]|USD|GBP|EUR|PKR|AUD|CAD|INR)\s*[1-9][\d,.]*(?:k\b)?|[1-9][\d,.]*\s*(?:USD|GBP|EUR|PKR|AUD|CAD|INR))\b/i
const anotherOpening = /(?:^|[!?.\n]\s*)(?:(?:we(?:'re| are)|i(?:'m| am))\s+)?(?:now )?hiring\b/i
const directOffer = /(?:^|[.!?\n]\s*)(?:\[hiring\]|(?:we(?:'re| are)|i(?:'m| am)) (?:currently )?(?:hiring|looking to hire|seeking to hire)|(?:looking|want) to hire)\b/i
const operatingCost = /\b(?:subscriptions?|licen[cs](?:e|ing) fees?|monthly plan|hosting costs?|app costs?|ad spend|advertising budget|marketing spend|in revenue|annual revenue|funding raised)\b/i
const solicitation = /\b(?:anyone (?:here |currently )?hiring|(?:are you|is your (?:team|company)) (?:currently )?(?:hiring|looking (?:for|to hire))|guaranteed (?:daily|weekly) (?:income|earnings)|send (?:a |your )?(?:crypto|bitcoin) deposit|pay (?:us |me )?(?:upfront |first )?to (?:unlock|access) (?:this |the )?(?:job|contract))\b/i
const roundup = /\b(?:\d+ (?:clients|companies|employers) (?:asked|hiring|seeking|looking)|(?:this week['’]s|weekly|daily) (?:job|freelance|hiring) (?:roundup|digest|alerts)|(?:reposting|resharing|signal boost)(?:ing)?\b|(?:spotted|found) (?:this|these) (?:contract|job|opening))\b/i

function thirdPartyNotice(post: ResearchCandidate, text: string) {
  if (!['bluesky', 'x', 'reddit', 'mastodon', 'hn'].includes(post.source)) return false
  if (roundup.test(text)) return true
  const simplify = (value: string) => value.toLowerCase().replace(/[^\p{L}\d]+/gu, '')
  // Social accounts commonly relay "Company is hiring" or "Hiring: Role at
  // Company". Keep posts traceable to the employer or their recruiter.
  if (post.source === 'bluesky' && !/\b(?:(?:we're|we are|i am|i'm) (?:hiring|recruiting)|(?:my|our) (?:team|agency|client|company)|(?:message|contact|dm) (?:us|me)|join (?:us|our team))\b/i.test(text)) {
    const namedEmployer = /^\s*([\p{L}\d][\p{L}\d &.-]{1,65}?)\s+(?:is|are) (?:now )?hiring\b/iu.exec(post.title)?.[1] ??
      /^\s*hiring\s*:\s*[^\n]{2,130}?\s+at\s+([\p{L}\d][\p{L}\d &-]{1,65})/iu.exec(post.title)?.[1]
    if (namedEmployer && !/^(?:my|our|the)\s+(?:new\s+)?(?:team|agency|company|studio)\b/i.test(namedEmployer)) {
      const company = simplify(namedEmployer.replace(/\s+(?:Inc|LLC|GmbH|Ltd)\.?$/i, ''))
      const handles = post.author.replace(/^@/, '').replace(/\.bsky\.social$/i, '').split('.').map(simplify)
      const employerAccount = handles.some(handle => handle === company ||
        (handle.length >= 4 && (handle.includes(company) || company.startsWith(handle))))
      if (company && !employerAccount) return true
    }
  }
  const company = /\bat\s+([\p{L}\d][\p{L}\d &.-]{2,65}?)\s*(?:📍|[|\n])/iu.exec(text)?.[1]?.trim()
  if (!company || !/\bremote job\b/i.test(text) || !/📍|💵/u.test(text) || /\b(?:we're hiring|we are (?:hiring|seeking)|join (?:us|our team))\b/i.test(text)) return false
  return !simplify(post.author).includes(simplify(company))
}

function paymentEvidence(post: ResearchCandidate) {
  const text = (post.title + '\n' + post.body).replace(/[’‘]/g, "'").split(/(?<=[.!?])\s+|\n+/)
    .filter(sentence => !operatingCost.test(sentence)).join('\n')
  const advertised = advertisedPay(text)
  const amount = ('engagement' in post && post.compensation) || advertised?.compensation || namedBudget.exec(text)?.[1]
  const paid = Boolean(advertised || termsRequested.test(text) || ('engagement' in post && post.engagement === 'paid_freelance'))
  return { amount: amount || undefined, points: amount ? 15 : paid ? 8 : 0 }
}

/** Only an amount attributable to the work itself is suitable to display as the project's budget. */
export function statedLeadPay(post: ResearchCandidate): string | undefined {
  return paymentEvidence(post).amount
}

type Signals = LeadQualification['signals']
const zero: Signals = { intent: 0, service: 0, freshness: 0, budget: 0, business: 0, application: 0 }
function assessment(category: LeadCategory, excerpt: string, signals: Signals = { ...zero }): LeadQualification {
  return { category, excerpt: excerpt.trim().slice(0, 300), signals, score: Object.values(signals).reduce((total, value) => total + value, 0) }
}

// Use the source publication time, never the time we discovered or rechecked a post.
export function qualifyLead(post: ResearchCandidate, query: string | readonly string[],
  options: { now?: number; duplicate?: boolean; closed?: boolean } = {}): LeadQualification {
  const now = options.now ?? Date.now()
  const rejected = () => assessment('D', '')
  if (options.duplicate || options.closed || post.posted_precision === 'day' || !inPublicationWindow(post.posted_at, now - maxJobAgeMs, now)) return rejected()
  const listing = 'engagement' in post
  // HN comments may inherit the monthly thread's title. Assess the individual author's own words.
  const candidate = !listing && post.source === 'hn' && hiringRoundup.test(post.title.trim()) ? { ...post, title: '' } : post
  const text = (candidate.title + '\n' + candidate.body).replace(/[’‘]/g, "'")
  if (excludedContract(text) || disqualified.test(text) || thirdPartyNotice(post, text) || (!listing && solicitation.test(text))) return rejected()

  const queries = typeof query === 'string' ? [query] : query
  const browse = queries.every(term => !term.trim())
  const services = browse && !listing && post.source === 'shopify' ? ['Shopify', requestedOccupation(text) ?? ''] : queries
  const unique = new Set(services.map(term => term.trim()).filter(term =>
    term && term.toLowerCase().split(/\s+/).some(word => !genericTerms.has(word))))
  let category: Exclude<LeadCategory, 'D'> | undefined
  let excerpt = ''
  let service = 0
  if (listing && browse) {
    category = 'A'
    excerpt = post.title
  }
  for (const term of unique) {
    const plan = researchMatchPlan(term)
    const match = 'engagement' in candidate ? matchJobListing(plan, candidate, false) : matchResearchPost(plan, candidate)
    if (!match) continue
    if (match.kind === 'topic' && anotherOpening.test(text)) continue
    const explicit = match.kind === 'hiring'
    const tentative = match.kind === 'opportunity' || (!listing && commercialInquiry(match.excerpt) && !(explicit && directOffer.test(match.excerpt)))
    const tier = tentative ? 'B' : explicit ? 'A' : 'C'
    if (browse && !listing && tier === 'C') continue
    const relevance = matchLeadTitle(plan, candidate.title) || matchLeadTitle(plan, match.excerpt) ? 25 : 18
    if (!category || tier < category || (tier === category && relevance > service)) {
      category = tier
      service = relevance
      excerpt = match.excerpt
    }
  }
  if (!category) return rejected()
  const minutes = (now - Date.parse(post.posted_at)) / 60_000
  const freshness = minutes <= 15 ? 15 : minutes <= 60 ? 12 : minutes <= 360 ? 8 : 5
  // The WordPress support forums direct paid work to jobs.wordpress.net.
  // Keep relevant support posts available for research without sending a pitch alert.
  if (category === 'C' || (post.source === 'forums' && post.url.startsWith('https://wordpress.org/support/'))) {
    return assessment('C', excerpt, { ...zero, service, freshness })
  }

  const board = listing && employerBoards.has(post.source)
  const budget = paymentEvidence(post).points
  const businessContext = business.test(text) || (board && post.author.trim() !== '') || posterWebsite(post.title, post.body, post.url)
  return assessment(category, excerpt, {
    intent: category === 'A' ? 30 : 15, service, freshness, budget,
    business: businessContext ? 10 : 0, application: apply.test(text) || board ? 5 : 0,
  })
}
