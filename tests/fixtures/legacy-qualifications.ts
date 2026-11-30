import assert from 'node:assert/strict'
import { runEngine } from '../../lib/engine'
import { assessBuyer } from '../../lib/lead-intelligence'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://database.example.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only'

async function verifyBackfill() {
  const base = { source: 'shopify', title: 'Looking to hire a Shopify developer for our store', body: 'Budget $1,500.',
    url: 'https://community.shopify.com/t/project/100', author: 'merchant', posted_at: new Date(Date.now() - 60_000).toISOString(), niche_id: 'shopify' }
  const originalIntel = { ...assessBuyer(base), account_created_at: '2024-01-20T08:00:00Z', retained_metadata: 'preserve' }
  const records = [
    { ...base, id: 'original', buyer_intelligence: originalIntel },
    { ...base, id: 'other-skill', niche_id: 'photography', buyer_intelligence: null },
    { ...base, id: 'already-closed', buyer_intelligence: { ...originalIntel, availability: { state: 'closed', checked_at: base.posted_at } } },
    { ...base, id: 'expired', posted_at: '2021-01-01T08:00:00Z', buyer_intelligence: null },
  ]
  const updated = new Set<string>()
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    assert.equal(url.hostname, 'database.example.test')
    switch (url.pathname.replace('/rest/v1/', '')) {
      case 'scan_runs': return Response.json([])
      case 'rpc/enqueue_scans': return Response.json(0)
      case 'rpc/claim_scan_jobs': return Response.json([])
      case 'niches': return Response.json([
        { id: 'shopify', skill: 'Shopify developer', keywords: [] }, { id: 'photography', skill: 'Portrait photographer', keywords: [] },
      ])
      case 'leads':
        if (request.method === 'GET') {
          assert.equal(url.searchParams.get('buyer_intelligence->qualification'), 'is.null')
          assert.equal(url.searchParams.get('score_method'), 'in.(ai,local)')
          return Response.json(records)
        }
        assert.equal(request.method, 'PATCH')
        const id = url.searchParams.get('id')!.slice(3)
        assert.ok(!updated.has(id))
        updated.add(id)
        const change = await request.json()
        assert.deepEqual(Object.keys(change).sort(), ['buyer_intelligence', 'intent_reason', 'intent_score'])
        assert.equal(change.buyer_intelligence.qualification.category, id === 'original' ? 'A' : 'D')
        assert.equal(change.intent_score, change.buyer_intelligence.qualification.score)
        if (id === 'original') {
          assert.equal(url.searchParams.get('buyer_intelligence'), 'eq.' + JSON.stringify(originalIntel))
          assert.equal(change.buyer_intelligence.retained_metadata, 'preserve')
          assert.equal(change.buyer_intelligence.account_created_at, originalIntel.account_created_at)
        }
        return new Response(null, { status: 204 })
      default: throw new Error('Unexpected API call during reclassification: ' + url.pathname)
    }
  }
  await runEngine()
  assert.deepEqual([...updated].sort(), records.map(row => row.id).sort())
}
void verifyBackfill().catch(error => { console.error(error); process.exitCode = 1 })
