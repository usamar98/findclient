import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { HomeOpportunityBrowser } from '../components/marketing/home-opportunity-browser'
import { mergeHomeOpportunities, selectHomeOpportunities } from '../lib/home-opportunity-selection'
import { homeServices } from '../lib/home-opportunity-types'
import type { JobListing, ResearchCandidate } from '../lib/research-catalog'

const now = Date.parse('2026-11-30T12:00:00Z')
const fresh = '2026-11-30T11:50:00Z'
function contract(title: string, i: number): JobListing {
  return { source: 'jobicy', title, url: 'https://jobicy.com/jobs/fixture-' + i,
    body: 'We are hiring for a freelance contract. Send your proposal to the hiring team.',
    author: 'Example employer', posted_at: fresh, engagement: 'contract_pay_unlisted' }
}

test('the public preview covers all seven services with original posts, dates and only disclosed pay', () => {
  const inputs: ResearchCandidate[] = homeServices.map((s, i) => contract(s.query, i))
  inputs[1] = { ...contract('Web designer', 1), engagement: 'paid_freelance', compensation: 'USD 75 hourly' }
  inputs.push(
    { ...contract('Unpaid copywriter', 8), body: 'Volunteer only. This assignment is unpaid.' },
    { ...contract('Video editor', 9), posted_at: '2026-11-29T11:59:59Z' },
    { ...contract('Video editor', 10), posted_at: '2026-11-30T12:00:01Z' },
    { source: 'bluesky', author: 'customer', title: 'How do I change my Shopify button color?', body: 'Is there a CSS setting?',
      url: 'https://bsky.app/profile/example.test/post/tech', posted_at: fresh },
    { ...contract('WordPress developer', 11), url: 'javascript:void(0)' },
    { ...contract('WordPress developer', 12), url: 'https://user@jobicy.com/jobs/private' },
  )
  const results = mergeHomeOpportunities(selectHomeOpportunities(inputs, now), now)
  assert.equal(results.length, 7)
  assert.deepEqual(new Set(results.flatMap(result => result.services)), new Set(homeServices.map(service => service.key)))
  assert.equal(results.find(row => row.services.includes('web-design'))?.pay, 'USD 75 hourly')
  assert.equal(results.find(row => row.services.includes('wordpress'))?.pay, null)
  assert.ok(results.every(row => row.postedAt === fresh && row.category === 'A'))
  assert.ok(results.every(row => !('body' in row) && !('author' in row) && !('fingerprint' in row)))
})

test('public previews exclude employer roundups, qualify first-person recommendations, and never label ad spend as pay', () => {
  const social = (title: string, body: string, slug: string): ResearchCandidate => ({
    source: 'bluesky', title, body, posted_at: fresh, url: 'https://bsky.app/profile/account.test/post/' + slug, author: 'account.test',
  })
  const posts = [
    social('Could anyone recommend a web design agency to redesign our website?', 'Could anyone recommend a web design agency to redesign our website?', 'request'),
    social('A client needs a freelance video editor', '3 clients asked for help this week. A client needs a freelance video editor. Get the full list.', 'digest'),
    social('Short Video Editor at Example Studios', 'Example Studios are seeking a video editor. Remote Job. Apply via this job board.', 'repost'),
    social('We are hiring a WordPress developer', 'We are hiring a WordPress developer. Our hosting costs are $299/month.', 'wordpress'),
  ]
  const rows = selectHomeOpportunities(posts, now)
  assert.deepEqual(rows.map(row => [row.category, row.url.split('/').at(-1), row.pay]), [
    ['A', 'wordpress', null], ['B', 'request', null],
  ])
})

test('original links deduplicate within a provider and matching full briefs deduplicate between providers', () => {
  const copywriter = contract('Copywriter', 13)
  copywriter.body += ' You will write the landing page and three onboarding emails for our new site.'
  const urls = [copywriter, { ...copywriter, url: copywriter.url + '?utm_source=feed#job' }]
  const match = selectHomeOpportunities(urls, now)
  assert.equal(match.length, 1)
  assert.equal(match[0].url, copywriter.url)
  const second = selectHomeOpportunities([{ ...copywriter, source: 'weworkremotely', url: 'https://weworkremotely.com/remote-jobs/example-role' }], now)
  assert.equal(mergeHomeOpportunities([...match, ...second], now).length, 1)
  assert.deepEqual(mergeHomeOpportunities(match, now + 86_400_000), [])
  assert.deepEqual(mergeHomeOpportunities([], now), [])
})

test('visitors see original job cards without filters and can distinguish empty from unavailable sources', () => {
  const view = (available: boolean) => renderToStaticMarkup(createElement(HomeOpportunityBrowser,
    { snapshot: { checkedAt: fresh, opportunities: [], sources: [{source:'jobicy', available, partial:false}] } }))
  assert.match(view(true), /No new hiring requests were found in the past 24 hours/)
  assert.match(view(false), /public sources could not be checked/)
  const posts = Array.from({ length: 8 }, (_, i) => ({ url: 'https://jobicy.com/jobs/original-' + i,
    source: 'jobicy' as const, title: 'Freelance contract ' + i, category: 'A' as const, postedAt: fresh,
    pay: i === 0 ? '$800' : null, services: [] }))
  const cards = renderToStaticMarkup(createElement(HomeOpportunityBrowser,
    { snapshot: { checkedAt: fresh, opportunities: posts, sources: [{ source: 'jobicy', available: true, partial: false }] } }))
  assert.equal((cards.match(/<article>/g) ?? []).length, posts.length)
  for (const post of posts) assert.ok(cards.includes('href="' + post.url + '"'))
  assert.ok(cards.includes('dateTime="' + fresh + '"'))
  assert.ok(cards.includes('$800'))
  assert.doesNotMatch(cards, /<button|Filter opportunities by service|All services/)
})
