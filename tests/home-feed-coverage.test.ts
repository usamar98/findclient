import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeHomeOpportunities, selectHomeOpportunities } from '../lib/home-opportunity-selection'
import { researchSources, type JobListing, type ResearchCandidate } from '../lib/research-catalog'
import { maxJobAgeMs } from '../lib/research-windows'

const now = Date.parse('2026-11-30T12:00:00Z')
function boardJob(source: 'jobicy' | 'weworkremotely', id: number, minutesOld: number): JobListing {
  const base = source === 'jobicy' ? 'https://jobicy.com/jobs/' : 'https://weworkremotely.com/remote-jobs/'
  return { source, title: 'Contract localization tester ' + id, url: base + 'listing-' + id,
    author: 'Example studio', posted_at: new Date(now - minutesOld * 60_000).toISOString(),
    body: 'The studio is commissioning a localization tester for a three-month contract on a mobile game.',
    engagement: 'contract_pay_unlisted' }
}

test('an opening outside the seven example niches survives and includes publisher attribution', () => {
  const valid = boardJob('jobicy', 1, 15)
  const [post] = selectHomeOpportunities([valid, { ...valid, url: valid.url + '-closed', body: 'Position filled.' }], now)
  assert.equal(post?.url, valid.url)
  assert.equal(post.attribution, valid.author)
  assert.equal(post.category, 'A')
  assert.deepEqual(post.services, [])
})

test('each represented source gets a card and other original jobs fill the missing platforms’ slots', () => {
  const busy = Array.from({ length: 20 }, (_, i) => boardJob('jobicy', i + 1, i + 1))
  const niche = boardJob('weworkremotely', 98, 400)
  const crossPost = { ...niche, title: busy[0].title, body: busy[0].body }
  const rows = mergeHomeOpportunities(selectHomeOpportunities([...busy, crossPost, boardJob('jobicy', 99, 1441)], now), now)
  assert.equal(rows.length, researchSources.length)
  assert.deepEqual(new Set(rows.slice(0, 2).map(row => row.source)), new Set(['jobicy', 'weworkremotely']))
  assert.equal(new Set(rows.map(row => row.title)).size, rows.length)
  assert.ok(rows.every(row => now - Date.parse(row.postedAt) <= maxJobAgeMs))
  assert.equal(mergeHomeOpportunities(selectHomeOpportunities(busy, now), now + maxJobAgeMs).length, 0)
})

test('an original community buyer can hire outside the example services while seller posts and discussions stay out', () => {
  const social = (title: string, id: string): ResearchCandidate => ({
    source: 'bluesky', author: 'studio.test', title, body: title, posted_at: new Date(now - 60000).toISOString(),
    url: 'https://bsky.app/profile/studio.test/post/' + id,
  })
  const rows = selectHomeOpportunities([
    social('We are hiring a freelance illustrator for our next book. Send us your portfolio.', 'artist'),
    social('I am a freelance illustrator seeking work. Hire me to design a poster.', 'seller'),
    social('Is hiring a freelance illustrator typically cheaper overseas?', 'discussion'),
  ], now)
  assert.deepEqual(rows.map(row => row.url.split('/').at(-1)), ['artist'])
})

test('a shared job can move to another platform when that preserves three distinct original links', () => {
  const base = selectHomeOpportunities([boardJob('jobicy', 1, 1)], now)[0]
  const groups = [
    ['jobicy', ['a', 'c']],
    ['remoteok', ['a', 'b']],
    ['weworkremotely', ['a', 'b']],
  ] as const
  const posts = groups.flatMap(([source, names]) => names.map(fingerprint => ({
    ...base, source, title: fingerprint, fingerprint, url: 'https://example.test/' + source + '/' + fingerprint,
  })))
  const cards = mergeHomeOpportunities(posts, now)
  assert.equal(cards.length, 3)
  assert.equal(new Set(cards.map(card => card.source)).size, 3)
  assert.equal(new Set(cards.map(card => card.title)).size, 3)
})
