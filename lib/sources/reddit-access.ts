export type RedditRoute = 'oauth' | 'exa' | 'access' | 'unconfigured'

export function redditRoute(publicDisplay = false): RedditRoute {
  const displayAllowed = process.env.HOME_REDDIT_PUBLIC_DISPLAY === 'true'
  const approval = process.env.REDDIT_COMMERCIAL_APPROVED?.trim()
  if (!(approval ? approval === 'true' : displayAllowed) || (publicDisplay && !displayAllowed)) return 'access'
  if (process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET && process.env.REDDIT_USER_AGENT) return 'oauth'
  return process.env.EXA_API_KEY ? 'exa' : 'unconfigured'
}

export function rejectRedditOffer(title: string, flair = '') {
  return /^\s*(?:\[|\()?\s*(?:for[\s_-]+hire|hire me|available for (?:work|hire)|seeking work)\b|^\s*[[(]\s*(?:portfolio|closed|filled|position filled)\s*[\])]/i.test(title) ||
    /\b(?:for[\s_-]+hire|seeking work|position filled|closed|portfolio)\b/i.test(flair)
}
