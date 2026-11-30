import 'server-only'
import { createHash } from 'node:crypto'
import { admin } from './db/admin'
import { missingDatabaseResource } from './db/missing-resource'
import type { ScanJob } from './db/schema'
import { adapters, providerKey, type NormalizedPost } from './sources'
import { redditRoute } from './sources/reddit-access'
import { readRedditLeads } from './sources/research-social'
import { describeLead } from './ai'
import { nicheSchema } from './niche'
import { assessBuyer, buyerSchema, closedRequest } from './lead-intelligence'
import { verifyLeadSource } from './verify-lead-source'
import { evaluateScanPost, scanQualification, type ScoringIssue } from './scan-scoring'
import { qualificationLabels, qualifyLead } from './lead-qualification'
import { ProviderBackoff, sourceIds } from './sources/shared'
import { inPublicationWindow, maxJobAgeMs } from './research-windows'
import { authorizedShopifyHosts } from './sources/shopify-access'
import { FeedAccessRestricted } from './sources/forum-feeds'

class SourceRequestFailed extends Error {}
class ScanUpgradeRequired extends Error {}

function validPost(post: NormalizedPost, since: Date, negative: string[]) {
  if (!post || typeof post.title !== 'string' || typeof post.body !== 'string') return false
  if (post.posted_precision === 'day' || !inPublicationWindow(post.posted_at, since.valueOf(), Date.now())) return false
  try {
    const url = new URL(post.url)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  } catch {
    return false
  }
  const words =
    ' ' +
    (post.title + ' ' + post.body)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ') +
    ' '
  return !negative.some((phrase) =>
    words.includes(
      ' ' +
        phrase
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim() +
        ' ',
    ),
  )
}
async function runJob(job: ScanJob, deadline: number) {
  const service = admin()
  if (!job.lease || !job.run_id) return { scored: 0, inserted: 0, outcome: 'skipped' }
  const { data: run, error } = await service
    .from('scan_runs')
    .select('credit_limit,niches!inner(*,profiles(credits,fast_discovery))')
    .eq('id', job.run_id)
    .maybeSingle()
  if (error) throw error
  const row = run?.niches
  const source = job.source as keyof typeof adapters
  if (
    !row || (!row.active && run.credit_limit === null) ||
    !row.sources.some((s) => s === source) || !row.profiles
  )
    return { scored: 0, inserted: 0, outcome: 'skipped' }
  const reddit = source === 'reddit' ? redditRoute() : undefined
  const shopifyHosts = source === 'shopify' ? authorizedShopifyHosts() : undefined
  if (shopifyHosts && !shopifyHosts.length) return { scored: 0, inserted: 0, outcome: 'shopify_access_required' }
  if (reddit === 'access') return { scored: 0, inserted: 0, outcome: 'failed_reddit_access' }
  if (reddit === 'unconfigured' && job.candidates === null) return { scored: 0, inserted: 0, outcome: 'failed_reddit_config' }
  if (job.outcome === 'retry_upgrade') {
    // Avoid reserving another credit or calling the provider until the upgrade is visible.
    const { error: schemaError } = await service.from('scan_run_sources').select('local_scored').limit(0)
    if (schemaError?.code === '42703' || schemaError?.code === 'PGRST204') throw new ScanUpgradeRequired()
    if (schemaError) throw schemaError
  }
  const allowance = await service.rpc('scan_allowance', { p_run: job.run_id })
  if (allowance.error) throw allowance.error
  if (!allowance.data) return { scored: 0, inserted: 0, outcome: 'limited' }
  if (job.candidates === null && providerKey(source) === 'exa' && !process.env.EXA_API_KEY)
    return { scored: 0, inserted: 0, outcome: 'missing_exa' }
  const niche = nicheSchema.parse({
    ...row,
    portfolio_url: row.portfolio_url ?? '',
  })
  const since = new Date(Date.now() - maxJobAgeMs)
  const cadence =
    row.profiles.fast_discovery && ['hn', 'bluesky', 'shopify'].includes(source)
      ? 600000
      : 3600000
  const slot = Math.floor(Date.parse(job.scan_hour) / cadence)
  const phrase = niche.keywords[slot % niche.keywords.length] || niche.skill
  const adapter = adapters[source]
  let candidates = job.candidates
  if (candidates === null) {
    if (reddit) {
      // Saved Reddit searches may share Exa with other platforms, or have an
      // independent OAuth quota. Check the provider selected by this deployment.
      const gate = await service.from('source_backoffs').select('retry_at').eq('source', providerKey(source)).maybeSingle()
      if (gate.error) throw gate.error
      if (gate.data && Date.parse(gate.data.retry_at) > Date.now()) throw new ProviderBackoff(new Date(gate.data.retry_at))
    }
    try {
      if (reddit === 'oauth') {
        const feed = await readRedditLeads(phrase, since, { watchlist: niche.subreddits })
        if (feed.retryAt) {
          const cooldown = await service.rpc('defer_source', { p_source: 'reddit', p_until: feed.retryAt.toISOString() })
          if (cooldown.error) throw cooldown.error
        }
        candidates = feed.posts
      } else candidates = await adapter.search(phrase, since, niche)
    } catch (error) {
      if (error instanceof ProviderBackoff) throw error
      if (source === 'shopify' && error instanceof FeedAccessRestricted)
        return { scored: 0, inserted: 0, outcome: 'shopify_access_required' }
      if (reddit === 'oauth' && error instanceof Error && /^Source returned HTTP (401|403)$/.test(error.message))
        return { scored: 0, inserted: 0, outcome: 'failed_reddit_access' }
      throw new SourceRequestFailed()
    }
    // Keep the same set of URLs on continuation and avoid another provider charge.
    const snapshot = await service.from('scan_jobs').update({ candidates })
      .eq('id', job.id).eq('lease', job.lease).select('id').maybeSingle()
    if (snapshot.error) throw snapshot.error
    if (!snapshot.data) return { scored: 0, inserted: 0, outcome: 'skipped' }
  }
  const posts = Array.from(
    new Map(
      candidates
        .filter(
          (p) =>
            validPost(p, since, niche.negative_keywords) &&
            (!shopifyHosts || shopifyHosts.some(host => new URL(p.url).hostname === host)) &&
            !closedRequest(p.title + ' ' + p.body),
        )
        .map((p) => [p.url, p]),
    ).values(),
  )
  if (!posts.length) return { scored: 0, inserted: 0, outcome: 'complete' }
  const [existing, feedback] = await Promise.all([
    service
      .from('leads')
      .select('url')
      .eq('user_id', row.user_id)
      .in(
        'url',
        posts.map((p) => p.url),
      ),
    service
      .from('leads')
      .select('title,match_feedback')
      .eq('niche_id', row.id)
      .not('match_feedback', 'is', null)
      .order('match_feedback_at', { ascending: false })
      .limit(6),
  ])
  if (existing.error) throw existing.error
  if (feedback.error) throw feedback.error
  const recorded = new Set(existing.data.map((item) => item.url))
  // A healthy provider should still handle the next post after an individual
  // invalid response. Credential, billing and availability failures affect the batch.
  let providerIssue: ScoringIssue | undefined = !process.env.OPENAI_API_KEY ? 'missing_key' : undefined
  let localReason: ScoringIssue | undefined
  if (job.outcome?.startsWith('continuing_local_')) {
    localReason = job.outcome.slice('continuing_local_'.length) as ScoringIssue
    if (localReason !== 'invalid_response' && localReason !== 'cost_guard') providerIssue = localReason
  }
  let scored = 0,
    inserted = 0,
    outcome = 'complete'
  for (const post of posts) {
    if (Date.now() > deadline) {
      return { scored, inserted, outcome: localReason ? 'continuing_local_' + localReason : 'continuing' }
    }
    if (recorded.has(post.url)) continue
    const qualification = scanQualification(post, niche)
    if (qualification.category === 'C' || qualification.category === 'D') continue
    const key =
      'score:' +
      createHash('sha256')
        .update(row.id + '\n' + post.url)
        .digest('hex')
    const reservation = await service.rpc('reserve_scan_score', {
      p_job: job.id, p_lease: job.lease, p_key: key,
    })
    if (reservation.error) throw reservation.error
    if (reservation.data === 'duplicate') continue
    if (reservation.data !== 'reserved') {
      outcome = reservation.data === 'limited' ? 'limited' : 'skipped'
      break
    }
    try {
      const evaluated = await evaluateScanPost(post, niche, providerIssue, () => describeLead(post, niche.skill, niche.keywords, feedback.data), qualification)
      const { issue, rating } = evaluated
      if (issue) {
        if (!providerIssue) console.warn('Scan scoring used text evidence', { job: job.id, source, reason: issue })
        localReason = issue
      }
      providerIssue = evaluated.providerIssue
      const verification =
        rating && rating.score >= niche.min_intent
          ? await verifyLeadSource(post, true)
          : null
      const lead =
        rating && verification && verification.availability.state !== 'closed'
          ? {
              niche_id: row.id,
              source: post.source,
              url: post.url,
              author: post.author,
              title: post.title,
              body: post.body,
              posted_at: post.posted_at,
              intent_score: rating.score,
              intent_reason: rating.reason,
              problem_summary: rating.problem_summary,
              budget_signal: rating.budget_signal,
              urgency: rating.urgency,
              buyer_intelligence: { ...assessBuyer(
                post,
                rating,
                verification.accountCreated,
                verification.availability,
                verification.profileSite,
              ), qualification },
            }
          : null
      if (issue) {
        const result = await service.rpc('finalize_local_score', {
          p_job: job.id, p_lease: job.lease, p_key: key, p_lead: lead,
        })
        if (missingDatabaseResource(result.error, 'function', 'finalize_local_score')) throw new ScanUpgradeRequired()
        if (result.error) throw result.error
        // A replacement worker may already hold the lease and own the reservation.
        // Never refund it or mark its receipt complete. The continuation write is lease-guarded.
        if (result.data === 'skipped') return { scored, inserted, outcome: 'continuing' }
        if (result.data === 'matched') inserted++
      } else {
        const result = await service.rpc('finalize_scan_score', { p_user: row.user_id, p_key: key, p_lead: lead })
        if (result.error) throw result.error
        if (result.data) inserted++
      }
      scored++
    } catch (error) {
      const refund = await service.rpc('refund_usage', {
        p_user: row.user_id,
        p_key: key,
      })
      if (refund.error) throw refund.error
      throw error
    }
  }
  return { scored, inserted, outcome: outcome === 'complete' && localReason ? 'local_' + localReason : outcome }
}
export async function runEngine(enqueue = true, runId?: string) {
  const service = admin(),
    stats = { queued: 0, jobs: 0, scored: 0, inserted: 0, retrying: 0 }
  if (!runId) {
    // A deployment and its SQL upgrade can land at different times. Leave legacy jobs unclaimed.
    const { error } = await service.from('scan_runs').select('id').limit(0)
    if (missingDatabaseResource(error, 'table', 'scan_runs')) {
      return { ...stats, deferred: 'workspace_schema_pending' }
    }
    if (error) throw error
  }
  if (enqueue) {
    const [enqueueResult, legacy] = await Promise.all([
      service.rpc('enqueue_scans'),
      service
        .from('leads')
        .select('id,source,title,author,body,url,posted_at,niche_id,buyer_intelligence')
        .is('buyer_intelligence->qualification', null)
        .not('niche_id', 'is', null)
        .in('source', sourceIds)
        .in('score_method', ['ai', 'local'])
        .not('intent_score', 'is', null)
        .order('posted_at', { ascending: false })
        .limit(25),
    ])
    if (enqueueResult.error) throw enqueueResult.error
    if (legacy.error) throw legacy.error
    if (legacy.data.length) {
      const nicheIds = [...new Set(legacy.data.flatMap(lead => lead.niche_id ? [lead.niche_id] : []))]
      const niches = await service.from('niches').select('id,skill,keywords').in('id', nicheIds)
      if (niches.error) throw niches.error
      const byId = new Map(niches.data.map(niche => [niche.id, niche]))
      await Promise.all(legacy.data.map(async lead => {
        const source = sourceIds.find(value => value === lead.source)
        const niche = lead.niche_id && byId.get(lead.niche_id)
        if (!source || !niche) return
        const previous = lead.buyer_intelligence
        const stored = buyerSchema.safeParse(previous)
        const qualification = qualifyLead({ ...lead, source, author: lead.author ?? '' }, [niche.skill, ...niche.keywords], {
          closed: stored.success && stored.data.availability.state === 'closed',
        })
        const intelligence = { ...assessBuyer(lead), ...(previous && typeof previous === 'object' ? previous : {}), qualification }
        // Insert triggers create alerts; updating only assessment fields preserves CRM history and billing.
        const update = service.from('leads').update({ buyer_intelligence: intelligence,
          intent_score: qualification.score, intent_reason: qualificationLabels[qualification.category] }).eq('id', lead.id)
        const saved = previous === null ? await update.is('buyer_intelligence', null)
          : await update.filter('buyer_intelligence', 'eq', JSON.stringify(previous))
        if (saved.error) throw saved.error
      }))
    }
    stats.queued = enqueueResult.data ?? 0
  }
  const deadline = Date.now() + 45000
  const batch = runId
    ? await service.rpc('claim_run_scan_jobs', { p_run: runId, p_limit: 8 })
    : await service.rpc('claim_scan_jobs', { p_limit: 4 })
  if (batch.error) throw batch.error
  await Promise.all(
    (batch.data ?? []).map(async (job) => {
      if (!job.lease) return
      if (!job.run_id) {
        // A claim using a stale API schema must never mark a source as scanned.
        const release = await service.from('scan_jobs').update({
          lease: null, available_at: new Date(Date.now() + 60_000).toISOString(),
        }).eq('id', job.id).eq('lease', job.lease)
        if (release.error) throw release.error
        stats.retrying++
        return
      }
      let changes: { done_at: string; outcome: string } | { available_at: string; outcome: string }
      try {
        const { scored, inserted, outcome } = await runJob(job, deadline)
        stats.scored += scored
        stats.inserted += inserted
        const time = new Date().toISOString()
        if (outcome.startsWith('continuing')) {
          changes = { outcome, available_at: new Date(Date.now() + 5000).toISOString() }
          stats.retrying++
        } else {
          stats.jobs++
          const marked = await service
            .from('niches')
            .update({ last_scanned_at: time })
            .eq('id', job.niche_id)
          if (marked.error) throw marked.error
          changes = { done_at: time, outcome }
        }
      } catch (problem) {
        const retry = problem instanceof ProviderBackoff ? problem.retryAt : null
        if (retry && Number.isFinite(retry.valueOf())) {
          const throttled = await service.rpc('defer_source', {
            p_source: providerKey(job.source),
            p_until: retry.toISOString(),
          })
          if (throttled.error) throw throttled.error
        }
        const dbFailure = problem !== null && typeof problem === 'object' && 'code' in problem
        let stage = 'worker'
        if (retry) stage = 'cooldown'
        else if (problem instanceof SourceRequestFailed) stage = 'source'
        else if (dbFailure) stage = 'database'
        const delay = Math.min(3600, 30 * 2 ** Math.min(job.attempts, 7))
        const retryAt = Math.max(Date.now() + delay * 1000, retry?.valueOf() ?? 0)
        const pastWindow = retryAt >= Date.parse(job.scan_hour) + 6 * 3600000
        if (problem instanceof ScanUpgradeRequired) {
          const checkAgain = Date.now() + 120_000
          if (checkAgain >= Date.parse(job.scan_hour) + 6 * 3600000) {
            changes = { outcome: 'upgrade_required', done_at: new Date().toISOString() }
          } else {
            changes = { outcome: 'retry_upgrade', available_at: new Date(checkAgain).toISOString() }
            stats.retrying++
          }
        } else if (pastWindow || (!retry && job.attempts >= 3 && job.outcome === 'retry_' + stage)) {
          changes = { outcome: 'failed_' + stage, done_at: new Date().toISOString() }
        } else {
          changes = { outcome: 'retry_' + stage, available_at: new Date(retryAt).toISOString() }
          stats.retrying++
        }
        const code = dbFailure && typeof problem.code === 'string' && /^(?:[0-9A-Z]{5}|PGRST\d{3})$/.test(problem.code) ? problem.code : undefined
        console.warn('Scan processing outcome', { job: job.id, source: job.source, attempt: job.attempts, outcome: changes.outcome, code })
      }
      const save = await service
        .from('scan_jobs')
        .update({ ...changes, lease: null })
        .eq('id', job.id)
        .eq('lease', job.lease)
      if (save.error) throw save.error
    }),
  )
  return stats
}
