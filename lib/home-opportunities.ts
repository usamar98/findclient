import 'server-only'
import { unstable_cache } from 'next/cache'
import { cache } from 'react'
import { mergeHomeOpportunities, selectHomeOpportunities } from './home-opportunity-selection'
import { homeServices, type HomeOpportunitySnapshot } from './home-opportunity-types'
import type { ResearchCandidate } from './research-catalog'
import { maxJobAgeMs } from './research-windows'
import { searchContractBoard } from './sources/contract-boards'
import { searchMastodonJobs } from './sources/mastodon-jobs'
import { searchOpenJobBoard } from './sources/open-job-boards'
import { readOriginalBlueskyPosts } from './sources/shared-hiring'
import { ProviderBackoff } from './sources/shared'

// Public syndication feeds or official public APIs. These readers validate source
// permalinks and publication times; social readers also honor visibility settings.
// Public readers must never access a workspace, a scored inbox, or a paid index.
const previewSources = ['weworkremotely', 'remoteok', 'jobicy', 'jobtech', 'mastodon', 'bluesky'] as const
type PreviewSource = typeof previewSources[number]
type Feed = { posts: ResearchCandidate[]; partial: boolean; retryAt?: Date }
const cooldowns = new Map<PreviewSource, number>()

async function readFeed(source: PreviewSource, since: Date): Promise<Feed> {
  if (source === 'bluesky') {
    const terms = [...homeServices.map(service => service.query), '"looking to hire"', '"recommend an agency"']
    return readOriginalBlueskyPosts(since, terms, performance.now() + 10_000)
  }
  const feed = source === 'jobicy' || source === 'jobtech' ? await searchOpenJobBoard(source, since)
    : source === 'mastodon' ? await searchMastodonJobs(since) : await searchContractBoard(source, since)
  return { posts: [...feed.posts, ...(feed.unpricedContracts ?? [])], partial: feed.partial,
    retryAt: 'retryAt' in feed && feed.retryAt instanceof Date ? feed.retryAt : undefined }
}

async function readPublicSource(source: PreviewSource) {
  const since = new Date(Date.now() - maxJobAgeMs)
  const unavailable = { checkedAt: Date.now(), source, available: false, partial: false, opportunities: [] }
  if ((cooldowns.get(source) ?? 0) > Date.now()) return unavailable
  try {
    const feed = await readFeed(source, since)
    if (feed.retryAt) cooldowns.set(source, +feed.retryAt)
    const checkedAt = Date.now()
    return { checkedAt, source, available: true, partial: feed.partial, opportunities: selectHomeOpportunities(feed.posts, checkedAt) }
  } catch (error) {
    if (error instanceof ProviderBackoff) cooldowns.set(source, +error.retryAt)
    return unavailable
  }
}

// Cache qualified public metadata only. Hourly publishers share one read across
// visitors, including when the homepage is dynamically rendered.
const hourlySource = unstable_cache(readPublicSource, ['home-hourly-listings-v1'], { revalidate: 3600 })
const recentSource = unstable_cache(readPublicSource, ['home-recent-listings-v1'], { revalidate: 300 })

export const getHomeOpportunities = cache(async (): Promise<HomeOpportunitySnapshot> => {
  const reads = await Promise.all(previewSources.map(source =>
    source === 'weworkremotely' || source === 'jobicy' ? hourlySource(source) : recentSource(source)))
  const opportunities = mergeHomeOpportunities(reads.flatMap(read => read.opportunities), Date.now())
  return { checkedAt: new Date(Math.max(...reads.map(read => read.checkedAt))).toISOString(),
    opportunities, sources: reads.map(({ source, available, partial }) => ({ source, available, partial })) }
})
