import { assessBuyer, type BuyerIntelligence } from './lead-intelligence'
import { qualifyLead, qualificationLabels, type LeadQualification } from './lead-qualification'
import type { NicheInput } from './niche'
import type { NormalizedPost } from './sources/shared'
import type { describeLead, IntentScore } from './ai'
import { APIConnectionError } from 'openai/core/error'

export type ScoringIssue = 'missing_key' | 'auth' | 'quota' | 'model' | 'pricing' | 'cost_guard' | 'invalid_response' | 'unavailable'

export class ScoringError extends Error {
  constructor(readonly issue: ScoringIssue, message: string) {
    super(message)
  }
}

// Scope provider errors to scoring. An identical HTTP status from a source or database
// must not be interpreted as an OpenAI failure.
export function scoringIssue(problem: unknown): ScoringIssue | undefined {
  if (problem instanceof ScoringError) return problem.issue
  if (!problem || typeof problem !== 'object') return undefined
  const status = 'status' in problem ? problem.status : null
  const code = 'code' in problem ? problem.code : null
  if (code === 'insufficient_quota' || code === 'billing_hard_limit_reached') return 'quota'
  if (status === 401 || status === 403) return 'auth'
  if (status === 400 || status === 404 || status === 422) return 'model'
  if (status === 408 || status === 409 || status === 429 || (typeof status === 'number' && status >= 500)) return 'unavailable'
  if (problem instanceof APIConnectionError) return 'unavailable'
  return undefined
}

type Niche = Pick<NicheInput, 'skill' | 'keywords'>
export function scanQualification(post: NormalizedPost, niche: Niche) {
  return qualifyLead(post, [niche.skill, ...niche.keywords])
}
type Rating = IntentScore & Pick<BuyerIntelligence, 'request_type' | 'evidence'>
export function localIntent(post: NormalizedPost, niche: Niche, qualification = scanQualification(post, niche)): Rating | null {
  if (qualification.category !== 'A' && qualification.category !== 'B') return null
  const signals = assessBuyer(post)
  const excerpt = qualification.excerpt
  const evidence = { ...signals.evidence, request: excerpt, budget: qualification.signals.budget ? signals.evidence.budget : '' }
  return {
    score: qualification.score,
    reason: qualificationLabels[qualification.category] + ' · ' + qualification.score + '/100 from the original post.',
    problem_summary: excerpt,
    budget_signal: evidence.budget || 'Unspecified',
    urgency: evidence.urgency || 'Unspecified',
    request_type: qualification.category === 'A' ? 'hiring' : 'unclear',
    evidence,
  }
}

// The same rubric decides admission, category and points with or without the AI.
// The provider can explain a qualified request, but cannot promote a discussion into a lead.
export async function evaluateScanPost(
  post: NormalizedPost, niche: Niche, providerIssue: ScoringIssue | undefined,
  scoreWithAI: () => ReturnType<typeof describeLead>, qualification: LeadQualification = scanQualification(post, niche),
): Promise<{ rating: Rating | null; issue?: ScoringIssue; providerIssue?: ScoringIssue }> {
  const local = localIntent(post, niche, qualification)
  if (!local) return { rating: null, providerIssue, issue: providerIssue }
  let issue = providerIssue
  if (!issue) {
    try {
      const reading = await scoreWithAI()
      const valid = assessBuyer(post, { request_type: local.request_type, evidence: { ...local.evidence, ...reading.evidence } })
      return { rating: { ...local, problem_summary: reading.problem_summary, evidence: { ...local.evidence,
        urgency: valid.evidence.urgency, business: valid.evidence.business,
      }, urgency: valid.evidence.urgency || 'Unspecified' } }
    } catch (error) {
      issue = scoringIssue(error)
      if (!issue) throw error
    }
  }
  return { rating: local, issue, providerIssue: issue === 'invalid_response' || issue === 'cost_guard' ? undefined : issue }
}
