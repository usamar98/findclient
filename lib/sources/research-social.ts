import { z } from 'zod'
import { matchResearchPost, researchMatchPlan } from '../research-matching'
import { apiURL, cleanPosts, ProviderBackoff, remote, type Adapter, type NormalizedPost } from './shared'
import { redditRoute, rejectRedditOffer } from './reddit-access'

// Both providers support OR groups. Keep secondary skill terms tied to buyer
// language so general chatter doesn't fill the single, rate-limited response.
function socialQuery(query: string, conjunction: ' ' | ' AND ') {
  const [original, ...related] = researchMatchPlan(query).queries
  if (!related.length) return query
  const alternatives = related.map(term => '"' + term + '"').join(' OR ')
  return '("' + original + '" OR ((' + alternatives + ')' + conjunction +
    '(hiring OR hire OR need OR help OR wanted OR contractor OR freelance)))'
}

const xResponse = z.object({
  meta: z.object({ result_count: z.number() }),
  data: z.array(z.unknown()).optional(),
  includes: z.object({ users: z.array(z.object({ id: z.string(), username: z.string() })).optional() }).optional(),
})
const xPost = z.object({
  id: z.string().regex(/^\d+$/), author_id: z.string(), created_at: z.iso.datetime({ offset: true }), text: z.string(),
  referenced_tweets: z.array(z.object({ type: z.string() })).optional(),
})

async function searchX(expression: string, since: Date, permittedAuthors?: Set<string>) {
  const url = apiURL('https://api.x.com/2/tweets/search/recent', {
    query: expression + ' -is:retweet', sort_order: 'recency', start_time: since.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    'tweet.fields': 'created_at,author_id,referenced_tweets', expansions: 'author_id', 'user.fields': 'username', max_results: '10',
  })
  const response = await remote(url, { cache: 'no-store', headers: { Authorization: 'Bearer ' + process.env.X_BEARER_TOKEN } })
  const result = xResponse.parse(await response.json())
  const users = new Map(result.includes?.users?.map(user => [user.id, user.username]))
  return cleanPosts((result.data ?? []).flatMap(record => {
    const parsed = xPost.safeParse(record)
    if (!parsed.success) return []
    const post = parsed.data
    if (post.referenced_tweets?.some(tweet => tweet.type === 'retweeted')) return []
    const author = users.get(post.author_id)
    if (!author || !/^[a-z0-9_]{1,15}$/i.test(author)) return []
    if (permittedAuthors && (!permittedAuthors.has(author.toLowerCase()) || post.referenced_tweets?.length)) return []
    return [{ source: 'x', url: 'https://x.com/' + author + '/status/' + post.id, author,
      title: post.text.slice(0, 180), body: post.text, posted_at: post.created_at }]
  }), since)
}
export const xRecent: Adapter = {
  search: (query, since) => searchX(socialQuery(query, ' '), since),
}
export function readOptedInX(authors: Set<string>, since: Date) {
  // X recent search accepts only the previous seven days.
  const start = new Date(Math.max(+since, Date.now() - 7 * 86400_000 + 60_000))
  const from = [...authors].map(handle => 'from:' + handle).join(' OR ')
  return searchX('(' + from + ') (hiring OR contractor OR freelance OR "looking to hire") -is:quote -is:reply', start, authors)
}

const redditToken = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() })
const hiringSubs = ['forhire', 'freelance_forhire', 'designjobs']
const shopifySubs = ['shopify', 'shopifydev', 'shopifyappdev', 'ecommerce']
const redditPost = z.object({
  kind: z.literal('t3'), data: z.object({
    id: z.string().regex(/^[a-z0-9]+$/i), subreddit: z.string().regex(/^[a-z0-9_]+$/i),
    title: z.string(), author: z.string(), selftext: z.string().default(''), created_utc: z.number().positive(),
    crosspost_parent: z.string().nullish(), removed_by_category: z.string().nullish(),
    over_18: z.boolean().optional(), archived: z.boolean().optional(), locked: z.boolean().optional(),
    stickied: z.boolean().optional(), is_self: z.boolean().optional(), link_flair_text: z.string().nullish(),
  }),
})
let cachedToken: { value: string; expiresAt: number } | undefined
let tokenRequest: Promise<string> | undefined
async function getRedditToken(userAgent: string) {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value
  if (!tokenRequest) tokenRequest = (async () => {
    const basic = Buffer.from(process.env.REDDIT_CLIENT_ID + ':' + process.env.REDDIT_CLIENT_SECRET).toString('base64')
    const response = await remote('https://www.reddit.com/api/v1/access_token', {
      method: 'POST', cache: 'no-store', body: new URLSearchParams({ grant_type: 'client_credentials' }),
      headers: { Authorization: 'Basic ' + basic, 'User-Agent': userAgent },
    })
    const token = redditToken.parse(await response.json())
    cachedToken = { value: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 }
    return cachedToken.value
  })().finally(() => { tokenRequest = undefined })
  return tokenRequest
}

const redditListing = z.object({ data: z.object({ children: z.array(z.unknown()), after: z.string().nullish() }) })

async function readRedditPage(url: URL, since: Date, communities: readonly string[], publicDisplay: boolean, hiringOnly: boolean) {
  const userAgent = process.env.REDDIT_USER_AGENT!
  const token = await getRedditToken(userAgent)
  let result: Response
  try {
    result = await remote(url, { cache: 'no-store', headers: { Authorization: 'Bearer ' + token, 'User-Agent': userAgent } })
  } catch (error) {
    if (error instanceof Error && error.message === 'Source returned HTTP 401') cachedToken = undefined
    throw error
  }
  const listing = redditListing.parse(await result.json())
  const posts = cleanPosts(listing.data.children.flatMap(record => {
    const parsed = redditPost.safeParse(record)
    if (!parsed.success) return []
    const p = parsed.data.data
    if ((communities.length && !communities.includes(p.subreddit.toLowerCase())) || p.crosspost_parent ||
      p.removed_by_category || p.locked || p.archived || p.stickied || p.over_18 || p.author === '[deleted]' ||
      /^AutoModerator$/i.test(p.author) || rejectRedditOffer(p.title, p.link_flair_text ?? '')) return []
    const hiringFlair = /^\s*[\[(]?\s*(?:hiring|help wanted|paid job|job opening)\s*[\])]?\s*$/i.test(p.link_flair_text ?? '')
    if (publicDisplay && (p.is_self !== true || p.over_18 !== false)) return []
    if (hiringOnly && !hiringFlair && !/^\s*(?:\[hiring\]|hiring\b)/i.test(p.title)) return []
    const published = new Date(p.created_utc * 1000)
    if (!Number.isFinite(published.getTime()) || p.selftext === '[removed]' || p.selftext === '[deleted]') return []
    return [{ source: 'reddit', url: 'https://www.reddit.com/r/' + p.subreddit + '/comments/' + p.id + '/',
      title: p.title, body: p.selftext, author: p.author, posted_at: published.toISOString(),
      ...(hiringFlair && p.is_self === true && { tags: ['Hiring'] }) }]
  }), since)
  return { posts, partial: Boolean(listing.data.after) }
}

function newestThreads(communities: readonly string[]) {
  return apiURL('https://oauth.reddit.com/r/' + communities.join('+') + '/new', { limit: '100', raw_json: '1' })
}

// The chronological community listing can contain a submission before search
// indexes its text. Search outside those communities unless the user restricted
// their saved watchlist. The downstream qualifier still matches the exact skill.
type RedditSearchOptions = { watchlist?: readonly string[]; reserveExtra?: () => Promise<boolean>; publicDisplay?: boolean }
export async function readRedditLeads(query: string, since: Date,
  { watchlist = [], reserveExtra, publicDisplay = false }: RedditSearchOptions = {}) {
  if (redditRoute(publicDisplay) !== 'oauth') throw new Error('Approved Reddit API access is unavailable.')
  const publicHiring = publicDisplay && !query
  const match = researchMatchPlan(query)
  const watched = [...new Set(watchlist.map(s => s.toLowerCase()))]
  if (watched.length > 10 || watched.some(s => !/^[a-z0-9][a-z0-9_]{0,20}$/.test(s))) throw new Error('Invalid subreddit watchlist.')
  const communities = watched.length ? watched : [...hiringSubs, ...(/\bshopify\b/i.test(query) ? shopifySubs : [])]
  const path = watched.length ? '/r/' + watched.join('+') + '/search' : '/search'
  const search = apiURL('https://oauth.reddit.com' + path, {
    q: publicHiring ? '(title:hiring OR flair:hiring)' : socialQuery(query, ' AND '),
    sort: 'new', t: 'day', type: 'link', limit: '75', raw_json: '1',
    ...(watched.length > 0 && { restrict_sr: 'on' }),
  })
  const reads = [
    { url: search, communities: watched, label: 'Reddit keyword search' },
    { url: newestThreads(communities), communities, label: 'Newest posts in ' + communities.map(s => 'r/' + s).join(', ') },
  ]
  const unique = new Map<string, NormalizedPost>()
  const checkedFeeds: string[] = [], unavailableFeeds: string[] = []
  let partial = false, retryAt: Date | undefined, failure: unknown
  for (const [i, read] of reads.entries()) {
    try {
      if (i && reserveExtra && !await reserveExtra()) { unavailableFeeds.push(read.label); break }
      const page = await readRedditPage(read.url, since, read.communities, publicDisplay, publicHiring)
      for (const post of page.posts) {
        if (i && query && !matchResearchPost(match, post)) continue
        unique.set(post.url, post)
      }
      checkedFeeds.push(read.label)
      partial ||= page.partial
    } catch (error) {
      failure = error
      unavailableFeeds.push(read.label)
      if (error instanceof ProviderBackoff) { retryAt = error.retryAt; break }
      if (error instanceof Error && /^Source returned HTTP (401|402|403)$/.test(error.message)) break
    }
  }
  if (!checkedFeeds.length) throw failure
  return { posts: [...unique.values()].sort((a, b) => b.posted_at.localeCompare(a.posted_at)),
    checkedFeeds, unavailableFeeds, partial: partial || unavailableFeeds.length > 0, retryAt }
}
export const redditRecent: Adapter = {
  search: async (query, since, watches) => (await readRedditLeads(query, since, { watchlist: watches?.subreddits })).posts,
}
export function readRedditHiring(since: Date, reserveExtra: () => Promise<boolean>) {
  return readRedditLeads('', since, { watchlist: hiringSubs, reserveExtra, publicDisplay: true })
}
