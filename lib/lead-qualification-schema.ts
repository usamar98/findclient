import { z } from 'zod'

export const qualificationLabels = {
  A: 'Explicit hiring intent',
  B: 'Potential commercial opportunity',
  C: 'General technical discussion',
  D: 'Irrelevant or expired',
} as const

export const qualificationMaxima = { intent: 30, service: 25, freshness: 15, budget: 15, business: 10, application: 5 } as const
const points = (max: number) => z.number().int().min(0).max(max)
export const leadQualificationSchema = z.object({
  category: z.enum(['A', 'B', 'C', 'D']),
  score: points(100),
  excerpt: z.string().max(300),
  signals: z.object({
    intent: points(qualificationMaxima.intent), service: points(qualificationMaxima.service),
    freshness: points(qualificationMaxima.freshness), budget: points(qualificationMaxima.budget),
    business: points(qualificationMaxima.business), application: points(qualificationMaxima.application),
  }),
})
export type LeadQualification = z.infer<typeof leadQualificationSchema>
export type LeadCategory = LeadQualification['category']

export function storedLeadQualification(value: unknown): LeadQualification | undefined {
  const result = z.object({ qualification: leadQualificationSchema }).safeParse(value)
  return result.success ? result.data.qualification : undefined
}
