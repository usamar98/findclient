import robotsParser from 'robots-parser'
import { XMLParser } from 'fast-xml-parser'
import { Parser } from 'htmlparser2'
import { z } from 'zod'
import { matchResearchPost, researchMatchPlan } from '../research-matching'
import { maxJobAgeMs } from '../research-windows'
import { bodyText, cleanPosts, ProviderBackoff, remote, type Adapter, type NormalizedPost } from './shared'
import { authorizedShopifyHosts } from './shopify-access'

type PublishedFeed = {
  url: string
  postPath: RegExp
  source: 'shopify' | 'forums'
  community: string
  entries?: 'discourse-posts' | 'wordpress-posts'
  minCacheSeconds?: number
}
const discourseTopic = /^\/t\/(?:[^/]+\/)?\d+\/?$/
const feeds = [
  { community: 'Bubble', url: 'https://forum.bubble.io/latest.rss?order=created', postPath: discourseTopic, source: 'forums' },
  { community: 'WordPress', url: 'https://wordpress.org/support/forums/feed/', postPath: /^\/support\/topic\/[^/]+\/?$/, source: 'forums', entries: 'wordpress-posts' },
  { community: 'Webflow', url: 'https://community.webflow.com/rss/feed', postPath: /^\/[^/]+\/post\/[^/]+\/?$/, source: 'forums' },
] as const satisfies readonly PublishedFeed[]
const wordpressJobsKey = 'forum:wordpress-jobs'
export const forumFeedKeys = [...feeds.map(feed => 'forum:' + feed.community.toLowerCase()), wordpressJobsKey]
const shopifyFeeds = [
  { community: 'Shopify merchants', url: 'https://community.shopify.com/posts.rss', postPath: discourseTopic, source: 'shopify', entries: 'discourse-posts' },
  { community: 'Shopify developers', url: 'https://community.shopify.dev/posts.rss', postPath: discourseTopic, source: 'shopify', entries: 'discourse-posts' },
] as const satisfies readonly PublishedFeed[]
export const shopifyFeedKeys = ['shopify', 'shopify:developers']
const item = z.object({
  title: z.string(),
  link: z.string().url(),
  description: z.string().optional(),
  'content:encoded': z.string().optional(),
  'dc:creator': z.string().optional(),
  pubDate: z.string().regex(/\d{2}:\d{2}:\d{2}\s+(?:[+-]\d{4}|UTC|GMT)$/i),
  'discourse:topicClosed': z.string().optional(),
  'discourse:topicArchived': z.string().optional(),
})
const channel = z.object({ rss: z.object({ channel: z.object({ item: z.array(z.unknown()).default([]) }) }) })
const xmlParser = new XMLParser({
  parseTagValue: false,
  processEntities: false,
  isArray: (_name, path) => path === 'rss.channel.item',
})

const headers = { 'User-Agent': 'LeadToClient/1.0 (community RSS reader)' }
const agents = ['LeadToClient', 'Clientfind']
const hiringCategories = {
  shopify: { url: 'https://community.shopify.com/c/job-listings/334.json?order=created', id: 334 },
  forums: { url: 'https://forum.bubble.io/c/jobs-freelance/13.json?order=created', id: 13 },
}
const askAndOffer = { url: 'https://community.shopify.com/c/ask-offer/294.json?order=created', id: 294 }
const sellerHeadline = /^\s*\[\s*(?:offer|for hire|app introduction)\s*\]|^\s*(?:available for hire|hire me)\b/i
const buyerHeadline = /\[\s*(?:ask|hiring|request)\s*\]|\b(?:looking to hire|seeking (?:a |an )?(?:quote|developer|designer|partner)|need (?:a |an )?(?:developer|designer|expert)|help (?:adapting|fixing|building))\b/i
const publicJobTopic = z.object({
  id: z.number().int().positive(), category_id: z.number().int(), visible: z.boolean(),
  closed: z.boolean(), archived: z.boolean(), created_at: z.iso.datetime({ offset: true }), title: z.string().optional(),
})
const firstJobPost = z.object({
  id: z.number().int().positive(), category_id: z.number().int(), closed: z.boolean(), archived: z.boolean(),
  slug: z.string().regex(/^[\p{L}\p{N}_-]+$/u), title: z.string().min(1),
  post_stream: z.object({ posts: z.array(z.unknown()) }),
})
const firstAuthor = z.object({
  post_number: z.literal(1), post_type: z.literal(1), hidden: z.literal(false), username: z.string().min(1),
  created_at: z.iso.datetime({ offset: true }), cooked: z.string(),
})
async function publisherRules(origin: string) {
  const robotsUrl = origin + '/robots.txt'
  const robots = await remote(robotsUrl, { headers, next: { revalidate: 3600 } })
  return robotsParser(robotsUrl, await bodyText(robots, 512000))
}

// A help request inside a quoted parent post doesn't belong to the person replying.
function authorText(html: string) {
  let skipped = 0
  const chunks: string[] = []
  const parser = new Parser({
    onopentag(name, attrs) {
      if (skipped || ['blockquote', 'aside', 'script', 'style', 'q', 'cite'].includes(name) ||
        /(?:^|\s)(?:quote|bbp-reply-signature|discourse-post-footer)(?:\s|$)/.test(attrs.class ?? '')) skipped++
      else if (['p', 'br', 'li', 'div'].includes(name)) chunks.push(' ')
    },
    onclosetag(name) {
      if (skipped) skipped--
      else if (['p', 'li', 'div'].includes(name)) chunks.push(' ')
    },
    ontext(value) { if (!skipped) chunks.push(value) },
  })
  parser.end(html)
  return chunks.join('').replace(/\s+/g, ' ').trim()
}

async function readFeed(feed: PublishedFeed, since: Date, rules: Awaited<ReturnType<typeof publisherRules>>, onSampled?: () => void, originalTopicsOnly = false) {
  const origin = new URL(feed.url).origin
  if (agents.some(agent => rules.isAllowed(feed.url, agent) !== true)) throw new FeedAccessRestricted()
  const cacheSeconds = Math.max(feed.minCacheSeconds ?? 60, ...agents.map(agent => rules.getCrawlDelay(agent) ?? 0))
  const response = await remote(feed.url, { headers, next: { revalidate: cacheSeconds } })
  const xml = await bodyText(response, 2_000_000)
  if (/<!DOCTYPE/i.test(xml)) throw new Error('Invalid feed.')
  const rows = channel.parse(xmlParser.parse(xml)).rss.channel.item
  const posts: NormalizedPost[] = []
  let oldest = Infinity
  for (const row of rows) {
    const parsed = item.safeParse(row)
    if (!parsed.success) continue
    const p = parsed.data
    const published = Date.parse(p.pubDate)
    if (Number.isFinite(published)) oldest = Math.min(oldest, published)
    if (p['discourse:topicClosed'] === 'Yes' || p['discourse:topicArchived'] === 'Yes') continue
    const link = new URL(p.link)
    if (link.origin !== origin || !feed.postPath.test(link.pathname)) continue
    const html = p['content:encoded'] || p.description || ''
    const body = feed.entries || onSampled ? authorText(html) : html
    let title = p.title
    if (feed.entries) {
      const discourse = feed.entries === 'discourse-posts'
      const number = (discourse ? /^#post_([1-9]\d*)$/ : /^#post-([1-9]\d*)$/).exec(link.hash)?.[1]
      if (!number) continue
      if (!body) continue
      // The feed title of a Discourse reply is the parent topic's title.
      const isReply = discourse ? number !== '1' : /^reply to:/i.test(title.trim())
      if (originalTopicsOnly && isReply) continue
      if (isReply) title = body.slice(0, 180)
      if (discourse) {
        link.hash = ''
        link.search = ''
        link.pathname = link.pathname.replace(/\/$/, '') + (number === '1' ? '' : '/' + number)
      }
    }
    posts.push({
      source: feed.source, title, url: link.href, body,
      author: p['dc:creator'] ?? '', posted_at: p.pubDate,
    })
  }
  if (rows.length >= 10 && Number.isFinite(oldest) && oldest > since.getTime()) onSampled?.()
  return cleanPosts(posts, since)
}

async function searchFeed(feed: PublishedFeed, query: string, since: Date) {
  const rules = await publisherRules(new URL(feed.url).origin)
  const posts = await readFeed(feed, since, rules)
  if (!query.trim()) return posts
  const plan = researchMatchPlan(query)
  return posts.filter(post => matchResearchPost(plan, post))
}

export class FeedAccessRestricted extends Error {
  constructor() { super('The publisher restricts access to this feed.') }
}

export const shopify: Adapter = {
  async search(query, since) {
    const feed = await fetchShopifyResearchCandidates(since, undefined, { jobCardsOnly: true })
    if (!feed.checked.length) {
      if (feed.backoffs.length) throw new ProviderBackoff(new Date(Math.max(...feed.backoffs.map(gate => +gate.retryAt))))
      throw new Error('The Shopify community feeds could not be checked.')
    }
    const plan = researchMatchPlan(query)
    return feed.posts.filter(post => !sellerHeadline.test(post.title) && (!query.trim() || matchResearchPost(plan, post)))
  },
}

export async function searchForumFeeds(query: string, since: Date, cooldowns: ReadonlyMap<string, number> = new Map()) {
  return collectFeeds(feeds.map((feed, i) => ({
    key: forumFeedKeys[i], label: feed.community, read: () => searchFeed(feed, query, since),
  })), cooldowns)
}

// Busy support forums can push a job off the front page. Discourse's public
// merchant Job Listings category retains the original topic creation dates.
async function readJobTopics(source: keyof typeof hiringCategories, since: Date, rules: Awaited<ReturnType<typeof publisherRules>>, markPartial: () => void,
  backoffs: { source: string; retryAt: Date }[], category = hiringCategories[source]) {
  const origin = new URL(category.url).origin
  const ttl = Math.max(60, ...agents.map(agent => rules.getCrawlDelay(agent) ?? 0))
  async function json(url: string) {
    if (agents.some(agent => rules.isAllowed(url, agent) !== true)) throw new FeedAccessRestricted()
    const response = await remote(url, { headers: { ...headers, Accept: 'application/json' }, next: { revalidate: ttl } })
    return JSON.parse(await bodyText(response, 1_500_000)) as unknown
  }
  const list = z.object({ topic_list: z.object({ topics: z.array(z.unknown()), more_topics_url: z.string().nullish() }) })
    .parse(await json(category.url)).topic_list
  const topics = list.topics.flatMap(value => {
    const row = publicJobTopic.safeParse(value)
    if (!row.success) { markPartial(); return [] }
    return [row.data]
  })
  const inWindow = topics.filter(topic => Date.parse(topic.created_at) >= since.getTime() && Date.parse(topic.created_at) <= Date.now())
  const open = inWindow.filter(topic => topic.category_id === category.id && topic.visible && !topic.closed && !topic.archived &&
    !(source === 'shopify' && sellerHeadline.test(topic.title ?? '')))
  // A busy Ask & Offer page mixes briefs, advertisements and support discussions.
  if (source === 'shopify' && category.id === askAndOffer.id) {
    open.sort((a, b) => Number(buyerHeadline.test(b.title ?? '')) - Number(buyerHeadline.test(a.title ?? '')))
  }
  const limit = 6
  if (open.length > limit || (list.more_topics_url && (!topics.length || inWindow.length === topics.length))) markPartial()
  const results = await Promise.allSettled(open.slice(0, limit).map(async topic => {
    const response = await json(origin + '/t/' + topic.id + '/1.json')
    const parsed = firstJobPost.safeParse(response)
    if (!parsed.success || parsed.data.id !== topic.id) { markPartial(); return [] }
    const job = parsed.data
    if (job.category_id !== category.id || job.closed || job.archived || (source === 'shopify' && sellerHeadline.test(job.title))) return []
    const op = job.post_stream.posts.map(post => firstAuthor.safeParse(post)).find(post => post.success)?.data
    if (!op) return []
    return cleanPosts([{ source, title: job.title, body: authorText(op.cooked), author: op.username,
      url: origin + '/t/' + encodeURIComponent(job.slug) + '/' + job.id, posted_at: op.created_at }], since)
  }))
  const posts: NormalizedPost[] = []
  for (const result of results) {
    if (result.status === 'fulfilled') posts.push(...result.value)
    else {
      markPartial()
      if (result.reason instanceof ProviderBackoff) backoffs.push({ source: source === 'forums' ? 'forum:bubble' : 'shopify', retryAt: result.reason.retryAt })
      if (results.every(row => row.status === 'rejected')) throw result.reason
    }
  }
  return posts
}

type FeedTask = { key: string; label: string; read(): Promise<NormalizedPost[]> }

async function collectFeeds(tasks: FeedTask[], cooldowns: ReadonlyMap<string, number>, reportProviderStatus = false) {
  const results = await Promise.allSettled(tasks.map(task =>
    (cooldowns.get(task.key) ?? 0) > Date.now() ? Promise.resolve(null) : task.read(),
  ))
  if (reportProviderStatus && results.length && results.every(result => result.status === 'rejected' && result.reason instanceof FeedAccessRestricted)) {
    throw new FeedAccessRestricted()
  }
  const checked: string[] = []
  const unavailable: string[] = []
  const backoffs: { source: string; retryAt: Date }[] = []
  const posts: NormalizedPost[] = []
  for (const [i, result] of results.entries()) {
    const community = tasks[i].label
    if (result.status === 'fulfilled' && result.value !== null) {
      checked.push(community)
      posts.push(...result.value)
    } else {
      unavailable.push(community)
      if (result.status === 'rejected' && result.reason instanceof ProviderBackoff) {
        backoffs.push({ source: tasks[i].key, retryAt: result.reason.retryAt })
      } else if (reportProviderStatus && result.status === 'fulfilled' && !backoffs.some(gate => gate.source === tasks[i].key)) {
        const retry = cooldowns.get(tasks[i].key)
        if (retry) backoffs.push({ source: tasks[i].key, retryAt: new Date(retry) })
      }
    }
  }
  const unique = new Map<string, NormalizedPost>()
  for (const post of posts) if (!unique.has(post.url)) unique.set(post.url, post)
  return { posts: [...unique.values()].sort((a, b) => b.posted_at.localeCompare(a.posted_at)), checked, unavailable, backoffs }
}

type CommunityReadOptions = { includeJobListings?: boolean; jobCardsOnly?: boolean }

async function liveFeeds(communities: readonly PublishedFeed[], keys: string[], since: Date, cooldowns: ReadonlyMap<string, number>,
  { includeJobListings, jobCardsOnly }: CommunityReadOptions) {
  const rules = new Map<string, ReturnType<typeof publisherRules>>()
  const tasks: FeedTask[] = []
  let sampled = false
  const markSampled = () => { sampled = true }
  const threadBackoffs: { source: string; retryAt: Date }[] = []
  const source = communities[0].source
  const permitted = authorizedShopifyHosts()
  if (source === 'shopify' && !permitted.length) throw new FeedAccessRestricted()
  const disabled: string[] = []
  function getRules(origin: string) {
    let permission = rules.get(origin)
    if (!permission) { permission = publisherRules(origin); rules.set(origin, permission) }
    return permission
  }
  function add(feed: PublishedFeed, key: string, label: string, verifyTopicDates = false) {
    const origin = new URL(feed.url).origin
    tasks.push({ key, label, async read() {
      const policy = await getRules(origin)
      const rows = await readFeed(feed, since, policy, markSampled, jobCardsOnly)
      if (!verifyTopicDates) return rows
      // bbPress all-topics uses last-active timestamps. Read the thread feed for
      // the actual datestamped entries of at most two recently active discussions.
      if (rows.length > 2) markSampled()
      const results = await Promise.allSettled(rows.slice(0, 2).map(async row => {
        const topic = new URL(row.url)
        topic.search = ''
        topic.hash = ''
        topic.pathname = topic.pathname.replace(/\/?$/, '/feed/')
        const entries = await readFeed({ ...feed, url: topic.href, entries: 'wordpress-posts' }, since, policy, markSampled, jobCardsOnly)
        return entries.filter(post => new URL(post.url).pathname === new URL(row.url).pathname)
      }))
      const verified: NormalizedPost[] = []
      for (const result of results) {
        if (result.status === 'fulfilled') verified.push(...result.value)
        else {
          markSampled()
          if (results.every(result => result.status === 'rejected')) throw result.reason
          if (result.reason instanceof ProviderBackoff) threadBackoffs.push({ source: key, retryAt: result.reason.retryAt })
        }
      }
      return verified
    } })
  }
  for (const [i, community] of communities.entries()) {
    if (source === 'shopify' && !permitted.some(host => new URL(community.url).hostname === host)) {
      disabled.push(community.community + ' (publisher access required)')
      continue
    }
    // WordPress directs paid requests to jobs.wordpress.net. Its support
    // forums remain useful for technical research, not for public job cards.
    if (jobCardsOnly && community.entries === 'wordpress-posts') continue
    const key = keys[i]
    add(community, key, community.community)
    if (community.entries === 'discourse-posts' && Date.now() - since.getTime() >= 3600000) {
      // When 50 individual replies have filled the activity feed, topic-only RSS
      // can still contain older openings inside the chosen hour/day.
      add({ ...community, url: new URL('/latest.rss?order=created', community.url).href, entries: undefined }, key, community.community + ' topics')
    } else if (community.entries === 'wordpress-posts') {
      add({ ...community, url: 'https://wordpress.org/support/view/all-topics/feed/', entries: undefined }, key, 'WordPress topics', true)
    }
  }
  if ((includeJobListings || jobCardsOnly) && (source !== 'shopify' || permitted.includes('community.shopify.com'))) {
    const origin = new URL(hiringCategories[source].url).origin
    tasks.unshift({ key: keys[0], label: source === 'shopify' ? 'Shopify Job Listings' : 'Bubble Jobs / Freelance', read: async () =>
      readJobTopics(source, since, await getRules(origin), markSampled, threadBackoffs) })
    if (source === 'shopify') tasks.push({ key: keys[0], label: 'Shopify Ask & Offer', read: async () =>
      readJobTopics(source, since, await getRules(origin), markSampled, threadBackoffs, askAndOffer) })
    if (source === 'forums') add({ community: 'WordPress Jobs', url: 'https://jobs.wordpress.net/feed/',
      postPath: /^\/job\/[\w-]+\/?$/, source, minCacheSeconds: 3600 }, wordpressJobsKey, 'WordPress Jobs')
  }
  const result = await collectFeeds(tasks, cooldowns, source === 'shopify')
  const unavailable = [...result.unavailable, ...disabled]
  const posts = source === 'shopify' && (jobCardsOnly || includeJobListings)
    ? result.posts.filter(post => !sellerHeadline.test(post.title)) : result.posts
  return { ...result, posts, unavailable, backoffs: [...result.backoffs, ...threadBackoffs], partial: sampled || unavailable.length > 0 }
}

export function fetchShopifyResearchCandidates(since: Date, cooldowns: ReadonlyMap<string, number> = new Map(), options: CommunityReadOptions = {}) {
  return liveFeeds(shopifyFeeds, shopifyFeedKeys, new Date(Math.max(+since, Date.now() - maxJobAgeMs)), cooldowns, options)
}

const livePublicFeeds: PublishedFeed[] = [
  { ...feeds[0], url: 'https://forum.bubble.io/posts.rss', entries: 'discourse-posts' },
  feeds[1], feeds[2],
]
export function fetchForumResearchCandidates(since: Date, cooldowns: ReadonlyMap<string, number> = new Map(), options: CommunityReadOptions = {}) {
  return liveFeeds(livePublicFeeds, forumFeedKeys, since, cooldowns, options)
}
