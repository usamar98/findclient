import { z } from 'zod'
import stories from '../content/customer-stories.json'

// Only add a customer-approved quote and attribution tied to a public source.
const story = z.object({
  customer: z.string().trim().min(1),
  project: z.string().trim().min(1),
  outcome: z.string().trim().min(1),
  quote: z.string().trim().min(1),
  source: z.url({ protocol: /^https$/ }),
})

export const customerStories = z.array(story).parse(stories)
