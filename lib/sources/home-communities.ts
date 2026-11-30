import type { ResearchCandidate } from '../research-catalog'
import { stackexchange } from './api'
import { fetchForumResearchCandidates, fetchShopifyResearchCandidates } from './forum-feeds'
import { readIndieHiringPosts } from './indie-home-posts'
import { searchMastodonJobs } from './mastodon-jobs'
import { readOptedInX, readRedditHiring } from './research-social'
import { readHiringSource, readHnJobStories, readOriginalBlueskyPosts } from './shared-hiring'
import { ProviderBackoff } from './shared'

export const homeCommunitySources = [
  'hn', 'bluesky', 'forums', 'shopify', 'stackexchange', 'indiehackers', 'reddit', 'x', 'mastodon',
] as const
export type HomeCommunitySource = typeof homeCommunitySources[number]
type Status = 'checked' | 'unconfigured' | 'unavailable' | 'cooldown' | 'access'
type Feed = { posts: ResearchCandidate[]; partial: boolean; status: Status; retryAt?: Date; note?: string }

function skipped(status: Status, note: string, retryAt?: Date): Feed {
  return { posts: [], partial: false, status, note, retryAt }
}
function checked(posts: ResearchCandidate[], partial = false, retryAt?: Date): Feed {
  return { posts, status: 'checked', partial, retryAt }
}

async function hn(since: Date) {
  const results = await Promise.allSettled([readHiringSource('hn', since), readHnJobStories(since)])
  const feeds = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
  const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason as unknown] : [])
  const backoffs = [...feeds.map(feed => feed.retryAt), ...errors.map(err => err instanceof ProviderBackoff ? err.retryAt : undefined)]
    .filter((date): date is Date => !!date)
  if (!feeds.length) throw backoffs.length ? new ProviderBackoff(new Date(Math.max(...backoffs.map(Number)))) : errors[0]
  const posts: ResearchCandidate[] = []
  for (const feed of feeds) posts.push(...feed.posts)
  return checked(posts, errors.length > 0 || feeds.some(feed => feed.partial),
    backoffs.length ? new Date(Math.max(...backoffs.map(Number))) : undefined)
}

// Each query is fixed across all visitors. Start with first-person buyer language
// so high-volume syndication accounts don't fill every result page.
const buyerTerms = [
  '"we are hiring"', '"we\'re hiring"', '"I\'m looking to hire"', '"looking for a freelance"',
  '"looking to commission"', '"looking to hire"', '"recommend an agency"',
]
export async function readHomeCommunity(source: HomeCommunitySource, since: Date,
  reserveMetered: () => Promise<boolean> = async () => false): Promise<Feed> {
  const limited = () => skipped('cooldown', 'The shared public search allowance has been used for this interval.')
  try {
    if (source === 'hn') return await hn(since)
    if (source === 'bluesky') {
      const feed = await readOriginalBlueskyPosts(since, buyerTerms, performance.now() + 10_000)
      return checked(feed.posts, feed.partial, feed.retryAt)
    }
    if (source === 'mastodon') {
      const feed = await searchMastodonJobs(since, true)
      return checked([...feed.posts, ...feed.unpricedContracts], feed.partial, feed.retryAt)
    }
    if (source === 'forums' || source === 'shopify') {
      const read = source === 'shopify' ? fetchShopifyResearchCandidates : fetchForumResearchCandidates
      const feed = await read(since, undefined, true)
      const retry = feed.backoffs.map(item => +item.retryAt)
      const retryAt = retry.length ? new Date(Math.max(...retry)) : undefined
      if (!feed.checked.length) return skipped(retryAt ? 'cooldown' : 'unavailable', 'The public community feeds could not be checked.', retryAt)
      // Public job cards represent the poster's own brief. Vendor answers in an
      // old discussion frequently repeat the buyer's keywords or quote the job.
      const topics = feed.posts.filter(post => {
        const url = new URL(post.url)
        return !url.hash && !(url.pathname.startsWith('/t/') && /\/\d+\/\d+\/?$/.test(url.pathname))
      })
      return checked(topics, feed.partial, retryAt)
    }
    if (source === 'stackexchange') {
      // This is a Q&A source. A discussion only reaches the page if it contains
      // a qualifying first-person commercial request, not a technical question.
      return checked(await stackexchange.search('hire', since), true)
    }
    if (source === 'reddit') {
      if (process.env.HOME_REDDIT_PUBLIC_DISPLAY !== 'true') return skipped('access', 'Public display requires approved commercial Reddit access.')
      if (!process.env.REDDIT_CLIENT_ID || !process.env.REDDIT_CLIENT_SECRET || !process.env.REDDIT_USER_AGENT) {
        return skipped('unconfigured', 'Reddit public search is awaiting its app credentials.')
      }
      if (!await reserveMetered()) return limited()
      return checked(await readRedditHiring(since), true)
    }
    if (source === 'x') {
      const authors = new Set((process.env.HOME_X_OPTED_IN_AUTHORS ?? '').split(',')
        .map(author => author.trim().replace(/^@/, '').toLowerCase()).filter(author => /^[a-z0-9_]{1,15}$/.test(author)).slice(0, 12))
      if (!authors.size) return skipped('access', 'X previews require participation from the posting authors.')
      if (!process.env.X_BEARER_TOKEN) return skipped('unconfigured', 'The public X search needs a configured X API connection.')
      if (!await reserveMetered()) return limited()
      return checked(await readOptedInX(authors, since), true)
    }
    if (process.env.HOME_INDIEHACKERS_INDEX !== 'true' || !process.env.EXA_API_KEY) {
      return skipped('unconfigured', 'The public Indie Hackers index search has not been enabled.')
    }
    if (!await reserveMetered()) return limited()
    const feed = await readIndieHiringPosts(since)
    if (feed.restricted) return skipped('access', 'The publisher restricts access to the matching pages.')
    return checked(feed.posts, feed.partial)
  } catch (error) {
    if (error instanceof ProviderBackoff) return skipped('cooldown', 'The source asked us to retry later.', error.retryAt)
    if (error instanceof Error && /^Source returned HTTP (401|402|403)$/.test(error.message)) return skipped('access', 'The source declined this public search.')
    return skipped('unavailable', 'The source could not be checked.')
  }
}
