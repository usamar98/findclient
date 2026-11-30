import assert from 'node:assert/strict'
import test from 'node:test'
import { indexed } from '../lib/sources/discovery'
import { redditRoute } from '../lib/sources/reddit-access'
import { readRedditLeads } from '../lib/sources/research-social'
import { ProviderBackoff } from '../lib/sources/shared'
import { researchSnapshot } from '../lib/live-research'
import { setRedditEnv } from './fixtures/reddit-env'

const now = Date.parse('2026-11-30T12:00:00Z')
const since = new Date(now - 15 * 60_000)

function thread(id: string, changes: Record<string, unknown> = {}) {
  return { kind: 't3', data: { id, title: '[Hiring] Shopify developer for a checkout project', author: 'merchant',
    selftext: 'We need a developer for our Shopify store.', subreddit: 'shopify', created_utc: (now - 60_000) / 1000,
    is_self: true, over_18: false, ...changes } }
}

test('pending or withdrawn Reddit approval disables OAuth and indexing before any request', async t => {
  setRedditEnv(t, { REDDIT_COMMERCIAL_APPROVED: 'false', HOME_REDDIT_PUBLIC_DISPLAY: 'true', EXA_API_KEY: 'index' })
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected fetch') })
  assert.equal(redditRoute(), 'access')
  assert.equal(redditRoute(true), 'access')
  await assert.rejects(readRedditLeads('Shopify developer', since), /access/)
  await assert.rejects(indexed('reddit').search('Shopify developer', since), /approval/)
  assert.equal(fetch.mock.callCount(), 0)

  process.env.REDDIT_COMMERCIAL_APPROVED = 'true'
  process.env.HOME_REDDIT_PUBLIC_DISPLAY = ''
  assert.equal(redditRoute(), 'oauth')
  assert.equal(redditRoute(true), 'access')
  delete process.env.REDDIT_CLIENT_SECRET
  assert.equal(redditRoute(), 'exa')
  delete process.env.EXA_API_KEY
  assert.equal(redditRoute(), 'unconfigured')
})

test('approved Reddit watches merge keyword and newest results using each original submission time', async t => {
  setRedditEnv(t)
  t.mock.method(Date, 'now', () => now)
  const paths: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input)
    if (url.hostname === 'www.reddit.com') return Response.json({ access_token: 'fixture', expires_in: 60 })
    assert.equal(url.hostname, 'oauth.reddit.com')
    paths.push(url.pathname)
    if (url.pathname.endsWith('/search')) {
      assert.equal(url.searchParams.get('sort'), 'new')
      assert.equal(url.searchParams.get('restrict_sr'), 'on')
      return Response.json({ data: { children: [thread('a'), thread('b', { title: '[For Hire] Shopify developer' }),
        thread('c', { link_flair_text: 'For Hire' }), thread('d', { created_utc: +since / 1000 - 1 }),
        thread('e', { subreddit: 'unwatched' }), thread('f', { created_utc: now / 1000 + 1 })] } })
    }
    return Response.json({ data: { children: [thread('a'),
      thread('new', { title: 'Shopify developer for our store', link_flair_text: 'Hiring', subreddit: 'ecommerce', created_utc: (now - 30_000) / 1000 }),
      thread('bad', { title: 'Hiring a portrait photographer', selftext: 'One day project.' }),
      thread('locked', { locked: true }), thread('cross', { crosspost_parent: 't3_old' })] } })
  })
  let extraReads = 0
  const feed = await readRedditLeads('Shopify developer', since, { watchlist: ['Shopify', 'ecommerce'],
    reserveExtra: async () => { extraReads++; return true } })
  assert.deepEqual(paths, ['/r/shopify+ecommerce/search', '/r/shopify+ecommerce/new'])
  assert.equal(extraReads, 1)
  assert.equal(feed.checkedFeeds.length, 2)
  assert.equal(feed.partial, false)
  assert.deepEqual(feed.posts.map(p => [p.url, p.posted_at, p.tags]), [
    ['https://www.reddit.com/r/ecommerce/comments/new/', new Date(now - 30_000).toISOString(), ['Hiring']],
    ['https://www.reddit.com/r/shopify/comments/a/', new Date(now - 60_000).toISOString(), undefined],
  ])
})

test('a second Reddit read hitting a cooldown preserves successful results and the retry time', async t => {
  setRedditEnv(t)
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input)
    if (url.hostname === 'www.reddit.com') return Response.json({ access_token: 'fixture', expires_in: 60 })
    if (url.pathname === '/search') return Response.json({ data: { children: [thread('a')] } })
    assert.equal(url.pathname, '/r/forhire+freelance_forhire+designjobs+shopify+shopifydev+shopifyappdev+ecommerce/new')
    return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
  })
  const feed = await readRedditLeads('Shopify developer', since)
  assert.equal(feed.posts.length, 1)
  assert.deepEqual(feed.checkedFeeds, ['Reddit keyword search'])
  assert.equal(feed.unavailableFeeds.length, 1)
  assert.equal(feed.retryAt?.getTime(), now + 120_000)
  assert.equal(feed.partial, true)
})

test('newest Shopify community submissions can qualify a paid task without the job title while DIY stays outside the lead feed', async t => {
  setRedditEnv(t)
  t.mock.method(Date, 'now', () => now)
  const paid = { title: 'Can someone fix our checkout?', selftext: 'We can pay for the repair. Our checkout is broken.' }
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input)
    if (url.hostname === 'www.reddit.com') return Response.json({ access_token: 'fixture', expires_in: 60 })
    if (url.pathname === '/search') return Response.json({ data: { children: [] } })
    return Response.json({ data: { children: [
      thread('hire', { ...paid, subreddit: 'shopifyDev' }), thread('general', { ...paid, subreddit: 'ecommerce' }),
      thread('diy', { title: 'How do I change the cart button color?', selftext: 'I want to learn how to change it myself.', subreddit: 'ShopifyAppDev' }),
    ] } })
  })
  const feed = await readRedditLeads('Shopify developer', since)
  const response = researchSnapshot('Shopify developer', '15', [{ source: 'reddit', status: 'checked', indexed: false, ...feed }], new Date(now))
  assert.deepEqual(response.posts.filter(p => p.kind === 'hiring' || p.kind === 'opportunity').map(p => p.url),
    ['https://www.reddit.com/r/shopifyDev/comments/hire/'])
  assert.equal(response.sources[0].requests, 1)
})

test('a Reddit denial or cooldown stops all remaining reads even when an index key exists', async t => {
  setRedditEnv(t, { EXA_API_KEY: 'index' })
  t.mock.method(Date, 'now', () => now)
  const attempts: string[] = []
  let status = 403
  t.mock.method(globalThis, 'fetch', async (input: string | URL) => {
    const url = new URL(input)
    if (url.hostname === 'www.reddit.com') return Response.json({ access_token: 'fixture', expires_in: 60 })
    attempts.push(url.href)
    return new Response(null, { status })
  })
  await assert.rejects(readRedditLeads('Shopify developer', since), /HTTP 403/)
  status = 429
  await assert.rejects(readRedditLeads('Shopify developer', since), ProviderBackoff)
  assert.deepEqual(attempts.map(uri => new URL(uri).pathname), ['/search', '/search'])
})

test('indexed Reddit cannot attribute replies to the author, or turn undated and seller posts into fresh leads', async t => {
  setRedditEnv(t, { REDDIT_CLIENT_ID: '', EXA_API_KEY: 'fixture' })
  t.mock.method(Date, 'now', () => now)
  const make = (id: string, changes: Record<string, unknown> = {}) => ({
    title: 'What is your favorite Shopify theme?', highlights: ['Commenter: we are hiring, budget $5000'],
    url: 'https://www.reddit.com/r/shopify/comments/' + id + '/', publishedDate: new Date(now - 120_000).toISOString(),
    ...changes,
  })
  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [
    make('a'), make('b', { title: '[For Hire] Shopify freelancer' }), make('c', { publishedDate: '2026-11-30' }),
    make('d', { publishedDate: null }), make('e', { url: 'https://www.reddit.com/r/shopify/comments/a/question/commentid/' }),
  ] }))
  const posts = await indexed('reddit').search('Shopify', since)
  assert.deepEqual(posts.map(p => [p.url, p.body]), [['https://www.reddit.com/r/shopify/comments/a/', '']])
})
