import { closedRequest } from './lead-intelligence'
import type { JobListing } from './research-catalog'
import type { NormalizedPost } from './sources/shared'
import { matchesTitleGroups, softwareRoleQueries, titleSearchGroups, titleWords } from './lead-title-search'

type Candidate = Pick<NormalizedPost, 'source' | 'url' | 'title' | 'body'> & { tags?: readonly string[] }
type Service = {
  role: RegExp
  searches: string[]
  subject: RegExp
  work: RegExp
  platform?: string
}

// Expand only recognized service names. A qualifier such as a language or a city
// belongs to the user's query and must survive on every matching result.
const services: Service[] = [
  {
    role: /^shopify(?: (?:developers?|devs?|designers?|experts?|development(?: agenc(?:y|ies))?|agenc(?:y|ies)))?$/i,
    searches: ['Shopify', 'Liquid'], platform: 'shopify',
    subject: /\b(?:shopify|hydrogen storefront|dawn theme|theme\.liquid|online store 2\.0|liquid (?:templates?|syntax|filters?|themes?))\b/i,
    work: /\b(?:developers?|devs?|designers?|themes?|storefronts?|liquid|checkouts?|cart (?:drawers?|buttons?)|button colou?rs?|add to cart|metafields?|variants?|product pages?|sections?|webhooks?|storefront api|custom apps?|integrat\w*|redesign\w*|site speed|migrat(?:e|ion|ing)|core web vitals)\b/i,
  },
  {
    role: /^wordpress(?: (?:developers?|devs?|designers?|experts?|development))?$/i,
    searches: ['WordPress', 'WooCommerce'], platform: 'wordpress',
    subject: /\b(?:wordpress|woocommerce|wp-admin|gutenberg|elementor)\b/i,
    work: /\b(?:developers?|designers?|themes?|plugins?|blocks?|checkout|templates?|hooks?|migration|redesign|widgets?)\b/i,
  },
  {
    role: /^woocommerce(?: (?:developers?|devs?|designers?|experts?|development))?$/i,
    searches: ['WooCommerce'], platform: 'woocommerce', subject: /\bwoo\s?commerce\b/i,
    work: /\b(?:developers?|designers?|themes?|plugins?|checkout|products?|variations?|cart|hooks?|payments?|integrat\w*)\b/i,
  },
  {
    role: /^webflow(?: (?:developers?|devs?|designers?|experts?|development|agenc(?:y|ies)))?$/i,
    searches: ['Webflow'], platform: 'webflow', subject: /\bwebflow\b/i,
    work: /\b(?:developers?|designers?|cms|collections?|interactions?|layouts?|breakpoints?|forms?|animations?|redesign\w*|custom code|localization)\b/i,
  },
  {
    role: /^bubble (?:developers?|devs?|experts?|development)\b$/i,
    searches: ['Bubble.io', 'Bubble workflow'], platform: 'bubble', subject: /\b(?:bubble\.io|bubble (?:app|workflow|developer))\b/i,
    work: /\b(?:developers?|workflows?|plugins?|databases?|privacy rules?|repeating groups?)\b/i,
  },
  {
    role: /^(?:web|website|ui ux|ux ui) design(?:ers?| agenc(?:y|ies))?$/i,
    searches: ['website redesign', 'landing page'],
    subject: /\b(?:websites?|web design|landing pages?|ui.?ux|ux.?ui|homepages?|redesign (?:my|our|the) (?:online )?store)\b/i,
    work: /\b(?:design\w*|redesign\w*|layouts?|wirefram\w*|responsive|accessib\w*|conversion\w*)\b/i,
  },
  {
    role: /^(?:seo|search engine optimization)(?: (?:consultants?|specialists?|freelancers?|experts?|agenc(?:y|ies)))?$/i,
    searches: ['technical SEO', 'search console'], subject: /\b(?:seo|google search console|organic traffic|search rankings?|search engine optimi[sz]ation)\b/i,
    work: /\b(?:seo|index(?:ing|ation)?|rank(?:ing)?s?|organic traffic|canonical|audit|sitemaps?)\b/i,
  },
  {
    role: /^software (?:engineers?|developers?)$/i,
    searches: ['software developer', 'software engineer', 'full stack developer'],
    subject: /\b(?:software applications?|web applications?|web apps?|backend services?|mobile apps?|custom APIs?)\b/i,
    work: /\b(?:build(?:ing)?|implement\w*|integrat\w*|debug\w*|develop(?:ing|ment)?)\b/i,
  },
  {
    role: /^web developers?$/i, searches: ['web developer', 'frontend developer'],
    subject: /\b(?:websites?|web applications?|web apps?)\b/i,
    work: /\b(?:build(?:ing)?|implement\w*|integrat\w*|debug\w*|develop(?:ing|ment)?)\b/i,
  },
  {
    role: /^video edit(?:ors?|ing)$/i, searches: ['video editor', 'edit footage'],
    subject: /\b(?:videos?|footage|premiere pro|davinci resolve)\b/i,
    work: /\b(?:edit\w*|color grad\w*|captions?|cutting|subtitles?)\b/i,
  },
  {
    role: /^(?:copywriters?|copywriting)$/i, searches: ['copywriter', 'sales copy'],
    subject: /\b(?:copywrit\w*|sales copy|landing page copy|website copy|email copy|product descriptions?)\b/i,
    work: /\b(?:copywrit\w*|writ\w*|rewrit\w*|copy|product descriptions?)\b/i,
  },
]

export function researchMatchPlan(input: string) {
  const original = input.trim().slice(0, 100)
  const service = services.find(item => item.role.test(original.replace(/\s+/g, ' ')))
  const queries = [original, ...(service?.searches ?? softwareRoleQueries(original))].filter((q, i, list) =>
    q && list.findIndex(other => other.toLowerCase() === q.toLowerCase()) === i)
  const technicalRole = /\b(?:devs?|developers?|programmers?|swe|sde)\b/i.test(original) ||
    (/\S\s+engineers?\b/i.test(original) && !mixedRole.test(original))
  return { groups: titleSearchGroups(original), service, queries, technicalRole }
}

type Plan = ReturnType<typeof researchMatchPlan>
export type ResearchMatchKind = 'hiring' | 'opportunity' | 'help' | 'topic'
export type ResearchMatch = { kind: ResearchMatchKind; excerpt: string }

const seller = /\b(?:hire me|for hire|open to work|seeking (?:work|clients|employment)|looking for (?:new |more |my next )?(?:clients|jobs?|work)|(?:available|availability) for (?:work|freelance|projects?|hire)|(?:i|we) (?:offer|provide) .{0,45}services|(?:i|we) help .{0,28}(?:brands?|merchants?|businesses|clients) (?:build|grow|scale)|i can help (?:you|your)|(?:dm|message|contact) (?:me|us) (?:for (?:a demo|my rates|our services)|today|if you need)|book (?:a|your) (?:free |discovery )?(?:call|demo)|use (?:our |my )?(?:discount|coupon) code|shop now|limited.time offer)\b/i
const consumer = /\b(?:where(?:'s| is) my (?:order|package)|(?:my|the) (?:order|parcel|package) (?:never |hasn.t |has not )?(?:arrived|shipped)|track my (?:order|package)|buy (?:a|an|this|these) .{0,30}(?:hoodie|shoes|dress)|coupon code for|refund for my (?:order|purchase))\b/i
const hire = /\b(?:(?:we(?:'re| are)|i(?:'m| am)) hiring|(?:hiring|seeking|looking for|need) (?:an? |some )?(?:(?:shopify|wordpress|webflow|software|freelance|web|video|senior|experienced|full.stack|react|seo) ){0,3}(?:developers?|engineers?|designers?|editors?|freelancers?|contractors?|consultants?|specialists?|experts?|copywriters?|agenc(?:y|ies))|(?:looking|want|need) to hire|(?:seeking|looking for|need) someone (?:who can|to)|(?:share|send) (?:me |us )?(?:a |your )?(?:quote|rates)|paid (?:project|contract|gig))\b/i
const help = /\b(?:can (?:anyone|someone|somebody|you)|(?:how|what|why|where) (?:can|do|does|did|is|are|should|would)|any (?:ideas|advice|help|suggestions)|anyone (?:know|else experiencing)|(?:need|needs|needing) (?:some |your |urgent )?help|(?:i|we)(?:'m| are| am| have| keep)? (?:stuck|struggling|getting|trying to|need to)|(?:doesn't|does not|won't|will not|isn't|is not|stopped) (?:work\w*|load\w*|show\w*|updat\w*|display\w*|sav\w*|render\w*|respond\w*)|keeps? (?:failing|crashing)|(?:is |are |seems? )?(?:broken|throwing errors?)|error (?:when|while|after|in)|failing (?:to|after))\b/i
const blockedTask = /\b(?:i|we|my (?:customers|visitors|users)|our (?:customers|visitors|users)) (?:still )?(?:cannot|can't|can no longer) (?:get|use|find|load|open|save|edit|update|install|publish|change|add|remove|pay|check out|figure out|understand|connect|integrate|access)\b/i
const implementation = /\b(?:(?:is there (?:any|a) way|is it possible|has anyone (?:managed|figured out how)) to|(?:has|did) anyone (?:figure|figured|solve|fix|resolve|implement)\b|(?:can|could) (?:i|we)|(?:i|we)(?:'d| would) like to (?:add|change|integrate|remove|build|customi[sz]e|fix|set up|edit|redesign|update)|help (?:needed|wanted))\b/i
const breakage = /\b(?:syntax error|keeps? disappearing|disappears? on mobile|fails? to render|unable to (?:load|save|update)|not (?:loading|working|showing|updating))\b/i
const howToQuestion = /^\s*how to\s+[^?!.]{3,150}\?/i
const hiringHeadline = /^\s*(?:\[hiring\](?=[\s:]|$)|(?:now )?hiring(?:\s*[:–—-])?\s+(?:[\p{L}.#+-]+\s+){0,4}(?:developers?|designers?|engineers?|writers?|marketers?|artists?|editors?|specialists?)\b(?!\s+(?:is|was|can|has)\b))/iu
const instruction = /^\s*(?:guide (?:to|for)\b|(?:guide|tutorial|tips)\s*[:–—-]|tips for\b|how to\b(?![^?]*\?))/i
const denial = /\b(?:not (?:currently )?hiring|no longer (?:need|seeking)|not looking (?:for|to hire)|(?:is anyone|are you) hiring|nobody is hiring|not a job (?:post|offer))\b/i
const referral = /\b(?:recommend(?:ations? (?:for|on))?|referr?als? (?:for|to)|suggest(?:ions? for)?|know (?:of )?(?:anyone|anybody) who can)\s+(?:(?:me|us)\s+)?(?:(?:an?|any|someone|good|reliable|experienced|specialist|professional|independent|freelance|local|talented|affordable|shopify|web|webflow|wordpress|design|marketing|seo|video|software)\s+){0,6}(?:agenc(?:y|ies)|developers?|designers?|contractors?|freelancers?|editors?|copywriters?|consultants?|specialists?|someone (?:who can|to))\b/i
export function commercialReferral(text: string) {
  return referral.test(text) && !/\b(?:i|we) (?:highly |strongly |would )?recommend\b/i.test(text) &&
    /\?|^\s*(?:looking for|seeking|need|any recommendations?|recommendations? for)\b|\b(?:can|could|would) (?:anyone|someone|you)\b|\b(?:we|i) (?:need|am looking|are looking)\b/i.test(text)
}
const exploring = /\b(?:we(?:'re| are)|i(?:'m| am)|our (?:team|company) is) (?:considering|exploring|evaluating|weighing)(?: the (?:option|cost) of)? (?:hiring|outsourcing|commissioning|working with (?:an? |external ))|\b(?:we(?:'re| are)|i(?:'m| am)) (?:shortlisting|comparing) (?:[\p{L}-]+ ){0,3}(?:agencies|contractors|freelancers|consultants)\b/iu
export function commercialInquiry(text: string) {
  return commercialReferral(text) || exploring.test(text)
}
const jobSeeker = /\b(?:(?:seeking|looking for|searching for) (?:an? |my )?(?:(?!(?:for|to|who|our|and|with|on|this|that)\b)[\p{L}.#+-]+ ){0,5}(?:roles?|positions?|opportunit(?:y|ies)|jobs?)\b(?! (?:applications?|candidates?|applicants?))|(?:how (?:can|do) i|any tips (?:on|for)) (?:get(?:ting)?|find(?:ing)?|land(?:ing)?) (?:an? )?(?:[\p{L}.#+-]+ ){0,3}(?:job|role|position)|(?:review|critique) my (?:resume|cv|portfolio))\b/iu
const otherOccupation = /\b(?:(?:sales|account|product|marketing|project|community|customer success|customer support|talent acquisition|engineering) (?:representative|engineer|associate|manager|executive|specialist|coordinator|director)|technical recruiter|copywriter|illustrator|designer)\b/i
const technicalOccupation = /\b(?:devs?|developers?|programmers?|engineers?|swe)\b/i
const mixedRole = /\b(?:sales|solutions|mechanical|electrical|civil|structural|chemical) engineers?\b/i
const teamMention = /\b(?:(?:work(?:ing)?|partner(?:ing)?|collaborat(?:e|ing)|liais(?:e|ing)) (?:closely )?(?:with|alongside)|report(?:ing)? to) (?:our |the |a |an )?(?:[\w.+#-]+ ){0,4}(?:engineers?|developers?|designers?|marketers?|writers?|sales team|product team)\b/gi
const buyerHeadline = /^(?:\[hiring\]|(?:now )?hiring\s*[:–—-]|(?:we(?:'re| are)|i(?:'m| am)) (?:currently )?(?:recruiting|looking to (?:hire|commission))\b)|\b(?:contract|freelance|paid) (?:opening|opportunity)\b|\b(?:developers?|engineers?|designers?|translators?|copywriters?|illustrators?|consultants?) (?:needed|wanted)\b/i
// A Q&A post can explain why employers need engineers. Look for the author's
// own hiring request before treating any of its role mentions as a vacancy.
const qaBuyer = /\b(?:we(?:'re| are)?|i(?:'m| am)?|(?:my|our) (?:team|company|client|studio|agency)(?: is)?)\s+(?:currently\s+)?(?:hiring|recruiting|looking (?:to hire|for)|seeking|need(?:s)? (?:to hire|an?|someone)|want(?:s)? to hire)\b|^(?:\[hiring\]|(?:now )?hiring\s*[:–—-]|looking to hire\b)/im

function trustedPlatform(post: Candidate) {
  if (post.source === 'shopify') return 'shopify'
  if (post.source !== 'forums' && post.source !== 'reddit') return undefined
  try {
    const url = new URL(post.url)
    const host = url.hostname
    if (post.source === 'reddit') {
      if (['reddit.com', 'www.reddit.com'].includes(host) && /^\/r\/(?:shopify|shopifydev|shopifyappdev)\/comments\/[a-z0-9]+(?:\/|$)/i.test(url.pathname)) return 'shopify'
      return undefined
    }
    if (host === 'wordpress.org') return 'wordpress'
    if (host === 'community.webflow.com' || host === 'discourse.webflow.com') return 'webflow'
    if (host === 'forum.bubble.io') return 'bubble'
  } catch { /* Unknown community. */ }
}

function plainEvidence(text: string) {
  return text.replace(/https?:\/\/\S+/gi, ' ').replace(/[’‘]/g, "'")
}

export function leadTitleSearchGroups(plan: Plan) {
  return plan.groups
}

export function matchLeadTitle(plan: Plan, title: string) {
  return matchesTitleGroups(plan.groups, plainEvidence(title))
}

const recruitment = /\b(?:hiring|recruiting|(?:looking|want|need) to hire|(?:seeking|looking for|need)\s+(?:(?:an?|our|another|some)\s+)?)/i
const occupation = /\b(?:analysts?|bookkeepers?|testers?|developers?|engineers?|designers?|editors?|accountants?|consultants?|writers?|assistants?|managers?|strategists?|producers?|marketers?|technicians?|architects?|illustrators?|translators?|photographers?|contractors?|freelancers?|agenc(?:y|ies)|plumbers?|electricians?)\b/i
/** A public browse feed has no user keyword. Use the role named in the buyer's
 * request as the query, then apply the same qualification rules as a saved search. */
export function requestedOccupation(text: string): string | undefined {
  for (const sentence of plainEvidence(text).split(/(?<=[!?.;])\s+|\n+/u)) {
    const opening = recruitment.exec(sentence)
    if (!opening && !commercialInquiry(sentence)) continue
    const target = opening ? sentence.slice(opening.index + opening[0].length) : sentence
    const role = occupation.exec(target.slice(0, 110))
    if (role) return role[0]
  }
}
const genericOpening = /\b(?:opportunity|opening|help wanted|contractor|project|bounty|freelancer|technical|engineer|developer)\b/i
const discussingHiring = /\b(?:cost of|tips (?:for|on)|advice (?:about|on)|guide to|(?:why|how) (?:is|does)|what does)\s*$/i
const negatedOpening = /\b(?:won't|wouldn't|don't|doesn't|didn't|no longer|(?:will|would|do|does|did) not)\s+(?:currently |actually )?$/i
const generalization = /^\s*(?:an?\s+)?(?:(?!(?:who|that|which|our|with|for)\b)[\p{L}\p{N}.#+-]+\s+){1,7}(?:is|was|can be|takes|costs|requires)\b/iu

const delegateWork = /\b(?:(?:can|could|would) (?:anyone|someone|anybody|somebody)|(?:is there|do you know) (?:anyone|someone) (?:who|that) (?:can|could)) (?:take (?:on|over)|fix|build|implement|develop|design|redesign|migrate|configure|integrate|customi[sz]e|repair|audit|translate|edit)\b/i
const offerToPay = /\b(?:(?:happy|willing|prepared) to pay|(?:i|we) (?:can|will) pay|(?:my|our|project) budget (?:is|of)\s*[$£€₹]\s*[1-9][\d,.]*|(?:send|share|quote) (?:me |us )?your (?:rates?|proposal))\b/i

// A merchant can commission a deliverable without naming the worker's title.
// Require an offer to pay alongside a request for somebody to do the work.
export function paidProjectRequest(passage: string) {
  return offerToPay.test(passage) ? delegateWork.exec(passage) : null
}

export function redditHiringTag(post: Candidate) {
  return post.source === 'reddit' && (post.tags?.some(tag => /^hiring$/i.test(tag)) || /^\s*\[hiring\]/i.test(post.title))
}

// A merchant asking what a professional would charge for a concrete change
// is worth reviewing even before a budget is agreed. Losing sales or asking
// how to make a change alone says nothing about intent to buy.
const merchantEstimate = /\b(?:(?:what|how much) (?:would|might|could) (?:an? (?:\w+ ){0,2}(?:agency|freelancer|developer|expert)|someone|you) (?:typically )?charge|(?:can|could) (?:someone|anyone|you) (?:give|send) (?:us|me) (?:a |an )?(?:quote|estimate)|(?:we|i)(?:'re| am| are)? (?:want|need|looking for) (?:a |an )?(?:quote|estimate))\b/i
function shopifyEstimate(plan: Plan, post: Candidate, text: string) {
  const service = plan.service
  if (service?.platform !== 'shopify') return
  const estimate = merchantEstimate.exec(text)
  if (!estimate) return
  const passage = text.slice(Math.max(0, estimate.index - 200), estimate.index + 230)
  if (!/\b(?:my|our|we|us|me|I)\b/i.test(passage) || !service.work.test(passage) ||
      !(trustedPlatform(post) === 'shopify' || service.subject.test(passage)) ||
      !/\b(?:fix|rebuild|build|customi[sz]e|migrate|integrate|speed up|redesign|repair|implement|audit|set up|optimi[sz]e|convert)\b/i.test(passage)) return
  return passage.trim()
}

// Bind an employer's request to the work it names. A biography earlier in the
// post can mention a completely different role from the person being hired.
function hiringSignal(plan: Plan, passage: string, titleContext: boolean, platformMatches: boolean) {
  const opening = recruitment.exec(passage)
  if (!opening) return hire.exec(passage) || hiringHeadline.exec(passage) || buyerHeadline.exec(passage)
  const target = passage.slice(opening.index + opening[0].length, opening.index + opening[0].length + 160)
    .split(/[!?;\n]|\.\s+/u, 1)[0].replace(teamMention, ' ')
  const before = passage.slice(0, opening.index)
  if (discussingHiring.test(before) || negatedOpening.test(before) || generalization.test(target)) return null
  const namedRole = occupation.test(target)
  const directRecruitment = /hir(?:e|ing)|recruiting/i.test(opening[0]) || /\b(?:freelance|contractor)\b/i.test(target)
  if (matchLeadTitle(plan, target) && (namedRole || directRecruitment)) return opening
  if (plan.service && (plan.service.subject.test(target) || platformMatches) && plan.service.work.test(target) &&
      (directRecruitment || hire.test(passage))) return opening
  if (namedRole && !titleContext) return null
  if (namedRole && differentOpening(plan, target)) return null
  return hire.exec(passage) || hiringHeadline.exec(passage) || buyerHeadline.exec(passage)
}

// A description can name the people the hire will work with. When the title
// identifies a different occupation, those mentions alone cannot establish a fit.
function differentOpening(plan: Plan, title: string) {
  return plan.technicalRole && (otherOccupation.test(title) || mixedRole.test(title)) &&
    !technicalOccupation.test(title.replace(otherOccupation, ' ').replace(mixedRole, ' '))
}

/** Job adapters establish the type of opening. Match the requested work against it. */
export function matchJobListing(plan: Plan, post: JobListing, browseAll: boolean): ResearchMatch | null {
  if (browseAll) return { kind: 'hiring', excerpt: post.title }
  if (!plan.groups.length || differentOpening(plan, post.title)) return null
  const headline = [post.title, ...(post.tags ?? [])].map(plainEvidence)
  const service = plan.service
  const matchesWork = (fields: string[]) => Boolean(service && fields.some(text => service.subject.test(text)) &&
    fields.some(text => service.work.test(text)))
  if (matchesTitleGroups(plan.groups, ...headline) || matchesWork(headline)) return { kind: 'hiring', excerpt: post.title }
  const allowInferredWork = genericOpening.test(headline[0]) || Boolean(service?.subject.test(headline[0]))
  const shopifyDeliveryRole = service?.platform === 'shopify' && /\b(?:e-?commerce|storefront|front[- ]?end|web production|migration|theme|liquid)\b/i.test(headline[0])
  for (let offset = 0; offset < post.body.length; offset += 200) {
    const passage = post.body.slice(offset, offset + 260)
    const duties = plainEvidence(passage).replace(teamMention, ' ')
    const fields = [...headline, duties]
    if (matchesTitleGroups(plan.groups, ...fields) || (allowInferredWork && matchesWork(fields))) return { kind: 'hiring', excerpt: passage.trim() }
    if (shopifyDeliveryRole && duties.split(/[.!?\n]/).some(sentence =>
      service.subject.test(sentence) && /\b(?:build|implement|migrate|rebuild|redesign|customi[sz]e|integrate|optimi[sz]e)\b.{0,90}\b(?:checkouts?|themes?|storefronts?|stores?|apps?|integration|shopify)\b/i.test(sentence))) {
      return { kind: 'hiring', excerpt: passage.trim() }
    }
  }
  return null
}

/** Match the request against a nearby passage, keeping exact source text as evidence. */
export function matchResearchPost(plan: Plan, post: Candidate): ResearchMatch | null {
  const title = plainEvidence(post.title)
  const body = plainEvidence(post.body)
  const text = title + '\n' + body
  if (!plan.groups.length || seller.test(text) || jobSeeker.test(text) || closedRequest(text) ||
      denial.test(text) || differentOpening(plan, title)) return null
  const service = plan.service
  if (service && consumer.test(text)) return null
  const scope = trustedPlatform(post)
  const tags = post.source === 'stackexchange' ? post.tags?.join(' ') ?? '' : ''
  const platformMatches = !!service?.platform && (service.platform === scope || titleWords(tags).includes(service.platform))
  const headlineHasTopic = Boolean(service?.subject.test(title))
  const headlineHasWork = Boolean(service?.work.test(title))
  const headlineIsLiteral = matchLeadTitle(plan, title)
  const instructionalTitle = instruction.test(title)
  const paidBrief = paidProjectRequest(text.slice(0, 420))
  const canOfferJob = post.source !== 'stackexchange' || qaBuyer.test(text) || !!paidBrief
  if (!instructionalTitle && redditHiringTag(post) && (headlineIsLiteral || (headlineHasTopic && headlineHasWork))) {
    return { kind: 'hiring', excerpt: post.title }
  }
  const estimate = !instructionalTitle && shopifyEstimate(plan, post, text)
  let best: ResearchMatch | null = estimate ? { kind: 'opportunity', excerpt: estimate } : null
  // Source text can exceed a screen. Keep the evidence and subject within a short
  // passage so a hiring comment at the bottom of a long unrelated post cannot qualify it.
  for (const field of [post.title, post.body]) {
    for (let offset = 0; offset < field.length; offset += 220) {
      const original = field.slice(offset, offset + 320)
      const passage = plainEvidence(original)
      const literal = matchLeadTitle(plan, passage)
      const related = service && (platformMatches || service.subject.test(passage) || (offset === 0 && headlineHasTopic)) &&
        (service.work.test(passage) || (offset === 0 && headlineHasWork))
      const inTitle = field === post.title
      const titleContext = !inTitle && offset === 0 && headlineIsLiteral
      if (!literal && !related && !titleContext) continue
      const hiring = instructionalTitle || !canOfferJob ? null : hiringSignal(plan, passage, titleContext, platformMatches) ||
        paidProjectRequest(passage) || (inTitle && offset === 0 ? paidBrief : null)
      const asking = instructionalTitle || instruction.test(passage) ? null : help.exec(passage) || implementation.exec(passage) || breakage.exec(passage) || blockedTask.exec(passage) || howToQuestion.exec(passage) || exploring.exec(passage) || (commercialReferral(passage) ? referral.exec(passage) : null)
      const kind: ResearchMatchKind | null = hiring ? 'hiring' : asking ? 'help' : literal ? 'topic' : null
      if (!kind) continue
      // plainEvidence only changes URL lengths, so locate the real phrase again for highlighting.
      const signal = (hiring || asking)?.[0]
      const realPosition = signal ? original.replace(/[’‘]/g, "'").toLowerCase().indexOf(signal.toLowerCase()) : 0
      const start = Math.max(0, realPosition - 70)
      const match: ResearchMatch = { kind, excerpt: original.slice(start, start + 240).trim() }
      if (kind === 'hiring') return match
      if (!best || (kind === 'help' && best.kind === 'topic')) best = match
    }
  }
  return best
}
