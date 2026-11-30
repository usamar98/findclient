import assert from 'node:assert/strict'
import test from 'node:test'
import { qualifyLead, qualificationMaxima, statedLeadPay, storedLeadQualification } from '../lib/lead-qualification'
import type { ResearchCandidate } from '../lib/research-catalog'
import type { NormalizedPost } from '../lib/sources/shared'

const now = Date.parse('2026-11-30T08:00:00Z')
const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
const original = (title: string, body = '', minutes = 2): NormalizedPost => ({
  source: 'shopify', title, body, author: 'merchant', url: 'https://community.shopify.com/t/request/100', posted_at: at(minutes),
})
const score = (post: ResearchCandidate, query = 'Shopify developer') => qualifyLead(post, query, { now })

test('a funded request containing all six signals scores exactly 100 with a verifiable excerpt', () => {
  const post = original('Looking to hire a Shopify developer. Budget $1,500.', 'We run a store. Please email us your portfolio.')
  const rating = score(post)
  assert.equal(rating.category, 'A')
  assert.deepEqual(rating.signals, qualificationMaxima)
  assert.equal(rating.score, 100)
  assert.ok(post.title.includes(rating.excerpt))
  assert.deepEqual(storedLeadQualification({ qualification: rating }), rating)
  assert.equal(storedLeadQualification({ request_type: 'hiring' }), undefined)
})

test('merchant referrals qualify as potential leads and ordinary technical discussions stay separate', () => {
  const post = original('Can anyone recommend an agency to redesign our store?')
  assert.equal(score(post).category, 'B')
  assert.equal(score(original('We are considering hiring a Shopify developer for our theme.')).category, 'B')
  assert.equal(score(original('We are hiring a Shopify developer. Can anyone recommend a developer?')).category, 'A')
  assert.equal(score(post, 'Web design agency').category, 'B')
  assert.equal(score(original('How do I change my Shopify button color?')).category, 'C')
  assert.equal(score(original('Can anyone recommend a plugin to change my Shopify checkout?')).category, 'C')
  assert.equal(score(original('Can anyone recommend a plumber for my kitchen?')).category, 'D')
  const seller = original('We provide Shopify theme services. Can anyone recommend a Shopify developer?')
  assert.equal(score(seller).category, 'D')
})

test('merchant estimates need concrete professional work and preserve the difference from DIY help', () => {
  assert.equal(score(original('Our Shopify checkout drops wholesale orders.', 'What would a freelancer charge to fix our checkout?')).category, 'B')
  assert.equal(score(original('We need a quote to migrate our Dawn theme.')).category, 'B')
  assert.equal(score(original('How can I fix my Shopify checkout myself?')).category, 'C')
  assert.ok(!['A', 'B'].includes(score(original('Our Shopify shipping rates', 'What would someone charge to ship our order?')).category))
})

test('original Reddit hiring tags qualify relevant roles and never override seller or closure evidence', () => {
  const brief = { ...original('Shopify theme developer', 'Budget $600 for our store.'), source: 'reddit' as const,
    url: 'https://www.reddit.com/r/forhire/comments/abc123/project/', tags: ['Hiring'] }
  assert.equal(score(brief).category, 'A')
  assert.equal(score({ ...brief, tags: [], title: '[Hiring] Shopify theme developer' }).category, 'A')
  assert.equal(score({ ...brief, title: '[For hire] Shopify developer' }).category, 'D')
  assert.equal(score({ ...brief, body: 'The position is filled.' }).category, 'D')
  assert.equal(score({ ...brief, title: 'Hiring an accountant', body: 'We run a Shopify store.' }).category, 'D')
})

test('discard unrelated, duplicate, self-promotional, unpaid, closed, old and imprecise records', () => {
  for (const message of [
    'Hire me! Shopify developer available for work.', 'Looking for a Shopify developer job.',
    'Seeking a Shopify developer. The role is filled.', 'Hiring a Shopify developer. Unpaid role.',
    '[CLOSED] Hiring a Shopify developer', 'Hiring a Shopify developer. This job is no longer available.',
    'Anyone here hiring a Shopify developer? Available immediately.', 'Hiring Shopify developers. Send a crypto deposit to get started.',
    'Hiring a Shopify developer. Pay an application fee.', 'Shopify developer here. Hiring an accountant.',
  ]) assert.equal(score(original(message)).category, 'D', message)
  const post = original('Hiring a Shopify developer')
  for (const options of [{ duplicate: true }, { closed: true }]) assert.equal(qualifyLead(post, 'Shopify', { now, ...options }).category, 'D')
  for (const minutes of [1440.1, -1]) assert.equal(score({ ...post, posted_at: at(minutes) }).category, 'D')
  assert.equal(score({ ...post, posted_precision: 'day' }).category, 'D')
})

test('empty job-board browse uses verified openings, and budget evidence requires payment for the work', () => {
  const board: ResearchCandidate = { ...original('Senior Python Developer', '', 1440), posted_precision: undefined, source: 'remoteok', engagement: 'contract_pay_unlisted' }
  const browse = score(board, '')
  assert.equal(browse.category, 'A')
  assert.equal(browse.signals.service, 0)
  assert.equal(browse.signals.budget, 0)
  assert.equal(browse.signals.freshness, 5)
  assert.equal(score(board, 'Python engineer').signals.service, 25)
  assert.equal(score(board, 'Shopify developer').category, 'D')
  const post = original('Hiring a Shopify developer.', 'Our Shopify subscription costs $29 a month.')
  assert.equal(score(post).signals.budget, 0)
  assert.equal(statedLeadPay(post), undefined)
  assert.equal(statedLeadPay(original('Hiring a Shopify developer. Budget $1,500.')), '$1,500')
  assert.equal(score(original('How do I change my Shopify theme?'), '').category, 'D')
})

test('publisher roundups and third-party bot ads do not represent original social hiring requests', () => {
  const post = { ...original('3 clients asked for video editing & motion help this week: 1. A client needs a freelance video editor.'), source: 'bluesky' as const }
  assert.equal(score(post, 'video editor').category, 'D')
  const listing = { ...post, title: '📺 Short Video Editor at Dhar Mann Studios 📍 Worldwide | Remote Job 💵 $20/hour', body: 'Dhar Mann Studios are seeking a video editor.', author: 'remotefeed.bsky.social' }
  assert.equal(score(listing, 'video editor').category, 'D')
})

test('Stack Overflow distinguishes a discussion about hiring from an actual buyer request', () => {
  const question = (title: string, body = '') => ({ ...original(title, body), source: 'stackexchange' as const })
  const industryDiscussion = question('Why do AI companies need forward deployed engineers?',
    'I wrote a paper about why companies hire both solutions engineers and forward deployed engineers.')
  assert.equal(score(industryDiscussion, 'engineers').category, 'C')
  assert.equal(score(question('We are hiring a Shopify developer for our store.')).category, 'A')
  assert.equal(score(question('Can anyone recommend a Shopify developer for our store?')).category, 'B')
})

test('keyword searches distinguish employer announcements from job feeds and industry predictions', () => {
  const relayed = { ...original('Northwind is hiring a software engineer.'), source: 'bluesky' as const, author: 'hiring-feed.bsky.social' }
  assert.equal(score(relayed, 'software engineer').category, 'D')
  assert.equal(score({ ...relayed, title: 'Hiring: Senior software engineer at Northwind, Berlin.' }, 'software engineer').category, 'D')
  assert.equal(score({ ...relayed, author: 'jobs.northwind.com' }, 'software engineer').category, 'A')
  assert.equal(score({ ...relayed, body: 'My team is hiring, DM me with questions.' }, 'software engineer').category, 'A')
  const commentary = { ...original('The future of software engineering', "Some companies won't need software engineers in a few years."), source: 'hn' as const }
  assert.equal(score(commentary, 'software engineer').category, 'C')
})
