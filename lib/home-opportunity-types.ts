import type { ResearchSourceId } from './research-catalog'

export const homeServices = [
  { key: 'shopify', label: 'Shopify development agencies', query: 'Shopify developer' },
  { key: 'web-design', label: 'Web design agencies', query: 'Web designer' },
  { key: 'wordpress', label: 'WordPress developers', query: 'WordPress developer' },
  { key: 'webflow', label: 'Webflow agencies', query: 'Webflow developer' },
  { key: 'seo', label: 'SEO agencies', query: 'SEO freelancer' },
  { key: 'video', label: 'Video editors', query: 'Video editor' },
  { key: 'copy', label: 'Copywriters', query: 'Copywriter' },
] as const

export type HomeService = typeof homeServices[number]['key']

export type HomeOpportunity = {
  url: string
  source: ResearchSourceId
  title: string
  postedAt: string
  pay: string | null
  attribution?: string
  category: 'A' | 'B'
  services: HomeService[]
}

export type HomeReadStatus = 'checked' | 'unconfigured' | 'unavailable' | 'cooldown' | 'access'
export type HomeSourceStatus = { source: ResearchSourceId; available: boolean; partial: boolean; status?: HomeReadStatus; note?: string }
export type HomeOpportunitySnapshot = { checkedAt: string; opportunities: HomeOpportunity[]; sources: HomeSourceStatus[] }
