import 'server-only'
import { unstable_cache } from 'next/cache'
import { cache } from 'react'
import { admin } from './db/admin'
import { mergeHomeOpportunities, selectHomeOpportunities, type SourceOpportunity } from './home-opportunity-selection'
import type { HomeOpportunitySnapshot, HomeReadStatus, HomeSourceStatus } from './home-opportunity-types'
import { researchSources, type ResearchSourceId } from './research-catalog'
import { maxJobAgeMs } from './research-windows'
import { searchContractBoard } from './sources/contract-boards'
import { readHomeCommunity } from './sources/home-communities'
import { searchOpenJobBoard } from './sources/open-job-boards'
import { searchPublicProjects } from './sources/public-projects'
import { ProviderBackoff } from './sources/shared'

type SourceResult = HomeSourceStatus & { checkedAt: number; opportunities: SourceOpportunity[] }
const hourlySources = new Set<ResearchSourceId>(['weworkremotely', 'jobicy', 'indiehackers', 'x', 'reddit'])

// Only opted-in, metered community adapters call this. Public boards and feeds
// can be read independently of Supabase, authentication and workspace data.
async function reserveMetered() {
  const limit = Number(process.env.LIVE_RESEARCH_DAILY_PROVIDER_LIMIT?.trim() || 100)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2147483647) return false
  const { data, error } = await admin().rpc('allow_request', {
    p_key: 'live-metered:project', p_limit: limit, p_window: 86400,
  })
  if (error) throw new Error('Public source quota unavailable.')
  return data === true
}

async function readFeed(source: ResearchSourceId, since: Date) {
  if (source !== 'weworkremotely' && source !== 'remoteok' && source !== 'github' && source !== 'jobicy' && source !== 'jobtech') {
    return readHomeCommunity(source, since, reserveMetered)
  }
  const feed = source === 'jobicy' || source === 'jobtech' ? await searchOpenJobBoard(source, since)
    : source === 'github' ? await searchPublicProjects(source, since) : await searchContractBoard(source, since)
  return { posts: [...feed.posts, ...('unpricedContracts' in feed ? feed.unpricedContracts ?? [] : [])],
    status: 'checked' as const, partial: feed.partial, retryAt: 'retryAt' in feed ? feed.retryAt : undefined, note: undefined }
}

function empty(source: ResearchSourceId, status: HomeReadStatus, note?: string): SourceResult {
  return { source, status, available: false, partial: false, checkedAt: Date.now(), opportunities: [], note }
}

class SourceFailure extends Error {
  constructor(readonly result: SourceResult, readonly retryAt: number) {
    super('Public opportunity source ' + result.source + ': ' + result.status)
  }
}
const backoffs = new Map<ResearchSourceId, SourceFailure>()

// Cache qualified public metadata only. Throw on transient failures so a failed
// background refresh does not replace a good cached feed with an empty one.
async function readPublicSource(source: ResearchSourceId): Promise<SourceResult> {
  const backoff = backoffs.get(source)
  if (backoff && backoff.retryAt > Date.now()) throw backoff
  try {
    const feed = await readFeed(source, new Date(Date.now() - maxJobAgeMs))
    const checkedAt = Date.now()
    if (feed.status === 'cooldown' || feed.status === 'unavailable') {
      throw new SourceFailure(empty(source, feed.status, feed.note), feed.retryAt?.getTime() ?? checkedAt + 60_000)
    }
    if (feed.retryAt) backoffs.set(source, new SourceFailure(empty(source, 'cooldown'), +feed.retryAt))
    return { source, status: feed.status, available: feed.status === 'checked', partial: feed.partial, note: feed.note,
      checkedAt, opportunities: selectHomeOpportunities(feed.posts.filter(post => post.source === source), checkedAt) }
  } catch (error) {
    const failure = error instanceof SourceFailure ? error : error instanceof ProviderBackoff
      ? new SourceFailure(empty(source, 'cooldown'), +error.retryAt)
      : new SourceFailure(empty(source, 'unavailable'), Date.now() + 60_000)
    backoffs.set(source, failure)
    throw failure
  }
}

// A deployment can remove public-display permission while the Data Cache persists.
// Include non-secret display settings in its key so old cards cannot reappear.
function publicDisplayScope(source: ResearchSourceId) {
  if (source === 'x') return process.env.X_BEARER_TOKEN ? process.env.HOME_X_OPTED_IN_AUTHORS ?? '' : ''
  if (source === 'reddit') return String(process.env.HOME_REDDIT_PUBLIC_DISPLAY === 'true' &&
    Boolean(process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET && process.env.REDDIT_USER_AGENT))
  if (source === 'indiehackers') return String(process.env.HOME_INDIEHACKERS_INDEX === 'true' && Boolean(process.env.EXA_API_KEY))
  return ''
}

export const getHomeOpportunities = cache(async (): Promise<HomeOpportunitySnapshot> => {
  const reads = await Promise.all(researchSources.map(async source => {
    const isHourly = hourlySources.has(source)
    try {
      const cachedRead = unstable_cache(readPublicSource, ['home-jobs-v2', publicDisplayScope(source)], { revalidate: isHourly ? 3600 : 300 })
      const read = await cachedRead(source)
      if (read.available && Date.now() - read.checkedAt > (isHourly ? 7200 : 600) * 1000) {
        return { ...read, available: false, partial: true, status: 'unavailable' as const,
          note: 'The latest refresh is overdue. Any listing shown still falls within the past 24 hours.' }
      }
      return read
    } catch (error) {
      return error instanceof SourceFailure ? error.result : empty(source, 'unavailable')
    }
  }))
  const opportunities = mergeHomeOpportunities(reads.flatMap(read => read.opportunities), Date.now())
  const checks = reads.filter(read => read.available)
  return { checkedAt: new Date(Math.max(...(checks.length ? checks : reads).map(read => read.checkedAt))).toISOString(),
    opportunities, sources: reads.map(({ source, status, available, partial, note }) => ({ source, status, available, partial, note })) }
})
