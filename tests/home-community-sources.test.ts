import assert from 'node:assert/strict'
import test from 'node:test'
import { shopifyAccess } from './fixtures/shopify-community'
import { readHomeCommunity } from '../lib/sources/home-communities'
import { originalIndiePost } from '../lib/sources/indie-home-posts'
import { readHnJobStories } from '../lib/sources/shared-hiring'

const since = new Date('2026-11-20T12:00:00Z')
const posted = '2026-11-21T16:00:00Z'

test('original Indie posts require the public canonical page, date and first author’s words', t => {
  t.mock.method(Date, 'now', () => Date.parse(posted) + 60_000)
  const url = 'https://www.indiehackers.com/post/looking-to-hire-example'
  const meta = { '@type': 'BlogPosting', mainEntityOfPage: { '@id': url }, headline: 'We need a Shopify developer',
    author: [{ name: 'Buyer' }], datePublished: posted }
  const html = '<link rel="canonical" href="' + url + '"><script type="application/ld+json">' + JSON.stringify(meta) +
    '</script><div class="post-page__body content"><p>We need help launching our shop.</p><blockquote>Separate quoted text</blockquote></div><div>Reply with fake budget</div>'
  const [post] = originalIndiePost(html, url, since)
  assert.equal(post.posted_at, new Date(posted).toISOString())
  assert.equal(post.body, 'We need help launching our shop.')
  assert.equal(post.author, 'Buyer')
  assert.equal(originalIndiePost(html, url + '-other', since).length, 0)
  assert.equal(originalIndiePost('<meta name="robots" content="noindex">' + html, url, since).length, 0)
  assert.equal(originalIndiePost(html.replace(posted, '2026-11-21'), url, since).length, 0)
})

test('public paid readers consult their shared allowance before any provider calls', async t => {
  const options = {
    HOME_X_OPTED_IN_AUTHORS: 'Allowed', X_BEARER_TOKEN: 'test', HOME_REDDIT_PUBLIC_DISPLAY: 'true',
    REDDIT_CLIENT_ID: 'test', REDDIT_CLIENT_SECRET: 'test', REDDIT_USER_AGENT: 'test',
    HOME_INDIEHACKERS_INDEX: 'true', EXA_API_KEY: 'test',
  }
  const original = Object.fromEntries(Object.keys(options).map(key => [key, process.env[key]]))
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  Object.assign(process.env, options)
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => { requests++; throw Error('test') })
  for (const source of ['x','reddit','indiehackers'] as const) {
    assert.equal((await readHomeCommunity(source, since)).status, 'cooldown')
  }
  assert.equal(requests, 0)
  delete process.env.HOME_X_OPTED_IN_AUTHORS
  delete process.env.HOME_REDDIT_PUBLIC_DISPLAY
  delete process.env.HOME_INDIEHACKERS_INDEX
  for (const source of ['x','reddit','indiehackers'] as const) {
    let charged = false
    const feed = await readHomeCommunity(source, since, async () => { charged = true; return true })
    assert.ok(['access','unconfigured'].includes(feed.status))
    assert.equal(charged, false)
  }
})

test('the public X reader checks consented authors and rejects quotes and responses', async t => {
  t.mock.method(Date, 'now', () => Date.parse(posted) + 60_000)
  const prev = process.env.HOME_X_OPTED_IN_AUTHORS, token = process.env.X_BEARER_TOKEN
  t.after(() => {
    if (prev === undefined) delete process.env.HOME_X_OPTED_IN_AUTHORS
    else process.env.HOME_X_OPTED_IN_AUTHORS = prev
    if (token === undefined) delete process.env.X_BEARER_TOKEN
    else process.env.X_BEARER_TOKEN = token
  })
  process.env.HOME_X_OPTED_IN_AUTHORS = ' @studio, invalid:handle'
  process.env.X_BEARER_TOKEN = 'test'
  const now = new Date(Date.now() - 60_000).toISOString()
  const post = { id:'19', author_id:'1', created_at: now, text:'We need a Shopify designer.' }
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.deepEqual(url.hostname, 'api.x.com')
    assert.match(url.searchParams.get('query')!, /from:studio/)
    assert.doesNotMatch(url.searchParams.get('query')!, /invalid/)
    return Response.json({ meta:{result_count:3}, includes:{users:[{id:'1',username:'Studio'},{id:'2',username:'other'}]},
      data:[post,{...post,id:'20',author_id:'2'},{...post,id:'21',referenced_tweets:[{type:'quoted'}]}] })
  })
  const result = await readHomeCommunity('x', since, async () => true)
  assert.deepEqual(result.posts.map(row => row.url), ['https://x.com/Studio/status/19'])
})

test('HN top-level job stream checks original item type, id, timestamp and closure', async t => {
  t.mock.method(Date, 'now', () => Date.parse(posted) + 60_000)
  const row = { type: 'job', time: Date.parse(posted) / 1000, by: 'studio', title: 'Studio is hiring a contract developer' }
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname.endsWith('jobstories.json')) return Response.json([1,2,3,4,5])
    const id = Number(url.pathname.match(/(\d+)\.json$/)?.[1])
    return Response.json({ ...row, id, ...(id === 2 && { dead:true }), ...(id === 3 && { time: +since / 1000 - 1 }),
      ...(id === 4 && { type:'story' }), ...(id === 5 && { text:'This position has been filled.' }) })
  })
  const feed = await readHnJobStories(since)
  assert.deepEqual(feed.posts.map(job => [job.url,job.posted_at]), [['https://news.ycombinator.com/item?id=1', new Date(posted).toISOString()]])
})

test('a vendor replying to an old Shopify job cannot become a fresh homepage opening', async t => {
  shopifyAccess(t)
  t.mock.method(Date, 'now', () => Date.parse(posted) + 60_000)
  const topic = 'https://community.shopify.com/t/theme-designer/999'
  const entry = (post: number) => '<item><title>We need a theme designer</title><link>' + topic + '#post_' + post +
    '</link><description>' + (post === 1 ? 'We are hiring.' : 'I can do this project for you.') +
    '</description><pubDate>' + new Date(posted).toUTCString() + '</pubDate></item>'
  t.mock.method(globalThis, 'fetch', async (raw: string | URL) => {
    const url = new URL(raw)
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\n')
    if (url.pathname.endsWith('.json')) return Response.json({topic_list:{topics:[]}})
    const items = url.origin === 'https://community.shopify.com' && url.pathname === '/posts.rss' ? entry(1) + entry(13) : ''
    return new Response('<rss><channel><title>Community</title>' + items + '</channel></rss>')
  })
  const result = await readHomeCommunity('shopify', since)
  assert.deepEqual(result.posts.map(post => post.url), [topic])
})

test('the public Reddit feed accepts original hiring posts in its selected communities', async t => {
  t.mock.method(Date, 'now', () => Date.parse(posted) + 60_000)
  const options = { HOME_REDDIT_PUBLIC_DISPLAY:'true', REDDIT_CLIENT_ID:'test', REDDIT_CLIENT_SECRET:'test', REDDIT_USER_AGENT:'test' }
  const old = Object.fromEntries(Object.keys(options).map(key => [key,process.env[key]]))
  t.after(() => {
    for (const [key,value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  Object.assign(process.env, options)
  const job = { id:'a', subreddit:'forhire', title:'[Hiring] Contract Shopify developer', author:'store', selftext:'We need a developer.',
    created_utc:Date.parse(posted)/1000, is_self:true, over_18:false }
  t.mock.method(globalThis, 'fetch', async (raw: string | URL) => {
    const url = new URL(raw)
    if (url.hostname === 'www.reddit.com') return Response.json({access_token:'test',expires_in:60})
    assert.equal(url.hostname,'oauth.reddit.com')
    if (url.pathname.endsWith('/search')) assert.equal(url.searchParams.get('t'),'day')
    else assert.equal(url.pathname,'/r/forhire+freelance_forhire+designjobs/new')
    const children = [job,{...job,id:'b',subreddit:'other'},{...job,id:'c',crosspost_parent:'t3_ori'},
      {...job,id:'d',author:'[deleted]'},{...job,id:'e',over_18:true},{...job,id:'f',locked:true}]
    return Response.json({data:{children:children.map(data => ({kind:'t3',data}))}})
  })
  const result = await readHomeCommunity('reddit', since, async () => true)
  assert.deepEqual(result.posts.map(post => [post.title,post.url]), [[job.title,'https://www.reddit.com/r/forhire/comments/a/']])
})
